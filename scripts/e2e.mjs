// Checks the real audio graph in a real browser. Usage: node scripts/e2e.mjs chromium|firefox [screenshot folder]
import { createServer } from 'vite';
import * as playwright from 'playwright';

const [name = 'chromium', shots] = process.argv.slice(2);
const server = await createServer({ server: { port: 0 }, cacheDir: `node_modules/.vite-e2e-${name}`, logLevel: 'error' });
await server.listen();
const url = `http://localhost:${server.httpServer.address().port}`;
const browser = await playwright[name].launch(name === 'chromium'
  ? { channel: 'chromium', ignoreDefaultArgs: ['--mute-audio'], args: // muting would also silence tab capture
      ['--autoplay-policy=no-user-gesture-required', '--auto-select-tab-capture-source-by-title=TONE-SOURCE'] }
  : { firefoxUserPrefs: { 'media.autoplay.default': 0 } });

let failed = 0;
let strict;
const check = (label, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${name}] ${label} ${detail}`);
};

function wav(channels, seconds, hz, level) {
  const rate = 44100, frames = rate * seconds, b = Buffer.alloc(44 + frames * channels * 2);
  b.write('RIFF', 0); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * 2, 28);
  b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * level * 32767), 44 + (i * channels + c) * 2);
  }
  return b;
}

/** A decaying 60 Hz kick on every beat with a click on the off-beat. */
function beatWav(bpm, seconds) {
  const b = wav(1, seconds, 60, 0), rate = 44100, beat = 60 / bpm;
  for (let i = 0; i < rate * seconds; i++) {
    const t = (i / rate) % beat, off = ((i / rate) + beat / 2) % beat;
    const v = 0.6 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * 60 * t) + 0.1 * Math.exp(-off * 120) * Math.sin(2 * Math.PI * 6000 * off);
    b.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return b;
}
const readBpm = async (page, id, want) => {
  await page.waitForFunction(([id, want]) => Math.abs(Number(document.querySelector(id).textContent) - want) <= 1, [id, want], { timeout: 14000 }).catch(() => {});
  return page.locator(id).textContent();
};

/** Peaks over `ms`: left, right, |left-right|, speakers, and the strongest frequency. */
const listen = (page, ms = 600) => page.evaluate(async (ms) => {
  const { engine } = window.studio;
  const out = (window.speakerTap ??= (() => { const a = engine.ctx.createAnalyser(); a.fftSize = 4096; engine.master.connect(a); return a; })());
  const l = new Float32Array(4096), r = new Float32Array(4096), o = new Float32Array(4096);
  const res = { left: 0, right: 0, diff: 0, speakers: 0, hz: 0 };
  const max = (k, v) => { res[k] = Math.max(res[k], Math.abs(v)); };
  const end = performance.now() + ms;
  while (performance.now() < end) {
    engine.readStereo(l, r); out.getFloatTimeDomainData(o);
    for (let i = 0; i < 4096; i++) { max('left', l[i]); max('right', r[i]); max('diff', l[i] - r[i]); max('speakers', o[i]); }
    await new Promise((f) => setTimeout(f, 30));
  }
  const bins = new Float32Array(engine.spectrum.frequencyBinCount);
  engine.spectrum.getFloatFrequencyData(bins);
  res.hz = (bins.indexOf(Math.max(...bins)) * engine.ctx.sampleRate) / engine.spectrum.fftSize;
  return res;
}, ms);
const fmt = (r) => Object.entries(r).map(([k, v]) => `${k}=${v.toFixed(3)}`).join(' ');
const set = (page, params) => page.evaluate((p) => { Object.assign(window.studio.state.params, p); window.studio.engine.apply(window.studio.state.params); }, params);
const quiet = (page) => page.waitForFunction(() => window.studio.engine.voices.length === 0, null, { timeout: 9000 });

/** Each section gets its own page and storage, so they can all run at the same time. */
async function section(title, run, from = browser) {
  const context = await from.newContext({ viewport: { width: 1366, height: 650 } });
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

try {
  const sections = [
    section('layout', async (page) => {
  for (const [width, height] of [[1366, 650], [1440, 900], [1920, 960]]) {
    await page.setViewportSize({ width, height });
    const fits = await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth);
    check(`fits ${width}x${height} without scrolling`, fits);
  }

    }),
    section('keys', async (page) => {
  await page.getByRole('button', { name: 'pure tone' }).click();
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(300);
  let r = await listen(page);
  check('key A sounds C3 (130.8 Hz)', r.left > 0.05 && Math.abs(r.hz - 130.8) < 7, fmt(r));
  await page.keyboard.up('KeyA');
  await quiet(page);
  check('voice ends after release', true);

  await set(page, { oscA: 'sawtooth', oscB: 'square', detune: 20, width: 0, delay: 0.5, reverb: 0.8, attack: 0.01, sustain: 0.8, release: 0.2 });
  await page.waitForTimeout(150);
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(400);
  r = await listen(page);
  check('width 0 is true mono with reverb on', r.left > 0.05 && r.diff < 1e-3, fmt(r));
  await set(page, { width: 1 });
  await page.waitForTimeout(150);
  r = await listen(page);
  check('width 1 is stereo', r.diff > 0.05, fmt(r));
  const loud = r.left;
  await set(page, { volume: 0 });
  await page.waitForTimeout(250);
  r = await listen(page);
  check('master volume silences speakers, not graphs', r.speakers < 1e-3 && r.left > loud * 0.6, fmt(r));
  await set(page, { volume: 0.7, delay: 0, reverb: 0 });
  await page.keyboard.up('KeyA');
  await quiet(page);

    }),
    section('file', async (page) => {
    let r;
  await page.getByRole('tab', { name: 'audio file' }).click();
  await page.setInputFiles('#file', { name: 'mono.wav', mimeType: 'audio/wav', buffer: wav(1, 12, 440, 0.5) });
  await page.locator('#file-play:enabled').click();
  await page.waitForTimeout(700);
  r = await listen(page);
  check('mono file reaches both channels equally', r.left > 0.2 && r.diff < 1e-3 && Math.abs(r.hz - 440) < 7, fmt(r));

  await set(page, { oscA: 'sawtooth', oscB: 'sawtooth', cutoff: 18000, resonance: 3, sustain: 1, width: 1, delay: 0.8, reverb: 1, synth: 1, volume: 1 });
  await page.setInputFiles('#file', { name: 'loud.wav', mimeType: 'audio/wav', buffer: wav(2, 12, 220, 0.95) });
  check('swapping files resets the play label', (await page.locator('#file-play').textContent()) === 'play');
  await page.locator('#file-play:enabled').click();
  const keys = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL'];
  for (const k of keys) await page.keyboard.down(k);
  const count = await page.evaluate(() => window.studio.engine.voices.length);
  check('nine keys keep eight voices', count === 8, `voices=${count}`);
  r = await listen(page, 1500);
  check('eight voices plus a loud file do not clip', Math.max(r.left, r.right) <= 1, fmt(r));
  for (const k of keys) await page.keyboard.up(k);
  await page.evaluate(() => window.studio.player.pause());
  await quiet(page);

    }),
    section('sequencer', async (page) => {
  await page.getByRole('button', { name: 'glass saw' }).click();
  await page.getByRole('tab', { name: 'sequencer' }).click();
  await page.keyboard.press('Space');
  const heads = new Set();
  for (let i = 0; i < 25; i++) { heads.add(await page.evaluate(() => window.studio.sequencer.playhead())); await page.waitForTimeout(50); }
  check('sequencer moves through steps', heads.size >= 6, [...heads].join(','));
  if (shots) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${shots}/${name}-steps.png` });
    await page.setViewportSize({ width: 1366, height: 650 });
    await page.getByRole('tab', { name: 'keys' }).click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${shots}/${name}-keys.png` });
    await page.getByRole('tab', { name: 'share tab' }).click();
    await page.locator('#vectorscope').click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${shots}/${name}-share.png` });
    await page.locator('#vectorscope').click();
  }
  await page.keyboard.press('Space');
  const cell = page.getByRole('button', { name: 'step 2 b4', exact: true });
  await page.getByRole('tab', { name: 'sequencer' }).click();
  await cell.click();
  await page.waitForTimeout(400);
  await page.reload();
  check('pattern survives a reload', (await cell.count(), await page.locator('[aria-label="step 2 b4"]').getAttribute('aria-pressed')) === 'true');

    }),
    section('tempo', async (page) => {
      await page.getByRole('tab', { name: 'audio file' }).click();
      await page.setInputFiles('#file', { name: 'beat.wav', mimeType: 'audio/wav', buffer: beatWav(128, 30) });
      await page.locator('#file-play:enabled').click();
      await page.waitForTimeout(300);
      check('tempo says it is listening at first', (await page.locator('#file-bpm').textContent()) === '--');
      await page.keyboard.press('Space'); // the 108 bpm sequencer plays along and must not count
      await page.locator('#file-volume').fill('0.1');
      const first = await readBpm(page, '#file-bpm', 128);
      check('file tempo is 128 while the synth plays at 108', first === '128', first);
      if (shots) await page.screenshot({ path: `${shots}/${name}-tempo.png` });
      await page.setInputFiles('#file', { name: 'slow.wav', mimeType: 'audio/wav', buffer: beatWav(90, 30) });
      await page.waitForTimeout(200);
      check('a new file clears the old tempo', (await page.locator('#file-bpm').textContent()) === '--');
      await page.locator('#file-play:enabled').click();
      const second = await readBpm(page, '#file-bpm', 90);
      check('the next file reads 90', second === '90', second);
    }),
    section('controls', async (page) => {
      const cutoff = () => page.evaluate(() => window.studio.state.params.cutoff);
      const drag = async (locator, dy) => {
        const b = await locator.boundingBox();
        await page.mouse.move(b.x + b.width / 2, b.y + 30);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + 30 + dy, { steps: 5 });
        await page.mouse.up();
      };
      const before = await cutoff();
      const knob = page.getByRole('slider', { name: 'cutoff' });
      await drag(knob, 60);
      const lower = await cutoff();
      await knob.dblclick();
      check('knob drags down and double-click resets', lower < before / 2 && Math.abs((await cutoff()) - before) < 1, `${before} -> ${lower}`);

      const key = await page.locator('[data-note="55"]').boundingBox();
      await page.mouse.move(key.x + key.width / 2, key.y + key.height - 15);
      await page.mouse.down();
      await page.waitForTimeout(400);
      const held = await page.evaluate(() => window.studio.engine.voices.map((v) => v.note));
      check('mouse plays the piano', held.join() === '55', held.join());

      const ink = () => page.evaluate(() => {
        const c = document.querySelector('#spectrum canvas');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 2] < 120 && d[i + 3] > 200) n++;
        return n;
      });
      await page.mouse.up();
      await page.locator('#freeze').click();
      await page.locator('#spectrum').click();
      await page.waitForTimeout(300);
      const first = await ink();
      await page.waitForTimeout(500);
      check('a frozen graph keeps its picture when expanded', first > 100 && first === (await ink()), `pixels=${first}`);

      await page.getByRole('tab', { name: 'audio file' }).click();
      await page.locator('#file-volume').click();
      await page.keyboard.press('Space');
      check('Space plays after using a slider', await page.evaluate(() => window.studio.sequencer.playing));
      await page.keyboard.press('Space');
      await page.locator('#file').focus();
      await page.setInputFiles('#file', { name: 'a.wav', mimeType: 'audio/wav', buffer: wav(1, 1, 440, 0.1) });
      await page.keyboard.press('Space');
      check('Space plays after choosing a file', await page.evaluate(() => window.studio.sequencer.playing));
    }),
  ];
  // Default autoplay policy: the very first gesture must already make sound.
  strict = await playwright[name].launch(name === 'chromium' ? { channel: 'chromium' } : {});
  const gestures = {
    'a note key': (page) => page.keyboard.down('KeyA'),
    'the play button': (page) => page.locator('#play').click(),
    Space: (page) => page.keyboard.press('Space'),
  };
  for (const [label, act] of Object.entries(gestures)) {
    sections.push(section('first gesture', async (page) => {
      await act(page);
      await page.waitForTimeout(500);
      const r = await listen(page);
      const audio = await page.evaluate(() => window.studio.engine.ctx.state);
      check(`first gesture on ${label} makes sound`, audio === 'running' && r.left > 0.05, `${audio} ${fmt(r)}`);
    }, strict));
  }
  await Promise.all(sections);
  // Alone: Firefox refuses full screen when another page takes focus at that moment.
  await section('fullscreen', async (page) => {
      const isFull = () => page.evaluate(() => document.fullscreenElement?.classList.contains('screen') ?? false);
      await page.locator('#wave').click(); // one graph expanded: full screen must still show all four
      await page.locator('#fullscreen').click({ timeout: 3000 });
      await page.waitForTimeout(500);
      const view = await page.evaluate(() => ({
        graphs: [...document.querySelectorAll('.graph')].filter((g) => g.offsetWidth > innerWidth * 0.45 && g.offsetHeight > innerHeight * 0.45).length,
        fills: document.querySelector('.screen').offsetWidth === innerWidth && document.querySelector('.screen').offsetHeight === innerHeight,
      }));
      check('full screen fills the display with all four graphs', (await isFull()) && view.fills && view.graphs === 4, JSON.stringify(view));
      await page.keyboard.press('Space');
      await page.waitForTimeout(700);
      check('Space still plays in full screen', (await isFull()) && (await page.evaluate(() => window.studio.sequencer.playing)));
      if (shots) await page.screenshot({ path: `${shots}/${name}-full.png` });
      await page.locator('#exit-fullscreen').click();
      await page.waitForTimeout(400);
      check('the exit button leaves full screen', !(await isFull()) && !(await page.locator('#exit-fullscreen').isVisible()));
    });
  // Real tab capture; the picker is answered by a launch flag that only Chromium has.
  // Runs last and alone: a busy machine makes captured audio stutter, which smears the measured pitch.
  if (name === 'chromium') await section('tab', async (page) => {
    let r;
  await page.getByRole('tab', { name: 'share tab' }).click();
    const other = await page.context().newPage();
    await other.goto(`${url}/scripts/tone.html`);
    await other.evaluate(() => window.startTone());
    await page.bringToFront();
    await page.locator('#share').click();
    await page.waitForFunction(() => document.querySelector('#share-status').textContent.includes('กำลังรับ') || !document.querySelector('#share').disabled, null, { timeout: 8000 });
    await page.waitForTimeout(900);
    r = await listen(page);
    console.log('     status:', await page.locator('#share-status').textContent());
    check('real tab audio reaches the graphs', r.left > 0.02 && Math.abs(r.hz - 660) < 10, fmt(r));
    check('real tab audio is not replayed on the speakers', r.speakers < 1e-3, fmt(r));
    await other.evaluate(() => window.startBeat());
    const bpm = await readBpm(page, '#share-bpm', 100);
    check('shared tab tempo is 100', Math.abs(bpm - 100) <= 1, bpm);
    await other.close();
    await page.waitForTimeout(500);
    check('closing the tab ends sharing', (await page.locator('#share').textContent()) === 'share a tab');
  });
} finally {
  await browser.close();
  await strict?.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
