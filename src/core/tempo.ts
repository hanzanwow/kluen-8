/** Seconds of sound needed before the first answer. */
export const MIN_SECONDS = 6;
const MIN_BPM = 60;
const MAX_BPM = 200;
const BEATS = 8; // compare the sound with itself this many beats later
const MIN_MATCH = 0.2;
const RIPPLE = 0.5; // dB; even a steady tone wavers this much between frames

/** How suddenly each moment gets louder. Works in dB, so recording volume does not matter. */
function onsets(energy: Float32Array): Float32Array {
  const out = new Float32Array(energy.length);
  const loudest = energy.reduce((a, b) => Math.max(a, b), 0);
  if (loudest < 1e-10) return out;
  const db = energy.map((e) => Math.max(-40, 10 * Math.log10(e / loudest + 1e-9)));
  for (let i = 2; i < db.length; i++) out[i] = Math.max(0, db[i] - db[i - 2] - RIPPLE);
  return out;
}

/**
 * Tempo in bpm from the energy of the low and high bands, or null when no steady beat is found.
 * A beat repeats, so the onset curve matches itself when shifted by 1, 2, 3... beats.
 * Half and double tempo can match almost equally well; then the one nearer 120 wins.
 */
export function estimateTempo(low: Float32Array, high: Float32Array, rate: number): number | null {
  const n = low.length;
  if (n < MIN_SECONDS * rate) return null;
  const a = onsets(low), b = onsets(high);
  const raw = a.map((v, i) => v + b[i]);
  // One huge jump, such as sound starting from silence, must not outweigh every beat after it.
  // Any tempo from 60 bpm has a beat each second, so the Nth highest value in N seconds is still a beat.
  const cap = [...raw].sort((x, y) => y - x)[Math.floor(n / rate)];
  for (let i = 0; i < n; i++) raw[i] = Math.min(raw[i], cap);
  const mean = raw.reduce((x, y) => x + y, 0) / n;
  // Smooth over a few frames: beats rarely fall exactly on a frame.
  const curve = raw.map((_, i) => {
    const at = (k: number) => (raw[i + k] ?? mean) - mean;
    return (at(-2) + 2 * at(-1) + 3 * at(0) + 2 * at(1) + at(2)) / 9;
  });

  const maxLag = Math.min(n - rate, Math.ceil((BEATS * 60 * rate) / MIN_BPM) + 1);
  const match = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += curve[i] * curve[i - lag];
    match[lag] = sum / (n - lag);
  }
  if (match[0] < 1e-6) return null;

  let best = { bpm: 0, score: 0, match: 0 };
  for (let bpm = MIN_BPM; bpm <= MAX_BPM; bpm += 0.1) {
    const beat = (60 * rate) / bpm;
    const sum = [0, 0], count = [0, 0]; // even and odd shifts
    for (let k = 1; k <= BEATS && k * beat < maxLag; k++) {
      const i = Math.floor(k * beat), part = k * beat - i;
      sum[k % 2] += match[i] * (1 - part) + match[i + 1] * part;
      count[k % 2]++;
    }
    const average = (sum[0] + sum[1]) / (count[0] + count[1]) / match[0];
    // At double the real tempo, odd shifts land between beats and match worse.
    const score = Math.min(average, sum[1] / count[1] / match[0]) * Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
    if (score > best.score) best = { bpm, score, match: average };
  }
  return best.match >= MIN_MATCH ? best.bpm : null;
}

const SECTION = 12; // seconds
const AGREE = 0.02; // readings within 2% count as the same tempo

/** One tempo for a whole song: measured in overlapping sections, and the value most sections agree on wins. */
export function songTempo(low: Float32Array, high: Float32Array, rate: number): number | null {
  const size = Math.round(SECTION * rate);
  const found: number[] = [];
  for (let start = 0; start === 0 || start + size <= low.length; start += size / 2) {
    const bpm = estimateTempo(low.subarray(start, start + size), high.subarray(start, start + size), rate);
    if (bpm !== null) found.push(bpm);
  }
  let best: number[] = [];
  for (const bpm of found) {
    const agreeing = found.filter((other) => Math.abs(other - bpm) <= bpm * AGREE);
    if (agreeing.length > best.length) best = agreeing;
  }
  return best.length ? best.sort((a, b) => a - b)[Math.floor(best.length / 2)] : null;
}
