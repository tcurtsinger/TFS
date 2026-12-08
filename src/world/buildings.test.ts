import { describe, expect, it } from 'vitest';
import { decodeTile, encodeTile, Kind, Roof, type BuildingIndex, type Footprint } from './buildingData';
import { Buildings, PITCH, roofHeightAt, roofOf, standBuilding, type Ground } from './buildings';
import { wound } from './footprint';
import type { ImageryMeta } from './photos';
import { GRAPHICS } from '../core/graphics';

type Fs = { readFileSync(path: URL, enc?: string): Uint8Array | string };

const LEVEL = 196.23;
/** Flat land at 230 m, with the lake (at LEVEL) everywhere x < 0. */
const ground: Ground = {
  heightAt: (x) => (x < 0 ? 180 : 230),
  waterLevelAt: (x) => (x < 0 ? LEVEL : null),
};
const house = (x: number, z: number, w = 14, d = 10, over: Partial<Footprint> = {}): Footprint => ({
  ring: Float32Array.from(wound([x, z, x + w, z, x + w, z + d, x, z + d])),
  kind: Kind.House, roof: Roof.Auto, height: 0, ...over,
});

describe('standBuilding', () => {
  it('stands a house on its lowest ground, roof top at its measured height, hipped to a ridge', () => {
    const b = standBuilding(house(100, 100, 14, 10, { height: 8 }), ground, LEVEL, 1)!;
    expect(b.base).toBeCloseTo(230 - 0.5);
    // The roof is worked out when first needed.
    expect(b.inset).toBeNaN();
    const roof = roofOf(b)!;
    // A 10 m wide house hips in 5 m, up to a ridge (no flat top); ridge at 230 + 8.
    expect(b.inset).toBeCloseTo(5);
    expect(roof.tops).toEqual([]);
    expect(b.eaves + b.inset * PITCH).toBeCloseTo(238);
    expect(b.house).toBe(true);
  });

  it('gives a house with no measured height a storey or two of walls under its roof', () => {
    const one = standBuilding(house(100, 100, 14, 10), ground, LEVEL, 1)!;
    roofOf(one);
    expect([3, 5.9].map((w) => +(230 + w).toFixed(1))).toContain(+one.eaves.toFixed(1));
    // Room for a row of windows: the eaves a storey up.
    expect(one.eaves - 230).toBeGreaterThanOrEqual(2.7);
  });

  it('keeps the eaves above the highest ground on a slope', () => {
    const slope: Ground = { heightAt: (x) => 230 + (x - 100) * 0.5, waterLevelAt: () => null };
    const b = standBuilding(house(100, 100, 14, 10, { height: 5 }), slope, LEVEL, 1)!;
    roofOf(b);
    expect(b.eaves).toBeGreaterThanOrEqual(237 + 2.7);
    expect(b.base).toBeCloseTo(229.5);
  });

  it('gives big buildings and tagged ones flat roofs, and names them', () => {
    expect(roofOf(standBuilding(house(100, 100, 50, 40, { kind: Kind.Unknown }), ground, LEVEL, 1)!)).toBeNull();
    expect(roofOf(standBuilding(house(100, 100, 14, 10, { roof: Roof.Flat }), ground, LEVEL, 1)!)).toBeNull();
    expect(standBuilding(house(100, 100, 30, 20, { kind: Kind.Unknown }), ground, LEVEL, 1)!.house).toBe(false);
  });

  it('leaves out boathouses on the water and docks on the dry bed', () => {
    expect(standBuilding(house(-30, 100), ground, LEVEL, 1)).toBeNull();
    // On land 10 m from the water, but only 3 m above the lake: below full pool.
    const bank: Ground = { heightAt: (x) => (x < 0 ? 180 : LEVEL + 3), waterLevelAt: (x) => (x < 0 ? LEVEL : null) };
    expect(standBuilding(house(10, 100, 8, 8), bank, LEVEL, 1)).toBeNull();
    // ...but a house as low beside another lake (Lake Austin's level) stays.
    const austin: Ground = { heightAt: (x) => (x < 0 ? 140 : 151), waterLevelAt: (x) => (x < 0 ? 148 : null) };
    expect(standBuilding(house(10, 100, 8, 8), austin, LEVEL, 1)).not.toBeNull();
  });

  it('is solid: the roof height inside, nothing outside', () => {
    const b = standBuilding(house(100, 100, 14, 10, { height: 8 }), ground, LEVEL, 1)!;
    expect(roofHeightAt(b, 99, 105)).toBe(-Infinity);
    expect(roofHeightAt(b, 100.01, 105)).toBeCloseTo(b.eaves, 1);
    expect(roofHeightAt(b, 107, 105)).toBeCloseTo(238, 1);
  });
});

describe('Buildings', () => {
  it('finds buildings through its grid, and names houses and buildings', () => {
    const grid = { minX: 0, minZ: 0, size: 1024, nx: 2, nz: 1 };
    const a = [house(100, 100), house(130, 100)];
    const b = [house(1500, 300, 60, 40, { kind: Kind.Other })];
    const t0 = encodeTile(a, 0, 0), t1 = encodeTile(b, 1024, 0);
    const bytes = new Uint8Array(t0.length + t1.length);
    bytes.set(t0);
    bytes.set(t1, t0.length);
    const index: BuildingIndex = { version: 1, credit: '', grid, file: '', tiles: [[0, 2], [t0.length, 1]] };
    const bs = new Buildings({ index, bytes }, ground, LEVEL, null);
    expect(bs.count).toBe(3);
    expect(bs.nameAt(107, 105)).toBe('a house');
    expect(bs.nameAt(137, 105)).toBe('a house');
    expect(bs.nameAt(120, 105)).toBeNull();
    expect(bs.nameAt(1530, 320)).toBe('a building');
    expect(bs.heightAt(107, 105)).toBeGreaterThan(230 + 2.4);
    expect(bs.heightAt(120, 105)).toBe(-Infinity);
    bs.dispose();
  });
});

describe('buildings by graphics level', () => {
  it('builds out to the range, and drops or adds tiles when it changes', () => {
    // A house in each of four 1 km tiles in a row; the camera over the first, so the others are
    // 0.9, 1.9 and 2.9 km off.
    const grid = { minX: 0, minZ: 0, size: 1024, nx: 4, nz: 1 };
    const parts = [0, 1, 2, 3].map((i) => encodeTile([house(i * 1024 + 300, 300)], i * 1024, 0));
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    const tiles: [number, number][] = [];
    parts.reduce((at, p) => (bytes.set(p, at), tiles.push([at, 1]), at + p.length), 0);
    const index: BuildingIndex = { version: 1, credit: '', grid, file: '', tiles };
    const camera = { x: 100, y: 400, z: 500 } as never;
    const shown = (bs: Buildings) => {
      for (let k = 0; k < 8; k++) bs.update(camera);
      return bs.group.children.length;
    };
    expect(shown(new Buildings({ index, bytes }, ground, LEVEL, null, GRAPHICS.high.buildingRadius))).toBe(4);
    const bs = new Buildings({ index, bytes }, ground, LEVEL, null, GRAPHICS.low.buildingRadius);
    expect(shown(bs)).toBe(3);
    // A tile goes once its middle is a tile past the range.
    bs.setRange(1_000);
    expect(shown(bs)).toBe(2);
    bs.setRange(GRAPHICS.high.buildingRadius);
    expect(shown(bs)).toBe(4);
  });
});

describe('baked buildings', async () => {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as Fs;
  const dir = new URL('../../public/', import.meta.url);
  const index = JSON.parse(fs.readFileSync(new URL('buildings/buildings.json', dir), 'utf8') as string) as BuildingIndex;
  const imagery = JSON.parse(fs.readFileSync(new URL('imagery/imagery.json', dir), 'utf8') as string) as ImageryMeta;
  const bytes = fs.readFileSync(new URL(`buildings/${index.file}`, dir)) as Uint8Array;

  it("are grouped on the photos' detail tiles", () => {
    const { core } = imagery;
    expect(index.grid).toEqual({ minX: core.minX, minZ: core.minZ, size: core.tiles.size, nx: core.tiles.nx, nz: core.tiles.nz });
    expect(index.tiles).toHaveLength(core.tiles.nx * core.tiles.nz);
  });

  it('decode, every footprint in its tile, in under 1 MB', () => {
    const { minX, minZ, size, nx } = index.grid;
    let total = 0;
    index.tiles.forEach(([offset, count], t) => {
      const i = t % nx, j = (t - i) / nx;
      const x0 = minX + i * size, z0 = minZ + j * size;
      for (const f of decodeTile(bytes, offset, count, x0, z0)) {
        let cx = 0, cz = 0;
        for (let k = 0; k < f.ring.length; k += 2) (cx += f.ring[k]), (cz += f.ring[k + 1]);
        cx /= f.ring.length / 2;
        cz /= f.ring.length / 2;
        // The bake files by area centroid; the plain mean stays within a few meters of it.
        expect(cx).toBeGreaterThan(x0 - 30);
        expect(cx).toBeLessThan(x0 + size + 30);
        expect(cz).toBeGreaterThan(z0 - 30);
        expect(cz).toBeLessThan(z0 + size + 30);
      }
      total += count;
    });
    expect(total).toBeGreaterThan(30_000);
    expect(bytes.length).toBeLessThan(1_000_000);
  });
});
