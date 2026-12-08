import { describe, expect, it } from 'vitest';
import { decodeTile, encodeTile, Kind, Roof, type BuildingIndex, type Footprint } from './buildingData';
import { Buildings, roofHeightAt, standBuilding, type Ground } from './buildings';
import { wound } from './footprint';
import type { ImageryMeta } from './photos';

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
  it('stands a house on its lowest ground, roof top at its measured height, hipped', () => {
    const b = standBuilding(house(100, 100, 14, 10, { height: 8 }), ground, LEVEL, 1)!;
    expect(b.base).toBeCloseTo(230 - 0.5);
    expect(b.top).not.toBeNull();
    // A 10 m wide house hips in nearly 5 m; ridge at 230 + 8.
    expect(b.inset).toBeCloseTo(4.8);
    expect(b.eaves + b.inset * 0.42).toBeCloseTo(238);
    expect(b.house).toBe(true);
  });

  it('keeps the eaves above the highest ground on a slope', () => {
    const slope: Ground = { heightAt: (x) => 230 + (x - 100) * 0.5, waterLevelAt: () => null };
    const b = standBuilding(house(100, 100, 14, 10, { height: 5 }), slope, LEVEL, 1)!;
    expect(b.eaves).toBeGreaterThanOrEqual(237 + 2.4);
    expect(b.base).toBeCloseTo(229.5);
  });

  it('gives big buildings and tagged ones flat roofs, and names them', () => {
    expect(standBuilding(house(100, 100, 50, 40, { kind: Kind.Unknown }), ground, LEVEL, 1)!.top).toBeNull();
    expect(standBuilding(house(100, 100, 14, 10, { roof: Roof.Flat }), ground, LEVEL, 1)!.top).toBeNull();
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
