import { describe, expect, it } from 'vitest';
import { TREE_SPACING, TREE_STRIDE, isCanopy, placeTrees, type TileInput } from './trees';

const WOODS = [52, 66, 46];
const SHADED_WOODS = [34, 40, 41];
const ROAD = [170, 166, 158];
const LAWN = [118, 140, 82];
const WATER = [68, 88, 93];

/** A 256 m tile of 4 m pixels, painted by `color(x, z)` (meters from its corner). */
function tile(color: (x: number, z: number) => number[], seed = 7): TileInput {
  const px = 64, size = 256;
  const pixels = new Uint8Array(px * px * 4);
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) pixels.set([...color(i * 4 + 2, j * 4 + 2), 255], (j * px + i) * 4);
  }
  return { pixels, px, x0: 1000, z0: -2000, size, seed };
}

const land = {
  heightAt: (x: number) => 250 + x * 0.01,
  waterLevelAt: () => null,
  structureAt: () => null,
};
const spots = Math.floor(256 / TREE_SPACING) ** 2;
const trees = (set: { count: number; data: Float32Array }) =>
  Array.from({ length: set.count }, (_, k) => set.data.subarray(k * TREE_STRIDE, (k + 1) * TREE_STRIDE));

describe('tree canopy in the photo', () => {
  it('is dark green woods, also in shade, and not roads, lawns or water', () => {
    expect(isCanopy(WOODS[0], WOODS[1], WOODS[2])).toBe(true);
    expect(isCanopy(SHADED_WOODS[0], SHADED_WOODS[1], SHADED_WOODS[2])).toBe(true);
    for (const c of [ROAD, LAWN, WATER]) expect(isCanopy(c[0], c[1], c[2]), String(c)).toBe(false);
  });
});

describe('placing trees on a photo tile', () => {
  it('fills woods, standing on the ground, tinted like the photo', () => {
    const set = placeTrees(tile(() => WOODS), land);
    expect(set.count).toBeGreaterThan(spots * 0.9);
    for (const [x, y, z, w, h, , r, g, b] of trees(set)) {
      expect(x).toBeGreaterThanOrEqual(1000);
      expect(x).toBeLessThan(1256);
      expect(z).toBeGreaterThanOrEqual(-2000);
      expect(z).toBeLessThan(-1744);
      expect(y).toBeCloseTo(land.heightAt(x) - 0.4, 3);
      expect(w).toBeGreaterThan(3);
      expect(h).toBeGreaterThan(3);
      expect([r, g, b].map((v) => Math.round(v * 255))).toEqual(WOODS);
    }
  });

  it('leaves roads, lawns and water in the photo bare', () => {
    for (const c of [ROAD, LAWN, WATER]) expect(placeTrees(tile(() => c), land).count, String(c)).toBe(0);
  });

  it('puts no tree on the lake or on a built structure', () => {
    const world = {
      ...land,
      waterLevelAt: (x: number) => (x < 1128 ? 196 : null),
      structureAt: (_x: number, z: number) => (z > -1800 ? 'Mansfield Dam' : null),
    };
    const set = placeTrees(tile(() => WOODS), world);
    expect(set.count).toBeGreaterThan(0);
    for (const [x, , z] of trees(set)) {
      expect(x).toBeGreaterThanOrEqual(1128);
      expect(z).toBeLessThanOrEqual(-1800);
    }
  });

  it('places the same trees every time, and any first share of them evenly', () => {
    const half = tile((x) => (x < 128 ? WOODS : ROAD));
    const a = placeTrees(half, land), b = placeTrees(half, land);
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    // Woods only in the west half; the first third of the trees still spread over all of it.
    const first = trees(a).slice(0, Math.floor(a.count / 3));
    const north = first.filter(([, , z]) => z < -1872).length;
    expect(north / first.length).toBeGreaterThan(0.35);
    expect(north / first.length).toBeLessThan(0.65);
  });
});
