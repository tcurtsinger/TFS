/**
 * USDA NAIP aerial photos from USGS The National Map's NAIP image service (public domain, no key).
 * Over our area they are the Texas 2022 photos, flown 8–11 June 2022 at 0.6 m per pixel. Each
 * request is cached in tools/.cache/naip, so a rebake downloads nothing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSampler } from './imageserver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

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
 * The photo over a world rect with pixels at most `m` meters across, as a sampler (imageserver.mjs).
 * The request parameters keep their order, so the cache from earlier bakes still hits.
 */
export function naipSampler(rect, m) {
  return exportSampler(NAIP, rect, m);
}

const NAIP = {
  name: 'naip',
  url: 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage',
  cache: path.join(ROOT, 'tools/.cache/naip'),
  maxPx: 4000,
  params: { format: 'jpg', compressionQuality: '92', bandIds: '0,1,2', interpolation: 'RSP_BilinearInterpolation' },
  agent: 'tfs-bake-imagery',
};
