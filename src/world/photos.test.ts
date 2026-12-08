import { describe, expect, it } from 'vitest';
import type { ImageryMeta } from './photos';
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

describe('baked aerial photos', async () => {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as Fs;
  const dir = new URL('../../public/imagery/', import.meta.url);
  const imagery = JSON.parse(fs.readFileSync(new URL('imagery.json', dir), 'utf8') as string) as ImageryMeta;
  const terrain = JSON.parse(fs.readFileSync(new URL('../terrain/terrain.json', dir), 'utf8') as string) as TerrainMeta;
  const extent = (g: TerrainMeta['grids']['core']) => ({
    minX: g.minX, minZ: g.minZ, maxX: g.minX + (g.nx - 1) * g.cell, maxZ: g.minZ + (g.nz - 1) * g.cell,
  });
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
});
