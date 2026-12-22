import { RANGES, type NumParam } from '../core/state';

const LOG = new Set<NumParam>(['cutoff', 'attack', 'decay', 'release']);
const time = (v: number) => (v < 1 ? `${Math.round(v * 1000)} ms` : `${v.toFixed(2)} s`);
const percent = (v: number) => `${Math.round(v * 100)}%`;
const FORMAT: Record<NumParam, (v: number) => string> = {
  detune: (v) => `${v.toFixed(0)} cents`, width: percent,
  cutoff: (v) => (v < 1000 ? `${Math.round(v)} Hz` : `${(v / 1000).toFixed(1)} kHz`), resonance: (v) => `${v.toFixed(1)} dB`,
  attack: time, decay: time, sustain: percent, release: time,
  delay: percent, reverb: percent, tempo: (v) => `${Math.round(v)} bpm`, synth: percent, volume: percent,
};

const toTurn = (k: NumParam, v: number) => {
  const [min, max] = RANGES[k];
  return LOG.has(k) ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
};
const fromTurn = (k: NumParam, t: number) => {
  const [min, max] = RANGES[k];
  return LOG.has(k) ? min * (max / min) ** t : min + t * (max - min);
};

export interface Knob { set(value: number): void }

export function createKnob(parent: HTMLElement, key: NumParam, tip: string, color: string, onChange: (v: number) => void): Knob {
  const [min, max, initial] = RANGES[key];
  const el = document.createElement('div');
  el.className = `knob ${color}`;
  el.dataset.tip = tip;
  el.tabIndex = 0;
  el.setAttribute('role', 'slider');
  el.setAttribute('aria-label', key);
  el.setAttribute('aria-valuemin', String(min));
  el.setAttribute('aria-valuemax', String(max));
  const ticks = Array.from({ length: 11 }, (_, i) => `<line y1="-29" y2="-26" transform="rotate(${-135 + i * 27})"/>`).join('');
  el.innerHTML = `<svg viewBox="-31 -31 62 62" aria-hidden="true"><g class="ticks">${ticks}</g>
    <circle class="shade" cx="2" cy="3" r="21"/><circle class="cap" r="21"/><line class="hand" y1="-17" y2="-8"/></svg><span></span>`;
  const hand = el.querySelector<SVGLineElement>('.hand')!;
  const label = el.querySelector('span')!;
  parent.append(el);

  let turn = 0;
  let active = false;
  const render = () => {
    const value = fromTurn(key, turn);
    hand.setAttribute('transform', `rotate(${-135 + turn * 270})`);
    label.textContent = active ? FORMAT[key](value) : key;
    el.setAttribute('aria-valuenow', String(+value.toFixed(3)));
    el.setAttribute('aria-valuetext', FORMAT[key](value));
  };
  const move = (t: number) => {
    turn = Math.min(1, Math.max(0, t));
    render();
    onChange(fromTurn(key, turn));
  };
  const show = (on: boolean) => { active = on; render(); };

  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
    show(true);
  });
  el.addEventListener('pointermove', (e) => {
    if (el.hasPointerCapture(e.pointerId)) move(turn - (e.movementY - e.movementX * 0.5) / (e.shiftKey ? 900 : 180));
  });
  el.addEventListener('pointerenter', () => show(true));
  el.addEventListener('pointerleave', () => show(false));
  el.addEventListener('focus', () => show(true));
  el.addEventListener('blur', () => show(false));
  el.addEventListener('dblclick', () => move(toTurn(key, initial)));
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    move(turn - Math.sign(e.deltaY) * 0.025);
  }, { passive: false });
  el.addEventListener('keydown', (e) => {
    const step = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02, PageUp: 0.1, PageDown: -0.1, Home: -1, End: 1 }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    move(turn + step);
  });
  return { set(v) { turn = toTurn(key, v); render(); } };
}
