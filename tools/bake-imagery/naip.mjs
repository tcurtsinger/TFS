/**
 * USDA NAIP aerial photos from USGS The National Map's NAIP image service (public domain, no key).
 * Over our area they are the Texas 2022 photos, flown 8–11 June 2022 at 0.6 m per pixel. Each
 * request is cached in tools/.cache/naip, so a rebake downloads nothing.
 *
 * The service exports in lat/lon with pixels square in degrees, so it widens a request to fit; the
 * real extent comes back with each image, and the sampler maps world meters onto it exactly.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { worldToGeo } from '../../src/core/geo.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, 'tools/.cache/naip');
const SERVICE = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage';
/** The service's largest export, px. */
const MAX_PX = 4000;

export const NAIP_SOURCE = 'USDA NAIP, Texas 2022 (flown 8-11 June 2022, 0.6 m), from USGS The National Map NAIP Imagery service; public domain';
export const NAIP_CREDIT = 'Aerial photos: USDA NAIP 2022, via USGS The National Map';

/**
 * Where the photos' own Lake Travis stands (m), for bed.mjs. Measured over six 1 km squares of bank
 * with our lake at 644 ft (196.23 m): water-colored pixels hold at ~65% up to +1.5 m and fall to the
 * land's ~7% by +5 m, so the photos' lake is at ~652 ft (TWDB: 653.3 ft on 8 June 2022).
 */
export const NAIP_LAKE = { all: 197.7, none: 201.2 };

/**
 * How dark tree canopy is in these photos, for trees.ts (its isCanopy): they are lighter than the
 * USGS ones (75, 52). Fitted on six 1 km tiles against where the USGS photos show canopy, as
 * 4 m patches: 36% of the area reads as canopy with both (precision and recall ~65%, the two
 * photos being years apart).
 */
export const NAIP_CANOPY = { lum: 105, dark: 80 };

/**
 * Download (or read cached) the photo over a world rect (minX, minZ, maxX, maxZ) with pixels at most
 * `m` meters across; return a bilinear RGB sampler in world meters that writes into `out` (0..255)
 * and returns false outside the photo.
 */
export async function naipSampler(rect, m) {
  // A margin, so samples at the rect's edge have neighbors.
  const pad = 2 * m;
  const sw = worldToGeo(rect.minX - pad, rect.maxZ + pad), ne = worldToGeo(rect.maxX + pad, rect.minZ - pad);
  const lonSpan = ne.lon - sw.lon, latSpan = ne.lat - sw.lat;
  const deg = Math.min(lonSpan / ((rect.maxX - rect.minX + 2 * pad) / m), latSpan / ((rect.maxZ - rect.minZ + 2 * pad) / m));
  const w = Math.ceil(lonSpan / deg), h = Math.ceil(latSpan / deg);
  if (w > MAX_PX || h > MAX_PX) throw new Error(`naip: ${w} x ${h} px is over the service's ${MAX_PX}`);
  const params = {
    bbox: [sw.lon, sw.lat, ne.lon, ne.lat].map((v) => v.toFixed(8)).join(','),
    bboxSR: '4326', imageSR: '4326', size: `${w},${h}`,
    format: 'jpg', compressionQuality: '92', bandIds: '0,1,2', interpolation: 'RSP_BilinearInterpolation',
  };
  const { image, extent } = await cached(params);
  const { width: W, height: H, data } = image;
  const { xmin, xmax, ymin, ymax } = extent;
  const px = [0, 0, 0, 0];
  const pixel = (x, y, k) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const p = (y * W + x) * 4;
    px[0] += data[p] * k; px[1] += data[p + 1] * k; px[2] += data[p + 2] * k; px[3] += k;
  };
  return (x, z, out) => {
    const { lat, lon } = worldToGeo(x, z);
    const fx = ((lon - xmin) / (xmax - xmin)) * W - 0.5, fy = ((ymax - lat) / (ymax - ymin)) * H - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), u = fx - x0, v = fy - y0;
    px[0] = px[1] = px[2] = px[3] = 0;
    pixel(x0, y0, (1 - u) * (1 - v));
    pixel(x0 + 1, y0, u * (1 - v));
    pixel(x0, y0 + 1, (1 - u) * v);
    pixel(x0 + 1, y0 + 1, u * v);
    if (px[3] < 0.5) return false;
    out[0] = px[0] / px[3]; out[1] = px[1] / px[3]; out[2] = px[2] / px[3];
    return true;
  };
}

/** One export, from the cache or the service: the decoded image and the extent it covers. */
async function cached(params) {
  const key = crypto.createHash('sha1').update(JSON.stringify(params)).digest('hex').slice(0, 20);
  const file = path.join(CACHE, key.slice(0, 2), `${key}.jpg`);
  const meta = `${file.slice(0, -4)}.json`;
  if (!fs.existsSync(file) || !fs.existsSync(meta)) {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await fetch(`${SERVICE}?${new URLSearchParams({ ...params, f: 'json' })}`, { headers: { 'User-Agent': 'tfs-bake-imagery' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const info = await res.json();
        if (!info.href || !info.extent) throw new Error(JSON.stringify(info).slice(0, 200));
        const img = await fetch(info.href, { headers: { 'User-Agent': 'tfs-bake-imagery' } });
        if (!img.ok) throw new Error(`image HTTP ${img.status}`);
        const buf = Buffer.from(await img.arrayBuffer());
        const decoded = decode(buf); // validate before caching
        if (decoded.width !== info.width || decoded.height !== info.height) throw new Error('size mismatch');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
        fs.writeFileSync(meta, JSON.stringify({ params, extent: info.extent }));
        return { image: decoded, extent: info.extent };
      } catch (err) {
        // The service has bad minutes (HTTP 502): wait them out, up to ~5 minutes in all.
        if (attempt >= 8) throw new Error(`naip ${params.bbox}: ${err.message}`);
        await new Promise((r) => setTimeout(r, Math.min(60_000, 2_000 * 2 ** attempt)));
      }
    }
  }
  return { image: decode(fs.readFileSync(file)), extent: JSON.parse(fs.readFileSync(meta, 'utf8')).extent };
}

function decode(buf) {
  return jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
}
