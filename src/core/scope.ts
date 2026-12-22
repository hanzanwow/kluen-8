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

/** Turns a left/right pair into a vectorscope point (y up), rotated 45 degrees so mono is a vertical line. */
export function stereoToXY(left: number, right: number): { x: number; y: number } {
  return { x: (right - left) * Math.SQRT1_2, y: (left + right) * Math.SQRT1_2 };
}
