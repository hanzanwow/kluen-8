export interface VoiceTiming { start: number; releasedAt: number | null }

/** Which voice gives way at time `at` when the synth is full: a fading one first, then the oldest. */
export function voiceToSteal<T extends VoiceTiming>(voices: T[], at: number, max: number): T | null {
  if (voices.length < max) return null;
  const fading = voices.filter((v) => v.releasedAt !== null && v.releasedAt <= at);
  return (fading.length ? fading : voices).reduce((a, b) => (b.start < a.start ? b : a));
}
