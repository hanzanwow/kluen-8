import { correlation, kWeighting, LoudnessMeter, truePeakTaps } from '../core/loudness';
import workletUrl from './loudness-worklet.js?url&no-inline';

export type SourceName = 'file' | 'tab';
export interface Readings {
  momentary: number | null; shortTerm: number | null; integrated: number | null;
  truePeak: number | null; correlation: number | null;
}
interface Block { weighted: number; peak: number; ll: number; rr: number; lr: number }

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
  readonly left = new AnalyserNode(this.ctx, { fftSize: 4096 });
  readonly right = new AnalyserNode(this.ctx, { fftSize: 4096 });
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
  private recheck = new Float32Array(this.left.fftSize);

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
    for (const node of [this.left, this.spectrumLeft]) split.connect(node, 0);
    for (const node of [this.right, this.spectrumRight]) split.connect(node, 1);

    // Worklets only exist on https or localhost; without one the numbers stay blank.
    void ctx.audioWorklet?.addModule(workletUrl).then(() => {
      const node = new AudioWorkletNode(ctx, 'loudness', {
        channelCount: 2, channelCountMode: 'explicit',
        processorOptions: { filters: kWeighting(ctx.sampleRate), taps: truePeakTaps() },
      });
      node.port.onmessage = (e: MessageEvent<Block>) => this.collect(e.data);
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
   * Latest samples of both channels from the same moment. The audio thread can advance between
   * two analyser reads, which would make mono look stereo, so re-read until the left side is unchanged.
   */
  readStereo(left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>) {
    this.left.getFloatTimeDomainData(left);
    for (let attempt = 0; attempt < 8; attempt++) {
      this.right.getFloatTimeDomainData(right);
      this.left.getFloatTimeDomainData(this.recheck);
      if (left.every((v, i) => v === this.recheck[i])) return;
      left.set(this.recheck);
    }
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
