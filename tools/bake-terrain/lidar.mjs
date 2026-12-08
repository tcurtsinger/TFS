/**
 * Bare-earth elevation from USGS 3DEP (public domain, no key), through The National Map's
 * 3DEPElevation image service. Over the core that is the 1 m lidar DEM "TX Central B1 2017"
 * (flown 22 March 2017, when Lake Travis stood at 681.5 ft, i.e. full), with its lakes
 * hydro-flattened: Lake Travis at ~207.96 m. Each export is cached in tools/.cache/3dep, so a
 * rebake downloads nothing.
 *
 * The service exports in lat/lon with pixels square in degrees and widens a request to fit; each
 * GeoTIFF says the extent it really covers, and the sampler maps world meters onto that exactly.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { worldToGeo } from '../../src/core/geo.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, 'tools/.cache/3dep');
const SERVICE = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage';

export const LIDAR_SOURCE = 'USGS 3DEP 1 m lidar DEM (TX Central B1 2017), via The National Map 3DEPElevation service; public domain';

/**
 * The 2017 lidar's rasters in the service (it splits the project into ~135 km² pieces). Its default
 * mosaic shows the 2007 Llano lidar first at these pixel sizes (Lake Travis at ~644 ft), so requests
 * are locked to these; they are drawn up to ~8.6 m ground pixels (10 Web Mercator units).
 */
const LIDAR_RASTERS = [18905, 23477, 47217, 50881, 58881, 65754, 70004, 78556, 89579, 111436, 126745, 135472];

/** Exports are blocks this wide (m) at `m` meters per pixel; four download at once. */
const BLOCK = 2_048;
const PARALLEL = 4;

/**
 * Heights (m) at every vertex of a grid, from blocks of 3DEP at `m` meters per pixel, sampled
 * bilinearly. Where the service has no data, `fallback(lat, lon)` gives the height. Returns the
 * heights and how many vertices fell back.
 */
export async function lidarHeights(grid, m, fallback) {
  const { minX, minZ, cell, nx, nz } = grid;
  const maxX = minX + (nx - 1) * cell, maxZ = minZ + (nz - 1) * cell;
  const blocks = [];
  for (let z = minZ; z < maxZ; z += BLOCK) {
    for (let x = minX; x < maxX; x += BLOCK) blocks.push({ minX: x, minZ: z, maxX: Math.min(x + BLOCK, maxX), maxZ: Math.min(z + BLOCK, maxZ) });
  }
  const h = new Float32Array(nx * nz).fill(NaN);
  let done = 0;
  await pool(blocks, PARALLEL, async (rect) => {
    const sample = await lidarSampler(rect, m);
    const i0 = Math.ceil((rect.minX - minX) / cell), i1 = Math.floor((rect.maxX - minX) / cell);
    const j0 = Math.ceil((rect.minZ - minZ) / cell), j1 = Math.floor((rect.maxZ - minZ) / cell);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const v = sample(minX + i * cell, minZ + j * cell);
        if (v !== null) h[j * nx + i] = v;
      }
    }
    done++;
    process.stdout.write(`\r  3DEP blocks ${done}/${blocks.length}`);
  });
  process.stdout.write('\n');
  let fell = 0;
  for (let k = 0; k < h.length; k++) {
    if (!Number.isNaN(h[k])) continue;
    const i = k % nx, j = (k - i) / nx;
    const { lat, lon } = worldToGeo(minX + i * cell, minZ + j * cell);
    h[k] = fallback(lat, lon);
    fell++;
  }
  return { h, fell };
}

/**
 * Download (or read cached) 3DEP over a world rect at about `m` meters per pixel; return a bilinear
 * sampler in world meters that gives null where there is no data.
 */
export async function lidarSampler(rect, m) {
  const pad = 2 * m;
  const sw = worldToGeo(rect.minX - pad, rect.maxZ + pad), ne = worldToGeo(rect.maxX + pad, rect.minZ - pad);
  const lonSpan = ne.lon - sw.lon, latSpan = ne.lat - sw.lat;
  const deg = Math.min(lonSpan / ((rect.maxX - rect.minX + 2 * pad) / m), latSpan / ((rect.maxZ - rect.minZ + 2 * pad) / m));
  const w = Math.ceil(lonSpan / deg), hgt = Math.ceil(latSpan / deg);
  const params = {
    bbox: [sw.lon, sw.lat, ne.lon, ne.lat].map((v) => v.toFixed(8)).join(','),
    bboxSR: '4326', imageSR: '4326', size: `${w},${hgt}`,
    format: 'tiff', pixelType: 'F32', interpolation: 'RSP_BilinearInterpolation',
    mosaicRule: JSON.stringify({ mosaicMethod: 'esriMosaicLockRaster', lockRasterIds: LIDAR_RASTERS }),
  };
  const { raster, extent } = await cached(params);
  const { width: W, height: H, data } = raster;
  const { xmin, xmax, ymin, ymax } = extent;
  const ok = (v) => Number.isFinite(v) && v > -1000 && v < 10_000;
  return (x, z) => {
    const { lat, lon } = worldToGeo(x, z);
    const fx = ((lon - xmin) / (xmax - xmin)) * W - 0.5, fy = ((ymax - lat) / (ymax - ymin)) * H - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
    if (x0 < 0 || y0 < 0 || x0 + 1 >= W || y0 + 1 >= H) return null;
    const a = data[y0 * W + x0], b = data[y0 * W + x0 + 1], c = data[(y0 + 1) * W + x0], d = data[(y0 + 1) * W + x0 + 1];
    if (!ok(a) || !ok(b) || !ok(c) || !ok(d)) return null;
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };
}

/** One export, from the cache or the service: the raster and the extent it covers. */
async function cached(params) {
  const key = crypto.createHash('sha1').update(JSON.stringify(params)).digest('hex').slice(0, 20);
  const file = path.join(CACHE, key.slice(0, 2), `${key}.tif`);
  if (fs.existsSync(file)) {
    const raster = readTiff(fs.readFileSync(file));
    return { raster, extent: raster.extent };
  }
  const [w, h] = params.size.split(',').map(Number);
  for (let attempt = 1; ; attempt++) {
    try {
      // The image itself (f=image): one request, which the service's CDN also caches.
      const res = await fetch(`${SERVICE}?${new URLSearchParams({ ...params, f: 'image' })}`, { headers: { 'User-Agent': 'tfs-bake-terrain' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const raster = readTiff(buf); // validate before caching
      if (raster.width !== w || raster.height !== h || !raster.extent) throw new Error('not the image asked for');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      return { raster, extent: raster.extent };
    } catch (err) {
      // The service has bad minutes (HTTP 502): wait them out, up to ~5 minutes in all.
      if (attempt >= 8) throw new Error(`3dep ${params.bbox}: ${err.message}`);
      await new Promise((r) => setTimeout(r, Math.min(60_000, 2_000 * 2 ** attempt)));
    }
  }
}

/**
 * A single-band float32 GeoTIFF as the service writes it: uncompressed, in tiles or strips, empty
 * tiles left out (no data: NaN). Returns { width, height, data, extent } with rows from the north
 * and the extent in the image's own units (xmin, xmax, ymin, ymax), when it has one.
 */
export function readTiff(buf) {
  const le = buf.toString('latin1', 0, 2) === 'II';
  if (!le && buf.toString('latin1', 0, 2) !== 'MM') throw new Error('tiff: not a TIFF');
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(2) !== 42) throw new Error('tiff: BigTIFF or bad magic');
  const ifd = u32(4);
  const tags = new Map();
  for (let n = u16(ifd), e = ifd + 2; n > 0; n--, e += 12) {
    const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
    const size = type === 3 ? 2 : 4;
    const at = count * size <= 4 ? e + 8 : u32(e + 8);
    const values = [];
    if (type === 3 || type === 4) for (let i = 0; i < count; i++) values.push(type === 3 ? u16(at + 2 * i) : u32(at + 4 * i));
    if (type === 12) {
      const p = u32(e + 8);
      for (let i = 0; i < count; i++) values.push(le ? buf.readDoubleLE(p + 8 * i) : buf.readDoubleBE(p + 8 * i));
    }
    tags.set(tag, values);
  }
  const one = (tag, def) => tags.get(tag)?.[0] ?? def;
  const width = one(256), height = one(257);
  if (one(259, 1) !== 1) throw new Error(`tiff: compression ${one(259)} not supported`);
  if (one(258) !== 32 || one(339, 1) !== 3 || one(277, 1) !== 1) throw new Error('tiff: not single-band float32');
  const data = new Float32Array(width * height).fill(NaN);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const copy = (src, bytes, x0, y0, w, h, stride) => {
    if (!src || !bytes) return; // an empty tile
    if (src + 4 * w * h > buf.length) throw new Error('tiff: truncated');
    for (let y = 0; y < h && y0 + y < height; y++) {
      for (let x = 0; x < w && x0 + x < width; x++) data[(y0 + y) * width + x0 + x] = view.getFloat32(src + 4 * (y * stride + x), le);
    }
  };
  if (tags.has(324)) {
    const tw = one(322), th = one(323), offsets = tags.get(324), counts = tags.get(325);
    const across = Math.ceil(width / tw);
    offsets.forEach((off, t) => copy(off, counts[t], (t % across) * tw, Math.floor(t / across) * th, tw, th, tw));
  } else {
    const rows = one(278, height), offsets = tags.get(273), counts = tags.get(279);
    offsets.forEach((off, s) => copy(off, counts[s], 0, s * rows, width, Math.min(rows, height - s * rows), width));
  }
  // GeoTIFF: pixel scale and the tie point of pixel (i, j); a point raster ties pixel centers.
  let extent = null;
  const scale = tags.get(33550), tie = tags.get(33922);
  if (scale && tie) {
    const keys = tags.get(34735) ?? [];
    let point = false;
    for (let k = 4; k + 3 < keys.length; k += 4) if (keys[k] === 1025) point = keys[k + 3] === 2;
    const [sx, sy] = scale, [ti, tj, , tx, ty] = tie;
    const xmin = tx - (ti + (point ? 0.5 : 0)) * sx, ymax = ty + (tj + (point ? 0.5 : 0)) * sy;
    extent = { xmin, xmax: xmin + width * sx, ymin: ymax - height * sy, ymax };
  }
  return { width, height, data, extent };
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}
