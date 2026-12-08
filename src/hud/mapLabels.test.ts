import { describe, expect, it } from 'vitest';
import { placeLabel, type Box } from './mapLabels';

const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

describe('placeLabel', () => {
  it('puts a lone name to the right of its marker', () => {
    const s = placeLabel(100, 100, 80, 12, [], 400, 400, 8);
    expect(s).toMatchObject({ x: 108, y: 100, align: 'left' });
  });

  it('goes left near the right edge', () => {
    const marker = { x0: 374, y0: 94, x1: 386, y1: 106 };
    const s = placeLabel(380, 100, 80, 12, [marker], 400, 400, 8);
    expect(s.align).toBe('right');
    expect(s.box.x0).toBeGreaterThanOrEqual(0);
  });

  it('slides a name back onto the map rather than clip it', () => {
    // Marker in a corner, both sides taken: whatever spot wins stays inside the map.
    const marker = { x0: 4, y0: 4, x1: 16, y1: 16 };
    const s = placeLabel(10, 10, 120, 12, [marker, { x0: 18, y0: 0, x1: 200, y1: 20 }], 200, 200, 8);
    expect(s.box.x0).toBeGreaterThanOrEqual(0);
    expect(s.box.y0).toBeGreaterThanOrEqual(0);
    expect(s.box.x1).toBeLessThanOrEqual(200);
    expect(s.box.y1).toBeLessThanOrEqual(200);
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
