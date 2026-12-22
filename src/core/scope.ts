/**
 * TODO(you) 1: hold the waveform still.
 *
 * Return the first index i in 1..searchLength-1 where the wave crosses zero going UP:
 * the sample before i is below 0 and the sample at i is 0 or above. Return 0 if there is none.
 * Until this is written the waveform drifts sideways.
 */
export function findTriggerOffset(samples: Float32Array, searchLength: number): number {
  void samples; void searchLength;
  return 0;
}

/**
 * TODO(you) 2: turn one left/right sample pair into a vectorscope point (y points up).
 *
 * Rotate by 45 degrees: x = (right - left) / sqrt(2), y = (left + right) / sqrt(2).
 * Mono (left = right) must land on x = 0. Until this is written mono draws a diagonal.
 */
export function stereoToXY(left: number, right: number): { x: number; y: number } {
  return { x: left, y: right };
}
