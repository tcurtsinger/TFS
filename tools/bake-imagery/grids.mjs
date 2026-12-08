/**
 * The photo areas: the terrain bake's two grids (public/terrain/terrain.json), so photo texels line
 * up with the terrain chunks. Zoom 15 is ~4.1 m per pixel here, zoom 12 ~33 m.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/terrain/terrain.json'), 'utf8'));

const extent = (g) => ({ minX: g.minX, minZ: g.minZ, maxX: g.minX + (g.nx - 1) * g.cell, maxZ: g.minZ + (g.nz - 1) * g.cell });

export const GRIDS = {
  core: { ...extent(meta.grids.core), zoom: 15 },
  ring: { ...extent(meta.grids.ring), zoom: 12 },
};
