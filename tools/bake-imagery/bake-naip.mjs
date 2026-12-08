#!/usr/bin/env node
/**
 * Bake the sharp aerial photos (USDA NAIP 2022, naip.mjs) into public/imagery-hd/, and pack them for
 * a GitHub release: at ~120 MB they are too big for the repository, so `npm run fetch:imagery`
 * downloads them (tools/fetch-imagery.mjs). Run it after the terrain bake, since the sharp squares
 * follow the shore and the lake bed is painted from the terrain.
 *
 *   npm run bake:naip   # photos cached in tools/.cache/naip (~1 GB); then publish as it says
 *
 * Output, in world meters (+x east, +z south), all from the same 2022 photos so no seams show:
 *   sharp/{i}_{j}.jpg  512 m squares at 0.5 m (1024 px) wherever land is within 600 m of the water
 *   core/{i}_{j}.jpg   the detailed area's 1 km tiles at 2 m (512 px), the grid of public/imagery
 *   core/overview.jpg  the detailed area at 8 m
 *   ring.jpg           the hills around it at 32 m
 *   imagery.json       version 2: as public/imagery/imagery.json, plus `sharp` and the lake level
 *
 * The photos show Lake Travis ~2.5 m over our 644 ft (NAIP_LAKE): that strip of dry bed is painted
 * as bank, and under our water the photo's sun glint gives way to a plain bed (bed.mjs).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GRIDS } from './grids.mjs';
import { readTerrain } from './terrain.mjs';
import { pool } from './tiles.mjs';
import { NAIP_CANOPY, NAIP_CREDIT, NAIP_LAKE, NAIP_SOURCE, naipSampler } from './naip.mjs';
import { progress, render, shrink, writeJpeg } from './image.mjs';
import { sharpTiles } from './sharp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/imagery-hd');
const PACK = path.join(ROOT, 'tools/.cache/imagery-hd.tar');
const MANIFEST = path.join(ROOT, 'tools/imagery-hd.json');

/** Sharp squares: size (m), pixels across, how far from the water, JPEG quality. */
const SHARP = { size: 512, px: 1024, band: 600, quality: 64 };
/** The 1 km tiles (same grid as public/imagery). */
const CORE = { size: 1024, px: 512, quality: 74 };
const OVERVIEW_M = 8;
const RING_M = 32;
const QUALITY = 78;
/** Downloads at once (the service takes a few seconds an image). */
const PARALLEL = 4;

await main();

async function main() {
  const { meta, grids } = readTerrain();
  const travis = meta.lakes.find((l) => l.name === 'Lake Travis');
  const core = GRIDS.core, ring = GRIDS.ring;
  fs.rmSync(OUT, { recursive: true, force: true });
  let total = 0;

  // The 1 km tiles at 2 m, and the overview from them.
  const nx = (core.maxX - core.minX) / CORE.size, nz = (core.maxZ - core.minZ) / CORE.size;
  const f = OVERVIEW_M / (CORE.size / CORE.px), op = CORE.px / f;
  const ow = nx * op, oh = nz * op;
  const overview = new Uint8Array(ow * oh * 3);
  const jobs = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) jobs.push({ i, j });
  console.log(`core: ${jobs.length} tiles of ${CORE.size} m at ${CORE.size / CORE.px} m`);
  let bytes = 0, done = 0;
  const tick = progress('core tiles', 40);
  await pool(jobs, PARALLEL, async ({ i, j }) => {
    const rect = tileRect(core, i, j, CORE.size);
    const m = CORE.size / CORE.px;
    const { img } = render(rect, m, CORE.px, CORE.px, await naipSampler(rect, m), grids.core, travis, NAIP_LAKE);
    bytes += writeJpeg(path.join(OUT, `core/${i}_${j}.jpg`), img, CORE.px, CORE.px, CORE.quality);
    const small = shrink(img, CORE.px, CORE.px, f);
    for (let y = 0; y < op; y++) overview.set(small.subarray(y * op * 3, (y + 1) * op * 3), ((j * op + y) * ow + i * op) * 3);
    tick(++done, jobs.length);
  });
  console.log(`  ${(bytes / 1e6).toFixed(1)} MB`);
  total += bytes;
  const overviewBytes = writeJpeg(path.join(OUT, 'core/overview.jpg'), overview, ow, oh, QUALITY);
  console.log(`  overview ${ow} x ${oh} px at ${OVERVIEW_M} m, ${(overviewBytes / 1e6).toFixed(1)} MB`);
  total += overviewBytes;

  // Sharp squares near the water.
  const sharp = sharpTiles(grids.core, SHARP.size, SHARP.band);
  console.log(`sharp: ${sharp.tiles.length} of ${sharp.nx * sharp.nz} squares of ${SHARP.size} m at ${SHARP.size / SHARP.px} m`);
  bytes = 0;
  done = 0;
  const tock = progress('sharp squares', 50);
  await pool(sharp.tiles, PARALLEL, async (t) => {
    const i = t % sharp.nx, j = (t - i) / sharp.nx;
    const rect = tileRect(core, i, j, SHARP.size);
    const m = SHARP.size / SHARP.px;
    const { img } = render(rect, m, SHARP.px, SHARP.px, await naipSampler(rect, m), grids.core, travis, NAIP_LAKE);
    bytes += writeJpeg(path.join(OUT, `sharp/${i}_${j}.jpg`), img, SHARP.px, SHARP.px, SHARP.quality);
    tock(++done, sharp.tiles.length);
  });
  console.log(`  ${(bytes / 1e6).toFixed(1)} MB`);
  total += bytes;

  // The ring of hills at 32 m (its middle is under the detailed area and never drawn).
  const rw = (ring.maxX - ring.minX) / RING_M, rh = (ring.maxZ - ring.minZ) / RING_M;
  const { img: ringImg } = render(ring, RING_M, rw, rh, await naipSampler(ring, RING_M), grids.ring, travis, NAIP_LAKE);
  const ringBytes = writeJpeg(path.join(OUT, 'ring.jpg'), ringImg, rw, rh, QUALITY);
  console.log(`ring: ${rw} x ${rh} px at ${RING_M} m, ${(ringBytes / 1e6).toFixed(1)} MB`);
  total += ringBytes;

  const rect = (g) => ({ minX: g.minX, minZ: g.minZ, maxX: g.maxX, maxZ: g.maxZ });
  const out = {
    version: 2,
    source: NAIP_SOURCE,
    credit: NAIP_CREDIT,
    note: `Lake Travis's bed between ${travis.level} m and the photos' water (~2.5 m higher) is painted, and so is the bed under our water.`,
    lake: { name: travis.name, level: travis.level },
    canopy: NAIP_CANOPY,
    core: {
      ...rect(core),
      overview: { file: 'core/overview.jpg', width: ow, height: oh },
      tiles: { size: CORE.size, px: CORE.px, nx, nz, file: 'core/{i}_{j}.jpg' },
    },
    sharp: { size: SHARP.size, px: SHARP.px, nx: sharp.nx, nz: sharp.nz, file: 'sharp/{i}_{j}.jpg', tiles: sharp.tiles },
    ring: { ...rect(ring), file: 'ring.jpg', width: rw, height: rh },
  };
  fs.writeFileSync(path.join(OUT, 'imagery.json'), JSON.stringify(out) + '\n');
  console.log(`photos: ${(total / 1e6).toFixed(1)} MB`);

  // Pack, and say where it will be published.
  const { pack } = await import('./pack.mjs');
  const tar = pack(OUT);
  fs.mkdirSync(path.dirname(PACK), { recursive: true });
  fs.writeFileSync(PACK, tar);
  const sha256 = crypto.createHash('sha256').update(tar).digest('hex');
  const repo = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: ROOT, encoding: 'utf8' }).trim()
    .replace(/^git@github\.com:/, 'https://github.com/').replace(/\.git$/, '');
  const tag = `imagery-${sha256.slice(0, 10)}`;
  const manifest = { tag, asset: 'imagery-hd.tar', url: `${repo}/releases/download/${tag}/imagery-hd.tar`, bytes: tar.length, sha256 };
  fs.writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(OUT, '.pack'), sha256);
  console.log(`packed ${(tar.length / 1e6).toFixed(1)} MB into ${path.relative(ROOT, PACK)}; wrote ${path.relative(ROOT, MANIFEST)}`);
  console.log(`publish it (once), then commit ${path.relative(ROOT, MANIFEST)}:`);
  console.log(`  gh release create ${tag} ${path.relative(ROOT, PACK)} --title "Aerial photos ${tag}" --notes "Sharp aerial photos for the game (npm run fetch:imagery). ${NAIP_CREDIT}; public domain."`);
}

/** Square (i, j) of `size` m from the grid's north-west corner. */
function tileRect(g, i, j, size) {
  return { minX: g.minX + i * size, minZ: g.minZ + j * size, maxX: g.minX + (i + 1) * size, maxZ: g.minZ + (j + 1) * size };
}
