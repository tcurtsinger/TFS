/**
 * The 2019 Texas state photos (TxGIO StratMap 2019 CapArea, 5-23 January 2019, CC0) at 1 m, for the
 * bakes that read the ground: road surfaces (bake-roads) and docks (bake-docks). Squares of
 * PHOTO_TILE m are cached in tools/.cache/stratmap-1m. At 1 m the service serves its ~1.2 m
 * overview, which is as sharp as anything coarser than ~0.26 m a pixel.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { worldToGeo } from '../src/core/geo.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, 'tools/.cache/stratmap-1m');
const STRATMAP =
  'https://imagery.geographic.texas.gov/server/rest/services/StratMap/StratMap19_NCCIR_CapArea/ImageServer/exportImage';

/** Photo squares, this many metres a side, at 1 m. */
export const PHOTO_TILE = 1024;

/**
 * The photo of the PHOTO_TILE square with north-west corner (x0, z0). The service keeps pixels
 * square in degrees, so the export is PHOTO_TILE px wide and as tall as the square's latitude span
 * needs (~1.15 m a pixel north-south). `at(x, z)` gives [r, g, b] at a world point, or null off it.
 */
export async function photoTile(x0, z0, agent = 'tfs-bake/1.0') {
  const sw = worldToGeo(x0, z0 + PHOTO_TILE), ne = worldToGeo(x0 + PHOTO_TILE, z0);
  const W = PHOTO_TILE, deg = (ne.lon - sw.lon) / W, H = Math.round((ne.lat - sw.lat) / deg);
  const north = sw.lat + H * deg;
  const file = path.join(CACHE, `${Math.round(x0)}_${Math.round(z0)}.jpg`);
  let fetchedNow = false;
  if (!fs.existsSync(file)) {
    const params = new URLSearchParams({
      bbox: [sw.lon, sw.lat, sw.lon + W * deg, north].join(','), bboxSR: '4326', imageSR: '4326', size: `${W},${H}`,
      format: 'jpg', compressionQuality: '85', bandIds: '0,1,2', interpolation: 'RSP_BilinearInterpolation', f: 'image',
    });
    for (let attempt = 0, wait = 5; ; attempt++, wait *= 2) {
      const res = await fetch(`${STRATMAP}?${params}`, { headers: { 'User-Agent': agent } }).catch((e) => e);
      if (res.ok && res.headers.get('content-type')?.includes('image')) {
        fs.mkdirSync(CACHE, { recursive: true });
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        fetchedNow = true;
        break;
      }
      if (attempt >= 5) throw new Error(`StratMap: ${res.status ?? res}`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
  const img = jpeg.decode(fs.readFileSync(file), { useTArray: true });
  return {
    fetched: fetchedNow,
    at(x, z) {
      const g = worldToGeo(x, z);
      const i = Math.floor((g.lon - sw.lon) / deg), j = Math.floor((north - g.lat) / deg);
      if (i < 0 || j < 0 || i >= img.width || j >= img.height) return null;
      const k = (j * img.width + i) * 4;
      return [img.data[k], img.data[k + 1], img.data[k + 2]];
    },
  };
}
