import { describe, expect, it } from 'vitest';
import { envelopeAt, envelopeDot, curveLayout } from '../src/core/envelope';
import { noteForCode, noteToFreq, noteName } from '../src/core/notes';
import { dueSteps } from '../src/core/scheduler';
import { voiceToSteal } from '../src/core/voices';
import { dbToY, freqToX, xToFreq } from '../src/core/scale';
import { DEFAULT_STATE, parseState } from '../src/core/state';

describe('envelope', () => {
  const adsr = { attack: 1, decay: 1, sustain: 0.5, release: 1 };
  it('rises linearly through the attack', () => {
    expect(envelopeAt(adsr, -1, null)).toBe(0);
    expect(envelopeAt(adsr, 0.5, null)).toBeCloseTo(0.5);
    expect(envelopeAt(adsr, 1, null)).toBeCloseTo(1);
  });
  it('decays to the sustain level and stays', () => {
    expect(envelopeAt(adsr, 2, null)).toBeCloseTo(0.5034, 3);
    expect(envelopeAt(adsr, 60, null)).toBeCloseTo(0.5);
  });
  it('releases from the level reached, even mid-attack', () => {
    expect(envelopeAt(adsr, 0.5, 0.5)).toBeCloseTo(0.5);
    expect(envelopeAt(adsr, 1.5, 0.5)).toBeCloseTo(0.0034, 3);
  });
  it('ignores a release that has not happened yet', () => {
    expect(envelopeAt(adsr, 0.5, 9)).toBeCloseTo(0.5);
  });
  it('parks the dot at the end of sustain, then runs the release', () => {
    const { hold } = curveLayout(adsr);
    expect(envelopeDot(adsr, 99, null).x).toBeCloseTo(2 + hold);
    expect(envelopeDot(adsr, 99.5, 99).x).toBeCloseTo(2.5 + hold);
  });
});

describe('notes', () => {
  it('maps physical keys to semitones', () => {
    expect(noteForCode('KeyA', 4)).toBe(60);
    expect(noteForCode('KeyW', 4)).toBe(61);
    expect(noteForCode('KeyK', 4)).toBe(72);
    expect(noteForCode('KeyQ', 4)).toBeNull();
  });
  it('tunes to A440 and names notes', () => {
    expect(noteToFreq(69)).toBeCloseTo(440);
    expect(noteToFreq(60)).toBeCloseTo(261.626, 2);
    expect(noteName(60)).toBe('c4');
    expect(noteName(49)).toBe('c#3');
  });
});

describe('scheduler', () => {
  it('emits steps inside the horizon and wraps at 16', () => {
    const r = dueSteps({ step: 15, time: 1 }, 0.95, 1.2, 0.125);
    expect(r.events).toEqual([{ step: 15, time: 1 }, { step: 0, time: 1.125 }]);
    expect(r.next).toEqual({ step: 1, time: 1.25 });
  });
  it('skips missed steps after a stall and keeps the grid', () => {
    const r = dueSteps({ step: 0, time: 0 }, 1.05, 1.3, 0.25);
    expect(r.events).toEqual([{ step: 5, time: 1.25 }]);
  });
});

describe('voice stealing', () => {
  const v = (start: number, releasedAt: number | null) => ({ start, releasedAt });
  it('takes nothing while there is room', () => {
    expect(voiceToSteal([v(0, null)], 1, 2)).toBeNull();
  });
  it('prefers a released voice, otherwise the oldest', () => {
    const held = v(0, null), released = v(1, 1.5);
    expect(voiceToSteal([held, released], 2, 2)).toBe(released);
    expect(voiceToSteal([v(3, null), held], 4, 2)).toBe(held);
  });
  it('treats a future release as still held', () => {
    const old = v(0, null), seq = v(1, 9);
    expect(voiceToSteal([seq, old], 2, 2)).toBe(old);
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
});

describe('saved state', () => {
  it('falls back to defaults on missing or broken data', () => {
    expect(parseState(null)).toEqual(DEFAULT_STATE);
    expect(parseState('{oops')).toEqual(DEFAULT_STATE);
    expect(parseState('null')).toEqual(DEFAULT_STATE);
  });
  it('keeps valid values, clamps and rejects the rest', () => {
    const s = parseState(JSON.stringify({
      params: { cutoff: 1e9, attack: 'x', sustain: 0.25, oscA: 'triangle', oscB: 'laser' },
      pattern: [[60, 999, 'a', 60]],
    }));
    expect(s.params.cutoff).toBe(18000);
    expect(s.params.attack).toBe(DEFAULT_STATE.params.attack);
    expect(s.params.sustain).toBe(0.25);
    expect(s.params.oscA).toBe('triangle');
    expect(s.params.oscB).toBe(DEFAULT_STATE.params.oscB);
    expect(s.pattern).toHaveLength(16);
    expect(s.pattern[0]).toEqual([60]);
  });
});
