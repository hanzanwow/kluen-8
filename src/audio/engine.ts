import { correlation, kWeighting, LoudnessMeter, truePeakTaps } from '../core/loudness';
import workletUrl from './loudness-worklet.js?url&no-inline';

export type SourceName = 'file' | 'tab';
export interface Readings {
  momentary: number | null; shortTerm: number | null; integrated: number | null;
  truePeak: number | null; correlation: number | null;
}
interface Block { weighted: number; peak: number; ll: number; rr: number; lr: number }

/** Length of the stretch of sound kept for drawing. */
export const SAMPLES = 4096;
const REST_AFTER = 6000; // ms; long enough for the graphs to fall back to zero
const EMPTY: Readings = { momentary: null, shortTerm: null, integrated: null, truePeak: null, correlation: null };

/**
 * audio file -> volume -> speakers
 *            \-> gate \
 *                      measure -> analysers and loudness
 * shared tab ---> gate /        (never to the speakers: the tab already plays itself)
 *
 * Measuring happens before the volume control, one source at a time.
 */
export class Engine {
  readonly ctx = new AudioContext();
  readonly fileInput = new GainNode(this.ctx);
  readonly tabInput = new GainNode(this.ctx);
  readonly volume = new GainNode(this.ctx, { gain: 0.8 });
  readonly spectrumLeft = new AnalyserNode(this.ctx, { fftSize: 8192, smoothingTimeConstant: 0 });
  readonly spectrumRight = new AnalyserNode(this.ctx, { fftSize: 8192, smoothingTimeConstant: 0 });
  /** Refreshed ten times a second. */
  readings: Readings = EMPTY;
  /** True while a source is feeding the graphs. */
  running = false;
  private restTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly gates: Record<SourceName, GainNode>;
  private readonly meter = new LoudnessMeter();
  private stereo: Block[] = []; // last 0.3 s, for correlation
  private left = new Float32Array(SAMPLES);
  private right = new Float32Array(SAMPLES);
  private unread = 0;

  constructor() {
    const { ctx } = this;
    // Forced to two channels: a splitter would leave the right side of a mono source silent.
    const measure = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    this.gates = { file: new GainNode(ctx), tab: new GainNode(ctx, { gain: 0 }) };
    this.fileInput.connect(this.volume).connect(ctx.destination);
    this.fileInput.connect(this.gates.file).connect(measure);
    this.tabInput.connect(this.gates.tab).connect(measure);

    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    measure.connect(split);
    split.connect(this.spectrumLeft, 0);
    split.connect(this.spectrumRight, 1);

    // Worklets only exist on https or localhost; without one only the spectrum works.
    void ctx.audioWorklet?.addModule(workletUrl).then(() => {
      const node = new AudioWorkletNode(ctx, 'loudness', {
        channelCount: 2, channelCountMode: 'explicit',
        processorOptions: { filters: kWeighting(ctx.sampleRate), taps: truePeakTaps() },
      });
      node.port.onmessage = ({ data }: MessageEvent<Block | Float32Array>) =>
        data instanceof Float32Array ? this.store(data) : this.collect(data);
      measure.connect(node).connect(ctx.destination); // silent output; keeps the node running
    });
  }

  setRunning(running: boolean) {
    this.running = running;
    this.wake();
  }

  /**
   * Turns audio processing on, and off again after a while if nothing plays: left on, it costs
   * power even in silence. Must first be called from a click or key press, or the browser refuses.
   */
  wake() {
    clearTimeout(this.restTimer);
    if (this.running) void this.ctx.resume();
    else this.restTimer = setTimeout(() => void this.ctx.suspend(), REST_AFTER);
  }

  measure(source: SourceName) {
    this.gates.file.gain.value = source === 'file' ? 1 : 0;
    this.gates.tab.gain.value = source === 'tab' ? 1 : 0;
  }

  resetLoudness() {
    this.meter.reset();
    this.stereo = [];
    this.readings = EMPTY;
  }

  setFftSize(size: number) {
    this.spectrumLeft.fftSize = this.spectrumRight.fftSize = size;
  }

  /**
   * Copies the latest samples and returns how many are new since the last call. Both sides arrive
   * in the same message: two separate AnalyserNodes can be read a moment apart, which makes mono look stereo.
   */
  readStereo(left: Float32Array, right: Float32Array): number {
    left.set(this.left);
    right.set(this.right);
    const fresh = Math.min(SAMPLES, this.unread);
    this.unread = 0;
    return fresh;
  }

  private store(pairs: Float32Array) {
    const count = pairs.length / 2, from = SAMPLES - count;
    this.left.copyWithin(0, count);
    this.right.copyWithin(0, count);
    for (let i = 0; i < count; i++) {
      this.left[from + i] = pairs[i * 2];
      this.right[from + i] = pairs[i * 2 + 1];
    }
    this.unread += count;
  }

  private collect(block: Block) {
    if (!this.running) return;
    this.meter.add(block.weighted, block.peak);
    this.stereo.push(block);
    if (this.stereo.length > 3) this.stereo.shift();
    const sum = (key: 'll' | 'rr' | 'lr') => this.stereo.reduce((total, b) => total + b[key], 0) / this.stereo.length;
    const { momentary, shortTerm, integrated, truePeak } = this.meter;
    this.readings = { momentary, shortTerm, integrated, truePeak, correlation: correlation(sum('ll'), sum('rr'), sum('lr')) };
  }
}
