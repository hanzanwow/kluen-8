// These fail until you write the two TODO functions in src/core/scope.ts.
import { describe, expect, it } from 'vitest';
import { findTriggerOffset, stereoToXY } from '../src/core/scope';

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
