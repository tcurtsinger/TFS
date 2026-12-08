import { describe, expect, it } from 'vitest';
import { placeLabel, type Box } from './mapLabels';

const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe('placeLabel', () => {
  it('puts a lone name to the right of its marker', () => {
    const s = placeLabel(100, 100, 80, 12, [], 400, 400, 8);
    expect(s).toMatchObject({ x: 108, y: 100, align: 'left' });
  });

  it('goes left near the right edge', () => {
    const s = placeLabel(380, 100, 80, 12, [], 400, 400, 8);
    expect(s.align).toBe('right');
    expect(s.box.x0).toBeGreaterThanOrEqual(0);
  });

  it('moves a second name off one already placed', () => {
    // Two markers 14 px apart vertically: the first name takes the right side.
    const first = placeLabel(100, 100, 80, 12, [], 400, 400, 8, 2);
    const second = placeLabel(100, 110, 80, 12, [first.box], 400, 400, 8, 2);
    expect(hits(first.box, second.box)).toBe(false);
  });

  it('keeps names off other markers', () => {
    const marker = { x0: 150, y0: 94, x1: 162, y1: 106 };
    const s = placeLabel(100, 100, 80, 12, [marker], 400, 400, 8);
    expect(hits(s.box, marker)).toBe(false);
  });
});
