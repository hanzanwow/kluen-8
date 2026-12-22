import { estimateTempo, MIN_SECONDS } from '../core/tempo';
import workletUrl from './beat-worklet.js?url&no-inline';

const WINDOW = 12; // seconds of sound compared at a time

export type TempoReading = number | 'off' | 'listening' | 'unclear';

/** Measures the tempo of one source, before its volume control and apart from the synth. */
export class TempoMeter {
  private low: number[] = [];
  private high: number[] = [];
  private recent: number[] = [];
  private sinceCheck = 0;
  private active = false;
  private node: AudioWorkletNode | null = null;
  private readonly rate: number; // frames per second

  constructor(private ctx: AudioContext, private source: AudioNode, private show: (reading: TempoReading) => void) {
    this.rate = ctx.sampleRate / Math.round(ctx.sampleRate / 100);
    // Worklets only exist on https or localhost; without one the reading simply stays off.
    void ctx.audioWorklet?.addModule(workletUrl).then(() => {
      this.node = new AudioWorkletNode(ctx, 'beat');
      this.node.port.onmessage = (e: MessageEvent<number[]>) => this.collect(e.data);
      this.setActive(this.active);
    });
  }

  /** The node only runs while it is wired up. */
  private setActive(active: boolean) {
    this.active = active;
    if (!this.node) return;
    this.node.disconnect();
    if (active) this.source.connect(this.node).connect(this.ctx.destination); // silent output; keeps the node running
    else try { this.source.disconnect(this.node); } catch { /* was not connected */ }
  }

  /** Forget the past: a new song, a seek or a new tab. */
  restart() {
    this.low = [];
    this.high = [];
    this.recent = [];
    this.sinceCheck = 0;
    this.setActive(true);
    this.show('listening');
  }

  /** Pausing keeps the last reading on display. */
  pause() { this.setActive(false); }
  resume() { this.setActive(true); }

  stop() {
    this.setActive(false);
    this.show('off');
  }

  private collect(batch: number[]) {
    if (!this.active) return;
    for (let i = 0; i < batch.length; i += 2) {
      this.low.push(batch[i]);
      this.high.push(batch[i + 1]);
    }
    const extra = this.low.length - WINDOW * this.rate;
    if (extra > 0) {
      this.low.splice(0, extra);
      this.high.splice(0, extra);
    }
    this.sinceCheck += batch.length / 2;
    if (this.low.length < MIN_SECONDS * this.rate || this.sinceCheck < this.rate) return;
    this.sinceCheck = 0;
    const bpm = estimateTempo(Float32Array.from(this.low), Float32Array.from(this.high), this.rate);
    // The middle of the last few answers hides a single odd one.
    this.recent = bpm === null ? this.recent.slice(1) : [...this.recent.slice(-4), bpm];
    const sorted = [...this.recent].sort((a, b) => a - b);
    this.show(sorted.length ? sorted[Math.floor(sorted.length / 2)] : 'unclear');
  }
}
