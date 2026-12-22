import { envelopeAt, releaseTail, TAUS, type Adsr } from '../core/envelope';
import { noteToFreq } from '../core/notes';
import type { Params } from '../core/state';
import { voiceToSteal, type VoiceTiming } from '../core/voices';

export const MAX_VOICES = 8;
const VOICE_LEVEL = 0.22;

export interface Voice extends VoiceTiming {
  note: number;
  held: boolean; // started by a key and waiting for its key-up
  adsr: Adsr;
  oscA: OscillatorNode;
  oscB: OscillatorNode;
  filter: BiquadFilterNode;
  vca: GainNode;
}

/**
 * voices -> delay/reverb -> width -> synth volume \
 *                              audio file volume  -> limiter -> master -> speakers
 *                                                       \-> tap -> analysers
 *                                            shared tab -/   (never to the speakers)
 */
export class Engine {
  readonly ctx = new AudioContext({ latencyHint: 'interactive' });
  readonly spectrum: AnalyserNode;
  readonly left: AnalyserNode;
  readonly right: AnalyserNode;
  readonly fileInput: GainNode;
  readonly tabInput: GainNode;
  voices: Voice[] = [];

  private readonly recheck: Float32Array<ArrayBuffer>;
  private readonly bus: GainNode;
  private readonly delay: DelayNode;
  private readonly delayWet: GainNode;
  private readonly reverbWet: GainNode;
  private readonly straight: GainNode[];
  private readonly crossed: GainNode[];
  private readonly synthVolume: GainNode;
  private readonly master: GainNode;

  constructor(private params: Params) {
    const { ctx } = this;
    this.bus = this.stereoGain();
    const effectsOut = this.stereoGain();
    this.bus.connect(effectsOut);

    this.delay = new DelayNode(ctx, { maxDelayTime: 1 });
    const feedback = new GainNode(ctx, { gain: 0.42 });
    this.delayWet = new GainNode(ctx, { gain: 0 });
    this.bus.connect(this.delay).connect(this.delayWet).connect(effectsOut);
    this.delay.connect(feedback).connect(this.delay);

    this.reverbWet = new GainNode(ctx, { gain: 0 });
    this.bus.connect(new ConvolverNode(ctx, { buffer: this.roomImpulse() })).connect(this.reverbWet).connect(effectsOut);

    // Width: each output is a blend of both inputs. An equal blend is true mono.
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    const merge = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
    effectsOut.connect(split);
    this.straight = [0, 1].map((ch) => this.link(split, ch, merge, ch));
    this.crossed = [0, 1].map((ch) => this.link(split, ch, merge, 1 - ch));

    const mix = this.stereoGain();
    this.synthVolume = new GainNode(ctx);
    merge.connect(this.synthVolume).connect(mix);
    this.fileInput = new GainNode(ctx, { gain: 0.8 });
    this.fileInput.connect(mix);

    // The compressor adds about 3.4 dB of make-up gain at these settings; undo it.
    const limiter = new DynamicsCompressorNode(ctx, { threshold: -6, knee: 0, ratio: 20, attack: 0.002, release: 0.12 });
    const limited = new GainNode(ctx, { gain: 0.67 });
    this.master = new GainNode(ctx, { gain: 0 });
    mix.connect(limiter).connect(limited).connect(this.master).connect(ctx.destination);

    // Forced to two channels: a splitter would leave the right side of a mono source silent.
    const tap = this.stereoGain();
    limited.connect(tap);
    this.tabInput = new GainNode(ctx);
    this.tabInput.connect(tap);
    this.spectrum = new AnalyserNode(ctx, { fftSize: 8192, smoothingTimeConstant: 0.7, minDecibels: -100, maxDecibels: 0 });
    this.left = new AnalyserNode(ctx, { fftSize: 4096 });
    this.right = new AnalyserNode(ctx, { fftSize: 4096 });
    this.recheck = new Float32Array(this.left.fftSize);
    const tapSplit = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    tap.connect(this.spectrum);
    tap.connect(tapSplit);
    tapSplit.connect(this.left, 0);
    tapSplit.connect(this.right, 1);

    this.apply(params);
  }

  /** Browsers keep audio off until the user interacts with the page. */
  resume() {
    if (this.ctx.state !== 'running') void this.ctx.resume();
  }

  apply(p: Params) {
    this.params = p;
    const now = this.ctx.currentTime;
    const glide = (param: AudioParam, value: number) => param.setTargetAtTime(value, now, 0.015);
    for (const v of this.voices) {
      v.oscA.type = p.oscA;
      v.oscB.type = p.oscB;
      glide(v.oscA.detune, -p.detune / 2);
      glide(v.oscB.detune, p.detune / 2);
      glide(v.filter.frequency, p.cutoff);
      glide(v.filter.Q, p.resonance);
    }
    glide(this.delay.delayTime, (60 / p.tempo) * 0.75);
    glide(this.delayWet.gain, p.delay);
    glide(this.reverbWet.gain, p.reverb * 1.6);
    for (const g of this.straight) glide(g.gain, (1 + p.width) / 2);
    for (const g of this.crossed) glide(g.gain, (1 - p.width) / 2);
    glide(this.synthVolume.gain, p.synth);
    glide(this.master.gain, p.volume ** 2);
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

  /** `gate` is the note length in seconds; leave it null for a key that is held until noteOff. */
  noteOn(note: number, at = this.ctx.currentTime, gate: number | null = null) {
    const victim = voiceToSteal(this.voices, at, MAX_VOICES);
    if (victim) this.cut(victim, at);

    const { ctx, params: p } = this;
    const adsr: Adsr = { attack: p.attack, decay: p.decay, sustain: p.sustain, release: p.release };
    const frequency = noteToFreq(note);
    const oscA = new OscillatorNode(ctx, { type: p.oscA, frequency, detune: -p.detune / 2 });
    const oscB = new OscillatorNode(ctx, { type: p.oscB, frequency, detune: p.detune / 2 });
    const filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: p.cutoff, Q: p.resonance });
    const vca = new GainNode(ctx, { gain: 0 });
    oscA.connect(new StereoPannerNode(ctx, { pan: -1 })).connect(filter);
    oscB.connect(new StereoPannerNode(ctx, { pan: 1 })).connect(filter);
    filter.connect(vca).connect(this.bus);

    const voice: Voice = { note, held: gate === null, start: at, releasedAt: null, adsr, oscA, oscB, filter, vca };
    const rise = gate === null ? adsr.attack : Math.min(adsr.attack, gate);
    vca.gain.setValueAtTime(0, at);
    vca.gain.linearRampToValueAtTime(VOICE_LEVEL * envelopeAt(adsr, rise, null), at + rise);
    if (rise === adsr.attack) vca.gain.setTargetAtTime(VOICE_LEVEL * adsr.sustain, at + rise, adsr.decay / TAUS);
    oscA.start(at);
    oscB.start(at);
    if (gate !== null) this.fade(voice, at + gate);
    oscB.onended = () => {
      vca.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
    };
    this.voices.push(voice);
  }

  noteOff(note: number) {
    for (const v of this.voices) if (v.held && v.note === note) this.release(v);
  }

  releaseKeys() {
    for (const v of this.voices) if (v.held) this.release(v);
  }

  /** Drops sequencer notes that were booked but have not sounded yet. */
  cancelBooked() {
    const now = this.ctx.currentTime;
    for (const v of this.voices) if (v.start > now) this.cut(v, now);
  }

  private release(v: Voice) {
    const at = Math.max(this.ctx.currentTime, v.start);
    v.held = false;
    this.holdLevel(v, at);
    this.fade(v, at);
  }

  private fade(v: Voice, at: number) {
    v.releasedAt = at;
    v.vca.gain.setTargetAtTime(0, at, v.adsr.release / TAUS);
    this.stop(v, at + releaseTail(v.adsr));
  }

  /** Fast fade that avoids a click. */
  private cut(v: Voice, at: number) {
    this.holdLevel(v, at);
    v.vca.gain.setTargetAtTime(0, at, 0.004);
    this.stop(v, at + 0.03);
    this.voices = this.voices.filter((x) => x !== v);
  }

  /** Clears later automation, continuing from the level the envelope has reached. */
  private holdLevel(v: Voice, at: number) {
    const released = v.releasedAt === null ? null : v.releasedAt - v.start;
    v.vca.gain.cancelScheduledValues(at);
    v.vca.gain.setValueAtTime(VOICE_LEVEL * envelopeAt(v.adsr, at - v.start, released), at);
  }

  private stop(v: Voice, at: number) {
    v.oscA.stop(at);
    v.oscB.stop(at);
  }

  private stereoGain() {
    return new GainNode(this.ctx, { channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  }

  private link(from: AudioNode, output: number, to: AudioNode, input: number) {
    const g = new GainNode(this.ctx);
    from.connect(g, output);
    g.connect(to, 0, input);
    return g;
  }

  private roomImpulse() {
    const { sampleRate } = this.ctx;
    const length = Math.floor(sampleRate * 2.2);
    const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate });
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp((-6 * i) / length);
    }
    return buffer;
  }
}
