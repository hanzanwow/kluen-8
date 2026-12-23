import { describe, expect, it } from 'vitest';
import { averageLevel, RunningAverage } from '../src/core/average';

const db = (power: number) => 10 * Math.log10(power);
/** Plays one steady power into the average at a number of pictures a second. */
const play = (average: RunningAverage, power: number, seconds: number, fps = 60) => {
  for (let i = 0; i < Math.round(seconds * fps); i++) average.add(Float32Array.of(power), 1 / fps);
};

describe('RunningAverage', () => {
  it('is right from the first picture, without climbing from silence', () => {
    const a = new RunningAverage();
    a.add(Float32Array.of(0.25, 0.5), 0.01);
    expect([...a.power]).toEqual([0.25, 0.5]);
  });
  it('reads 3 dB lower when the sound plays half of the time', () => {
    const a = new RunningAverage();
    play(a, 1, 5);
    play(a, 0, 5);
    expect(db(a.power[0])).toBeCloseTo(-3.01, 1);
  });
  it('does not depend on how often pictures are drawn', () => {
    const [slow, fast] = [60, 144].map((fps) => {
      const a = new RunningAverage();
      play(a, 1, 20, fps);
      play(a, 0.01, 10, fps);
      return db(a.power[0]);
    });
    expect(Math.abs(slow - fast)).toBeLessThan(0.05);
  });
  it('forgets old sound', () => {
    const a = new RunningAverage();
    play(a, 1, 60);
    play(a, 0.01, 120);
    expect(db(a.power[0])).toBeLessThan(-19);
  });
  it('starts over after a restart and after the FFT size changes', () => {
    const a = new RunningAverage();
    play(a, 1, 10);
    a.restart();
    expect(a.started).toBe(false);
    play(a, 0.25, 0.1);
    expect(a.started).toBe(true);
    expect(a.power[0]).toBeCloseTo(0.25, 6);
    a.add(Float32Array.of(0.5, 0.5), 0.01);
    expect([...a.power]).toEqual([0.5, 0.5]);
  });
  it('ignores a picture that took no time', () => {
    const a = new RunningAverage();
    a.add(Float32Array.of(1), 0);
    expect(a.started).toBe(false);
  });
});

describe('averageLevel', () => {
  it('reads the level of a flat spectrum at any FFT size', () => {
    for (const size of [1024, 8192]) expect(averageLevel(new Float32Array(size).fill(1e-4), 24000 / size)).toBeCloseTo(-40, 3);
  });
  it('counts silence as the bottom of the graph', () => {
    expect(averageLevel(new Float32Array(4096), 24000 / 4096)).toBe(-90);
  });
  it('gives every octave the same weight', () => {
    // -20 dB below 632 Hz, the middle of 20 Hz-20 kHz on a log axis, and -60 dB above it.
    const binHz = 24000 / 8192;
    const halves = Float32Array.from({ length: 8192 }, (_, i) => (i * binHz < 632.5 ? 1e-2 : 1e-6));
    expect(averageLevel(halves, binHz)).toBeCloseTo(-40, 0);
  });
});
