export const STEPS = 16;
export interface StepEvent { step: number; time: number }

/** Steps to book on the audio clock before `horizon`. Late steps are dropped, not fired in a burst. */
export function dueSteps(next: StepEvent, now: number, horizon: number, stepDur: number) {
  let { step, time } = next;
  if (time < now) {
    const missed = Math.ceil((now - time) / stepDur);
    step = (step + missed) % STEPS;
    time += missed * stepDur;
  }
  const events: StepEvent[] = [];
  while (time < horizon) {
    events.push({ step, time });
    step = (step + 1) % STEPS;
    time += stepDur;
  }
  return { events, next: { step, time } };
}
