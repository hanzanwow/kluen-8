import { describe, expect, it } from 'vitest';
import { BandSplitter } from '../src/core/bands';

const RATE = 48000;
const sine = (hz: number, length = RATE / 2) => Float32Array.from({ length }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE));
/** Level of each band once the filters have settled, 1 for the full tone. Averaged, because samples can miss the peaks of a high tone. */
const levels = (hz: number) => new BandSplitter(RATE).split(sine(hz)).map((band) => {
  const settled = band.slice(RATE / 4);
  return Math.sqrt((2 * settled.reduce((sum, v) => sum + v * v, 0)) / settled.length);
});

describe('BandSplitter', () => {
  it.each([[60, 0], [1000, 1], [12000, 2]])('puts %i Hz in band %i at full level and almost none elsewhere', (hz, band) => {
    levels(hz).forEach((level, i) => (i === band ? expect(level).toBeGreaterThan(0.95) : expect(level).toBeLessThan(0.02)));
  });
  it('shares a tone on the border equally, 6 dB down', () => {
    const [low, mid] = levels(250), [, upper, high] = levels(4000);
    for (const level of [low, mid, upper, high]) expect(level).toBeCloseTo(0.5, 1);
  });
  it('gives the same sound in pieces as in one go, each piece starting with the three samples before it', () => {
    const sound = sine(300, 1000), whole = new BandSplitter(RATE).split(sound), pieces = new BandSplitter(RATE);
    pieces.split(sound.subarray(0, 437));
    pieces.split(sound.subarray(437, 437)); // nothing new
    pieces.split(sound.subarray(437, 600)).forEach((band, i) => expect(band).toEqual(whole[i].slice(437, 603)));
  });
});
