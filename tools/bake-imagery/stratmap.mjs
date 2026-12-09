/**
 * The Texas state aerial photos: TxGIO's StratMap 2019 Capital Area orthoimagery (flown by Fugro on
 * 5, 12 and 23 January 2019, leaf-off, at 6 inches), from its image service (CC0, no key).
 * One flight covers the whole map, detailed area and ring alike, so no seams show between layers.
 * Each request is cached in tools/.cache/stratmap, so a rebake downloads nothing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSampler } from './imageserver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const STRATMAP_SOURCE = 'TxGIO StratMap 2019 Capital Area orthoimagery (Fugro, flown 5-23 January 2019, leaf-off, 15 cm), from the TxGIO StratMap19_NCCIR_CapArea image service; CC0';
export const STRATMAP_CREDIT = 'Aerial photos: TxGIO StratMap 2019, Texas Geographic Information Office';

/**
 * Where the photos' own lakes stand (m), for bed.mjs. Lake Travis: measured against the 1 m lidar on
 * six 1 km squares of shore, water-colored pixels hold at 89% up to the lidar's flat water (207.96 m)
 * and fall to the land's ~8% by 208.6 m (TWDB: 682.3-682.6 ft, ~208.3 m in the lidar's datum), so
 * just over our 207.57 m. Lake Austin stood at ~492.2 ft (~150.3 m), as just over our 150 m.
 */
export const STRATMAP_LAKES = {
  'Lake Travis': { all: 208.0, none: 208.5 },
  'Lake Austin': { all: 150.0, none: 150.5 },
};

/**
 * How dark tree canopy is in these photos, for trees.ts (its isCanopy). In January the cedar and
 * live oak are dark blue-green (mean 53, 61, 62), the grass brown and the deciduous trees bare.
 * Fitted on twelve 512 m squares of shore against where the NAIP photos show canopy (as 4 m patches
 * and as the crown finder's 1 m cells): F1 0.72 and 0.70, 54% and 49% of the land read as canopy
 * (NAIP: 48%). `green` keeps watered winter grass (a fairway: 45, 75, 57) and the lake out.
 */
export const STRATMAP_CANOPY = { lum: 85, dark: 85, green: 20 };

/**
 * The finest pixels (m) to ask for and still get the 15 cm photos: the service draws them only for
 * pixels up to 0.3048 Web Mercator units (their rasters' maxps), ~0.26 m on the ground here. Coarser
 * requests come from its overviews: about 1.2 m of detail at 0.33 m, blurred.
 */
export const STRATMAP_FULL_M = 0.26;

/** The photo over a world rect with pixels at most `m` meters across, as a sampler (imageserver.mjs). */
export function stratmapSampler(rect, m) {
  return exportSampler(STRATMAP, rect, m);
}

const STRATMAP = {
  name: 'stratmap',
  url: 'https://imagery.geographic.texas.gov/server/rest/services/StratMap/StratMap19_NCCIR_CapArea/ImageServer/exportImage',
  cache: path.join(ROOT, 'tools/.cache/stratmap'),
  // It exports up to 15000 x 4100 px.
  maxPx: 4_100,
  // Red, green and blue (band 3 is near infrared).
  params: { format: 'jpg', compressionQuality: '92', bandIds: '0,1,2', interpolation: 'RSP_BilinearInterpolation' },
  agent: 'tfs-bake-imagery',
};
