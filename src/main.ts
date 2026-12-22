import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import './style.css';
import { Engine } from './audio/engine';
import { Sequencer } from './audio/sequencer';
import { TabShare, TabShareError } from './audio/tab-share';
import { TempoMeter, type TempoReading } from './audio/tempo-meter';
import { isBlack, KEY_CODES, noteForCode, noteName, octaveStart } from './core/notes';
import { STEPS } from './core/scheduler';
import { parseState, PRESETS, ROLL_HIGH, ROLL_LOW, WAVES, type NumParam, type Params, type Wave } from './core/state';
import { Displays } from './ui/displays';
import { createKnob, type Knob } from './ui/knob';

const $ = <T extends HTMLElement = HTMLButtonElement>(id: string) => document.getElementById(id) as T;
const STORE = 'kluen8';

function load() {
  try { return localStorage.getItem(STORE); } catch { return null; }
}
const state = parseState(load());
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* private mode: play on without saving */ }
  }, 250);
}

const engine = new Engine(state.params);
const sequencer = new Sequencer(engine, state);
const displays = new Displays(engine, () => state.params);
addEventListener('pointerdown', () => engine.resume(), true);
addEventListener('keydown', () => engine.resume(), true);

// ---------- knobs, waves, presets ----------
const TIPS: Record<NumParam, string> = {
  detune: 'ทำให้ oscillator สองตัวเพี้ยนจากกันเล็กน้อย เสียงจะหนาและแกว่ง',
  width: 'ความกว้างซ้าย-ขวาของ synth ที่ 0% เป็น mono และ vectorscope จะเป็นเส้นตรง',
  cutoff: 'ตัดเสียงแหลมที่สูงกว่าความถี่นี้ หมุนลงเสียงจะทึบขึ้น',
  resonance: 'เน้นเสียงตรงจุด cutoff ให้แหลมคมขึ้น',
  attack: 'เวลาที่เสียงค่อยๆ ดังขึ้นหลังกดคีย์',
  decay: 'เวลาที่เสียงลดจากจุดดังสุดลงมาถึงระดับ sustain',
  sustain: 'ระดับความดังขณะกดคีย์ค้างไว้',
  release: 'เวลาที่เสียงจางหายหลังปล่อยคีย์',
  delay: 'เสียงสะท้อนซ้ำตามจังหวะ tempo',
  reverb: 'เสียงก้องเหมือนอยู่ในห้องใหญ่',
  tempo: 'ความเร็วของ sequencer (จังหวะต่อนาที)',
  synth: 'ความดังของ synth เทียบกับไฟล์เพลง มีผลกับกราฟ',
  volume: 'ความดังที่ออกลำโพง ไม่มีผลกับกราฟ',
};
const COLORS: Partial<Record<NumParam, string>> = { cutoff: 'orange', attack: 'blue', decay: 'green', sustain: 'yellow' };
const GROUPS: [string, NumParam[]][] = [
  ['oscillators', ['detune', 'width']], ['filter', ['cutoff', 'resonance']],
  ['envelope', ['attack', 'decay', 'sustain', 'release']], ['effects', ['delay', 'reverb']], ['master', ['tempo', 'synth', 'volume']],
];
const WAVE_PATHS: Record<Wave, string> = {
  sine: 'M2 8C5 0 9 0 12 8s7 8 10 0', triangle: 'M2 8 7 3l10 10 5-5', sawtooth: 'M2 13 12 3v10L22 3', square: 'M2 13V3h10v10h10V3',
};

const knobs = {} as Record<NumParam, Knob>;
const waveButtons: { osc: 'oscA' | 'oscB'; wave: Wave; el: HTMLButtonElement }[] = [];
const presetButtons = new Map<string, HTMLButtonElement>();

function showParams() {
  for (const key of Object.keys(knobs) as NumParam[]) knobs[key].set(state.params[key]);
  for (const b of waveButtons) b.el.setAttribute('aria-pressed', String(state.params[b.osc] === b.wave));
  showPreset();
}
function showPreset() {
  for (const [name, el] of presetButtons) {
    const match = Object.entries(PRESETS[name]).every(([k, v]) => {
      const current = state.params[k as keyof Params];
      return typeof v === 'number' ? Math.abs(v - (current as number)) < 1e-6 : v === current;
    });
    el.setAttribute('aria-pressed', String(match));
  }
}
function changed() {
  engine.apply(state.params);
  showPreset();
  save();
}

for (const [name, keys] of GROUPS) {
  const group = document.createElement('div');
  group.className = 'group';
  group.innerHTML = `<h2>${name}</h2><div class="row"></div>`;
  const row = group.querySelector<HTMLElement>('.row')!;
  if (name === 'oscillators') {
    const waves = document.createElement('div');
    waves.className = 'waves';
    for (const osc of ['oscA', 'oscB'] as const) {
      const tag = document.createElement('span');
      tag.textContent = osc === 'oscA' ? '1' : '2';
      waves.append(tag);
      for (const wave of WAVES) {
        const el = document.createElement('button');
        el.className = 'key';
        el.setAttribute('aria-label', `oscillator ${tag.textContent} ${wave}`);
        el.dataset.tip = `oscillator ${tag.textContent} (${osc === 'oscA' ? 'ซ้าย' : 'ขวา'}): ${wave}`;
        el.innerHTML = `<svg viewBox="0 0 24 16" aria-hidden="true"><path d="${WAVE_PATHS[wave]}"/></svg>`;
        el.onclick = () => { state.params[osc] = wave; showParams(); changed(); };
        waves.append(el);
        waveButtons.push({ osc, wave, el });
      }
    }
    row.append(waves);
  }
  for (const key of keys) {
    knobs[key] = createKnob(row, key, TIPS[key], COLORS[key] ?? '', (v) => { state.params[key] = v; changed(); });
  }
  $('panel').append(group);
}
for (const [name, preset] of Object.entries(PRESETS)) {
  const el = document.createElement('button');
  el.className = 'key';
  el.innerHTML = `<i class="led"></i>${name}`;
  el.onclick = () => { Object.assign(state.params, preset); showParams(); changed(); };
  presetButtons.set(name, el);
  $('presets').append(el);
}
showParams();

// ---------- playing keys ----------
let octave = 3;
const holding = new Map<string | number, number>(); // key code or pointer id -> note
const pianoKeys = new Map<number, HTMLElement>();

function press(id: string | number, note: number) {
  if (holding.get(id) === note) return;
  lift(id);
  holding.set(id, note);
  engine.noteOn(note);
}
function lift(id: string | number) {
  const note = holding.get(id);
  if (note === undefined) return;
  holding.delete(id);
  if (![...holding.values()].includes(note)) engine.noteOff(note);
}
function liftAll() {
  holding.clear();
  engine.releaseKeys();
}
function buildPiano() {
  const piano = $('piano');
  piano.replaceChildren();
  pianoKeys.clear();
  const low = octaveStart(octave);
  let white = 0;
  for (let i = 0; i <= 24; i++) {
    const note = low + i;
    const el = document.createElement('div');
    const letter = KEY_CODES[i]?.replace('Key', '').replace('Semicolon', ';').toLowerCase() ?? '';
    el.className = isBlack(note) ? 'black' : 'white';
    el.style.setProperty('--at', String(isBlack(note) ? white : white++));
    el.dataset.note = String(note);
    el.innerHTML = `<small>${note % 12 === 0 ? noteName(note) : ''}</small><span>${letter}</span>`;
    piano.append(el);
    pianoKeys.set(note, el);
  }
}
function shiftOctave(by: number) {
  octave = Math.min(6, Math.max(1, octave + by));
  buildPiano();
}
const pointerNote = (e: PointerEvent) =>
  Number((document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-note]') as HTMLElement | null)?.dataset.note ?? NaN);
$('piano').addEventListener('pointerdown', (e) => {
  const note = pointerNote(e);
  if (e.button !== 0 || Number.isNaN(note)) return;
  $('piano').setPointerCapture(e.pointerId);
  press(e.pointerId, note);
});
$('piano').addEventListener('pointermove', (e) => {
  if (!holding.has(e.pointerId)) return;
  const note = pointerNote(e);
  if (!Number.isNaN(note)) press(e.pointerId, note);
});
for (const type of ['pointerup', 'pointercancel'] as const) $('piano').addEventListener(type, (e) => lift(e.pointerId));
$('oct-up').onclick = () => shiftOctave(1);
$('oct-down').onclick = () => shiftOctave(-1);
buildPiano();

addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'Space' && !(e.target as Element).closest('button, input[type=file]')) {
    e.preventDefault();
    return togglePlay();
  }
  if (e.code === 'KeyZ') return shiftOctave(-1);
  if (e.code === 'KeyX') return shiftOctave(1);
  const note = noteForCode(e.code, octave);
  if (note !== null) press(e.code, note);
});
addEventListener('keyup', (e) => lift(e.code));
addEventListener('blur', liftAll);
// After a mouse click, give Space back to play/stop instead of re-pressing the button.
addEventListener('click', (e) => { if (e.detail > 0) (e.target as Element).closest('button')?.blur(); });

// ---------- sequencer ----------
const cells = new Map<string, HTMLButtonElement>();
const cellId = (step: number, note: number) => `${step}:${note}`;

function setNote(step: number, note: number, on: boolean) {
  const notes = state.pattern[step];
  state.pattern[step] = on ? [...new Set([...notes, note])] : notes.filter((n) => n !== note);
  cells.get(cellId(step, note))!.setAttribute('aria-pressed', String(on));
  save();
}
const roll = $('roll');
let painting: boolean | null = null;
for (let note = ROLL_HIGH; note >= ROLL_LOW; note--) {
  const name = document.createElement('span');
  name.textContent = note % 12 === 0 ? noteName(note) : '';
  roll.append(name);
  for (let step = 0; step < STEPS; step++) {
    const el = document.createElement('button');
    el.className = `cell${isBlack(note) ? ' dim' : ''}${step % 4 === 0 ? ' beat' : ''}`;
    el.dataset.step = String(step);
    el.dataset.pitch = String(note);
    el.tabIndex = step === 0 && note === ROLL_HIGH ? 0 : -1;
    el.setAttribute('aria-label', `step ${step + 1} ${noteName(note)}`);
    el.setAttribute('aria-pressed', String(state.pattern[step].includes(note)));
    cells.set(cellId(step, note), el);
    roll.append(el);
  }
}
const cellOf = (e: Event) => (e.target as Element).closest<HTMLButtonElement>('.cell');
const paint = (el: HTMLElement, on: boolean) => setNote(Number(el.dataset.step), Number(el.dataset.pitch), on);
roll.addEventListener('pointerdown', (e) => {
  const el = cellOf(e);
  if (!el || e.button !== 0) return;
  el.releasePointerCapture(e.pointerId);
  painting = el.getAttribute('aria-pressed') !== 'true';
  paint(el, painting);
});
roll.addEventListener('pointerover', (e) => {
  const el = cellOf(e);
  if (el && painting !== null) paint(el, painting);
});
for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, () => { painting = null; });
roll.addEventListener('click', (e) => { // keyboard activation only; the pointer already painted
  const el = cellOf(e);
  if (el && e.detail === 0) paint(el, el.getAttribute('aria-pressed') !== 'true');
});
roll.addEventListener('keydown', (e) => {
  const el = cellOf(e);
  const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!el || !move) return;
  e.preventDefault();
  const next = cells.get(cellId(Number(el.dataset.step) + move[0], Number(el.dataset.pitch) + move[1]));
  if (!next) return;
  el.tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
});
$('clear').onclick = () => {
  state.pattern.forEach((notes, step) => notes.forEach((note) => setNote(step, note, false)));
};

function togglePlay() {
  engine.resume();
  if (sequencer.playing) sequencer.stop(); else sequencer.start();
  $('play').setAttribute('aria-label', sequencer.playing ? 'Stop sequencer' : 'Play sequencer');
  $('play').classList.toggle('on', sequencer.playing);
}
$('play').onclick = togglePlay;

// ---------- tempo readouts ----------
const TEMPO_NOTES = { off: 'bpm', listening: 'กำลังฟังจังหวะ', unclear: 'จังหวะไม่ชัด' };
function showTempo(id: 'file' | 'share') {
  const show = (reading: TempoReading) => {
    $(`${id}-bpm`).textContent = typeof reading === 'number' ? String(Math.round(reading)) : '--';
    $(`${id}-bpm-note`).textContent = typeof reading === 'number' ? 'bpm' : TEMPO_NOTES[reading];
  };
  show('off');
  return show;
}

// ---------- audio file ----------
const player = new Audio();
const fileSource = new MediaElementAudioSourceNode(engine.ctx, { mediaElement: player });
fileSource.connect(engine.fileInput);
const fileTempo = new TempoMeter(engine.ctx, fileSource, showTempo('file'));
const seek = $<HTMLInputElement>('seek');
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
let fileName = '';
let freshFile = true; // the tempo window must start over on the next play

$<HTMLInputElement>('file').onchange = (e) => {
  const input = e.target as HTMLInputElement;
  input.blur();
  const file = input.files?.[0];
  if (!file) return;
  if (player.src) URL.revokeObjectURL(player.src);
  fileName = file.name;
  fileTempo.stop();
  freshFile = true;
  $('file-play').disabled = seek.disabled = true;
  player.src = URL.createObjectURL(file);
};
player.onloadedmetadata = () => {
  seek.max = String(player.duration);
  $('file-play').disabled = seek.disabled = false;
};
player.onerror = () => {
  $('file-play').disabled = seek.disabled = true;
  $('file-status').textContent = `เปิด ${fileName} ไม่ได้ ลองใช้ไฟล์ MP3 หรือ WAV อื่น`;
};
player.ontimeupdate = player.ondurationchange = () => {
  if (!Number.isFinite(player.duration)) return;
  seek.value = String(player.currentTime);
  $('file-status').textContent = `${fileName}  ${clock(player.currentTime)} / ${clock(player.duration)}`;
};
player.onplay = player.onpause = player.onemptied = () => { $('file-play').textContent = player.paused ? 'play' : 'pause'; };
$('file-play').onclick = () => { if (player.paused) void player.play(); else player.pause(); };
player.addEventListener('playing', () => {
  if (freshFile) fileTempo.restart(); else fileTempo.resume();
  freshFile = false;
});
player.addEventListener('pause', () => fileTempo.pause());
seek.oninput = () => {
  player.currentTime = Number(seek.value);
  if (player.paused) freshFile = true; else fileTempo.restart();
};
$<HTMLInputElement>('file-volume').oninput = (e) => {
  engine.fileInput.gain.setTargetAtTime(Number((e.target as HTMLInputElement).value), engine.ctx.currentTime, 0.015);
};

// ---------- shared tab ----------
const SHARE_TEXT = {
  idle: 'ยังไม่ได้แชร์แท็บ',
  live: 'กำลังรับเสียงจากแท็บ',
  cancelled: 'ยังไม่ได้แชร์ กดปุ่มอีกครั้งแล้วเลือกแท็บ',
  'no-audio': 'แชร์สำเร็จแต่ไม่มีเสียงมาด้วย ลองใหม่บน Chrome หรือ Edge โดยเลือกแบบ “แท็บ” และเปิดแชร์เสียง',
  unsupported: 'เบราว์เซอร์นี้แชร์แท็บไม่ได้ ให้เปิดหน้านี้ด้วย Chrome หรือ Edge บนคอมพิวเตอร์',
};
let sharing = false;
function showShare(status: keyof typeof SHARE_TEXT) {
  sharing = status === 'live';
  $('share-status').textContent = SHARE_TEXT[status];
  $('share').textContent = sharing ? 'stop sharing' : 'share a tab';
}
const shareTempo = new TempoMeter(engine.ctx, engine.tabInput, showTempo('share'));
const tabShare = new TabShare(engine, () => { showShare('idle'); shareTempo.stop(); });
$('share').onclick = async () => {
  if (sharing) return tabShare.stop();
  $('share').disabled = true;
  try {
    await tabShare.start();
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

const graphs = [...document.querySelectorAll<HTMLButtonElement>('.graph')];
/** Shows one graph over the whole screen area, or all four when given null. */
function expand(graph: HTMLButtonElement | null) {
  for (const g of graphs) {
    g.classList.toggle('big', g === graph);
    g.hidden = graph !== null && g !== graph;
  }
}
for (const graph of graphs) graph.onclick = () => expand(graph.classList.contains('big') ? null : graph);

$('fullscreen').hidden = !document.fullscreenEnabled;
$('fullscreen').onclick = () => {
  expand(null);
  void document.querySelector('.screen')!.requestFullscreen();
};
$('exit-fullscreen').onclick = () => void document.exitFullscreen();
$('freeze').onclick = () => {
  displays.frozen = !displays.frozen;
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

// ---------- frame loop ----------
let shownStep = -1;
function frame() {
  requestAnimationFrame(frame);
  displays.draw();
  const now = engine.ctx.currentTime;
  const sounding = new Set(engine.voices
    .filter((v) => v.start <= now && (v.releasedAt === null || v.releasedAt > now)).map((v) => v.note));
  for (const [note, el] of pianoKeys) el.classList.toggle('down', sounding.has(note));
  const step = sequencer.playing ? sequencer.playhead() : -1;
  if (step !== shownStep) {
    for (const [on, s] of [[false, shownStep], [true, step]] as const) {
      roll.querySelectorAll(`[data-step="${s}"]`).forEach((c) => c.classList.toggle('now', on));
    }
    shownStep = step;
  }
}
frame();

if (import.meta.env.DEV) Object.assign(window, { studio: { engine, state, sequencer, player } }); // for scripts/e2e.mjs
