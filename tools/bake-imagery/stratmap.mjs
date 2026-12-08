/**
 * The Texas state aerial photos: TxGIO's StratMap 2019 Capital Area orthoimagery (flown by Fugro on
 * 5, 12 and 23 January 2019, leaf-off, at 6 inches), from its image service (public domain, no key).
 * One flight covers the whole map, detailed area and ring alike, so no seams show between layers.
 * Each request is cached in tools/.cache/stratmap, so a rebake downloads nothing.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportSampler } from './imageserver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const STRATMAP_SOURCE = 'TxGIO StratMap 2019 Capital Area orthoimagery (Fugro, flown 5-23 January 2019, leaf-off, 15 cm), from the TxGIO StratMap19_NCCIR_CapArea image service; public domain';
export const STRATMAP_CREDIT = 'Aerial photos: TxGIO StratMap 2019, Texas Geographic Information Office';

/** Filled in from measurements below. */
export const STRATMAP_LAKE = { all: 208.0, none: 209.3 };
export const STRATMAP_CANOPY = { lum: 105, dark: 80 };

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
