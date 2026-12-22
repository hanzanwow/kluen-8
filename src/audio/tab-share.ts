import type { Engine } from './engine';

export class TabShareError extends Error {
  constructor(readonly reason: 'unsupported' | 'cancelled' | 'no-audio') { super(reason); }
}

/** Sends another tab's sound to the graphs. `onEnd` fires when sharing stops for any reason. */
export class TabShare {
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;

  constructor(private engine: Engine, private onEnd: () => void) {}

  async start() {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new TabShareError('unsupported');
    let stream: MediaStream;
    try {
      // Browsers refuse an audio-only request, so ask for a minimal picture and ignore it.
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 1 },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        selfBrowserSurface: 'exclude',
      } as DisplayMediaStreamOptions);
    } catch {
      throw new TabShareError('cancelled');
    }
    const [track] = stream.getAudioTracks();
    if (!track) {
      stream.getTracks().forEach((t) => t.stop());
      throw new TabShareError('no-audio');
    }
    this.release();
    this.stream = stream;
    this.source = new MediaStreamAudioSourceNode(this.engine.ctx, { mediaStream: stream });
    this.source.connect(this.engine.tabInput);
    track.addEventListener('ended', () => { if (this.stream === stream) this.stop(); });
  }

  stop() {
    this.release();
    this.onEnd();
  }

  private release() {
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.source = this.stream = null;
  }
}
