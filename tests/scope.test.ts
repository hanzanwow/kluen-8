import { describe, expect, it } from 'vitest';
import { afterglow, between, findTriggerOffset, stereoToXY } from '../src/core/scope';

describe('findTriggerOffset', () => {
  it('finds where the wave crosses zero going up', () => {
    expect(findTriggerOffset(Float32Array.of(0.5, -0.5, -0.2, 0.3, 0.8, -0.1), 6)).toBe(3);
  });
  it('ignores a falling crossing', () => {
    expect(findTriggerOffset(Float32Array.of(0.9, 0.4, -0.3, -0.8, -0.1, 0.2), 6)).toBe(5);
  });
  it('returns 0 when there is no crossing in the search range', () => {
    expect(findTriggerOffset(new Float32Array(6), 6)).toBe(0);
    expect(findTriggerOffset(Float32Array.of(0.5, 0.4, -0.3, 0.8), 3)).toBe(0);
  });
});

describe('between', () => {
  it('starts and ends on the samples themselves', () => {
    expect(between(9, 0.2, 0.7, -9, 0)).toBeCloseTo(0.2);
    expect(between(9, 0.2, 0.7, -9, 1)).toBeCloseTo(0.7);
  });
  it('follows a sine between its samples', () => {
    const at = (i: number) => Math.sin(i * 0.4);
    expect(between(at(2), at(3), at(4), at(5), 0.5)).toBeCloseTo(at(3.5), 2);
  });
});

describe('stereoToXY', () => {
  it('draws mono as a vertical line', () => {
    const p = stereoToXY(0.5, 0.5);
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(0.7071, 3);
  });
  it('leans left-only sound to the upper left, right-only to the upper right', () => {
    const l = stereoToXY(1, 0), r = stereoToXY(0, 1);
    expect(l.x).toBeCloseTo(-0.7071, 3);
    expect(l.y).toBeCloseTo(0.7071, 3);
    expect(r.x).toBeCloseTo(0.7071, 3);
    expect(r.y).toBeCloseTo(0.7071, 3);
  });
  it('draws out-of-phase sound as a horizontal line', () => {
    expect(stereoToXY(1, -1).y).toBeCloseTo(0);
  });
});

describe('afterglow', () => {
  it('starts at full strength and is gone at the end', () => {
    expect(afterglow(0, 4)).toBe(1);
    expect(afterglow(4, 4)).toBe(0);
  });
  it('only ever gets weaker', () => {
    const strengths = [0, 0.5, 1, 2, 3, 3.9].map((age) => afterglow(age, 4));
    expect(strengths).toEqual([...strengths].sort((a, b) => b - a));
    expect(new Set(strengths).size).toBe(6);
  });
  it('stays gone, also where no sound ever was', () => {
    expect(afterglow(9, 4)).toBe(0);
    expect(afterglow(Infinity, 4)).toBe(0);
  });
});
