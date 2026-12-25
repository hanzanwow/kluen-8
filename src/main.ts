import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import './style.css';
import { Engine } from './audio/engine';
import { measureSong } from './audio/song-tempo';
import { TabShare, TabShareError } from './audio/tab-share';
import { TempoMeter } from './audio/tempo-meter';
import { Displays } from './ui/displays';
import { createTempoDisplay } from './ui/tempo-display';

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;

const engine = new Engine();
const displays = new Displays(engine);

// ---------- which source is measured ----------
let sharing = false;
let measured: 'file' | 'tab' | null = null;

function restartMeasuring() {
  engine.resetLoudness();
  displays.restartAverage();
}

/** A playing file wins over a shared tab. Loudness and the average spectrum start over when the source changes. */
function chooseSource() {
  const next = !player.paused ? 'file' : sharing ? 'tab' : null;
  engine.setRunning(next !== null);
  displays.refresh();
  if (next === null) return; // paused: keep the numbers on display
  if (next !== measured) {
    if (measured !== null) restartMeasuring();
    measured = next;
    engine.measure(next);
  }
}

// ---------- audio file ----------
const player = new Audio();
new MediaElementAudioSourceNode(engine.ctx, { mediaElement: player }).connect(engine.fileInput);
const showFileTempo = createTempoDisplay('file-lcd');
/** Only for files that are too long to read ahead, or that only the player can decode. */
const liveTempo = new TempoMeter(engine.ctx, engine.fileInput, showFileTempo);
const LONGEST_READ = 15 * 60; // seconds; a decoded hour would fill about 700 MB
const seek = $<HTMLInputElement>('seek');
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let chosen: File | null = null;
let live = false; // measuring tempo while playing
let freshTempo = true; // the next play starts a new tempo window
let freshFile = true; // the next play starts a new loudness measurement

async function readTempo(file: File) {
  const current = player.src; // choosing another file meanwhile makes this answer stale
  showFileTempo('reading');
  let bpm: number | null = null;
  let useLive = player.duration > LONGEST_READ;
  if (!useLive) {
    try { bpm = await measureSong(file); } catch { useLive = true; }
  }
  if (player.src !== current) return;
  live = useLive;
  if (!live) return showFileTempo(bpm ?? 'unclear');
  freshTempo = false;
  liveTempo.restart();
  if (player.paused) liveTempo.pause();
}

$<HTMLInputElement>('file').onchange = (e) => {
  const input = e.target as HTMLInputElement;
  input.blur();
  const file = input.files?.[0];
  if (!file) return;
  if (player.src) URL.revokeObjectURL(player.src);
  live = false;
  liveTempo.stop();
  freshTempo = freshFile = true;
  $('file-play').disabled = seek.disabled = true;
  player.src = URL.createObjectURL(file);
  chosen = file;
};
player.onloadedmetadata = () => {
  void readTempo(chosen!);
  seek.max = String(player.duration);
  $('file-play').disabled = seek.disabled = false;
};
player.onerror = () => {
  $('file-play').disabled = seek.disabled = true;
  $('file-status').textContent = `เปิด ${chosen!.name} ไม่ได้ ลองใช้ไฟล์ MP3 หรือ WAV อื่น`;
};
player.ontimeupdate = player.ondurationchange = () => {
  if (!Number.isFinite(player.duration)) return;
  seek.value = String(player.currentTime);
  $('file-status').textContent = `${chosen!.name}  ${clock(player.currentTime)} / ${clock(player.duration)}`;
};
player.onplay = player.onpause = player.onemptied = () => {
  $('file-play').classList.toggle('on', !player.paused);
  $('file-play').setAttribute('aria-label', player.paused ? 'Play' : 'Pause');
  if (player.paused) liveTempo.pause();
  chooseSource();
};
player.onplaying = () => {
  if (freshFile) restartMeasuring();
  freshFile = false;
  if (!live) return;
  if (freshTempo) liveTempo.restart(); else liveTempo.resume();
  freshTempo = false;
};
player.onended = () => { freshFile = freshTempo = true; };
seek.oninput = () => {
  player.currentTime = Number(seek.value);
  if (!live) return;
  if (player.paused) freshTempo = true; else liveTempo.restart();
};
function togglePlay() {
  if ($('file-play').disabled) return;
  if (!player.paused) return player.pause();
  void engine.ctx.resume();
  void player.play();
}
$('file-play').onclick = togglePlay;
$<HTMLInputElement>('file-volume').oninput = (e) => {
  engine.volume.gain.setTargetAtTime(Number((e.target as HTMLInputElement).value), engine.ctx.currentTime, 0.015);
};

// ---------- shared tab ----------
const SHARE_TEXT = {
  idle: 'ยังไม่ได้แชร์แท็บ ใช้ได้บน Chrome และ Edge',
  live: 'กำลังรับเสียงจากแท็บ',
  cancelled: 'ยังไม่ได้แชร์ กดปุ่มอีกครั้งแล้วเลือกแท็บ',
  'no-audio': 'แชร์สำเร็จแต่ไม่มีเสียงมาด้วย ลองใหม่บน Chrome หรือ Edge โดยเลือกแบบ “แท็บ” และเปิดแชร์เสียง',
  unsupported: 'เบราว์เซอร์นี้แชร์แท็บไม่ได้ ให้เปิดหน้านี้ด้วย Chrome หรือ Edge บนคอมพิวเตอร์',
};
function showShare(status: keyof typeof SHARE_TEXT) {
  sharing = status === 'live';
  $('share-status').textContent = SHARE_TEXT[status];
  $('share').textContent = sharing ? 'stop sharing' : 'share a tab';
  chooseSource();
}
const shareTempo = new TempoMeter(engine.ctx, engine.tabInput, createTempoDisplay('share-lcd'));
const tabShare = new TabShare(engine, () => { showShare('idle'); shareTempo.stop(); });
$('share').onclick = async () => {
  if (sharing) return tabShare.stop();
  $('share').disabled = true;
  void engine.ctx.resume();
  try {
    await tabShare.start();
    player.pause();
    restartMeasuring();
    showShare('live');
    shareTempo.restart();
  } catch (e) {
    if (!(e instanceof TabShareError)) throw e;
    showShare(e.reason);
  } finally {
    $('share').disabled = false;
  }
};
showShare('idle');

// ---------- keyboard ----------
addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || e.repeat || (e.target as Element).closest('button, select, input[type=file]')) return;
  e.preventDefault();
  // The play button is out of sight in the share tab view: Space may stop the file there, never start it.
  if ($('view-file').hidden && player.paused) return;
  togglePlay();
});
// After a mouse click, give Space back to play/pause instead of re-pressing the button.
addEventListener('click', (e) => { if (e.detail > 0) (e.target as Element).closest('button')?.blur(); });

// ---------- tabs, screen, tooltip ----------
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')];
function openTab(tab: HTMLButtonElement) {
  for (const t of tabs) {
    t.setAttribute('aria-selected', String(t === tab));
    t.tabIndex = t === tab ? 0 : -1;
    $(t.getAttribute('aria-controls')!).hidden = t !== tab;
  }
}
tabs.forEach((tab, i) => {
  tab.onclick = () => openTab(tab);
  tab.onkeydown = (e) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = tabs[(i + by + tabs.length) % tabs.length];
    openTab(next);
    next.focus();
  };
});
openTab(tabs[0]);

const tiles = [...document.querySelectorAll<HTMLElement>('.tile')];
/** Shows one graph over the whole screen area, or all of them when given null. */
function expand(tile: HTMLElement | null) {
  for (const t of tiles) {
    t.classList.toggle('big', t === tile);
    t.hidden = tile !== null && t !== tile;
  }
}
for (const tile of tiles) {
  tile.querySelector<HTMLButtonElement>('.graph')!.onclick = () => expand(tile.classList.contains('big') ? null : tile);
}
for (const style of ['dot', 'line', 'color'] as const) {
  $(`scope-${style}`).onclick = () => {
    displays.scopeStyle = style;
    displays.refresh();
    for (const s of ['dot', 'line', 'color']) $(`scope-${s}`).setAttribute('aria-pressed', String(s === style));
  };
}
$<HTMLSelectElement>('scope-gain').onchange = (e) => {
  const select = e.target as HTMLSelectElement;
  displays.scopeGain = Number(select.value);
  displays.refresh();
  select.blur();
};
$('reset').onclick = restartMeasuring;
$<HTMLSelectElement>('fft').onchange = (e) => {
  const select = e.target as HTMLSelectElement;
  engine.setFftSize(Number(select.value));
  select.blur();
};

$('fullscreen').hidden = !document.fullscreenEnabled;
$('fullscreen').onclick = () => {
  expand(null);
  void document.querySelector('.screen')!.requestFullscreen();
};
$('exit-fullscreen').onclick = () => void document.exitFullscreen();
$('freeze').onclick = () => {
  displays.frozen = !displays.frozen;
  displays.refresh();
  $('freeze').setAttribute('aria-pressed', String(displays.frozen));
};

const tip = $('tip');
let tipTimer: ReturnType<typeof setTimeout> | undefined;
function hideTip() { clearTimeout(tipTimer); tip.hidden = true; }
function showTip(el: HTMLElement) {
  hideTip();
  tipTimer = setTimeout(() => {
    tip.textContent = el.dataset.tip!;
    tip.hidden = false;
    const at = el.getBoundingClientRect();
    const left = Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, at.left + at.width / 2 - tip.offsetWidth / 2));
    const above = at.top - tip.offsetHeight - 8;
    tip.style.left = `${left}px`;
    tip.style.top = `${above > 8 ? above : Math.min(at.bottom + 8, innerHeight - tip.offsetHeight - 8)}px`;
  }, 450);
}
for (const el of document.querySelectorAll<HTMLElement>('[data-tip]')) {
  el.addEventListener('pointerenter', () => showTip(el));
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) showTip(el); });
  for (const type of ['pointerleave', 'pointerdown', 'blur']) el.addEventListener(type, hideTip);
}

if (import.meta.env.DEV) Object.assign(window, { studio: { engine, player, displays } }); // for scripts/e2e.mjs
