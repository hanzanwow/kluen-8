import { dueSteps, type StepEvent } from '../core/scheduler';
import type { State } from '../core/state';
import type { Engine } from './engine';

const LOOKAHEAD = 0.12;

/** Books notes slightly ahead on the audio clock; the timer only has to wake up often enough. */
export class Sequencer {
  private timer: ReturnType<typeof setInterval> | undefined;
  private next: StepEvent = { step: 0, time: 0 };
  private booked: StepEvent[] = [];

  constructor(private engine: Engine, private state: State) {}

  get playing() { return this.timer !== undefined; }

  start() {
    if (this.playing) return;
    this.next = { step: 0, time: this.engine.ctx.currentTime + 0.06 };
    this.timer = setInterval(() => this.tick(), 25);
    this.tick();
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.booked = [];
    this.engine.cancelBooked();
  }

  /** The step being heard right now, or -1. */
  playhead() {
    const now = this.engine.ctx.currentTime;
    while (this.booked.length > 1 && this.booked[1].time <= now) this.booked.shift();
    return this.booked.length && this.booked[0].time <= now ? this.booked[0].step : -1;
  }

  private tick() {
    const now = this.engine.ctx.currentTime;
    const stepDur = 60 / this.state.params.tempo / 4;
    const { events, next } = dueSteps(this.next, now, now + LOOKAHEAD, stepDur);
    this.next = next;
    for (const e of events) {
      this.booked.push(e);
      for (const note of this.state.pattern[e.step]) this.engine.noteOn(note, e.time, stepDur * 0.9);
    }
  }
}
