import { SAMPLES, type Engine, type Readings } from '../audio/engine';
import { averageLevel, RunningAverage } from '../core/average';
import { BandSplitter, LEAD } from '../core/bands';
import { ANALYSER_OFFSET, dbToY, freqToX, logColumns, MIN_DB, xToFreq } from '../core/scale';
import { afterglow, between, findTriggerOffset, stereoToXY } from '../core/scope';

const C = {
  orange: '#ff6a2b', blue: '#4b86ff', green: '#2fc795', yellow: '#ffc42e', red: '#ff4438',
  white: '#eef1ec', grid: '#262b2b', text: '#8b9592', black: '#0b0e0e',
};
const FONT = '500 11px Barlow, sans-serif';
const FRAME = 1000 / 144; // ms between pictures at most; 1000 / 30 saves a lot of power
const SETTLE = 5500; // ms for bars and peaks to fall to zero once the sound stops
const DOT_SECONDS = 0.1; // dots collect this much sound; more buries the strands under each other
const GLOW_SECONDS = 4; // grey trace behind the dots; must be shorter than SETTLE, or it stays when drawing stops
const GLOW_ALPHA = 0.4;
const DOT_STEPS = 8; // dots per sample, along a smooth curve: slow sound draws strands, jumps stay dotted
const BAND_STEPS = [2, 6, 4]; // the same for low, middle and high: bass is slow, and treble jumps too far to join up
const LINE_SECONDS = 0.02; // the line is only the newest sound: one cycle of a 50 Hz bass
const DOTS_SIDE = 960; // most cells per side of the dot picture; the work grows with its square
const WAVE_SECONDS = 0.02;
const FREQ_LABELS = [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k']] as const;
const FALL_COLUMNS = 1536; // more would drop thin tones when small graphs shrink the picture
const FALL_ROWS = 720;
const FALL_SECONDS = 12;

type Mark = (cells: Float32Array, points: Float32Array, keep: 0 | 1, value: number) => void;
interface Surface { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; w: number; h: number }

function surface(id: string, onResize: () => void): Surface {
  const canvas = document.querySelector<HTMLCanvasElement>(`#${id} canvas`)!;
  const s: Surface = { canvas, g: canvas.getContext('2d')!, w: 0, h: 0 };
  new ResizeObserver(() => {
    const dpr = devicePixelRatio;
    s.w = canvas.clientWidth;
    s.h = canvas.clientHeight;
    canvas.width = Math.round(s.w * dpr);
    canvas.height = Math.round(s.h * dpr);
    s.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize();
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

/** Vectorscope points along a smooth curve. Each sample completes the curve between the two before it, so pieces join without a gap. */
function curve(left: Float32Array, right: Float32Array, from: number, steps: number) {
  const points = new Float32Array((left.length - from) * steps * 2);
  for (let i = from, at = 0; i < left.length; i++) {
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      const p = stereoToXY(
        between(left[i - 3], left[i - 2], left[i - 1], left[i], t),
        between(right[i - 3], right[i - 2], right[i - 1], right[i], t),
      );
      points[at++] = p.x;
      points[at++] = p.y;
    }
  }
  return points;
}

/** 256 colours from quiet to loud, always getting brighter. */
const HEAT = (() => {
  const stops = [[11, 14, 14], [24, 38, 98], [112, 42, 118], [255, 92, 26], [255, 196, 46], [255, 250, 226]];
  return Array.from({ length: 256 }, (_, i) => {
    const t = (i / 255) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(t));
    return stops[k].map((v, c) => Math.round(v + (stops[k + 1][c] - v) * (t - k)));
  });
})();

export class Displays {
  frozen = false;
  scopeStyle: 'dot' | 'line' | 'color' = 'dot';
  scopeGain = 1;
  private refreshSoon = () => this.refresh();
  private spectrum = surface('spectrum', this.refreshSoon);
  private fall = surface('spectrogram', this.refreshSoon);
  private wave = surface('wave', this.refreshSoon);
  private loudness = surface('loudness', this.refreshSoon);
  private scope = surface('vectorscope', this.refreshSoon);
  private scheduled = false;
  private due = 0;
  private settledAt = 0;

  private left = new Float32Array(SAMPLES);
  private right = new Float32Array(SAMPLES);
  private mono = new Float32Array(SAMPLES);
  private bins = new Float32Array(0);
  private power = new Float32Array(0); // newest FFT, both channels averaged
  private smooth = new Float32Array(0);
  private peaks = new Float32Array(0);
  private average = new RunningAverage();
  private averageShown = false;
  private trail: { time: number; points: Float32Array }[] = []; // vectorscope dots, oldest first, long enough to redraw the grey trace
  private bands: { time: number; lefts: Float32Array[]; rights: Float32Array[]; points?: Float32Array[] }[] = []; // the same sound as low, middle, high
  private splitters: BandSplitter[];
  private last = 0;
  private peak = 0;
  private zoom = 1;
  private levels = [0, 0]; // sample peak per channel, falling slowly
  private readings: Readings;
  private needle = 0;

  // The waterfall lives in its own canvas, so resizing or expanding the graph never erases it.
  private rows = new OffscreenCanvas(FALL_COLUMNS, FALL_ROWS);
  private rowsG = this.rows.getContext('2d')!;
  private rowImage = new ImageData(FALL_COLUMNS, 1);
  private rowDb = new Float32Array(FALL_COLUMNS);
  private newest = 0; // ring buffer: rows run downwards from here
  private rowDebt = 0;

  private dots = new OffscreenCanvas(1, 1);
  private dotsG = this.dots.getContext('2d', { willReadFrequently: true })!; // filled by the CPU
  private dotImage = new ImageData(1, 1);
  private density = [new Float32Array(1)]; // dots on each cell, older ones counting less; one layer per band, dot uses the first
  private shades = new Uint32Array(1024); // colour for each density, in steps of 1/32
  private glow = Float32Array.from({ length: 1024 }, (_, step) => 1 - Math.exp(-step / 32)); // brightness for each density in a band
  private seen = new Float32Array(1); // when the sound last passed each cell, for the grey trace
  private seenScale = 0; // the scale `seen` was filled at; 0 = fill it again
  private greys = Uint32Array.from({ length: 256 }, (_, i) =>
    ((Math.round(255 * GLOW_ALPHA * afterglow(i / 255, 1)) << 24) | 0x92958b) >>> 0); // C.text as ABGR, by age

  private hover: number | null = null; // 0-1 across the shared frequency axis
  private numbers = Object.fromEntries(['integrated', 'momentary', 'shortTerm', 'truePeak', 'correlation']
    .map((id) => [id, document.getElementById(id)!])) as Record<keyof Readings, HTMLElement>;

  constructor(private engine: Engine) {
    this.readings = engine.readings;
    this.splitters = [0, 1].map(() => new BandSplitter(engine.ctx.sampleRate));
    this.rowsG.fillStyle = C.black;
    this.rowsG.fillRect(0, 0, FALL_COLUMNS, FALL_ROWS);
    for (const { canvas } of [this.spectrum, this.fall]) {
      canvas.addEventListener('pointermove', (e) => { this.hover = Math.min(1, Math.max(0, e.offsetX / canvas.clientWidth)); this.refresh(); });
      canvas.addEventListener('pointerleave', () => { this.hover = null; this.refresh(); });
    }
  }

  /** Asks for a new picture. Drawing then keeps itself going for as long as something moves. */
  refresh() {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(this.frame);
  }

  /** A frozen graph keeps the old average until it is released. */
  restartAverage() {
    this.average.restart();
    this.refresh();
  }

  private frame = (time: number) => {
    this.scheduled = false;
    if (this.engine.running) this.settledAt = time + SETTLE;
    const moving = !this.frozen && time < this.settledAt;
    if (!this.frozen) this.readings = this.engine.readings; // also at rest, or a reset would not show
    if (moving) this.capture();
    this.draw();
    if (!moving) return;
    this.scheduled = true;
    this.due = Math.max(this.due + FRAME, time);
    setTimeout(() => requestAnimationFrame(this.frame), Math.max(0, this.due - performance.now() - 4));
  };

  /** Uses the last capture, so frozen or paused graphs can still be expanded, resized and inspected. */
  private draw() {
    if (this.spectrum.w) this.drawSpectrum();
    if (this.fall.w) this.drawSpectrogram();
    if (this.wave.w) this.drawWave();
    if (this.loudness.w) this.drawLoudness();
    if (this.scope.w) this.drawScope();
    this.showNumbers();
  }

  private capture() {
    const { engine, left, right, mono } = this;
    const now = performance.now() / 1000;
    const elapsed = Math.min(0.1, now - this.last);
    this.last = now;
    const fresh = engine.readStereo(left, right);
    for (let i = 0; i < mono.length; i++) mono[i] = (left[i] + right[i]) / 2;

    // Only samples that arrived since the last frame count towards the falling level bars.
    [left, right].forEach((side, ch) => {
      let top = 0;
      for (let i = side.length - fresh; i < side.length; i++) top = Math.max(top, Math.abs(side[i]));
      this.levels[ch] = Math.max(top, this.levels[ch] * 10 ** (-elapsed)); // 20 dB per second
    });

    // A quiet waveform is magnified (and labelled). The slow fall keeps dynamics visible.
    let peak = 0;
    for (let i = 0; i < left.length; i++) peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    this.peak = Math.max(peak, this.peak * Math.exp(-elapsed / 3));
    this.zoom = Math.min(5, Math.max(1, 0.85 / Math.max(this.peak, 1e-4)));

    this.captureSpectrum(elapsed);
    if (engine.running) this.addRows(elapsed);

    this.trail.push({ time: now, points: curve(left, right, Math.max(LEAD, left.length - fresh), DOT_STEPS) });
    while (this.trail[0].time < now - GLOW_SECONDS) this.trail.shift();

    // Split even when not on show: the filters need the sound before, and a frozen picture can still change to colour.
    const [lefts, rights] = [left, right].map((side, ch) => this.splitters[ch].split(side.subarray(side.length - fresh)));
    this.bands.push({ time: now, lefts, rights });
    while (this.bands[0].time < now - DOT_SECONDS) this.bands.shift();

    this.needle += ((this.readings.correlation ?? 0) - this.needle) * Math.min(1, elapsed * 12);
  }

  private captureSpectrum(elapsed: number) {
    const { spectrumLeft, spectrumRight } = this.engine;
    const count = spectrumLeft.frequencyBinCount;
    if (this.bins.length !== count) {
      this.bins = new Float32Array(count);
      this.power = new Float32Array(count);
      this.smooth = new Float32Array(count);
      this.peaks = new Float32Array(count);
    }
    // Averaging power, not samples: sound that is opposite on each side must not vanish.
    const { bins, power, smooth, peaks } = this;
    const scale = 10 ** (ANALYSER_OFFSET / 10) / 2;
    power.fill(0);
    for (const node of [spectrumLeft, spectrumRight]) {
      node.getFloatFrequencyData(bins as Float32Array<ArrayBuffer>);
      for (let i = 0; i < count; i++) power[i] += scale * 10 ** (bins[i] / 10);
    }
    const blend = 1 - Math.exp(-elapsed / 0.06);
    const fall = 10 ** (-1.8 * elapsed); // 18 dB per second
    for (let i = 0; i < count; i++) {
      smooth[i] += (power[i] - smooth[i]) * blend;
      peaks[i] = Math.max(smooth[i], peaks[i] * fall);
    }
    if (this.engine.running) this.average.add(power, elapsed); // a pause must not pull it down
  }

  private binHz(power: Float32Array) { return this.engine.ctx.sampleRate / 2 / power.length; }

  private addRows(elapsed: number) {
    this.rowDebt += (elapsed * FALL_ROWS) / FALL_SECONDS;
    const count = Math.floor(this.rowDebt);
    if (!count) return;
    this.rowDebt -= count;
    logColumns(this.power, this.binHz(this.power), this.rowDb);
    const { data } = this.rowImage;
    for (let x = 0; x < FALL_COLUMNS; x++) {
      const heat = HEAT[Math.round(Math.min(1, Math.max(0, (this.rowDb[x] + 85) / 75)) * 255)];
      data[x * 4] = heat[0];
      data[x * 4 + 1] = heat[1];
      data[x * 4 + 2] = heat[2];
      data[x * 4 + 3] = 255;
    }
    for (let i = 0; i < count; i++) {
      this.newest = (this.newest - 1 + FALL_ROWS) % FALL_ROWS;
      this.rowsG.putImageData(this.rowImage, 0, this.newest);
    }
  }

  private drawSpectrum() {
    const { g, w, h } = this.spectrum;
    const plot = h - 14;
    g.clearRect(0, 0, w, h);
    g.font = FONT;
    g.textAlign = 'left';
    for (const db of [-20, -40, -60, -80]) {
      const y = dbToY(db, plot);
      g.fillStyle = C.grid;
      g.fillRect(0, y, w, 1);
      g.fillStyle = C.text;
      g.fillText(String(db), 2, y - 3);
    }
    g.textAlign = 'center';
    for (const [f, label] of FREQ_LABELS) {
      const x = freqToX(f, w);
      g.fillStyle = C.grid;
      g.fillRect(x, 0, 1, plot);
      g.fillStyle = C.text;
      g.fillText(label, x, h - 2);
    }
    const columns = new Float32Array(Math.max(2, Math.floor(w)));
    const averages = new Float32Array(columns.length);
    const trace = (data: Float32Array, out = columns) =>
      Array.from(logColumns(data, this.binHz(data), out), (db, x) => [x, dbToY(db, plot)] as const);
    line(g, trace(this.peaks), 'rgba(238,241,236,.38)', 1);
    const live = trace(this.smooth);
    g.beginPath();
    for (const [x, y] of live) g.lineTo(x, y);
    g.lineTo(w, plot);
    g.lineTo(0, plot);
    g.fillStyle = 'rgba(255,106,43,.2)';
    g.fill();
    const { power } = this.average;
    if (!this.frozen) this.averageShown = this.average.started; // a frozen picture stays as it was
    if (this.averageShown) { // behind the live line, which a steady sound would otherwise hide
      line(g, trace(power, averages), C.blue, 1.75);
      const level = averageLevel(power, this.binHz(power)), y = dbToY(level, plot);
      g.fillStyle = 'rgba(75,134,255,.55)';
      g.fillRect(0, y, w, 1);
      g.font = FONT;
      g.textAlign = 'right';
      g.fillStyle = '#9dbcff';
      g.fillText(`avg ${level.toFixed(1)} dB`, w - 3, y < 14 ? y + 12 : y - 4);
    }
    line(g, live, C.orange, 1.5);
    if (this.hover === null) return;
    const at = Math.min(columns.length - 1, Math.floor(this.hover * columns.length));
    const read = (values: Float32Array) => Math.max(MIN_DB, values[at]).toFixed(1);
    this.drawCursor(this.spectrum, plot, ` ${read(columns)} dB` + (this.averageShown ? `, avg ${read(averages)}` : ''));
  }

  private drawSpectrogram() {
    const { g, w, h } = this.fall;
    const older = FALL_ROWS - this.newest;
    const cut = (older / FALL_ROWS) * h;
    g.drawImage(this.rows, 0, this.newest, FALL_COLUMNS, older, 0, 0, w, cut);
    if (this.newest) g.drawImage(this.rows, 0, 0, FALL_COLUMNS, this.newest, 0, cut, w, h - cut);
    g.font = FONT;
    g.textAlign = 'right';
    for (let s = 3; s < FALL_SECONDS; s += 3) {
      const y = (s / FALL_SECONDS) * h;
      g.fillStyle = 'rgba(238,241,236,.14)';
      g.fillRect(0, y, w, 1);
      g.fillStyle = 'rgba(238,241,236,.7)';
      g.fillText(`${s} s`, w - 3, y - 3);
    }
    if (this.hover !== null) this.drawCursor(this.fall, h, '');
  }

  private drawCursor({ g, w }: Surface, height: number, extra: string) {
    const x = this.hover! * w;
    const f = xToFreq(this.hover!, 1);
    const text = (f < 1000 ? `${Math.round(f)} Hz` : `${(f / 1000).toFixed(2)} kHz`) + extra;
    g.fillStyle = C.white;
    g.fillRect(x, 0, 1, height);
    g.font = '600 12px Barlow, sans-serif';
    const width = g.measureText(text).width + 12;
    const left = x + 8 + width > w ? x - 8 - width : x + 8;
    g.fillStyle = 'rgba(11,14,14,.86)';
    g.fillRect(left, 4, width, 20);
    g.fillStyle = C.white;
    g.textAlign = 'left';
    g.fillText(text, left + 6, 18);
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
    g.font = FONT;
    g.fillStyle = C.text;
    g.textAlign = 'right';
    g.fillText(`zoom ${this.zoom.toFixed(1)}x`, w - 2, 10);
  }

  private drawLoudness() {
    const { g, w, h } = this.loudness;
    const top = 6, base = h - 16, floor = -60;
    const y = (db: number) => top + (Math.min(1, Math.max(0, db / floor)) || 0) * (base - top);
    g.clearRect(0, 0, w, h);
    g.font = FONT;
    g.textAlign = 'right';
    for (const db of [0, -10, -20, -30, -40, -50, -60]) {
      g.fillStyle = C.grid;
      g.fillRect(24, y(db), w - 24, 1);
      g.fillStyle = C.text;
      g.fillText(String(db), 19, y(db) + 4);
    }
    const db = (v: number) => (v > 0 ? 20 * Math.log10(v) : -Infinity);
    const bars: [string, number, string][] = [
      ['L', db(this.levels[0]), C.green], ['R', db(this.levels[1]), C.green],
      ['M', this.readings.momentary ?? -Infinity, C.blue], ['S', this.readings.shortTerm ?? -Infinity, C.blue],
    ];
    const slot = (w - 28) / bars.length;
    g.textAlign = 'center';
    bars.forEach(([label, value, color], i) => {
      const x = 28 + i * slot + slot * 0.14, width = slot * 0.72;
      g.fillStyle = '#171c1c';
      g.fillRect(x, top, width, base - top);
      g.fillStyle = i < 2 && value > -1 ? C.red : i < 2 && value > -9 ? C.yellow : color;
      g.fillRect(x, y(value), width, base - y(value));
      g.fillStyle = C.text;
      g.fillText(label, x + width / 2, h - 3);
    });
    // Where streaming services such as YouTube and Spotify level their music.
    g.fillStyle = C.white;
    g.fillRect(28 + 2 * slot, y(-14), 2 * slot, 1.5);
  }

  private drawScope() {
    const { g, w, h: full } = this.scope;
    const h = full - 34; // the correlation bar sits below
    const size = Math.min(w, h) * 0.5;
    const cx = w / 2, cy = h / 2;
    g.clearRect(0, 0, w, full);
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
    const scale = size * this.scopeGain * Math.SQRT1_2; // set by hand: following the level made the shape bounce with the beat
    if (this.scopeStyle !== 'line') this.drawDots(cx, cy, size, scale);
    else {
      this.seenScale = 0; // the trace misses what plays from here on
      g.save();
      g.beginPath();
      g.rect(0, 0, w, h); // gain must not push the line over the correlation bar
      g.clip();
      g.beginPath(); // one path, so the line has no gaps and is equally bright everywhere
      const { left, right } = this;
      for (let i = left.length - Math.round(LINE_SECONDS * this.engine.ctx.sampleRate); i < left.length; i++) {
        const p = stereoToXY(left[i], right[i]);
        g.lineTo(cx + p.x * scale, cy - p.y * scale);
      }
      g.stroke();
      g.restore();
    }

    const y = full - 26, middle = w / 2, half = w / 2 - 8;
    g.fillStyle = '#171c1c';
    g.fillRect(middle - half, y, half * 2, 9);
    if (this.readings.correlation !== null) {
      const x = middle + this.needle * half;
      g.fillStyle = this.needle < 0 ? C.red : C.green;
      g.fillRect(Math.min(x, middle), y, Math.abs(x - middle), 9);
      g.fillStyle = C.white;
      g.fillRect(x - 1.5, y - 3, 3, 15);
    }
    g.fillStyle = C.text;
    g.fillRect(middle, y - 2, 1, 13);
    for (const [label, at] of [['-1', -1], ['0', 0], ['+1', 1]] as const) g.fillText(label, middle + at * (half - 4), full - 3);
  }

  /**
   * Adds up tens of thousands of dots in memory and draws the result once. Drawing them one by
   * one kept a whole CPU core busy.
   */
  private drawDots(cx: number, cy: number, size: number, scale: number) {
    const side = Math.min(DOTS_SIDE, Math.round(size * 2 * devicePixelRatio));
    if (side < 2) return;
    const zoom = side / (size * 2); // cells per CSS pixel
    const width = Math.max(1, Math.round(Math.max(1, size / 400) * zoom)); // thin, so neighbouring strands stay apart
    if (this.dots.width !== side) {
      this.dots.width = this.dots.height = side;
      this.dotImage = new ImageData(side, side);
      this.density = [0, 1, 2].map(() => new Float32Array(side * side));
      this.seen = new Float32Array(side * side);
      this.seenScale = 0;
      // Small graphs pile more dots on each cell, so they need more to turn light.
      const many = 8 * Math.max(1, (720 / side) ** 2);
      this.shades = Uint32Array.from({ length: 1024 }, (_, step) => {
        const n = step / 32;
        const light = 0.6 * (1 - Math.exp(-Math.max(0, n - 2) / many)); // never flat white, which hides the strands
        const mix = (from: number, to: number) => Math.round(from + (to - from) * light);
        // Laid over the grey, so a strand turns grey without blinking.
        const own = 1 - Math.exp(-n), under = GLOW_ALPHA * (1 - own), alpha = own + under;
        const over = (color: number, grey: number) => Math.round((color * own + grey * under) / alpha);
        return ((Math.round(255 * alpha) << 24) | (over(mix(149, 225), 0x92) << 16) | (over(mix(199, 255), 0x95) << 8) | over(mix(47, 190), 0x8b)) >>> 0; // ABGR
      });
    }
    /** On every cell the dots cover: cell * keep + value. No callback here, it runs for every dot. */
    const mark = (cells: Float32Array, points: Float32Array, keep: 0 | 1, value: number) => {
      const factor = scale * zoom, middle = side / 2 - width / 2 + 0.5;
      for (let i = 0; i < points.length; i += 2) {
        const x = Math.floor(middle + points[i] * factor), y = Math.floor(middle - points[i + 1] * factor);
        if (x < 0 || y < 0 || x + width > side || y + width > side) continue;
        for (let row = 0; row < width; row++) {
          const start = (y + row) * side + x;
          for (let cell = start; cell < start + width; cell++) cells[cell] = cells[cell] * keep + value;
        }
      }
    };
    const pixels = new Uint32Array(this.dotImage.data.buffer);
    if (this.scopeStyle === 'color') this.paintBands(pixels, mark);
    else this.paintDots(pixels, mark, scale);
    this.dotsG.putImageData(this.dotImage, 0, 0);
    // Start on a whole screen pixel, or the browser smears every dot over its neighbours.
    const snap = (v: number) => Math.round(v * devicePixelRatio) / devicePixelRatio;
    this.scope.g.drawImage(this.dots, snap(cx - size), snap(cy - size), snap(size * 2), snap(size * 2));
  }

  /** How much dots count, fading with age. A curve with more dots per sample must not be brighter. */
  private weight(time: number, steps: number) {
    return (6 / steps) * (1 - (this.last - time) / DOT_SECONDS) ** 2;
  }

  /**
   * Green where the sound passes, a lighter mint where it stays, and a fading grey where it has
   * been. Each cell only remembers when it was last green: redrawing four seconds of dots takes
   * 40 times the work.
   */
  private paintDots(pixels: Uint32Array, mark: Mark, scale: number) {
    const { density: [density], shades, seen, greys, trail, last } = this;
    if (this.seenScale !== scale) { // another size or gain, or back from another style
      this.seenScale = scale;
      seen.fill(-1e9); // never
      for (const { time, points } of trail) mark(seen, points, 0, time + DOT_SECONDS);
    }
    density.fill(0);
    for (let i = trail.length - 1; i >= 0 && trail[i].time >= last - DOT_SECONDS; i--) {
      mark(density, trail[i].points, 1, this.weight(trail[i].time, DOT_STEPS));
    }
    const gone = last - GLOW_SECONDS, perAge = 255 / GLOW_SECONDS;
    for (let i = 0; i < density.length; i++) {
      const n = density[i];
      if (n > 0) {
        seen[i] = last;
        pixels[i] = shades[Math.min(1023, (n * 32 + 0.5) | 0)];
      } else {
        const time = seen[i];
        pixels[i] = time > gone ? greys[((last - time) * perAge) | 0] : 0;
      }
    }
  }

  /** Low is red, middle green and high blue. Where they cross the light adds up: red and green make yellow, all three white. */
  private paintBands(pixels: Uint32Array, mark: Mark) {
    this.seenScale = 0; // the grey trace misses what plays from here on
    const { density, glow, bands } = this;
    for (const layer of density) layer.fill(0);
    for (const part of bands) {
      part.points ??= BAND_STEPS.map((steps, band) => curve(part.lefts[band], part.rights[band], LEAD, steps));
      part.points.forEach((points, band) => mark(density[band], points, 1, this.weight(part.time, BAND_STEPS[band])));
    }
    const [low, mid, high] = density;
    for (let i = 0; i < pixels.length; i++) {
      if (low[i] + mid[i] + high[i] === 0) { pixels[i] = 0; continue; }
      const l = glow[Math.min(1023, (low[i] * 32 + 0.5) | 0)];
      const m = glow[Math.min(1023, (mid[i] * 32 + 0.5) | 0)];
      const h = glow[Math.min(1023, (high[i] * 32 + 0.5) | 0)];
      const alpha = Math.max(l, m, h, 1 / 255);
      const red = Math.min(255, (255 * l + 40 * m + 60 * h) / alpha);
      const green = Math.min(255, (60 * l + 215 * m + 120 * h) / alpha);
      const blue = Math.min(255, (45 * l + 80 * m + 255 * h) / alpha);
      pixels[i] = ((255 * alpha) << 24) | (blue << 16) | (green << 8) | red; // ABGR
    }
  }

  private showNumbers() {
    for (const key of Object.keys(this.numbers) as (keyof Readings)[]) {
      const value = this.readings[key];
      const signed = key === 'correlation' && value !== null && value > 0 ? '+' : '';
      const text = value === null ? '--' : signed + value.toFixed(key === 'correlation' ? 2 : 1);
      if (this.numbers[key].textContent !== text) this.numbers[key].textContent = text;
    }
    this.numbers.truePeak.classList.toggle('over', (this.readings.truePeak ?? -99) > -1);
  }
}
