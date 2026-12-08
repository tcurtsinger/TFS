/** The baked terrain (public/terrain) read back for the imagery bake: heights and water map per grid. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = path.join(ROOT, 'public/terrain');

/** Water map byte: 0 = land, a lake id = water, BANK | id = dry bed of that lake (as terrainData.ts). */
export const BANK = 0x80;
export const LAKE_ID = 0x7f;

export function readTerrain() {
  const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'terrain.json'), 'utf8'));
  const grids = {};
  for (const [name, g] of Object.entries(meta.grids)) {
    const delta = new Uint16Array(zlib.gunzipSync(fs.readFileSync(path.join(DIR, g.height))).buffer.slice(0));
    const water = new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(DIR, g.water))));
    const heights = new Float32Array(g.nx * g.nz);
    for (let j = 0; j < g.nz; j++) {
      let q = 0;
      for (let i = 0; i < g.nx; i++) {
        const k = j * g.nx + i;
        q = (q + delta[k]) & 0xffff;
        heights[k] = q * meta.heightScale + meta.heightOffset;
      }
    }
    grids[name] = { ...g, heights, water, maxX: g.minX + (g.nx - 1) * g.cell, maxZ: g.minZ + (g.nz - 1) * g.cell };
  }
  return { meta, grids };
}

/** Bilinear height and the nearest vertex's water byte at world x/z (clamped to the grid). */
export function sampleGrid(g, x, z) {
  const fx = Math.min(g.nx - 1.0001, Math.max(0, (x - g.minX) / g.cell));
  const fz = Math.min(g.nz - 1.0001, Math.max(0, (z - g.minZ) / g.cell));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const k = j * g.nx + i;
  const h = (g.heights[k] * (1 - u) + g.heights[k + 1] * u) * (1 - v) + (g.heights[k + g.nx] * (1 - u) + g.heights[k + g.nx + 1] * u) * v;
  const water = g.water[Math.round(fz) * g.nx + Math.round(fx)];
  return { h, water };
}
