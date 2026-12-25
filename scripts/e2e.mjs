// Checks the app in a real browser with sounds whose correct readings are known.
// Usage: node scripts/e2e.mjs chromium|chrome|firefox [screenshot folder] [--built]
// --built tests the production build (run `npm run build` first) and only the measurement sections.
import { createServer, preview } from 'vite';
import * as playwright from 'playwright';

const built = process.argv.includes('--built');
const [name = 'chromium', shots] = process.argv.slice(2).filter((a) => a !== '--built');
const label = built ? `${name} built` : name;
const server = built
  ? await preview({ preview: { port: 4400 }, logLevel: 'error' })
  : await createServer({ server: { port: 0 }, cacheDir: `node_modules/.vite-e2e-${name}`, logLevel: 'error' });
if (!built) await server.listen();
const url = `http://localhost:${server.httpServer.address().port}`;

const isFirefox = name === 'firefox';
const kind = isFirefox ? playwright.firefox : playwright.chromium;
const channel = isFirefox ? {} : { channel: name };
// Test sounds must never reach the speakers. Chrome opens no output at all; Firefox plays at volume 0.
const silent = isFirefox ? { 'media.volume_scale': '0.0' } : ['--disable-audio-output'];
const browser = await kind.launch(isFirefox
  ? { firefoxUserPrefs: { ...silent, 'media.autoplay.default': 0 } }
  : { ...channel, ignoreDefaultArgs: ['--mute-audio'], args: // muting would also silence tab capture
      [...silent, '--autoplay-policy=no-user-gesture-required', '--auto-select-tab-capture-source-by-title=TONE-SOURCE'] });
let strict;

let failed = 0;
const check = (what, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${label}] ${what} ${detail}`);
};
const near = (value, want, within) => Math.abs(Number(value) - want) <= within;

/** 16-bit stereo WAV from a function of time. Return one number for mono. */
function wav(seconds, sound, rate = 48000) {
  const channels = [sound(0, 0)].flat().length, frames = Math.round(rate * seconds);
  const b = Buffer.alloc(44 + frames * channels * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * 2, 28);
  b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  for (let i = 0; i < frames; i++) {
    [sound(i / rate, i)].flat().forEach((v, c) => b.writeInt16LE(Math.round(v * 32767), 44 + (i * channels + c) * 2));
  }
  return b;
}
const sine = (hz, level) => (t) => level * Math.sin(2 * Math.PI * hz * t);
/** A decaying 60 Hz kick on every beat with a click on the off-beat. */
const beat = (bpm) => (time) => {
  const length = 60 / bpm, t = time % length, off = (time + length / 2) % length;
  return 0.6 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * 60 * t) + 0.1 * Math.exp(-off * 120) * Math.sin(2 * Math.PI * 6000 * off);
};

const open = async (page, buffer, play = true) => {
  await page.setInputFiles('#file', { name: 'test.wav', mimeType: 'audio/wav', buffer });
  await page.locator('#file-play:enabled').waitFor();
  if (play) await page.locator('#file-play').click();
};
const text = (page, id) => page.locator(`#${id}`).textContent();
const settle = async (page, id, want, within, timeout = 14000) => {
  await page.waitForFunction(([id, want, within]) => Math.abs(Number(document.getElementById(id).textContent) - want) <= within,
    [id, want, within], { timeout }).catch(() => {});
  return text(page, id);
};
/** Points at a frequency on the spectrum and returns the loudest reading around it, from the app's own data. */
const spectrumPeak = (page) => page.evaluate(() => {
  const { engine } = window.studio, n = engine.spectrumLeft.frequencyBinCount;
  const l = new Float32Array(n), r = new Float32Array(n);
  engine.spectrumLeft.getFloatFrequencyData(l); engine.spectrumRight.getFloatFrequencyData(r);
  const both = l.map((v, i) => Math.max(v, r[i])), top = Math.max(...both);
  return { hz: (both.indexOf(top) * engine.ctx.sampleRate) / 2 / n, db: top + 13.56 };
});
/** Counts pixels of a graph that are bright, as a sign that something is drawn. */
const ink = (page, id) => page.evaluate((id) => {
  const c = document.querySelector(`#${id} canvas`);
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 2] < 140 && d[i + 3] > 200) n++;
  return n;
}, id);

/** Each section gets its own page and storage, so they can all run at the same time. */
async function section(title, run, from = browser) {
  const context = await from.newContext({ viewport: { width: 1366, height: 650 } });
  context.setDefaultTimeout(10000);
  const errors = [];
  try {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(url);
    await run(page);
    check(`${title}: no page errors`, errors.length === 0, errors.join(' | '));
  } catch (e) {
    check(`${title}: finished`, false, e.message.split('\n').slice(0, 6).join('\n'));
  } finally {
    await context.close();
  }
}

/** The spectrum average: its level at 1 kHz in dB, or null before it has started. */
const averageAt1k = (page) => page.evaluate(() => {
  const { average } = window.studio.displays, { power } = average;
  if (!average.started) return null;
  const at = Math.round((1000 / (window.studio.engine.ctx.sampleRate / 2)) * power.length);
  return 10 * Math.log10(Math.max(1e-12, ...power.slice(at - 2, at + 3)));
});

const measuring = () => [
  section('loudness', async (page) => {
    const level = 10 ** (-23 / 20);
    await open(page, wav(20, (t) => [sine(1000, level)(t), sine(1000, level)(t)]));
    const i = await settle(page, 'integrated', -23, 0.1);
    check('1 kHz stereo sine at -23 dBFS reads -23.0 LUFS (EBU Tech 3341, case 1)', near(i, -23, 0.1), i);
    const s = await settle(page, 'shortTerm', -23, 0.1);
    check('short-term and momentary agree', near(s, -23, 0.1) && near(await text(page, 'momentary'), -23, 0.1), s);
    check('identical sides correlate at +1', (await settle(page, 'correlation', 1, 0.01)) === '+1.00', await text(page, 'correlation'));
    await page.locator('#file-volume').fill('0.05');
    await page.waitForTimeout(1000);
    check('turning the volume down does not change the reading', near(await text(page, 'momentary'), -23, 0.1), await text(page, 'momentary'));
    await page.locator('#file-play').click();
    await page.waitForTimeout(400);
    const held = await text(page, 'integrated');
    await page.waitForTimeout(500);
    check('pausing keeps the numbers', near(held, -23, 0.1) && held === (await text(page, 'integrated')), held);
    await page.locator('#reset').click();
    await page.waitForTimeout(100);
    check('reset clears the numbers', (await text(page, 'integrated')) === '--');
    await page.locator('#file-play').click();
    await page.waitForTimeout(1000);
    await page.locator('#file-play').click();
    await page.waitForTimeout(6000); // until the graphs have come to rest
    const rested = await text(page, 'integrated');
    await page.locator('#reset').click();
    await page.waitForTimeout(100);
    const after = await Promise.all(['integrated', 'shortTerm', 'momentary', 'truePeak', 'correlation'].map((id) => text(page, id)));
    check('reset clears the numbers long after a pause', near(rested, -23, 0.5) && after.every((v) => v === '--'), `${rested} -> ${after.join(' ')}`);
  }),
  section('true peak', async (page) => {
    const rate = await page.evaluate(() => new AudioContext().sampleRate); // no resampling, or the test means nothing
    await open(page, wav(8, (_, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4), rate));
    await page.waitForTimeout(1500);
    const p = await text(page, 'truePeak');
    check('true peak finds -6.0 between samples that only reach -9.0', near(p, -6, 0.3), p);
  }),
  section('tempo', async (page) => {
    await open(page, wav(30, beat(128)), false);
    const first = await settle(page, 'file-lcd-bpm', 128, 1);
    check('a 128 bpm file reads 128 without being played', first === '128', first);
    const lit = await page.locator('#file-lcd path.lit').evaluateAll((bars) => bars.map((b) => b.dataset.bar).sort().join(' '));
    check('the display spells 128', lit === '0b 0c 1a 1b 1d 1e 1g 2a 2b 2c 2d 2e 2f 2g', lit);
    // Two quick choices: only the last file may be shown.
    await open(page, wav(120, (t) => (t < 40 ? 0.2 * Math.sin(1400 * t) : beat(110)(t))), false);
    await open(page, wav(60, (t) => (t < 25 ? 0.2 * Math.sin(1400 * t) : beat(90)(t))), false);
    const second = await settle(page, 'file-lcd-bpm', 90, 1);
    await page.waitForTimeout(1500);
    check('a song with a beatless intro reads 90, even when chosen in a hurry', second === '90' && (await text(page, 'file-lcd-bpm')) === '90', second);
    await open(page, wav(20, sine(440, 0.3)), false);
    await page.waitForFunction(() => document.querySelector('#file-lcd small').textContent === 'จังหวะไม่ชัด', null, { timeout: 6000 });
    check('a steady tone has no tempo', (await text(page, 'file-lcd-bpm')) === '--');
  }),
  section('long file', async (page) => {
    await open(page, wav(16 * 60, (t) => (t < 25 ? beat(100)(t) : 0), 8000));
    await page.waitForTimeout(1500);
    check('a file over 15 minutes is measured while it plays', (await page.locator('#file-lcd small').textContent()) === 'กำลังฟัง');
    const bpm = await settle(page, 'file-lcd-bpm', 100, 1);
    check('and still reads 100', bpm === '100', bpm);
  }),
];

const screens = () => [
  section('layout', async (page) => {
    for (const [width, height] of [[1366, 650], [1440, 900], [1920, 960]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const problem = await page.evaluate(() => {
        if (document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth) return 'page scrolls';
        for (const box of document.querySelectorAll('.tile, .view:not([hidden]), .track, dl, .stack')) {
          if (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) return `overflow in ${box.id || box.className || box.tagName}`;
        }
        return '';
      });
      check(`fits ${width}x${height}`, problem === '', problem);
    }
    await page.setViewportSize({ width: 1366, height: 650 });
    for (const id of ['spectrum', 'spectrogram', 'wave', 'loudness', 'vectorscope']) {
      await page.locator(`#${id} .graph`).click();
      const share = await page.evaluate((id) => {
        const t = document.getElementById(id), s = document.querySelector('.screen'), dl = t.querySelector('dl');
        if (dl && dl.scrollHeight > dl.clientHeight + 1) return 0;
        return (t.offsetWidth * t.offsetHeight) / (s.clientWidth * s.clientHeight);
      }, id);
      await page.locator(`#${id} .graph`).click();
      check(`${id} expands over the whole screen and back`, share > 0.98 && (await page.locator('.tile:visible').count()) === 5, share.toFixed(2));
    }
  }),
  section('stereo', async (page) => {
    await open(page, wav(20, (t) => [sine(1000, 0.5)(t), -sine(1000, 0.5)(t)]));
    const c = await settle(page, 'correlation', -1, 0.01);
    check('opposite sides correlate at -1', c === '-1.00', c);
    await page.waitForTimeout(500); // let the FFT window fill
    const p = await spectrumPeak(page);
    check('opposite sides still show in the spectrum at the right level', near(p.hz, 1000, 7) && near(p.db, -6, 1), JSON.stringify(p));
    await page.locator('#fft').selectOption('2048');
    await page.waitForTimeout(400);
    const q = await spectrumPeak(page);
    check('the spectrum survives a smaller FFT', near(q.hz, 1000, 25) && (await ink(page, 'spectrum')) > 50, JSON.stringify(q));
    await open(page, wav(10, sine(440, 0.5)));
    await page.waitForTimeout(700);
    const mono = await page.evaluate(() => {
      const l = new Float32Array(4096), r = new Float32Array(4096);
      let diff = 0, top = 0;
      for (let k = 0; k < 40; k++) { window.studio.engine.readStereo(l, r); l.forEach((v, i) => { diff = Math.max(diff, Math.abs(v - r[i])); top = Math.max(top, Math.abs(v)); }); }
      return { diff, top };
    });
    const spread = await page.evaluate(() => {
      const c = document.querySelector('#vectorscope canvas'), end = c.height - 40 * devicePixelRatio;
      const d = c.getContext('2d').getImageData(0, 0, c.width, end).data;
      const xs = [], ys = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 170 && d[i + 3] > 100) { xs.push((i / 4) % c.width); ys.push(Math.floor(i / 4 / c.width)); }
      const range = (v) => v.reduce((m, x) => Math.max(m, x), 0) - v.reduce((m, x) => Math.min(m, x), 1e9);
      return { width: range(xs), height: range(ys), full: Math.min(c.width, c.height - 34 * devicePixelRatio) };
    });
    check('mono draws a vertical line', spread.height > 60 && spread.width <= 4, JSON.stringify(spread));
    check('the vectorscope scale is fixed, not following the level', near(spread.height, mono.top * spread.full, 6), `${spread.height} of ${spread.full} at level ${mono.top.toFixed(2)}`);
    check('a mono file reaches both sides equally', mono.diff === 0 && mono.top > 0.4, JSON.stringify(mono));
  }),
  section('dot or line', async (page) => {
    // The left side jumps up and down: a row of separate dots, or a solid stroke when joined up.
    const rate = await page.evaluate(() => new AudioContext().sampleRate);
    await open(page, wav(10, (_, i) => [i % 6 < 3 ? 0.8 : -0.8, 0], rate));
    await page.waitForTimeout(1200);
    await page.locator('#freeze').click();
    const green = () => page.evaluate(() => {
      const c = document.querySelector('#vectorscope canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height - 40 * devicePixelRatio).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 170 && d[i + 3] > 100) n++;
      return n;
    });
    const pressed = (id) => page.locator(`#${id}`).getAttribute('aria-pressed');
    const dots = await green();
    check('the vectorscope starts with dots', (await pressed('scope-dot')) === 'true' && dots > 5 && dots < 60, `pixels=${dots}`);
    await page.locator('#scope-line').click();
    await page.waitForTimeout(200);
    const lines = await green();
    check('line joins them, even while frozen', (await pressed('scope-line')) === 'true' && (await pressed('scope-dot')) === 'false' && lines > dots * 3, `pixels=${lines}`);
    await page.locator('#scope-dot').click();
    await page.waitForTimeout(200);
    check('dot switches back', (await green()) === dots);
    const width = () => page.evaluate(() => {
      const c = document.querySelector('#vectorscope canvas');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height - 40 * devicePixelRatio).data;
      const xs = [];
      for (let i = 0; i < d.length; i += 4) if (d[i + 1] > 170 && d[i + 3] > 100) xs.push((i / 4) % c.width);
      return Math.max(...xs) - Math.min(...xs);
    });
    await page.locator('#freeze').click();
    await open(page, wav(10, (t) => [0.2 * Math.sin(2 * Math.PI * 200 * t), 0], rate));
    await page.waitForTimeout(1200);
    await page.locator('#freeze').click();
    const small = await width();
    await page.locator('#scope-gain').selectOption('4');
    await page.waitForTimeout(200);
    const large = await width();
    check('gain 4x draws the shape four times as large, even while frozen', near(large / small, 4, 0.5), `${small} -> ${large}`);
  }),
  section('color', async (page) => {
    // Bass alike on both sides, middle on the left only, treble opposite: three strands in three directions.
    await open(page, wav(10, (t) => {
      const low = sine(60, 0.35)(t), mid = sine(1000, 0.3)(t), high = sine(12000, 0.3)(t);
      return [low + mid + high, low - high];
    }));
    await page.waitForTimeout(1200);
    await page.locator('#freeze').click();
    await page.waitForTimeout(300);
    /** How far each colour reaches from the centre, in screen pixels. */
    const reach = () => page.evaluate(() => {
      const c = document.querySelector('#vectorscope canvas'), h = c.height - 34 * devicePixelRatio;
      const { data } = c.getContext('2d').getImageData(0, 0, c.width, h);
      const found = { red: [0, 0, 0, 0], green: [0, 0, 0, 0], blue: [0, 0, 0, 0] }; // left, right, up, down
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b, a] = data.subarray(i, i + 4), top = Math.max(r, g, b);
        if (a < 100 || top < 150 || r + g + b - top > top) continue; // faint or mixed
        const x = Math.round((i / 4) % c.width - c.width / 2), y = Math.round(h / 2 - Math.floor(i / 4 / c.width));
        const f = found[r === top ? 'red' : g === top ? 'green' : 'blue'];
        [-x, x, y, -y].forEach((v, k) => { f[k] = Math.max(f[k], v); });
      }
      return found;
    });
    await page.locator('#scope-color').click();
    await page.waitForTimeout(300);
    const { red, green, blue } = await reach(), seen = JSON.stringify({ red, green, blue });
    const pressed = await page.locator('.switch [aria-pressed=true]').allTextContents();
    check('color can be chosen while frozen', pressed.join() === 'color', pressed.join());
    check('mono bass is a red vertical line', red[2] > 15 && red[3] > 15 && Math.max(red[0], red[1]) <= 3, seen);
    check('a left-only middle is a green slanted line', green[0] > 7 && near(green[0], green[2], 3) && near(green[1], green[3], 3), seen);
    check('opposite treble is a blue horizontal line', blue[0] > 12 && blue[1] > 12 && Math.max(blue[2], blue[3]) <= 3, seen);
    await page.locator('#scope-gain').selectOption('2');
    await page.waitForTimeout(300);
    const large = await reach();
    check('gain magnifies the colours', near(large.blue[0] / blue[0], 2, 0.2), `${blue[0]} -> ${large.blue[0]}`);
    await page.locator('#scope-dot').click();
    await page.waitForTimeout(300);
    const dots = await reach();
    check('dot goes back to one colour', dots.red[2] === 0 && dots.blue[0] === 0 && dots.green[2] > 15, JSON.stringify(dots));
  }),
  section('waterfall', async (page) => {
    check('the waterfall starts empty', (await ink(page, 'spectrogram')) === 0);
    await open(page, wav(20, (t) => 0.5 * Math.sin(2 * Math.PI * (300 * t + 150 * t * t))));
    await page.waitForTimeout(2000);
    await page.locator('#file-volume').click();
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    const before = await ink(page, 'spectrogram');
    await page.waitForTimeout(500);
    check('Space pauses and the waterfall holds still', before > 100 && before === (await ink(page, 'spectrogram')), `pixels=${before}`);
    await page.keyboard.press('Space');
    await page.waitForTimeout(800);
    await page.locator('#freeze').click();
    await page.waitForTimeout(100);
    await page.locator('#spectrogram .graph').click();
    await page.waitForTimeout(300);
    const big = await ink(page, 'spectrogram');
    await page.waitForTimeout(400);
    check('a frozen waterfall keeps its picture when expanded', big > 100 && big === (await ink(page, 'spectrogram')), `pixels=${big}`);
  }),
  section('Space in each view', async (page) => {
    const press = async () => {
      await page.keyboard.press('Space');
      await page.waitForTimeout(200);
      return page.evaluate(() => (window.studio.player.paused ? 'paused' : 'playing'));
    };
    await open(page, wav(20, sine(440, 0.3)), false);
    check('Space plays in the audio file view', (await press()) === 'playing');
    check('Space pauses in the audio file view', (await press()) === 'paused');
    await page.getByRole('tab', { name: 'share tab' }).click();
    check('Space does not start the file in the share tab view', (await press()) === 'paused');
    await page.getByRole('tab', { name: 'audio file' }).click();
    check('Space plays again back in the audio file view', (await press()) === 'playing');
    await page.getByRole('tab', { name: 'share tab' }).click();
    check('Space pauses a playing file from the share tab view', (await press()) === 'paused');
    check('a second Space there does not start it again', (await press()) === 'paused');
  }),
  section('nothing loaded', async (page) => {
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    const ids = ['integrated', 'shortTerm', 'momentary', 'truePeak', 'correlation'];
    const values = await Promise.all(ids.map((id) => text(page, id)));
    check('everything is blank before a source is chosen', values.every((v) => v === '--'), values.join(' '));
    await page.setInputFiles('#file', { name: 'broken.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('not audio') });
    await page.waitForFunction(() => document.querySelector('#file-status').textContent.includes('broken.mp3'), null, { timeout: 5000 });
    check('a broken file explains itself', (await text(page, 'file-status')).includes('ไม่ได้'));
  }),
  section('spectrum average', async (page) => {
    check('no average before any sound', (await averageAt1k(page)) === null);
    await open(page, wav(20, sine(1000, 0.5)));
    await page.waitForTimeout(3000);
    const playing = await averageAt1k(page);
    check('a steady -6 dB tone averages -6 dB', near(playing, -6, 1.2), String(playing));
    await page.locator('#file-play').click();
    await page.waitForTimeout(300);
    const paused = await averageAt1k(page);
    await page.waitForTimeout(1500);
    const later = await averageAt1k(page);
    check('pausing holds the average', paused !== null && paused === later, `${paused} ${later}`);
    await page.locator('#reset').click();
    check('reset clears the average', (await averageAt1k(page)) === null);
    await page.locator('#file-play').click();
    await page.waitForTimeout(1000);
    await open(page, wav(20, sine(1000, 0.05)));
    await page.waitForTimeout(3000);
    const quiet = await averageAt1k(page);
    check('a new file starts a new average', near(quiet, -26, 4), String(quiet));
    await page.locator('#freeze').click();
    await page.waitForTimeout(100);
    const blue = () => page.evaluate(() => {
      const c = document.querySelector('#spectrum canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 2] > 180 && d[i] < 130) n++;
      return n;
    });
    const before = await blue();
    await page.locator('#reset').click();
    await page.waitForTimeout(100);
    check('a frozen graph keeps its average through a reset', before > 50 && before === (await blue()), `pixels=${before}`);
    await page.locator('#freeze').click();
    await page.waitForTimeout(500);
    await page.locator('#file-play').click();
    await page.locator('#reset').click();
    await page.waitForTimeout(100);
    await page.locator('#freeze').click();
    await page.waitForTimeout(100);
    const cleared = await blue();
    check('freezing does not bring back an average that was reset', cleared === 0, `pixels=${cleared}`);
  }),
];

/** The grey trace fades by the clock, so this runs alone too. */
const afterglow = () => section('afterglow', async (page) => {
  // Left only for two seconds, then right only: the left strand must turn grey and fade.
  await open(page, wav(12, (t) => (t < 2 ? [sine(1000, 0.5)(t), 0] : [0, sine(1000, 0.5)(t)])));
  /** The strongest grey and the number of green pixels on one side, between two distances from the centre (1 = the frame). */
  const strand = (side, from, to) => page.evaluate(([side, from, to]) => {
    const c = document.querySelector('#vectorscope canvas'), h = c.height - 34 * devicePixelRatio;
    const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height), size = Math.min(c.width, h) / 2;
    let grey = 0, green = 0;
    for (let d = Math.ceil(from * size); d < to * size; d++) {
      for (let near = -2; near <= 2; near++) {
        const i = (Math.round(h / 2 - d) * c.width + Math.round(c.width / 2 + side * d) + near) * 4;
        if (data[i + 1] > 170 && data[i + 3] > 100) green++;
        else if (Math.abs(data[i] - data[i + 1]) < 30) grey = Math.max(grey, data[i + 3]);
      }
    }
    return { grey, green };
  }, [side, from, to]);
  const at = (seconds) => page.waitForFunction((s) => window.studio.player.currentTime >= s, seconds);
  await at(1);
  check('sound is green while it plays', (await strand(-1, 0.1, 0.2)).green > 5);
  await at(2.5);
  const early = await strand(-1, 0.1, 0.2);
  check('it leaves a grey trace', early.green === 0 && early.grey > 60 && early.grey < 110, JSON.stringify(early));
  // Clicked from inside the page: on a busy machine a click from here lands too late.
  await page.waitForFunction(() => window.studio.player.currentTime >= 3.5 && (document.querySelector('#freeze').click(), true));
  await page.waitForTimeout(300);
  const late = await strand(-1, 0.1, 0.2);
  check('the trace fades', late.grey > 20 && late.grey < early.grey - 20, `${early.grey} -> ${late.grey}`);
  await page.waitForTimeout(700);
  await page.locator('#scope-gain').selectOption('2');
  await page.waitForTimeout(300);
  const large = await strand(-1, 0.3, 0.4);
  check('a frozen trace stops fading and follows the gain', near(large.grey, late.grey, 3), `${late.grey} -> ${large.grey}`);
  await page.locator('#scope-line').click();
  await page.waitForTimeout(300);
  check('line has no trace', (await strand(-1, 0.3, 0.4)).grey === 0);
  await page.locator('#scope-dot').click();
  await page.waitForTimeout(300);
  check('and dot brings it back', near((await strand(-1, 0.3, 0.4)).grey, late.grey, 3));
  await page.locator('#freeze').click();
  await at(6.5);
  await page.waitForTimeout(500);
  check('after four seconds it is gone', (await strand(-1, 0.3, 0.4)).grey === 0);
  await page.locator('#file-play').click();
  await page.waitForTimeout(6200);
  const rest = await strand(1, 0.3, 0.4);
  check('nothing grey is left behind once drawing stops', rest.grey === 0 && rest.green === 0, JSON.stringify(rest));
});

/** How much is drawn. Runs alone, because rates mean little on a busy machine. */
const workload = () => section('workload', async (page) => {
    // Counts canvas calls: drawing thousands of dots one by one, or redrawing a still picture, overheats laptops.
    await page.evaluate(() => {
      window.calls = 0;
      window.pictures = 0;
      const proto = CanvasRenderingContext2D.prototype;
      for (const name of ['fillRect', 'fillText', 'stroke', 'fill', 'drawImage', 'clearRect', 'arc']) {
        const original = proto[name];
        proto[name] = function (...args) {
          window.calls++;
          if (name === 'clearRect' && this.canvas.closest?.('#wave')) window.pictures++;
          return original.apply(this, args);
        };
      }
    });
    const count = async (ms = 1000) => {
      const read = () => page.evaluate(() => [window.calls, window.pictures, performance.now()]);
      const before = await read();
      await page.waitForTimeout(ms);
      const after = await read();
      return { calls: after[0] - before[0], pictures: after[1] - before[1], perSecond: Math.round((after[1] - before[1]) / (after[2] - before[2]) * 1000) };
    };
    const idle = await count();
    check('nothing is drawn while nothing plays', idle.calls === 0, JSON.stringify(idle));
    await open(page, wav(20, beat(120)));
    await page.waitForTimeout(500);
    const busy = await count();
    check('playing needs few canvas calls per picture', busy.perSecond >= 25 && busy.calls / busy.pictures < 200, `${busy.perSecond} pictures per second, ${Math.round(busy.calls / busy.pictures)} calls each`);
    await page.locator('#scope-color').click();
    const colors = await count();
    check('three colours need no more canvas calls', colors.perSecond >= 25 && colors.calls / colors.pictures < 200, `${colors.perSecond} pictures per second, ${Math.round(colors.calls / colors.pictures)} calls each`);
    await page.locator('#scope-dot').click();
    check('pictures are capped at 144 per second', busy.perSecond <= 150, `${busy.perSecond} per second`);
    await page.locator('#freeze').click();
    await page.waitForTimeout(300);
    const frozen = await count();
    check('nothing is drawn while frozen', frozen.calls === 0, JSON.stringify(frozen));
    const counting = count(500);
    await page.locator('#spectrum canvas').hover();
    check('pointing at a frozen graph still answers', (await counting).calls > 0);
    await page.locator('#freeze').click();
    await page.locator('#file-play').click();
    await page.waitForTimeout(6500);
    const paused = await count();
    const audio = await page.evaluate(() => window.studio.engine.ctx.state);
    check('pausing lets everything come to rest', paused.calls === 0 && audio === 'suspended', `${JSON.stringify(paused)} ${audio}`);
    await page.locator('#file-play').click();
    await page.waitForTimeout(900);
    check('and playing wakes it up again', (await count(500)).perSecond >= 25 && Number(await text(page, 'momentary')) < 0);
  });

/** Real tab capture; the picker is answered by a launch flag. */
const tab = () => section('tab', async (page) => {
  await page.getByRole('tab', { name: 'share tab' }).click();
  const other = await page.context().newPage();
  await other.goto(`${url}/scripts/tone.html`);
  await other.evaluate(() => window.startTone());
  await page.bringToFront();
  await page.evaluate(() => {
    const { engine } = window.studio, a = (window.speakers = engine.ctx.createAnalyser());
    engine.volume.connect(a);
  });
  await page.locator('#share').click();
  await page.waitForFunction(() => document.querySelector('#share').textContent === 'stop sharing', null, { timeout: 8000 });
  await page.waitForTimeout(1500);
  const p = await spectrumPeak(page);
  check('real tab audio reaches the graphs', near(p.hz, 660, 12) && p.db > -40, JSON.stringify(p));
  check('real tab audio is measured', near(await text(page, 'momentary'), -24.5, 1.5), await text(page, 'momentary')); // 0.06 sine on both sides
  const speakers = await page.evaluate(() => {
    const d = new Float32Array(2048);
    window.speakers.getFloatTimeDomainData(d);
    return Math.max(...d.map(Math.abs));
  });
  check('real tab audio is not replayed on the speakers', speakers < 1e-4, String(speakers));
  await other.evaluate(() => window.startBeat());
  const bpm = await settle(page, 'share-lcd-bpm', 100, 1);
  check('shared tab tempo is 100', near(bpm, 100, 1), bpm);

  await page.getByRole('tab', { name: 'audio file' }).click();
  await open(page, wav(10, (t) => [sine(1000, 0.0708)(t), sine(1000, 0.0708)(t)]));
  const file = await settle(page, 'integrated', -23, 0.1, 4000);
  check('a playing file takes over from the tab cleanly', near(file, -23, 0.1), file);
  await page.locator('#file-play').click();
  await page.waitForTimeout(1200);
  const back = await spectrumPeak(page);
  check('pausing the file returns to the tab', near(back.hz, 660, 12), JSON.stringify(back));
  await page.getByRole('tab', { name: 'share tab' }).click();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  check('Space does not start the file while a tab is shared', await page.evaluate(() => window.studio.player.paused));
  await other.close();
  await page.waitForTimeout(500);
  check('closing the tab ends sharing', (await page.locator('#share').textContent()) === 'share a tab');
});

const fullscreen = () => section('fullscreen', async (page) => {
  const isFull = () => page.evaluate(() => document.fullscreenElement?.classList.contains('screen') ?? false);
  await open(page, wav(20, beat(120)));
  await page.locator('#wave .graph').click(); // one graph expanded: full screen must still show all
  await page.locator('#fullscreen').click();
  await page.waitForTimeout(600);
  const view = await page.evaluate(() => ({
    tiles: [...document.querySelectorAll('.tile')].filter((t) => t.offsetWidth > 200 && t.offsetHeight > 80).length,
    fills: document.querySelector('.screen').offsetWidth === innerWidth && document.querySelector('.screen').offsetHeight === innerHeight,
  }));
  check('full screen shows all five graphs', (await isFull()) && view.fills && view.tiles === 5, JSON.stringify(view));
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  check('Space pauses in full screen', (await isFull()) && (await page.evaluate(() => window.studio.player.paused)));
  await page.keyboard.press('Space');
  await page.waitForTimeout(200);
  check('Space plays in full screen', (await isFull()) && !(await page.evaluate(() => window.studio.player.paused)));
  await page.locator('#exit-fullscreen').click();
  await page.waitForTimeout(400);
  check('the exit button leaves full screen', !(await isFull()) && !(await page.locator('#exit-fullscreen').isVisible()));
});

/** Default autoplay policy: pressing play must be enough to start the audio. */
const firstPlay = async () => {
  strict = await kind.launch(isFirefox ? { firefoxUserPrefs: silent } : { ...channel, args: silent });
  await section('first play', async (page) => {
    await open(page, wav(5, sine(440, 0.3)));
    await page.waitForTimeout(1200);
    const state = await page.evaluate(() => window.studio.engine.ctx.state);
    check('the first click on play makes sound', state === 'running' && Number(await text(page, 'momentary')) < 0, `${state} ${await text(page, 'momentary')}`);
  }, strict);
};

try {
  if (built) {
    await Promise.all(measuring());
  } else {
    await Promise.all([...measuring(), ...screens(), firstPlay()]);
    // These run alone: Firefox refuses full screen when another page takes focus at that
    // moment, and a busy machine makes captured tab audio stutter.
    await fullscreen();
    await afterglow();
    await workload();
    if (!isFirefox) await tab();
  }
  if (shots) {
    await section('pictures', async (page) => {
      const noise = () => Math.random() * 2 - 1;
      let hum = 0;
      await open(page, wav(20, (t) => {
        const bar = beat(120)(t), chord = [220, 277.2, 329.6, 1760].reduce((s, f, i) => s + Math.sin(2 * Math.PI * f * t + i) * 0.06, 0);
        const sweep = 0.05 * Math.sin(2 * Math.PI * (400 * t + 350 * t * t));
        hum = hum * 0.6 + noise() * 0.01;
        return [bar + chord + hum + sweep, bar + chord * 0.7 + noise() * 0.02 - sweep];
      }));
      await page.waitForTimeout(7000);
      await page.locator('#spectrum canvas').hover({ position: { x: 420, y: 60 } });
      await page.screenshot({ path: `${shots}/${name}-main.png` });
      await page.setViewportSize({ width: 1920, height: 960 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${shots}/${name}-wide.png` });
      await page.setViewportSize({ width: 1366, height: 650 });
      await page.getByRole('tab', { name: 'share tab' }).click();
      await page.locator('#loudness .graph').click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${shots}/${name}-loudness.png` });
    });
  }
} finally {
  await browser.close();
  await strict?.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
