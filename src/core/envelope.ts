export interface Adsr { attack: number; decay: number; sustain: number; release: number }

/** Decay and release cover this many time constants within their nominal length. */
export const TAUS = 5;

/** Level (0-1) at `t` seconds after note-on. The audio, the curve and the dots all use this one shape. */
export function envelopeAt(a: Adsr, t: number, releasedAt: number | null): number {
  if (releasedAt !== null && t > releasedAt) {
    return envelopeAt(a, releasedAt, null) * Math.exp((-TAUS * (t - releasedAt)) / a.release);
  }
  if (t <= 0) return 0;
  if (t < a.attack) return t / a.attack;
  return a.sustain + (1 - a.sustain) * Math.exp((-TAUS * (t - a.attack)) / a.decay);
}

/** Seconds after release when the voice is inaudible and can stop. */
export const releaseTail = (a: Adsr) => a.release * 1.5;

/** Sustain has no length of its own, so the drawing gives it a share of the width. */
export function curveLayout(a: Adsr) {
  const hold = 0.35 * (a.attack + a.decay + a.release);
  return { hold, total: a.attack + a.decay + hold + a.release };
}

/** Where a sounding voice sits on the drawn curve: x in curve seconds, level as heard. */
export function envelopeDot(a: Adsr, t: number, releasedAt: number | null) {
  const { hold } = curveLayout(a);
  const releaseX = a.attack + a.decay + hold;
  const released = releasedAt !== null && t > releasedAt;
  const x = released ? releaseX + Math.min(t - releasedAt, a.release) : Math.min(Math.max(t, 0), releaseX);
  return { x, level: envelopeAt(a, t, releasedAt) };
}
