import { describe, expect, it } from 'vitest';
import type { InstancedMesh, MeshLambertMaterial } from 'three';
import { GRAPHICS } from '../core/graphics';
import type { GroundPhotos } from './photos';
import { CEDAR, LIVE_OAK, TREE_SPACING, TREE_STRIDE, Trees, instanceTint, isCanopy, placeTrees, type TileInput } from './trees';

/** Canopy limits of the NAIP photos (tools/bake-imagery/naip.mjs NAIP_CANOPY). */
const NAIP = { lum: 105, dark: 80 };
/** Woods in the NAIP photos: lighter than in the USGS ones. */
const NAIP_WOODS = [86, 97, 84];

const WOODS = [52, 66, 46];
const SHADED_WOODS = [34, 40, 41];
const ROAD = [170, 166, 158];
const LAWN = [118, 140, 82];
const WATER = [68, 88, 93];

/** A 256 m tile of `m` m pixels (4 by default), painted by `color(x, z)` (meters from its corner). */
function tile(color: (x: number, z: number) => number[], seed = 7, m = 4): TileInput {
  const size = 256, px = size / m;
  const pixels = new Uint8Array(px * px * 4);
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) pixels.set([...color((i + 0.5) * m, (j + 0.5) * m), 255], (j * px + i) * 4);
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

  it('follows the limits of each set of photos', () => {
    expect(isCanopy(NAIP_WOODS[0], NAIP_WOODS[1], NAIP_WOODS[2])).toBe(false);
    expect(isCanopy(NAIP_WOODS[0], NAIP_WOODS[1], NAIP_WOODS[2], NAIP)).toBe(true);
    for (const c of [ROAD, LAWN, WATER]) expect(isCanopy(c[0], c[1], c[2], NAIP), String(c)).toBe(false);
  });

  it('reads sharper photos in the same 4 m patches', () => {
    // Woods with 6 m clearings every 18 m, at 4 m, 2 m and 1 m per pixel.
    const woods = (x: number, z: number) => ((x % 18) < 6 && (z % 18) < 6 ? ROAD : WOODS);
    const [at4, at2, at1] = [4, 2, 1].map((m) => placeTrees(tile(woods, 7, m), land).count);
    // The 2 m and 1 m photos agree; 4 m pixels catch a clearing's edges a little differently.
    expect(Math.abs(at1 - at2)).toBeLessThan(at2 * 0.05);
    expect(Math.abs(at2 - at4)).toBeLessThan(at4 * 0.15);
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

describe('cedars and live oaks', () => {
  it('mixes about six cedars to four live oaks, the oaks broader and lower for their width', () => {
    const all = trees(placeTrees(tile(() => WOODS), land));
    const oaks = all.filter((t) => t[9] === LIVE_OAK), cedars = all.filter((t) => t[9] === CEDAR);
    expect(oaks.length + cedars.length).toBe(all.length);
    expect(oaks.length / all.length).toBeGreaterThan(0.3);
    expect(oaks.length / all.length).toBeLessThan(0.5);
    const mean = (ts: Float32Array[], f: (t: Float32Array) => number) => ts.reduce((a, t) => a + f(t), 0) / ts.length;
    expect(mean(oaks, (t) => t[3])).toBeGreaterThan(1.3 * mean(cedars, (t) => t[3]));
    expect(mean(oaks, (t) => t[4] / t[3])).toBeLessThan(mean(cedars, (t) => t[4] / t[3]));
  });

  it('tells the shader the kind by the sign of the tint, darker and bluer for a cedar', () => {
    const photo = [52 / 255, 66 / 255, 46 / 255];
    const entry = (kind: number) => [0, 0, 0, 6, 7, 0, ...photo, kind];
    const cedar = instanceTint(entry(CEDAR)), oak = instanceTint(entry(LIVE_OAK));
    expect(cedar.every((v) => v > 0)).toBe(true);
    expect(oak.every((v) => v < 0)).toBe(true);
    expect(cedar[0] / cedar[2]).toBeLessThan(oak[0] / oak[2]);
    expect(cedar[1]).toBeLessThan(-oak[1]);
  });
});

describe('trees by graphics level', () => {
  // A row of four 1 km photo tiles of woods (4 m pixels); the camera over the first, so the others
  // are 0.9, 1.9 and 2.9 km off.
  const px = 256;
  const woods = new Uint8Array(px * px * 4);
  for (let k = 0; k < px * px; k++) woods.set([...WOODS, 255], k * 4);
  const photos = {
    meta: { core: { minX: 0, minZ: 0, tiles: { size: 1024, px, nx: 4, nz: 1 } } },
    tilePixels: () => woods,
  } as unknown as GroundPhotos;
  const camera = { x: 100, y: 400, z: 500 } as never;
  const grow = (t: Trees) => {
    for (let k = 0; k < 8; k++) t.update(camera);
    const meshes = t.group.children as InstancedMesh[];
    return {
      tiles: meshes.filter((m) => m.count > 0).length,
      nearTriangles: meshes[0].geometry.index!.count / 3,
      leaves: 'TREE_LEAVES' in (meshes[0].material as MeshLambertMaterial).defines!,
    };
  };

  it('draws fewer, plainer trees on low: a shorter range, 80-triangle crowns, no leaf clumps', () => {
    const high = new Trees(photos, land, GRAPHICS.high.trees);
    const low = new Trees(photos, land, GRAPHICS.low.trees);
    // 180-triangle crowns (80 on low) and a 12-triangle trunk near the camera.
    expect(grow(high)).toEqual({ tiles: 3, nearTriangles: 192, leaves: true });
    expect(grow(low)).toEqual({ tiles: 2, nearTriangles: 92, leaves: false });
    // About half the triangles over thick woods.
    expect(low.triangles).toBeLessThan(high.triangles * 0.6);
  });

  it('changes level in flight', () => {
    const t = new Trees(photos, land, GRAPHICS.high.trees);
    const high = grow(t), drawn = t.drawn;
    t.setLevel(GRAPHICS.low.trees);
    expect(grow(t)).toEqual({ tiles: 2, nearTriangles: 92, leaves: false });
    expect(t.drawn).toBeLessThan(drawn);
    t.setLevel(GRAPHICS.high.trees);
    expect(grow(t)).toEqual(high);
    expect(t.drawn).toBe(drawn);
  });
});
