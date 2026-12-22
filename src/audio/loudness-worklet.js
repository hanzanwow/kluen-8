// Runs on the audio thread so no sample is missed, even while the page is hidden.
// Every 100 ms it posts K-weighted power, plain stereo products and the highest interpolated sample.
// Every 256 samples it posts the sound itself, left and right in pairs, for the waveform and vectorscope.
class LoudnessProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions: { filters, taps } }) {
    super();
    this.filters = filters;
    this.taps = taps;
    this.size = Math.round(sampleRate / 10);
    this.channels = [0, 1].map(() => ({ z: [0, 0, 0, 0], history: new Float64Array(taps[0].length), at: 0 }));
    this.pairs = new Float32Array(512);
    this.filled = 0;
    this.clear();
  }

  clear() {
    this.weighted = this.ll = this.rr = this.lr = this.peak = this.count = 0;
  }

  weigh(channel, x) {
    const { z } = channel;
    for (let f = 0; f < 2; f++) {
      const [b0, b1, b2, a1, a2] = this.filters[f];
      const y = b0 * x + z[f * 2];
      z[f * 2] = b1 * x - a1 * y + z[f * 2 + 1];
      z[f * 2 + 1] = b2 * x - a2 * y;
      x = y;
    }
    return x * x;
  }

  crest(channel, x) {
    const { history } = channel, n = history.length;
    history[channel.at] = x;
    let peak = Math.abs(x);
    for (const taps of this.taps) {
      let sum = 0;
      for (let k = 0, i = channel.at; k < n; k++) {
        sum += taps[k] * history[i];
        i = i === 0 ? n - 1 : i - 1;
      }
      peak = Math.max(peak, Math.abs(sum));
    }
    channel.at = (channel.at + 1) % n;
    return peak;
  }

  process([input]) {
    const left = input[0], right = input[1] ?? left;
    const [a, b] = this.channels;
    for (let i = 0; i < 128; i++) {
      const l = left ? left[i] : 0, r = right ? right[i] : 0;
      this.pairs[this.filled++] = l;
      this.pairs[this.filled++] = r;
      if (this.filled === this.pairs.length) {
        this.port.postMessage(this.pairs);
        this.filled = 0;
      }
      this.weighted += this.weigh(a, l) + this.weigh(b, r);
      this.peak = Math.max(this.peak, this.crest(a, l), this.crest(b, r));
      this.ll += l * l;
      this.rr += r * r;
      this.lr += l * r;
      if (++this.count === this.size) {
        const n = this.size;
        this.port.postMessage({ weighted: this.weighted / n, peak: this.peak, ll: this.ll / n, rr: this.rr / n, lr: this.lr / n });
        this.clear();
      }
    }
    return true;
  }
}
registerProcessor('loudness', LoudnessProcessor);
