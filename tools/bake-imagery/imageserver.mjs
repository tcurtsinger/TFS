/**
 * Photos from an ArcGIS image service's exportImage (NAIP from USGS, the Texas state photos from
 * TxGIO), as samplers in world meters. Each export is cached (by its request), so a rebake
 * downloads nothing.
 *
 * The services export in lat/lon with pixels square in degrees, so they widen a request to fit; the
 * real extent comes back with each image, and the sampler maps world meters onto it exactly.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { worldToGeo } from '../../src/core/geo.ts';

/**
 * Download (or read cached) the photo over a world rect (minX, minZ, maxX, maxZ) with pixels at most
 * `m` meters across; return a bilinear RGB sampler in world meters that writes into `out` (0..255)
 * and returns false outside the photo. `service`: { url, cache (a directory), maxPx, params (extra
 * request parameters), agent }.
 */
export async function exportSampler(service, rect, m) {
  // A margin, so samples at the rect's edge have neighbors.
  const pad = 2 * m;
  const sw = worldToGeo(rect.minX - pad, rect.maxZ + pad), ne = worldToGeo(rect.maxX + pad, rect.minZ - pad);
  const lonSpan = ne.lon - sw.lon, latSpan = ne.lat - sw.lat;
  const deg = Math.min(lonSpan / ((rect.maxX - rect.minX + 2 * pad) / m), latSpan / ((rect.maxZ - rect.minZ + 2 * pad) / m));
  const w = Math.ceil(lonSpan / deg), h = Math.ceil(latSpan / deg);
  if (w > service.maxPx || h > service.maxPx) throw new Error(`${service.name}: ${w} x ${h} px is over the service's ${service.maxPx}`);
  const params = {
    bbox: [sw.lon, sw.lat, ne.lon, ne.lat].map((v) => v.toFixed(8)).join(','),
    bboxSR: '4326', imageSR: '4326', size: `${w},${h}`,
    ...service.params,
  };
  const { image, extent } = await cached(service, params);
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
async function cached(service, params) {
  const key = crypto.createHash('sha1').update(JSON.stringify(params)).digest('hex').slice(0, 20);
  const file = path.join(service.cache, key.slice(0, 2), `${key}.jpg`);
  const meta = `${file.slice(0, -4)}.json`;
  if (!fs.existsSync(file) || !fs.existsSync(meta)) {
    const headers = { 'User-Agent': service.agent };
    for (let attempt = 1; ; attempt++) {
      try {
        // A request now and then hangs on the server: give up on it after two minutes and ask again.
        const signal = AbortSignal.timeout(120_000);
        const res = await fetch(`${service.url}?${new URLSearchParams({ ...params, f: 'json' })}`, { headers, signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const info = await res.json();
        if (!info.href || !info.extent) throw new Error(JSON.stringify(info).slice(0, 200));
        const img = await fetch(info.href, { headers, signal });
        if (!img.ok) throw new Error(`image HTTP ${img.status}`);
        const buf = Buffer.from(await img.arrayBuffer());
        const decoded = decode(buf); // validate before caching
        if (decoded.width !== info.width || decoded.height !== info.height) throw new Error('size mismatch');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, buf);
        fs.writeFileSync(meta, JSON.stringify({ params, extent: info.extent }));
        return { image: decoded, extent: info.extent };
      } catch (err) {
        // The services have bad minutes (HTTP 502, hung requests): wait them out, ~10 minutes in all.
        if (attempt >= 12) throw new Error(`${service.name} ${params.bbox}: ${err.message}${err.cause ? ` (${err.cause.code ?? err.cause.message})` : ''}`);
        await new Promise((r) => setTimeout(r, Math.min(60_000, 2_000 * 2 ** attempt)));
      }
    }
  }
  return { image: decode(fs.readFileSync(file)), extent: JSON.parse(fs.readFileSync(meta, 'utf8')).extent };
}

function decode(buf) {
  return jpeg.decode(buf, { useTArray: true, formatAsRGBA: true, maxMemoryUsageInMB: 1024 });
}
