/**
 * Holds the waveform still: the first index in 1..searchLength-1 where the wave crosses zero going up,
 * so every frame starts at the same point of the cycle. 0 when there is no such crossing.
 */
export function findTriggerOffset(samples: Float32Array, searchLength: number): number {
  for (let i = 1; i < searchLength; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0) return i;
  }
  return 0;
}

/** A smooth curve (Catmull-Rom) from b to c, at t = 0-1. a and d are the samples before and after. */
export function between(a: number, b: number, c: number, d: number, t: number): number {
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/** Turns a left/right pair into a vectorscope point (y up), rotated 45 degrees so mono is a vertical line. */
export function stereoToXY(left: number, right: number): { x: number; y: number } {
  return { x: (right - left) * Math.SQRT1_2, y: (left + right) * Math.SQRT1_2 };
}

/** How strong a trace still is, 1 to 0, when the sound left it `age` seconds ago. */
export function afterglow(age: number, seconds: number): number {
  return Math.max(0, 1 - age / seconds);
}
