#!/usr/bin/env node
/**
 * Bake the USGS aerial photos into public/imagery/ (run once; the output is committed). Run it after
 * the terrain bake: the photo areas are the terrain's grids, and the dry lake bed comes from it.
 *
 *   npm run bake:imagery
 *
 * Source: USGS The National Map orthoimagery (USDA NAIP), public domain, tiles cached in
 * tools/.cache/usgs (see tiles.mjs). Output, in world meters (+x east, +z south):
 *   core/{i}_{j}.jpg  1 km tiles of the detailed area at 4 m per pixel (256 px), i east, j south
 *   core/overview.jpg the whole detailed area at 8 m per pixel
 *   ring.jpg          the hills around it at 32 m per pixel
 *   imagery.json      where each image lies, and the credit
 *
 * The photos show Lake Travis about 7 m higher than our 644 ft (see LAKE_IN_PHOTO). Where the
 * photo shows water over ground that is dry at 644 ft, the bed is painted in the color of the real
 * exposed bank, with a darker wet band at the waterline. Under our water the photo is replaced by a
 * plain bed, pale in the shallows and dark in the deep.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { photoSampler } from './tiles.mjs';
import { GRIDS } from './grids.mjs';
import { readTerrain } from './terrain.mjs';
import { paintBed } from './bed.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/imagery');

/** Detail tiles: the terrain's 1 km chunks. */
const TILE = 1024;
const TILE_PX = 256;
const OVERVIEW_M = 8;
const RING_M = 32;
const QUALITY = 78;

await main();

async function main() {
  const { meta, grids } = readTerrain();
  const travis = meta.lakes.find((l) => l.name === 'Lake Travis');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'core'), { recursive: true });

  // Detailed area at 4 m: one big image, then cut into tiles and shrunk for the overview.
  const core = GRIDS.core;
  const detailM = TILE / TILE_PX;
  const cw = (core.maxX - core.minX) / detailM, ch = (core.maxZ - core.minZ) / detailM;
  console.log(`core: ${cw} x ${ch} px at ${detailM} m from zoom ${core.zoom}`);
  const coreSample = await photoSampler(core, core.zoom, progress('core tiles'));
  const coreImg = render(core, detailM, cw, ch, coreSample, grids.core, travis);

  const nx = (core.maxX - core.minX) / TILE, nz = (core.maxZ - core.minZ) / TILE;
  let bytes = 0;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const tile = crop(coreImg, cw, i * TILE_PX, j * TILE_PX, TILE_PX, TILE_PX);
      bytes += write(`core/${i}_${j}.jpg`, tile, TILE_PX, TILE_PX);
    }
  }
  console.log(`  ${nx * nz} tiles, ${(bytes / 1e6).toFixed(1)} MB`);
  const f = OVERVIEW_M / detailM;
  const ow = cw / f, oh = ch / f;
  const overviewBytes = write('core/overview.jpg', shrink(coreImg, cw, ch, f), ow, oh);
  console.log(`  overview ${ow} x ${oh} px at ${OVERVIEW_M} m, ${(overviewBytes / 1e6).toFixed(1)} MB`);

  // The ring of hills at 32 m (its middle is under the detailed area and never drawn).
  const ring = GRIDS.ring;
  const rw = (ring.maxX - ring.minX) / RING_M, rh = (ring.maxZ - ring.minZ) / RING_M;
  const ringSample = await photoSampler(ring, ring.zoom, progress('ring tiles'));
  const ringImg = render(ring, RING_M, rw, rh, ringSample, grids.ring, travis);
  const ringBytes = write('ring.jpg', ringImg, rw, rh);
  console.log(`ring: ${rw} x ${rh} px at ${RING_M} m from zoom ${ring.zoom}, ${(ringBytes / 1e6).toFixed(1)} MB`);

  const rect = (g) => ({ minX: g.minX, minZ: g.minZ, maxX: g.maxX, maxZ: g.maxZ });
  const out = {
    version: 1,
    source: 'USGS The National Map: Orthoimagery (USGSImageryOnly; USDA NAIP and USGS), public domain',
    credit: 'Aerial photos: USDA, USGS The National Map: Orthoimagery',
    note: `Lake Travis's bed between ${travis.level} m and the photo's water is painted (the photo's lake is higher).`,
    core: {
      ...rect(core),
      overview: { file: 'core/overview.jpg', width: ow, height: oh },
      tiles: { size: TILE, px: TILE_PX, nx, nz, file: 'core/{i}_{j}.jpg' },
    },
    ring: { ...rect(ring), file: 'ring.jpg', width: rw, height: rh },
  };
  fs.writeFileSync(path.join(OUT, 'imagery.json'), JSON.stringify(out, null, 2) + '\n');
  console.log('wrote public/imagery/imagery.json');
}

/** Sample the photo at every pixel center of a w x h image at `m` meters per pixel; paint the bed. */
function render(rect, m, w, h, sample, grid, lake) {
  const img = new Uint8Array(w * h * 3);
  const rgb = [0, 0, 0];
  let painted = 0, missing = 0;
  for (let py = 0; py < h; py++) {
    const z = rect.minZ + (py + 0.5) * m;
    for (let px = 0; px < w; px++) {
      const x = rect.minX + (px + 0.5) * m;
      if (!sample(x, z, rgb)) {
        missing++;
        rgb[0] = 93; rgb[1] = 99; rgb[2] = 64; // the apron's color, where the service has no photo
      }
      if (paintBed(x, z, rgb, grid, lake)) painted++;
      const k = (py * w + px) * 3;
      img[k] = rgb[0]; img[k + 1] = rgb[1]; img[k + 2] = rgb[2];
    }
  }
  console.log(`  painted the dry bed on ${((painted / (w * h)) * 100).toFixed(1)}% of pixels${missing ? `, ${missing} px without photo` : ''}`);
  return img;
}

function crop(img, w, x0, y0, cw, ch) {
  const out = new Uint8Array(cw * ch * 3);
  for (let y = 0; y < ch; y++) out.set(img.subarray(((y0 + y) * w + x0) * 3, ((y0 + y) * w + x0 + cw) * 3), y * cw * 3);
  return out;
}

/** Box-filter shrink by an integer factor. */
function shrink(img, w, h, f) {
  const ow = w / f, oh = h / f, out = new Uint8Array(ow * oh * 3);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) s += img[((y * f + dy) * w + x * f + dx) * 3 + c];
        out[(y * ow + x) * 3 + c] = Math.round(s / (f * f));
      }
    }
  }
  return out;
}

/** Encode RGB as JPEG into public/imagery; returns the byte count. */
function write(name, rgb, w, h) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let k = 0, p = 0; k < rgb.length; k += 3, p += 4) {
    rgba[p] = rgb[k]; rgba[p + 1] = rgb[k + 1]; rgba[p + 2] = rgb[k + 2]; rgba[p + 3] = 255;
  }
  const { data } = jpeg.encode({ data: rgba, width: w, height: h }, QUALITY);
  fs.writeFileSync(path.join(OUT, name), data);
  return data.length;
}

function progress(label) {
  let last = 0;
  return (done, total) => {
    if (done === total || done - last >= 100) {
      last = done;
      console.log(`  ${label}: ${done}/${total}`);
    }
  };
}
