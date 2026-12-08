import { describe, expect, it } from 'vitest';
import { BANK } from './terrain.mjs';
import { BANK_DRY, BED_DEEP, paintBed } from './bed.mjs';

const lake = { id: 1, level: 196 };
/** A flat 5 x 5 grid of 16 m cells, all at one height and one water-map byte. */
const grid = (h, water) => ({
  minX: 0, minZ: 0, cell: 16, nx: 5, nz: 5,
  heights: new Float32Array(25).fill(h), water: new Uint8Array(25).fill(water),
});
const paint = (g, rgb) => {
  const px = [...rgb];
  const changed = paintBed(32, 32, px, g, lake);
  return { changed, px };
};
const DEEP_WATER = [68, 88, 93];
const SHALLOWS = [110, 185, 170];
const WOODS = [85, 92, 83];
const BARE_BANK = [150, 148, 134];
const near = (px, ref, tol) => px.every((v, c) => Math.abs(v - ref[c]) <= tol);

describe('painting the dry bed over the photo', () => {
  it('leaves land outside the lake alone, whatever the photo shows', () => {
    for (const rgb of [DEEP_WATER, SHALLOWS, WOODS]) expect(paint(grid(lake.level + 2, 0), rgb).changed).toBe(false);
  });

  it("paints the photo's water on our dry bed as bank", () => {
    for (const rgb of [DEEP_WATER, SHALLOWS]) {
      const { changed, px } = paint(grid(lake.level + 3, BANK | lake.id), rgb);
      expect(changed).toBe(true);
      expect(near(px, BANK_DRY, 40)).toBe(true);
      expect((px[1] + px[2]) / 2 - px[0]).toBeLessThan(8); // no longer reads as water
    }
  });

  it('keeps the real bank and plants above the water in the photo', () => {
    expect(paint(grid(lake.level + 9, BANK | lake.id), DEEP_WATER).changed).toBe(false);
    expect(paint(grid(lake.level + 6.5, BANK | lake.id), WOODS).changed).toBe(false);
    expect(paint(grid(lake.level + 6.5, BANK | lake.id), BARE_BANK).changed).toBe(false);
  });

  it("with the photo's lake under ours (the full lake), paints only under our water", () => {
    const full = { id: 1, level: 207.57 };
    const at = (h, water, rgb) => {
      const px = [...rgb];
      return { changed: paintBed(32, 32, px, grid(h, water), full), px };
    };
    // The bank the photo shows dry, now 1 m under our water: bed, darkening with depth.
    const under = at(full.level - 1, full.id, BARE_BANK);
    expect(under.changed).toBe(true);
    expect(at(full.level - 12, full.id, BARE_BANK).px).toEqual(BED_DEEP.map((v) => expect.closeTo(v, 0)));
    // Just over our water, whatever the photo shows, it stays.
    expect(at(full.level + 0.6, BANK | full.id, DEEP_WATER).changed).toBe(false);
    expect(at(full.level + 0.6, BANK | full.id, WOODS).changed).toBe(false);
  });

  it('turns the photo under our deep water into a plain dark bed', () => {
    const { px } = paint(grid(lake.level - 12, lake.id), [230, 232, 235]); // sun glint
    expect(near(px, BED_DEEP, 1)).toBe(true);
  });
});
