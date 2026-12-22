import { describe, expect, it } from 'vitest';
import { correlation, kWeighting, LoudnessMeter, truePeakTaps } from '../src/core/loudness';
import { ANALYSER_OFFSET, dbToY, freqToX, logColumns, xToFreq } from '../src/core/scale';

describe('K-weighting', () => {
  it('matches the filter table in ITU-R BS.1770 at 48 kHz', () => {
    const [shelf, highpass] = kWeighting(48000);
    [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]
      .forEach((v, i) => expect(shelf[i]).toBeCloseTo(v, 6));
    [1, -2, 1, -1.99004745483398, 0.99007225036621].forEach((v, i) => expect(highpass[i]).toBeCloseTo(v, 6));
  });
});

describe('LoudnessMeter', () => {
  const play = (meter: LoudnessMeter, lufs: number, seconds: number) => {
    const weighted = 10 ** ((lufs + 0.691) / 10);
    for (let i = 0; i < seconds * 10; i++) meter.add(weighted, 0);
  };
  it('ignores quiet passages in the integrated value (EBU Tech 3341, case 3)', () => {
    const m = new LoudnessMeter();
    play(m, -36, 10); play(m, -23, 60); play(m, -36, 10);
    expect(m.integrated).toBeCloseTo(-23, 1);
    expect(m.shortTerm).toBeCloseTo(-36, 1);
  });
  it('is not dragged down by silence', () => {
    const m = new LoudnessMeter();
    play(m, -20, 5); play(m, -200, 30);
    expect(m.integrated!).toBeCloseTo(-20, 0);
    expect(m.momentary).toBeNull();
  });
  it('reacts within 0.4 s for momentary and 3 s for short-term', () => {
    const m = new LoudnessMeter();
    play(m, -40, 5); play(m, -20, 0.4);
    expect(m.momentary).toBeCloseTo(-20, 1);
    expect(m.shortTerm!).toBeLessThan(-28);
    play(m, -20, 2.6);
    expect(m.shortTerm).toBeCloseTo(-20, 1);
  });
  it('keeps the highest true peak until reset', () => {
    const m = new LoudnessMeter();
    expect(m.truePeak).toBeNull();
    m.add(0.1, 0.5); m.add(0.1, 0.25);
    expect(m.truePeak).toBeCloseTo(-6.02, 2);
    m.reset();
    expect([m.truePeak, m.integrated, m.momentary, m.shortTerm]).toEqual([null, null, null, null]);
  });
});

describe('true peak', () => {
  it('finds the crest between samples', () => {
    // A quarter-rate sine at 45 degrees: every sample is +-0.3536 but the wave reaches 0.5.
    const x = Array.from({ length: 200 }, (_, i) => 0.5 * Math.sin((Math.PI / 2) * i + Math.PI / 4));
    let peak = 0;
    for (const taps of truePeakTaps()) {
      for (let i = 60; i < 140; i++) peak = Math.max(peak, Math.abs(taps.reduce((s, t, k) => s + t * x[i - k], 0)));
    }
    expect(20 * Math.log10(peak)).toBeCloseTo(-6.02, 1);
  });
});

describe('correlation', () => {
  it('goes from +1 in phase to -1 out of phase', () => {
    expect(correlation(0.1, 0.1, 0.1)).toBeCloseTo(1);
    expect(correlation(0.1, 0.1, -0.1)).toBeCloseTo(-1);
    expect(correlation(0.4, 0.1, 0.1)).toBeCloseTo(0.5);
  });
  it('is unknown in silence and zero when only one side plays', () => {
    expect(correlation(0, 0, 0)).toBeNull();
    expect(correlation(0.1, 0, 0)).toBe(0);
  });
});

describe('graph scales', () => {
  it('spreads each decade evenly', () => {
    expect(freqToX(20, 300)).toBeCloseTo(0);
    expect(freqToX(200, 300)).toBeCloseTo(100);
    expect(freqToX(20000, 300)).toBeCloseTo(300);
    expect(xToFreq(200, 300)).toBeCloseTo(2000);
  });
  it('puts loud at the top and clamps silence', () => {
    expect(dbToY(0, 100)).toBe(0);
    expect(dbToY(-45, 100)).toBe(50);
    expect(dbToY(-Infinity, 100)).toBe(100);
  });
  it('keeps a lone high harmonic when many bins share a column', () => {
    const power = new Float32Array(4096);
    power[3000] = 1; // 3000 * 5.86 Hz = 17.6 kHz
    const columns = logColumns(power, 5.859375, new Float32Array(100));
    expect(Math.max(...columns)).toBeCloseTo(0);
    expect(columns.indexOf(Math.max(...columns))).toBe(98);
  });
  it('compensates the analyser window so a full-scale sine reads 0 dB', () => {
    expect(ANALYSER_OFFSET).toBeCloseTo(13.56, 2);
  });
});
