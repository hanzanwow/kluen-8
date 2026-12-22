import { describe, expect, it } from 'vitest';
import { litSegments } from '../src/core/segments';
import { estimateTempo, songTempo } from '../src/core/tempo';

const RATE = 100; // energy frames per second
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** Kick on every beat, snare on 2 and 4, hats on eighths, over a noisy bed. */
function song(bpm: number, seconds: number, gain = 1) {
  const n = seconds * RATE;
  const low = new Float32Array(n), high = new Float32Array(n);
  for (let i = 0; i < n; i++) { low[i] = 0.002 * random(); high[i] = 0.002 * random(); }
  const hit = (band: Float32Array, time: number, level: number, decay: number) => {
    const start = Math.round(time * RATE);
    for (let i = start; i < Math.min(n, start + 30); i++) band[i] += level * Math.exp(-(i - start) / decay);
  };
  const beat = 60 / bpm;
  for (let b = 0; b * beat < seconds; b++) {
    hit(low, b * beat, 0.5, 6);
    if (b % 2) hit(high, b * beat, 0.3, 5);
    hit(high, b * beat, 0.05, 2);
    hit(high, (b + 0.5) * beat, 0.05, 2);
  }
  return { low: low.map((v) => v * gain), high: high.map((v) => v * gain) };
}

describe('estimateTempo', () => {
  it.each([78, 90, 100, 120, 128, 138])('measures a %i bpm beat', (bpm) => {
    const { low, high } = song(bpm, 12);
    expect(Math.abs(estimateTempo(low, high, RATE)! - bpm)).toBeLessThan(1);
  });
  it.each([64, 150, 174])('reads %i bpm as itself, exactly half or exactly double', (bpm) => {
    const { low, high } = song(bpm, 12);
    const found = estimateTempo(low, high, RATE)!;
    expect(Math.min(...[1, 0.5, 2].map((r) => Math.abs(found - bpm * r)))).toBeLessThan(1);
  });
  it('gives the same answer for a quiet recording', () => {
    const { low, high } = song(128, 12, 0.0001);
    expect(Math.abs(estimateTempo(low, high, RATE)! - 128)).toBeLessThan(1);
  });
  it('is not thrown off by sound starting from silence', () => {
    // Faint beats over a steady tone that switches on two seconds in.
    const low = new Float32Array(1000), high = new Float32Array(1000);
    for (let i = 200; i < 1000; i++) {
      const beat = 0.0015 * Math.exp(-((i - 200) % 60) / 3);
      low[i] = 0.0002 + beat * 0.1;
      high[i] = 0.0018 + beat;
    }
    expect(Math.abs(estimateTempo(low, high, RATE)! - 100)).toBeLessThan(1);
  });
  it('says nothing for a steady tone whose energy ripples slightly', () => {
    const tone = Float32Array.from({ length: 1200 }, (_, i) => 0.05 * (1 + 0.02 * Math.sin(2 * Math.PI * 0.2 * i)));
    expect(estimateTempo(tone, tone, RATE)).toBeNull();
  });
  it('says nothing for silence, steady noise or too little sound', () => {
    expect(estimateTempo(new Float32Array(1200), new Float32Array(1200), RATE)).toBeNull();
    const noise = () => Float32Array.from({ length: 1200 }, () => 0.1 + 0.05 * random());
    for (let i = 0; i < 20; i++) expect(estimateTempo(noise(), noise(), RATE)).toBeNull();
    const { low, high } = song(120, 3);
    expect(estimateTempo(low, high, RATE)).toBeNull();
  });
  it('says nothing for hits at random times', () => {
    let wrong = 0;
    for (let run = 0; run < 20; run++) {
      const low = new Float32Array(1200).fill(0.001);
      for (let t = 0; t < 1170; t += 20 + random() * 90) for (let i = 0; i < 20; i++) low[Math.floor(t) + i] += 0.5 * Math.exp(-i / 6);
      if (estimateTempo(low, low, RATE) !== null) wrong++;
    }
    expect(wrong).toBeLessThanOrEqual(3);
  });
});

describe('songTempo', () => {
  const join = (...parts: { low: Float32Array; high: Float32Array }[]) => ({
    low: Float32Array.from(parts.flatMap((p) => [...p.low])), high: Float32Array.from(parts.flatMap((p) => [...p.high])),
  });
  const drone = (seconds: number) => ({
    low: Float32Array.from({ length: seconds * RATE }, () => 0.1 + 0.05 * random()),
    high: Float32Array.from({ length: seconds * RATE }, () => 0.1 + 0.05 * random()),
  });
  it('finds the beat of a song with a long intro and break without drums', () => {
    const { low, high } = join(drone(40), song(124, 60), drone(30), song(124, 40));
    expect(Math.abs(songTempo(low, high, RATE)! - 124)).toBeLessThan(0.5);
  });
  it('follows the main part when another section has a different tempo', () => {
    const { low, high } = join(song(90, 30), song(120, 90));
    expect(Math.abs(songTempo(low, high, RATE)! - 120)).toBeLessThan(0.5);
  });
  it('says nothing for a recording without a beat, or one too short', () => {
    const { low, high } = drone(120);
    expect(songTempo(low, high, RATE)).toBeNull();
    expect(songTempo(low.slice(0, 300), high.slice(0, 300), RATE)).toBeNull();
  });
});

describe('seven-segment digits', () => {
  // a top, b upper right, c lower right, d bottom, e lower left, f upper left, g middle
  it('lights the right bars and leaves unused places dark', () => {
    expect(litSegments(110)).toEqual(['bc', 'bc', 'abcdef']);
    expect(litSegments(92)).toEqual(['', 'abcdfg', 'abdeg']);
    expect(litSegments(null)).toEqual(['', '', '']);
  });
});
