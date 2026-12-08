/**
 * Bake building footprints from OpenStreetMap into public/buildings (npm run bake:buildings).
 *
 * Downloads every building in the detailed area from Overpass once (tools/osm.mjs, cached in
 * tools/.cache/osm), then keeps footprints, a few tags and nothing else: no heights from the
 * ground, which the game takes from the terrain when it loads.
 * Footprints are grouped on the aerial photos' 1 km detail tiles (public/imagery/imagery.json), so
 * a tile's roofs can read that tile's photo.
 *
 * Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { geoToWorld } from '../../src/core/geo.ts';
import { overpass } from '../osm.mjs';
import { centroid, signedArea, simplify, wound } from '../../src/world/footprint.ts';
import { BUILDINGS_VERSION, encodeTile, heightOf, kindOf, roofOf } from '../../src/world/buildingData.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/buildings');

/** Simplify outlines to this, m: under a pixel of the sharpest photos to come (0.6 m). */
const TOLERANCE = 0.5;
/** Drop footprints smaller than this, m² (garden sheds, play houses). */
const MIN_AREA = 15;

const imagery = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/imagery/imagery.json'), 'utf8'));
const { minX, minZ } = imagery.core;
const { size, nx, nz } = imagery.core.tiles;

/** Closed rings of a way (its geometry) or a multipolygon relation (its closed outer ways). */
function rings(el) {
  const closed = (g) => g && g.length >= 4 && g[0].lat === g[g.length - 1].lat && g[0].lon === g[g.length - 1].lon;
  if (el.type === 'way') return closed(el.geometry) ? [el.geometry] : [];
  return (el.members ?? []).filter((m) => m.type === 'way' && m.role === 'outer' && closed(m.geometry)).map((m) => m.geometry);
}

const osm = await overpass('buildings', '[out:json][timeout:180];(way["building"]({bbox});relation["building"]({bbox}););out geom;');
const tiles = Array.from({ length: nx * nz }, () => []);
let kept = 0, small = 0, outside = 0, points = 0;
for (const el of osm.elements) {
  if (!el.tags?.building) continue;
  for (const geom of rings(el)) {
    const flat = [];
    for (const { lat, lon } of geom.slice(0, -1)) {
      const p = geoToWorld(lat, lon);
      flat.push(p.x, p.z);
    }
    const ring = wound(simplify(wound(flat), TOLERANCE));
    if (ring.length < 6 || signedArea(ring) < MIN_AREA) {
      small++;
      continue;
    }
    const c = centroid(ring);
    const i = Math.floor((c.x - minX) / size), j = Math.floor((c.z - minZ) / size);
    if (i < 0 || j < 0 || i >= nx || j >= nz || ring.length / 2 > 255) {
      outside++;
      continue;
    }
    tiles[j * nx + i].push({ ring: Float32Array.from(ring), kind: kindOf(el.tags), roof: roofOf(el.tags), height: heightOf(el.tags) });
    kept++;
    points += ring.length / 2;
  }
}

const parts = [];
const index = [];
let offset = 0;
for (let t = 0; t < tiles.length; t++) {
  const i = t % nx, j = (t - i) / nx;
  const bytes = encodeTile(tiles[t], minX + i * size, minZ + j * size);
  index.push([offset, tiles[t].length]);
  parts.push(bytes);
  offset += bytes.length;
}
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'buildings.bin'), Buffer.concat(parts));
fs.writeFileSync(
  path.join(OUT, 'buildings.json'),
  JSON.stringify({
    version: BUILDINGS_VERSION,
    credit: 'Buildings © OpenStreetMap contributors (ODbL)',
    osmDate: osm.osm3s?.timestamp_osm_base ?? null,
    grid: { minX, minZ, size, nx, nz },
    file: 'buildings.bin',
    tiles: index,
  }),
);
console.log(
  `${kept} buildings (${(points / kept).toFixed(1)} points each), ${small} too small, ${outside} outside the detailed area; ` +
    `${(offset / 1024).toFixed(0)} KB`,
);
