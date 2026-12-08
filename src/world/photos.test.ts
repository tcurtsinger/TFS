import { describe, expect, it } from 'vitest';
import { DataArrayTexture, DataTexture } from 'three';
import { sharpSlots, wantedTiles, type GroundPhotos, type ImageryMeta } from './photos';
import { photoUniforms } from './photoShader';
import { GRAPHICS } from '../core/graphics';
import type { TerrainMeta } from './terrainData';

type Fs = { readFileSync(path: URL, enc?: string): Uint8Array | string; existsSync(path: URL): boolean };

/** Width and height from a JPEG's start-of-frame marker. */
function jpegSize(b: Uint8Array): { width: number; height: number } {
  for (let i = 2; i < b.length - 9; ) {
    if (b[i] !== 0xff) throw new Error('not a JPEG marker');
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker >= 0xc0 && marker <= 0xc2) return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
    i += 2 + len;
  }
  throw new Error('no frame header');
}

const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as Fs;
const terrain = JSON.parse(fs.readFileSync(new URL('../../public/terrain/terrain.json', import.meta.url), 'utf8') as string) as TerrainMeta;
const extent = (g: TerrainMeta['grids']['core']) => ({
  minX: g.minX, minZ: g.minZ, maxX: g.minX + (g.nx - 1) * g.cell, maxZ: g.minZ + (g.nz - 1) * g.cell,
});
const committed = new URL('../../public/imagery/', import.meta.url);
const sharp = new URL('../../public/imagery-hd/', import.meta.url);
const read = (dir: URL) => JSON.parse(fs.readFileSync(new URL('imagery.json', dir), 'utf8') as string) as ImageryMeta;

// The committed photos always; the sharp ones when `npm run fetch:imagery` has put them there.
describe.each([
  { name: 'committed photos', dir: committed, there: true },
  { name: 'sharp photos (imagery-hd)', dir: sharp, there: fs.existsSync(new URL('imagery.json', sharp)) },
])('$name', ({ dir, there }) => {
  if (!there) {
    it.skip('not downloaded (npm run fetch:imagery)', () => {});
    return;
  }
  const imagery = read(dir);
  const size = (file: string) => jpegSize(fs.readFileSync(new URL(file, dir)) as Uint8Array);

  it('covers exactly the terrain grids', () => {
    const { core, ring } = imagery;
    expect({ minX: core.minX, minZ: core.minZ, maxX: core.maxX, maxZ: core.maxZ }).toEqual(extent(terrain.grids.core));
    expect({ minX: ring.minX, minZ: ring.minZ, maxX: ring.maxX, maxZ: ring.maxZ }).toEqual(extent(terrain.grids.ring));
  });

  it('tiles the detailed area in whole terrain chunks, every tile there at its size', () => {
    const { core } = imagery;
    const t = core.tiles;
    expect(t.size % terrain.grids.core.cell).toBe(0);
    expect(t.nx * t.size).toBe(core.maxX - core.minX);
    expect(t.nz * t.size).toBe(core.maxZ - core.minZ);
    for (let j = 0; j < t.nz; j++) {
      for (let i = 0; i < t.nx; i++) {
        expect(size(t.file.replace('{i}', String(i)).replace('{j}', String(j)))).toEqual({ width: t.px, height: t.px });
      }
    }
  });

  it('has the overview and the ring at the sizes it says', () => {
    const { core, ring } = imagery;
    expect(size(core.overview.file)).toEqual({ width: core.overview.width, height: core.overview.height });
    expect(size(ring.file)).toEqual({ width: ring.width, height: ring.height });
    // Square pixels, the same scale both ways.
    expect((core.maxX - core.minX) / core.overview.width).toBe((core.maxZ - core.minZ) / core.overview.height);
    expect((ring.maxX - ring.minX) / ring.width).toBe((ring.maxZ - ring.minZ) / ring.height);
  });

  if (dir === sharp) {
    it('keeps the 1 km tile grid the buildings are grouped on', () => {
      const old = read(committed).core.tiles;
      const { size: s, nx, nz } = imagery.core.tiles;
      expect({ size: s, nx, nz }).toEqual({ size: old.size, nx: old.nx, nz: old.nz });
    });

    it('was baked for this terrain: its lake level, sharp squares in whole chunks, each there', () => {
      const travis = terrain.lakes.find((l) => l.name === 'Lake Travis')!;
      // A new lake level (or terrain) needs a rebake: the painted bed follows it.
      expect(imagery.lake?.level).toBe(travis.level);
      const sq = imagery.sharp!;
      expect(sq.size % terrain.grids.core.cell).toBe(0);
      expect(imagery.core.tiles.size % sq.size).toBe(0);
      expect(sq.nx * sq.size).toBe(imagery.core.maxX - imagery.core.minX);
      expect(sq.tiles.length).toBeGreaterThan(100);
      for (const t of sq.tiles) {
        const i = t % sq.nx, j = (t - i) / sq.nx;
        expect(size(sq.file.replace('{i}', String(i)).replace('{j}', String(j)))).toEqual({ width: sq.px, height: sq.px });
      }
    });
  }
});

describe('the sharp photo pack', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../../tools/imagery-hd.json', import.meta.url), 'utf8') as string) as {
    tag: string; asset: string; url: string; bytes: number; sha256: string;
  };

  it('names a release asset by its checksum', () => {
    expect(manifest.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.tag).toBe(`imagery-${manifest.sha256.slice(0, 10)}`);
    expect(manifest.url).toMatch(new RegExp(`^https://github\\.com/[^/]+/[^/]+/releases/download/${manifest.tag}/${manifest.asset}$`));
    // Well inside GitHub Pages' 1 GB site (128 MB with the full lake's wider shore band): a check
    // against a bake that runs away, not a budget.
    expect(manifest.bytes).toBeLessThan(150e6);
  });
});

describe('photo tile streaming', () => {
  const grid = { size: 512, px: 1024, nx: 10, nz: 10, file: '' };
  const origin = { minX: 0, minZ: 0 };

  it('wants the tiles within range, nearest first, only those that exist', () => {
    const at = { x: 1300, z: 1300 }; // in tile (2, 2)
    const all = wantedTiles(origin, grid, null, at, 1000, 64);
    expect(all[0]).toBe(2 * 10 + 2);
    // Every tile with a point within 1 km of the camera, and no other.
    for (let t = 0; t < 100; t++) {
      const i = t % 10, j = (t - i) / 10;
      const dx = Math.max(i * 512 - at.x, 0, at.x - (i + 1) * 512), dz = Math.max(j * 512 - at.z, 0, at.z - (j + 1) * 512);
      expect(all.includes(t), String(t)).toBe(Math.hypot(dx, dz) < 1000);
    }
    const have = new Set([11, 22, 99]);
    expect(wantedTiles(origin, grid, have, at, 1000, 64)).toEqual([22, 11]);
    expect(wantedTiles(origin, grid, null, at, 1000, 3).length).toBe(3);
  });

  it('gives each graphics level slots for every square in its range, wherever the camera is', () => {
    for (const size of [256, 512]) {
      const squares = { size, px: 0, nx: 40, nz: 40, file: '' };
      for (const { sharp } of [GRAPHICS.high, GRAPHICS.low]) {
        const slots = sharpSlots(sharp.radius, size);
        // A finer sweep of camera positions than sharpSlots' own (in the middle of the grid) finds no more.
        let most = 0;
        for (let x = 20 * size; x < 21 * size; x += size / 50) {
          for (let z = 20 * size; z < 21 * size; z += size / 47) most = Math.max(most, wantedTiles(origin, squares, null, { x, z }, sharp.radius, 999).length);
        }
        expect(most, `${size} m squares within ${sharp.radius} m`).toBe(slots);
      }
    }
    // A 500 m circle reaches the square under the camera and its eight neighbours of 512 m; a 1 km
    // one reaches up to 69 of the state photos' 256 m squares.
    expect(sharpSlots(500, 512)).toBe(9);
    expect(sharpSlots(1_000, 256)).toBe(69);
  });
});

describe('the sharp layer on and off', () => {
  it('points the shader at the sharp squares while they stream, and at an empty stand-in when off', () => {
    const layer = { array: new DataArrayTexture(), index: new DataTexture() };
    // GroundPhotos as photoUniforms reads it; `sharp` goes null when setSharp(null) drops the layer.
    const photos = {
      meta: {
        core: { minX: 0, minZ: 0, maxX: 10240, maxZ: 9216, tiles: { size: 1024, nx: 10, nz: 9 } },
        ring: { minX: -20000, minZ: -20000, maxX: 30000, maxZ: 30000 },
        sharp: { size: 512, nx: 20, nz: 18 },
      },
      detail: { array: null, index: null },
      sharp: layer as typeof layer | null,
    };
    const u = photoUniforms(photos as unknown as GroundPhotos);
    expect(u.photoSharp.value).toBe(layer.array);
    expect(u.photoSharpIndex.value).toBe(layer.index);
    expect(u.photoSharpCount.value.toArray()).toEqual([20, 18]);
    photos.sharp = null;
    // One square, no tile in it: every lookup falls through to the detail tiles.
    const index = u.photoSharpIndex.value;
    expect([index.image.width, index.image.height, (index.image.data as Uint8Array)[0]]).toEqual([1, 1, 0]);
    expect(u.photoSharp.value).not.toBe(layer.array);
    expect(u.photoSharpCount.value.toArray()).toEqual([1, 1]);
    photos.sharp = layer;
    expect(u.photoSharp.value).toBe(layer.array);
  });
});
