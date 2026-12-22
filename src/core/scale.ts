export const MIN_FREQ = 20;
export const MAX_FREQ = 20000;
export const MIN_DB = -90;
const SPAN = Math.log(MAX_FREQ / MIN_FREQ);

export const freqToX = (f: number, width: number) => (Math.log(f / MIN_FREQ) / SPAN) * width;
export const xToFreq = (x: number, width: number) => MIN_FREQ * Math.exp((x / width) * SPAN);
export const dbToY = (db: number, height: number) => (Math.min(1, Math.max(0, db / MIN_DB)) || 0) * height;

/** An AnalyserNode reads a full-scale sine as -13.56 dB (Blackman window 0.42, half per side). */
export const ANALYSER_OFFSET = -20 * Math.log10(0.42 / 2);

/** Spreads FFT power over log-frequency columns, in dB. */
export function logColumns(power: Float32Array, binHz: number, out: Float32Array): Float32Array {
  const columns = out.length;
  const at = (i: number) => power[Math.min(i, power.length - 1)];
  for (let x = 0; x < columns; x++) {
    const from = xToFreq(x, columns) / binHz, to = xToFreq(x + 1, columns) / binHz;
    const first = Math.floor(from);
    let p = 0;
    if (to - from < 1) p = at(first) + (at(first + 1) - at(first)) * (from - first); // stretched: interpolate
    else for (let i = first; i < to; i++) p = Math.max(p, at(i)); // squeezed: keep the loudest bin
    out[x] = 10 * Math.log10(p + 1e-12);
  }
  return out;
}
