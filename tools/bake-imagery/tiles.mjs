#!/usr/bin/env node
/**
 * USGS aerial photo tiles (The National Map, "USGSImageryOnly": USDA NAIP and USGS orthoimagery,
 * public domain, no key), cached in tools/.cache/usgs. Web Mercator, 256 px JPEG tiles.
 *
 *   node tools/bake-imagery/tiles.mjs   # prefetch the tiles the imagery bake needs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { worldToGeo } from '../../src/core/geo.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, 'tools/.cache/usgs');
const TILE_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
/** Polite: a few requests at a time. */
const PARALLEL = 4;

/** Pixel position of a lat/lon at a zoom, in that zoom's global pixel space (256 px tiles). */
export function mercator(lat, lon, zoom) {
  const n = 256 * 2 ** zoom, r = (lat * Math.PI) / 180;
  return { px: ((lon + 180) / 360) * n, py: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n };
}

/** The tiles at `zoom` covering a world-space rectangle (plus a pixel of margin). */
export function tilesCovering({ minX, maxX, minZ, maxZ }, zoom) {
  const corners = [worldToGeo(minX, minZ), worldToGeo(maxX, minZ), worldToGeo(minX, maxZ), worldToGeo(maxX, maxZ)]
    .map(({ lat, lon }) => mercator(lat, lon, zoom));
  const tx0 = Math.floor((Math.min(...corners.map((c) => c.px)) - 1) / 256);
  const tx1 = Math.floor((Math.max(...corners.map((c) => c.px)) + 1) / 256);
  const ty0 = Math.floor((Math.min(...corners.map((c) => c.py)) - 1) / 256);
  const ty1 = Math.floor((Math.max(...corners.map((c) => c.py)) + 1) / 256);
  const tiles = [];
  for (let y = ty0; y <= ty1; y++) for (let x = tx0; x <= tx1; x++) tiles.push({ z: zoom, x, y });
  return tiles;
}

/** A tile as RGBA pixels (256 x 256), downloaded once. Null where the service has none (404). */
export async function getTile({ z, x, y }) {
  const file = path.join(CACHE, String(z), String(x), `${y}.jpg`);
  const missing = `${file}.missing`;
  if (fs.existsSync(missing)) return null;
  if (!fs.existsSync(file)) {
    const url = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(url, { headers: { 'User-Agent': 'tfs-bake-imagery' } });
        if (res.status === 404) {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(missing, '');
          return null;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        decode(buf); // validate before caching
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
        break;
      } catch (err) {
        if (attempt >= 4) throw new Error(`${url}: ${err.message}`);
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  return decode(fs.readFileSync(file));
}

function decode(buf) {
  const img = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
  if (img.width !== 256 || img.height !== 256) throw new Error(`unexpected tile size ${img.width}x${img.height}`);
  return img.data;
}

/** Run `fn` over `items`, `size` at a time. */
export async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

/**
 * Download (or read cached) the tiles covering `rect` at `zoom`; return a bilinear RGB sampler in
 * world meters, which writes into `out` (r, g, b 0..255) and returns false where there is no photo.
 */
export async function photoSampler(rect, zoom, onTile = () => {}) {
  const jobs = tilesCovering(rect, zoom);
  const tiles = new Map();
  let done = 0;
  await pool(jobs, PARALLEL, async (t) => {
    tiles.set(`${t.x},${t.y}`, await getTile(t));
    onTile(++done, jobs.length);
  });
  const px = [0, 0, 0, 0];
  const pixel = (gx, gy, k) => {
    const tile = tiles.get(`${gx >> 8},${gy >> 8}`);
    if (!tile) return false;
    const p = ((gy & 255) * 256 + (gx & 255)) * 4;
    px[0] += tile[p] * k; px[1] += tile[p + 1] * k; px[2] += tile[p + 2] * k; px[3] += k;
    return true;
  };
  return (x, z, out) => {
    const { lat, lon } = worldToGeo(x, z);
    const m = mercator(lat, lon, zoom);
    const fx0 = m.px - 0.5, fy0 = m.py - 0.5; // pixel centers
    const x0 = Math.floor(fx0), y0 = Math.floor(fy0), fx = fx0 - x0, fy = fy0 - y0;
    px[0] = px[1] = px[2] = px[3] = 0;
    pixel(x0, y0, (1 - fx) * (1 - fy));
    pixel(x0 + 1, y0, fx * (1 - fy));
    pixel(x0, y0 + 1, (1 - fx) * fy);
    pixel(x0 + 1, y0 + 1, fx * fy);
    if (px[3] < 0.5) return false;
    out[0] = px[0] / px[3]; out[1] = px[1] / px[3]; out[2] = px[2] / px[3];
    return true;
  };
}

// Prefetch when run directly.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { GRIDS } = await import('./grids.mjs');
  for (const [name, g] of Object.entries(GRIDS)) {
    const jobs = tilesCovering(g, g.zoom);
    let missing = 0, done = 0;
    await pool(jobs, PARALLEL, async (t) => {
      if (!(await getTile(t))) missing++;
      if (++done % 50 === 0) console.log(`  ${name}: ${done}/${jobs.length}`);
    });
    console.log(`${name}: ${jobs.length} tiles at zoom ${g.zoom}${missing ? `, ${missing} missing` : ''}`);
  }
}
