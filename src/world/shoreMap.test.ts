import { describe, expect, it } from 'vitest';
import { SHORE_MAX, SLOPE_STEP, buildShoreMap, buildSlopeMap, shoreDistance } from './shoreMap';
import { TerrainGrid, type LakeMeta } from './terrainData';

const CELL = 8;

/** A grid of `nx` x 5 vertices whose column i has height `h(i)` and water byte `w(i)`. */
function grid(nx: number, h: (i: number) => number, w: (i: number) => number): TerrainGrid {
  const nz = 5, heights = new Float32Array(nx * nz), water = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      heights[j * nx + i] = h(i);
      water[j * nx + i] = w(i);
    }
  }
  return new TerrainGrid(0, 0, CELL, nx, nz, heights, water);
}

const lake = (id: number, level: number): LakeMeta => ({ id, name: `lake ${id}`, level });
/** Metres from the waterline along the middle row. */
const row = (g: TerrainGrid, lakes: LakeMeta[]) => {
  const map = buildShoreMap(g, lakes);
  return Array.from({ length: g.nx }, (_, i) => shoreDistance(map.data[2 * g.nx + i]));
};

describe('the shore map', () => {
  it('gives the distance from the waterline: land above it, water below', () => {
    // Lake (level 100) under columns 0-19, 1.8 m deep at the shore; land from column 20, 1.56 m up and rising.
    const g = grid(30, (i) => (i < 20 ? 98.2 - 0.15 * CELL * (19 - i) : 101.56 + 2 * (i - 20)), (i) => (i < 20 ? 1 : 0));
    const d = row(g, [lake(1, 100)]);
    // The waterline crosses 1.8 / 3.36 of the way from column 19 to 20.
    const line = (19 + 1.8 / 3.36) * CELL;
    expect(d[20]).toBeCloseTo(20 * CELL - line, 1);
    expect(d[21]).toBeCloseTo(21 * CELL - line, 1);
    expect(d[19]).toBeCloseTo(19 * CELL - line, 1);
    expect(d[18]).toBeCloseTo(18 * CELL - line, 1);
    // Past the stored range: as far as it goes.
    expect(d[25]).toBeCloseTo(SHORE_MAX, 5);
    expect(d[5]).toBeCloseTo(-SHORE_MAX, 5);
  });

  it('reads low ground away from the lakes as far from any shore', () => {
    // A dry hollow 30 m below the lake's level, far from it (columns 20-29), and the lake at 0-4.
    const g = grid(30, (i) => (i < 5 ? 98 : i >= 20 ? 70 : 110), (i) => (i < 5 ? 1 : 0));
    const d = row(g, [lake(1, 100)]);
    for (let i = 20; i < 30; i++) expect(d[i], `column ${i}`).toBeCloseTo(SHORE_MAX, 5);
  });

  it('measures land between two lakes against the nearer, and never puts it under water', () => {
    // Lake 1 (level 200) under columns 0-9; ground cleared to 190 under a dam at 10-13; lake 2 (150) from 14.
    const g = grid(24, (i) => (i < 10 ? 198 : i < 14 ? 190 : 148), (i) => (i < 10 ? 1 : i < 14 ? 0 : 2));
    const d = row(g, [lake(1, 200), lake(2, 150)]);
    for (let i = 10; i < 14; i++) expect(d[i], `land column ${i}`).toBeGreaterThanOrEqual(0);
    for (const i of [9, 14]) expect(d[i], `lake column ${i}`).toBeLessThan(0);
    // Column 13 stands 40 m over lake 2 and 1.8 m off it in height: the line is near column 14.
    expect(d[13]).toBeGreaterThan(7);
    // Column 10 is below lake 1's level, but is land: the line hugs it.
    expect(d[10]).toBeLessThan(1);
  });
});

describe('the slope map', () => {
  it("gives each vertex the ground's slope in degrees, from the heights either side", () => {
    // Flat, then a 45° face (8 m up per 8 m cell), then a 60° one, then flat again.
    const h = (i: number) => (i <= 5 ? 0 : i <= 10 ? (i - 5) * CELL : 5 * CELL + (Math.min(i, 15) - 10) * CELL * Math.sqrt(3));
    const g = grid(20, h, () => 0);
    const slope = buildSlopeMap(g);
    const deg = (i: number) => slope[2 * g.nx + i] * SLOPE_STEP;
    expect(deg(2)).toBe(0);
    expect(deg(8)).toBeCloseTo(45, 0);
    expect(deg(13)).toBeCloseTo(60, 0);
    expect(deg(18)).toBe(0);
    // Where a face starts, the mean of the two sides.
    expect(deg(5)).toBeCloseTo((Math.atan(0.5) * 180) / Math.PI, 0);
    // The grid's own edges take the one side there is.
    expect(slope[2 * g.nx + 19] * SLOPE_STEP).toBe(0);
  });

  it('is the same along a face whatever way it looks', () => {
    // The 45° face across the grid (rising with j) instead of along it.
    const nx = 5, nz = 12, heights = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) heights[j * nx + i] = j * CELL;
    const slope = buildSlopeMap(new TerrainGrid(0, 0, CELL, nx, nz, heights, new Uint8Array(nx * nz)));
    expect(slope[6 * nx + 2] * SLOPE_STEP).toBeCloseTo(45, 0);
  });
});
