// Loudness as defined by ITU-R BS.1770 and EBU Tech 3341.

/** b0, b1, b2, a1, a2 */
export type Biquad = [number, number, number, number, number];

/** The two filters that make measured level follow perceived loudness, for any sample rate. */
export function kWeighting(rate: number): [Biquad, Biquad] {
  const shelf = (): Biquad => {
    const K = Math.tan((Math.PI * 1681.974450955533) / rate), Q = 0.7071752369554196;
    const high = 10 ** (3.999843853973347 / 20), mid = high ** 0.4996667741545416;
    const a0 = 1 + K / Q + K * K;
    return [(high + (mid * K) / Q + K * K) / a0, (2 * (K * K - high)) / a0, (high - (mid * K) / Q + K * K) / a0,
      (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  };
  const highpass = (): Biquad => {
    const K = Math.tan((Math.PI * 38.13547087602444) / rate), Q = 0.5003270373238773;
    const a0 = 1 + K / Q + K * K;
    return [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0];
  };
  return [shelf(), highpass()];
}

const TAPS = 24;
/** Filters that estimate the wave at 1/4, 1/2 and 3/4 of the way between samples. */
export function truePeakTaps(): number[][] {
  return [0.25, 0.5, 0.75].map((shift) => {
    const taps = Array.from({ length: TAPS }, (_, k) => {
      const x = k - TAPS / 2 + shift;
      const window = 0.5 + 0.5 * Math.cos((2 * Math.PI * x) / (TAPS + 1));
      return (Math.sin(Math.PI * x) / (Math.PI * x)) * window;
    });
    const sum = taps.reduce((a, b) => a + b, 0);
    return taps.map((t) => t / sum);
  });
}

const toLufs = (power: number) => -0.691 + 10 * Math.log10(power);
const ABSOLUTE_GATE = 10 ** ((-70 + 0.691) / 10);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const loudness = (power: number) => (power > ABSOLUTE_GATE ? toLufs(power) : null);

/** Fed every 100 ms with K-weighted power (left + right) and the highest interpolated sample. */
export class LoudnessMeter {
  private recent: number[] = []; // last 3 s
  private blocks: number[] = []; // every 0.4 s block above the absolute gate
  private highest = 0;

  add(weighted: number, peak: number) {
    this.recent.push(weighted);
    if (this.recent.length > 30) this.recent.shift();
    this.highest = Math.max(this.highest, peak);
    if (this.recent.length < 4) return;
    const block = mean(this.recent.slice(-4));
    if (block > ABSOLUTE_GATE) this.blocks.push(block);
  }

  reset() {
    this.recent = [];
    this.blocks = [];
    this.highest = 0;
  }

  get momentary() { return this.recent.length < 4 ? null : loudness(mean(this.recent.slice(-4))); }
  get shortTerm() { return this.recent.length < 30 ? null : loudness(mean(this.recent)); }
  /** Whole-programme loudness: blocks more than 10 LU below the average do not count. */
  get integrated() {
    if (!this.blocks.length) return null;
    const gate = mean(this.blocks) / 10;
    return toLufs(mean(this.blocks.filter((b) => b > gate)));
  }
  get truePeak() { return this.highest > 0 ? 20 * Math.log10(this.highest) : null; }
}

/** +1: both sides identical. 0: unrelated. -1: opposite, so they cancel in mono. Null in silence. */
export function correlation(ll: number, rr: number, lr: number): number | null {
  if (ll + rr < 1e-8) return null;
  return ll * rr > 0 ? Math.max(-1, Math.min(1, lr / Math.sqrt(ll * rr))) : 0;
}
