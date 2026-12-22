// Runs on the audio thread: reports low and high band energy 100 times a second, in batches of ten.
class BeatProcessor extends AudioWorkletProcessor {
  hop = Math.round(sampleRate / 100);
  smooth = 1 - Math.exp((-2 * Math.PI * 150) / sampleRate); // 150 Hz split
  bass = 0;
  low = 0;
  high = 0;
  count = 0;
  batch = [];

  process([input]) {
    const left = input[0], right = input[1] ?? left;
    for (let i = 0; i < 128; i++) {
      const x = left ? (left[i] + right[i]) / 2 : 0;
      this.bass += this.smooth * (x - this.bass);
      this.low += this.bass ** 2;
      this.high += (x - this.bass) ** 2;
      if (++this.count === this.hop) {
        this.batch.push(this.low / this.hop, this.high / this.hop);
        this.low = this.high = this.count = 0;
        if (this.batch.length === 20) {
          this.port.postMessage(this.batch);
          this.batch = [];
        }
      }
    }
    return true;
  }
}
registerProcessor('beat', BeatProcessor);
