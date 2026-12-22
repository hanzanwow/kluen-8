import type { Engine } from '../audio/engine';
import { curveLayout, envelopeAt, envelopeDot, type Adsr } from '../core/envelope';
import { dbToY, freqToX, MIN_DB, xToFreq } from '../core/scale';
import { findTriggerOffset, stereoToXY } from '../core/scope';

const C = { orange: '#ff6a2b', blue: '#4b86ff', green: '#2fc795', yellow: '#ffc42e', white: '#eef1ec', grid: '#262b2b', text: '#8b9592' };
const FONT = '500 11px Barlow, sans-serif';
const TRAIL = 0.3;
const HISTORY = 6;
const WAVE_SECONDS = 0.02;

interface Surface { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; w: number; h: number }

function surface(id: string): Surface {
  const canvas = document.querySelector<HTMLCanvasElement>(`#${id} canvas`)!;
  const s: Surface = { canvas, g: canvas.getContext('2d')!, w: 0, h: 0 };
  new ResizeObserver(() => {
    const dpr = devicePixelRatio;
    s.w = canvas.clientWidth;
    s.h = canvas.clientHeight;
    canvas.width = Math.round(s.w * dpr);
    canvas.height = Math.round(s.h * dpr);
    s.g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }).observe(canvas);
  return s;
}

function line(g: CanvasRenderingContext2D, points: Iterable<readonly [number, number]>, color: string, width = 1.75) {
  g.beginPath();
  for (const [x, y] of points) g.lineTo(x, y);
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

export class Displays {
  frozen = false;
  private wave = surface('wave');
  private envelope = surface('envelope');
  private spectrum = surface('spectrum');
  private scope = surface('vectorscope');
  private left: Float32Array<ArrayBuffer>;
  private right: Float32Array<ArrayBuffer>;
  private mono: Float32Array<ArrayBuffer>;
  private bins: Float32Array<ArrayBuffer>;
  private peaks: Float32Array;
  private history: { time: number; db: number }[] = [];
  private trail: { time: number; points: Float32Array }[] = [];
  private last = 0;
  private dots: { x: number; level: number }[] = []; // x is 0-1 along the curve
  private peak = 0;
  private zoom = 1;

  constructor(private engine: Engine, private adsr: () => Adsr) {
    this.left = new Float32Array(engine.left.fftSize);
    this.right = new Float32Array(engine.right.fftSize);
    this.mono = new Float32Array(engine.left.fftSize);
    this.bins = new Float32Array(engine.spectrum.frequencyBinCount);
    this.peaks = new Float32Array(this.bins.length).fill(MIN_DB);
  }

  /** While frozen, the last capture keeps being redrawn so graphs can still be expanded or resized. */
  draw() {
    if (!this.frozen) this.capture();
    if (this.wave.w) this.drawWave();
    if (this.envelope.w) this.drawEnvelope();
    if (this.spectrum.w) this.drawSpectrum();
    if (this.scope.w) this.drawScope();
  }

  private capture() {
    const { engine, left, right, mono } = this;
    const now = performance.now() / 1000;
    const elapsed = Math.min(0.08, now - this.last);
    this.last = now;
    engine.readStereo(left, right);
    engine.spectrum.getFloatFrequencyData(this.bins);
    for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;
    // Quiet sound is magnified (and labelled). The slow fall keeps each note's decay visible.
    let peak = 0;
    for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    this.peak = Math.max(peak, this.peak * Math.exp(-elapsed / 3));
    this.zoom = Math.min(5, Math.max(1, 0.85 / Math.max(this.peak, 1e-4)));

    const { bins, peaks } = this;
    for (let i = 0; i < bins.length; i++) peaks[i] = Math.max(bins[i], peaks[i] - 18 * elapsed, MIN_DB);

    const audioNow = engine.ctx.currentTime;
    this.dots = engine.voices.filter((v) => v.start <= audioNow).map((v) => {
      const dot = envelopeDot(v.adsr, audioNow - v.start, v.releasedAt === null ? null : v.releasedAt - v.start);
      return { x: dot.x / curveLayout(v.adsr).total, level: dot.level };
    });

    let sum = 0;
    for (let i = left.length - 1024; i < left.length; i++) sum += left[i] ** 2 + right[i] ** 2;
    this.history.push({ time: now, db: 10 * Math.log10(sum / 2048 + 1e-9) });
    while (this.history[0].time < now - HISTORY) this.history.shift();

    const fresh = Math.min(left.length, Math.max(256, Math.ceil(elapsed * engine.ctx.sampleRate)));
    const points = new Float32Array(fresh * 2);
    for (let i = 0; i < fresh; i++) {
      const at = left.length - fresh + i;
      const p = stereoToXY(left[at], right[at]);
      points[i * 2] = p.x;
      points[i * 2 + 1] = p.y;
    }
    this.trail.push({ time: now, points });
    while (this.trail[0].time < now - TRAIL) this.trail.shift();
  }

  private drawWave() {
    const { g, w, h } = this.wave;
    const { mono } = this;
    const count = Math.round(WAVE_SECONDS * this.engine.ctx.sampleRate);
    const start = findTriggerOffset(mono, mono.length - count);
    g.clearRect(0, 0, w, h);
    g.fillStyle = C.grid;
    for (let i = 1; i < 8; i++) g.fillRect((w * i) / 8, 0, 1, h);
    g.fillRect(0, h / 2, w, 1);
    const points = Array.from({ length: count }, (_, i) =>
      [(i / (count - 1)) * w, h / 2 - mono[start + i] * this.zoom * h * 0.5] as const);
    g.lineJoin = 'round';
    line(g, points, C.white);
    this.drawZoom(this.wave);
  }

  private drawEnvelope() {
    const now = this.last;
    const { g, w, h } = this.envelope;
    const a = this.adsr();
    const split = h * 0.62;
    const top = 6;
    const { hold, total } = curveLayout(a);
    const x = (sec: number) => 4 + (sec / total) * (w - 8);
    const y = (level: number) => split - level * (split - top);
    g.clearRect(0, 0, w, h);
    g.fillStyle = C.grid;
    g.fillRect(0, split, w, 1);

    const releaseAt = a.attack + a.decay + hold;
    const stages: [number, number, string][] = [
      [0, a.attack, C.blue], [a.attack, a.attack + a.decay, C.green],
      [a.attack + a.decay, releaseAt, C.yellow], [releaseAt, total, C.white],
    ];
    for (const [from, to, color] of stages) {
      line(g, Array.from({ length: 41 }, (_, i) => {
        const t = from + ((to - from) * i) / 40;
        return [x(t), y(envelopeAt(a, t, releaseAt))] as const;
      }), color, 2);
    }
    for (const dot of this.dots) {
      g.beginPath();
      g.arc(x(dot.x * total), y(dot.level), 4, 0, 7);
      g.fillStyle = C.orange;
      g.fill();
    }

    const base = h - 2;
    const levelY = (db: number) => base - Math.min(1, Math.max(0, (db + 54) / 54)) * (base - split - 8);
    const points = this.history.map((p) => [w - ((now - p.time) / HISTORY) * w, levelY(p.db)] as const);
    line(g, points, C.orange, 1.5);
    g.lineTo(w, base);
    g.lineTo(points[0][0], base);
    g.fillStyle = 'rgba(255,106,43,.16)';
    g.fill();
  }

  private drawSpectrum() {
    const { g, w, h } = this.spectrum;
    const { bins, peaks } = this;
    const plot = h - 14;
    const binHz = this.engine.ctx.sampleRate / this.engine.spectrum.fftSize;
    g.clearRect(0, 0, w, h);
    g.font = FONT;
    g.textAlign = 'center';
    for (const [f, label] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']] as const) {
      const x = freqToX(f, w);
      g.fillStyle = C.grid;
      g.fillRect(x, 0, 1, plot);
      g.fillStyle = C.text;
      g.fillText(label, x, h - 2);
    }
    const columns = Math.max(2, Math.floor(w));
    const trace = (data: Float32Array) => Array.from({ length: columns }, (_, x) => {
      const from = xToFreq(x, w) / binHz, to = xToFreq(x + 1, w) / binHz;
      let db: number;
      if (to - from < 1) { // several pixels per bin: interpolate
        const i = Math.floor(from);
        const a = Math.max(MIN_DB, data[i]), b = Math.max(MIN_DB, data[i + 1]);
        db = a + (b - a) * (from - i);
      } else { // several bins per pixel: keep the loudest so no harmonic disappears
        db = MIN_DB;
        for (let i = Math.floor(from); i < Math.min(to, data.length); i++) db = Math.max(db, data[i]);
      }
      return [x, dbToY(db, plot)] as const;
    });
    line(g, trace(peaks), 'rgba(238,241,236,.38)', 1);
    line(g, trace(bins), C.orange, 1.5);
    g.lineTo(w, plot);
    g.lineTo(0, plot);
    g.fillStyle = 'rgba(255,106,43,.2)';
    g.fill();
  }

  private drawScope() {
    const now = this.last;
    const { g, w, h } = this.scope;

    const size = Math.min(w, h) * 0.5;
    const cx = w / 2, cy = h / 2;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = C.grid;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(cx - size, cy); g.lineTo(cx, cy - size); g.lineTo(cx + size, cy); g.lineTo(cx, cy + size); g.closePath();
    g.moveTo(cx, cy - size); g.lineTo(cx, cy + size);
    g.moveTo(cx - size, cy); g.lineTo(cx + size, cy);
    g.stroke();
    g.font = FONT;
    g.fillStyle = C.text;
    g.textAlign = 'center';
    g.fillText('L', cx - size * 0.62, cy - size * 0.62);
    g.fillText('R', cx + size * 0.62, cy - size * 0.62);
    g.strokeStyle = C.green;
    g.lineWidth = 1.25;
    g.lineJoin = 'round';
    const scale = size * this.zoom * Math.SQRT1_2;
    for (const part of this.trail) {
      g.globalAlpha = 0.9 * (1 - (now - part.time) / TRAIL) ** 2 + 0.02;
      g.beginPath();
      for (let i = 0; i < part.points.length; i += 2) g.lineTo(cx + part.points[i] * scale, cy - part.points[i + 1] * scale);
      g.stroke();
    }
    g.globalAlpha = 1;
    this.drawZoom(this.scope);
  }

  private drawZoom({ g, w }: Surface) {
    g.font = FONT;
    g.fillStyle = C.text;
    g.textAlign = 'right';
    g.fillText(`zoom ${this.zoom.toFixed(1)}x`, w - 2, 10);
  }
}
