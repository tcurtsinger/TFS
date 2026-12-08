import { describe, expect, it } from 'vitest';
import { scoreLanding } from './landingChallenge';
import { formatDistance, formatTime } from './activity';

const touchdown = (over: Partial<{ sinkRate: number; pitch: number; bank: number; x: number; z: number }> = {}) => ({
  type: 'touchdown' as const,
  sinkRate: 0.5,
  airspeed: 14,
  pitch: (5 * Math.PI) / 180,
  bank: 0,
  x: 0,
  z: 0,
  onWater: true,
  ...over,
});

describe('scoreLanding', () => {
  it('gives full marks for a gentle, level touchdown on the mark', () => {
    // 0.5 m/s is ~98 fpm: under the 120 fpm that earns full sink marks.
    expect(scoreLanding(touchdown(), 0, 0).total).toBe(100);
  });

  it('takes sink marks away between 120 and 600 fpm', () => {
    const hard = scoreLanding(touchdown({ sinkRate: 3.5 }), 0, 0); // ~690 fpm
    expect(hard.sink).toBe(0);
    const mid = scoreLanding(touchdown({ sinkRate: 1.83 }), 0, 0); // ~360 fpm
    expect(mid.sink).toBeGreaterThan(15);
    expect(mid.sink).toBeLessThan(25);
  });

  it('scores distance from the mark, nothing past 300 m', () => {
    expect(scoreLanding(touchdown({ x: 20 }), 0, 0).distance).toBe(40);
    expect(scoreLanding(touchdown({ x: 300, z: 100 }), 0, 0).distance).toBe(0);
  });

  it('wants the nose slightly up and the wings level', () => {
    expect(scoreLanding(touchdown({ pitch: (-5 * Math.PI) / 180 }), 0, 0).attitude).toBe(10);
    expect(scoreLanding(touchdown({ bank: (15 * Math.PI) / 180 }), 0, 0).attitude).toBe(10);
  });
});

describe('formatting', () => {
  it('formats times and distances', () => {
    expect(formatTime(65.9)).toBe('1:05');
    expect(formatTime(-3)).toBe('0:00');
    expect(formatDistance(1840)).toBe('1.8 km');
    expect(formatDistance(347)).toBe('350 m');
  });
});
