import { logColumns, MIN_DB } from './scale';

const AVERAGE_SECONDS = 15;
const columns = new Float32Array(512); // fixed, so the level does not change with the size of the graph

/** The average of each FFT bin over roughly the last 15 seconds, without storing those seconds. */
export class RunningAverage {
  power = new Float32Array(0);
  private seconds = 0; // sound heard so far, at most AVERAGE_SECONDS

  get started() { return this.seconds > 0; }

  /** The next sound starts a new average. Until then `power` keeps the old one, for frozen graphs. */
  restart() { this.seconds = 0; }

  add(power: Float32Array, elapsed: number) {
    if (elapsed <= 0) return;
    if (this.power.length !== power.length) {
      this.power = new Float32Array(power.length);
      this.restart();
    }
    // A plain mean at first, so there is no climb from zero; later, old sound fades out.
    this.seconds = Math.min(AVERAGE_SECONDS, this.seconds + elapsed);
    const share = elapsed / this.seconds;
    for (let i = 0; i < power.length; i++) this.power[i] += (power[i] - this.power[i]) * share;
  }
}

/** Mean height of a spectrum as drawn: in dB, over a log-frequency axis. */
export function averageLevel(power: Float32Array, binHz: number): number {
  logColumns(power, binHz, columns);
  return columns.reduce((sum, db) => sum + Math.max(MIN_DB, db), 0) / columns.length;
}
