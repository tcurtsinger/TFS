import { describe, expect, it } from 'vitest';
import { Matrix4, Vector3, type InstancedMesh, type MeshLambertMaterial } from 'three';
import { GRAPHICS } from '../core/graphics';
import type { GroundPhotos } from './photos';
import {
  CEDAR, CLIFF_FROM, CLIFF_FULL, CLIFF_KEEP, LIVE_OAK, TREE_SPACING, TREE_STRIDE, Trees, canopyCover, cliffKeep, crownGeometry,
  farShare, instanceTint, isCanopy, placeTrees, slopeAt, type TileInput,
} from './trees';

const _m = new Matrix4();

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

describe('trees on cliff faces', () => {
  /** Ground rising east at `deg` degrees. */
  const face = (deg: number) => ({ ...land, heightAt: (x: number) => 250 + x * Math.tan((deg * Math.PI) / 180) });

  it('measures the slope under a tree', () => {
    for (const deg of [0, 30, 45, 60]) expect(slopeAt(face(deg), 1100, -1900)).toBeCloseTo(deg, 6);
  });

  it('keeps every tree up to CLIFF_FROM, fewer above, CLIFF_KEEP of them from CLIFF_FULL', () => {
    expect(cliffKeep(0)).toBe(1);
    expect(cliffKeep(CLIFF_FROM)).toBe(1);
    expect(cliffKeep((CLIFF_FROM + CLIFF_FULL) / 2)).toBeCloseTo((1 + CLIFF_KEEP) / 2, 6);
    expect(cliffKeep(CLIFF_FULL)).toBeCloseTo(CLIFF_KEEP, 6);
    expect(cliffKeep(80)).toBeCloseTo(CLIFF_KEEP, 6);
  });

  it('thins the woods on a cliff, not on a slope', () => {
    const flat = placeTrees(tile(() => WOODS), face(0)).count;
    expect(placeTrees(tile(() => WOODS), face(35)).count).toBe(flat);
    const cliff = placeTrees(tile(() => WOODS), face(60)).count;
    expect(cliff / flat).toBeGreaterThan(CLIFF_KEEP * 0.6);
    expect(cliff / flat).toBeLessThan(CLIFF_KEEP * 1.6);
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
  // are 0.9, 1.9 and 2.9 km off. The overview (8 m) is woods too: 256 pixels across a 2 km block.
  const px = 256;
  const woods = new Uint8Array(px * px * 4);
  for (let k = 0; k < px * px; k++) woods.set([...WOODS, 255], k * 4);
  const photos = {
    meta: { core: { minX: 0, minZ: 0, tiles: { size: 1024, px, nx: 4, nz: 1 } } },
    tilePixels: () => woods,
    overviewPixels: (_x: number, _z: number, size: number) => ({ pixels: woods, px: size / 8 }),
  } as unknown as GroundPhotos;
  const camera = { x: 100, y: 400, z: 500 } as never;
  const nearMeshes = (t: Trees) => (t.group.children as InstancedMesh[]).filter((m) => m.name === 'trees (tile)');
  const farMeshes = (t: Trees) => (t.group.children as InstancedMesh[]).filter((m) => m.name === 'trees (far block)');
  const grow = (t: Trees) => {
    for (let k = 0; k < 8; k++) t.update(camera);
    const meshes = nearMeshes(t);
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

  it('adds a far layer of 8-triangle crowns on high, past the near trees, and none on low', () => {
    const high = new Trees(photos, land, GRAPHICS.high.trees);
    grow(high);
    // Two 2 km blocks: the camera's (its far side is 1.9 km off, inside the fade) and the next.
    expect(farMeshes(high).map((m) => m.geometry.index!.count / 3)).toEqual([8, 8]);
    expect(high.farDrawn).toBeGreaterThan(1000);
    const low = new Trees(photos, land, GRAPHICS.low.trees);
    grow(low);
    expect(farMeshes(low)).toEqual([]);
    // Switching to low frees the far blocks; back on high they return.
    high.setLevel(GRAPHICS.low.trees);
    grow(high);
    expect(farMeshes(high)).toEqual([]);
    high.setLevel(GRAPHICS.high.trees);
    grow(high);
    expect(farMeshes(high).length).toBe(2);
  });
});

describe('trees on the real crowns of the sharp squares', () => {
  // One 1 km tile of woods (4 m pixels) in 256 m sharp squares of 768 pixels (the 33 cm photos):
  // 4 x 4 squares to the tile, each with lone crowns on a lawn every 32 m.
  const px = 256;
  const woods = new Uint8Array(px * px * 4);
  for (let k = 0; k < px * px; k++) woods.set([...WOODS, 255], k * 4);
  const sharpPx = 768, m = 256 / sharpPx;
  const crowns = new Uint8Array(sharpPx * sharpPx * 4);
  for (let j = 0; j < sharpPx; j++) {
    for (let i = 0; i < sharpPx; i++) {
      const x = ((i + 0.5) * m) % 32, z = ((j + 0.5) * m) % 32;
      crowns.set([...(Math.hypot(x - 16, z - 16) < 4 ? WOODS : LAWN), 255], (j * sharpPx + i) * 4);
    }
  }
  const tiles = Array.from({ length: 16 }, (_, q) => Math.floor(q / 4) * 4 + (q % 4));
  const photos = {
    meta: {
      core: { minX: 0, minZ: 0, tiles: { size: 1024, px, nx: 1, nz: 1 } },
      sharp: { size: 256, px: sharpPx, nx: 4, nz: 4, tiles },
    },
    tilePixels: () => woods,
    overviewPixels: () => null,
    sharp: { pixels: () => crowns },
  } as unknown as GroundPhotos;
  const camera = { x: 500, y: 300, z: 500 } as never;

  it('builds a tile again once, when all 16 of its squares have their crowns, and stands trees on them', () => {
    const t = new Trees(photos, land, GRAPHICS.high.trees);
    const blocks = (t as unknown as { blocks: Map<number, { mesh: InstancedMesh; trees: number; sharp?: number }> }).blocks;
    const meshes = new Set<InstancedMesh>();
    for (let k = 0; k < 80; k++) {
      t.update(camera);
      const b = blocks.get(0);
      if (b) meshes.add(b.mesh);
    }
    const block = blocks.get(0)!;
    expect(block.sharp).toBe(0xffff);
    // Built on the spots first, then once on the crowns (not once for each square).
    expect(meshes.size).toBe(2);
    // One tree a crown: 8 x 8 crowns in each of the 16 squares.
    expect(block.trees).toBe(16 * 64);
  });
});

describe('the far layer', () => {
  it('goes on over the ring of hills past the detailed area, fully grown there, and not on low', () => {
    // The detailed area: one row of four 1 km tiles of woods; the ring photo (32 m) round it, woods too.
    const px = 256;
    const woods = new Uint8Array(px * px * 4);
    for (let k = 0; k < px * px; k++) woods.set([...WOODS, 255], k * 4);
    const photos = {
      meta: {
        core: { minX: 0, minZ: 0, tiles: { size: 1024, px, nx: 4, nz: 1 } },
        ring: { minX: -8192, minZ: -8192, maxX: 12288, maxZ: 9216, width: 640, height: 544, file: 'ring.jpg' },
      },
      tilePixels: () => woods,
      overviewPixels: (_x: number, _z: number, size: number) => ({ pixels: woods, px: size / 8 }),
      ringPixels: (_x: number, _z: number, size: number) => ({ pixels: woods, px: size / 32 }),
    } as unknown as GroundPhotos;
    // Over the detailed area, 100 m in from its west edge.
    const camera = { x: 100, y: 400, z: 500 } as never;
    const ringMeshes = (t: Trees) => (t.group.children as InstancedMesh[]).filter((m) => m.name === 'trees (ring block)');
    const high = new Trees(photos, land, GRAPHICS.high.trees);
    for (let k = 0; k < 80; k++) high.update(camera);
    const ring = ringMeshes(high);
    // Blocks of 2 km out to 8 km: many past the edge, each drawing trees with the fully grown crowns.
    expect(ring.length).toBeGreaterThan(10);
    for (const m of ring) {
      expect(m.count).toBeGreaterThan(0);
      expect((m.material as MeshLambertMaterial).name).toBe('tree crowns (ring)');
      // Wholly outside the detailed area (0..4096 x 0..1024).
      const p = new Vector3();
      for (let i = 0; i < m.count; i++) {
        p.setFromMatrixPosition((m.getMatrixAt(i, _m), _m));
        expect(p.x < 0 || p.x > 4096 || p.z < 0 || p.z > 1024).toBe(true);
      }
    }
    // The block just west of the camera, inside the near trees' range, is there too: no near trees stand on the ring.
    const west = ring.filter((m) => {
      const c = new Vector3();
      for (let i = 0; i < m.count; i++) {
        m.getMatrixAt(i, _m);
        c.setFromMatrixPosition(_m);
        if (c.x < 0 && c.x > -2048 && c.z > 0 && c.z < 2048) return true;
      }
      return false;
    });
    expect(west.length).toBe(1);
    const low = new Trees(photos, land, GRAPHICS.low.trees);
    for (let k = 0; k < 80; k++) low.update(camera);
    expect(ringMeshes(low)).toEqual([]);
  });

  it('places fewer, bigger crowns from the 8 m overview, keeping the woods about as full', () => {
    const near = placeTrees(tile(() => WOODS), land);
    const far = placeTrees({ ...tile(() => WOODS, 7, 8), spacing: 18, scale: 1.3 }, land);
    // A quarter of the spots ...
    expect(far.count / near.count).toBeGreaterThan(0.18);
    expect(far.count / near.count).toBeLessThan(0.32);
    // ... with crowns 1.3 times as wide.
    const width = (s: typeof near) => {
      let w = 0;
      for (let k = 0; k < s.count; k++) w += s.data[k * TREE_STRIDE + 3];
      return w / s.count;
    };
    expect(width(far) / width(near)).toBeCloseTo(1.3, 1);
  });

  it('plants trees from the 32 m ring photo by how much of each pixel is canopy', () => {
    // Dark woods are all canopy; lighter mixes of trees and grass, less; roads and bare red ground, none.
    const DARK_WOODS = [62, 72, 58], SAVANNA = [112, 122, 100], BARE = [128, 118, 104];
    expect(canopyCover(...(DARK_WOODS as [number, number, number]))).toBe(1);
    const some = canopyCover(...(SAVANNA as [number, number, number]));
    expect(some).toBeGreaterThan(0.2);
    expect(some).toBeLessThan(0.5);
    expect(canopyCover(...(BARE as [number, number, number]))).toBeLessThan(some / 3);
    expect(canopyCover(...(ROAD as [number, number, number]))).toBe(0);
    // A 1 km square of 32 m pixels, trees every 24 m: every spot in the woods, a share in the savanna.
    const square = (c: number[]): TileInput => {
      const pixels = new Uint8Array(32 * 32 * 4);
      for (let k = 0; k < 32 * 32; k++) pixels.set([...c, 255], k * 4);
      return { pixels, px: 32, x0: 1000, z0: -2000, size: 1024, seed: 7, spacing: 24 };
    };
    const woods = placeTrees(square(DARK_WOODS), land), savanna = placeTrees(square(SAVANNA), land);
    expect(woods.count).toBe(42 * 42);
    expect(savanna.count / woods.count).toBeCloseTo(some, 1);
    // Their color is the woods', darker than the mix the pixel shows.
    const lum = (s: typeof woods) => (s.data[6] + s.data[7] + s.data[8]) / 3;
    expect(lum(savanna) * 255).toBeLessThan(90);
    expect(lum(savanna) * 255).toBeGreaterThan(75);
  });

  it('plants nothing off the photo (pixels with no alpha)', () => {
    const t = tile(() => WOODS, 7, 8);
    t.pixels = new Uint8Array(t.pixels.length);
    expect(placeTrees(t, land).count).toBe(0);
  });

  it('draws a falling share of each block with distance, and cheap crowns', () => {
    expect(farShare(2_500, 6_000)).toBe(1);
    expect(farShare(4_500, 6_000)).toBeLessThan(1);
    expect(farShare(6_000, 6_000)).toBeCloseTo(0.5);
    const g = crownGeometry('far');
    expect(g.index!.count / 3).toBe(8);
    expect(g.getAttribute('position').count).toBe(6);
  });
});
