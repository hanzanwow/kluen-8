/** Borders between low, middle and high sound, in Hz. */
export const BORDERS = [250, 4000] as const;

/** Samples before each piece that `split` repeats, so that a curve through the pieces has no gap. */
export const LEAD = 3;

/** One 12 dB per octave Butterworth filter that remembers where it was. */
class Filter {
  private b0: number;
  private b1: number;
  private a1: number;
  private a2: number;
  private z1 = 0;
  private z2 = 0;

  constructor(type: 'low' | 'high', hz: number, sampleRate: number) {
    const w = (2 * Math.PI * hz) / sampleRate, cos = Math.cos(w), alpha = Math.sin(w) * Math.SQRT1_2, a0 = 1 + alpha;
    this.b1 = (type === 'low' ? 1 - cos : -1 - cos) / a0;
    this.b0 = Math.abs(this.b1) / 2;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  next(x: number) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b0 * x - this.a2 * y;
    return y;
  }
}

/**
 * Splits one channel into low, middle and high. Each border is a pair of equal filters (24 dB per
 * octave), 6 dB down where the bands meet. Left and right need a splitter each, both fed the same
 * stretch of time: any difference between them would make mono look wide.
 */
export class BandSplitter {
  private filters: Filter[];
  private ends = [0, 1, 2].map(() => new Float32Array(LEAD));

  constructor(sampleRate: number) {
    const [low, high] = BORDERS;
    this.filters = ([['low', low], ['high', low], ['low', high], ['high', high]] as const)
      .flatMap(([type, hz]) => [new Filter(type, hz, sampleRate), new Filter(type, hz, sampleRate)]);
  }

  /** The next piece of sound as [low, middle, high], each starting with the last LEAD samples of the piece before. */
  split(samples: Float32Array): Float32Array[] {
    const [low1, low2, rest1, rest2, mid1, mid2, high1, high2] = this.filters;
    const bands = this.ends.map((end) => {
      const band = new Float32Array(LEAD + samples.length);
      band.set(end);
      return band;
    });
    const [low, mid, high] = bands;
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i], rest = rest2.next(rest1.next(x)), at = i + LEAD;
      low[at] = low2.next(low1.next(x));
      mid[at] = mid2.next(mid1.next(rest));
      high[at] = high2.next(high1.next(rest));
    }
    this.ends = bands.map((band) => band.slice(-LEAD));
    return bands;
  }
}
