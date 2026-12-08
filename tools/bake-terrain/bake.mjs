#!/usr/bin/env node
/**
 * Bake the Lake Travis terrain into public/terrain/ (run once; the output is committed).
 *
 *   npm run bake:terrain                     # download (cached), bake, write public/terrain/*
 *   npm run bake:terrain -- --preview out.png
 *
 * Two grids in world meters (see src/core/geo.ts):
 *   core: the flying area at 8 m, from the USGS 3DEP 1 m lidar of March 2017 (lidar.mjs, cached in
 *     tools/.cache/3dep), with AWS Terrain Tiles at zoom 13 wherever the lidar has no data;
 *   ring: low-detail hills around it from AWS Open Data Terrain Tiles (Mapzen/Tilezen "terrarium"
 *     PNG, no key, zoom 11 ~ 64 m, cached in tools/.cache/terrarium), so the horizon is real terrain.
 * Each lake is flood-filled from a seed point into a water map, then its bottom is lowered
 * below the surface (the elevation data stores lakes as their flat surface).
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { worldToGeo, geoToWorld, ORIGIN } from '../../src/core/geo.ts';
import { MANSFIELD_DAM, damOffset, damShape } from '../../src/world/damGeometry.ts';
import { LIDAR_SOURCE, lidarHeights } from './lidar.mjs';
import { decodePng, encodePngRgb } from './png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, 'tools/.cache/terrarium');
const OUT = path.join(ROOT, 'public/terrain');
const TILE_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

const args = parseArgs(process.argv.slice(2));
const ringZoom = Number(args['ring-zoom'] ?? 11);

/**
 * Grid extents are multiples of 1024 m so terrain chunks line up across both grids. `lidar`: the
 * 3DEP exports' meters per pixel (sampled bilinearly onto the cells), with terrarium at `zoom`
 * where the lidar has none.
 */
const GRIDS = {
  // ~20 x 18 km: Mansfield Dam (x=0, z=0) west past Pace Bend; 98.067-97.854 W, 30.337-30.502 N.
  core: { minX: -15_360, maxX: 5_120, minZ: -12_288, maxZ: 6_144, zoom: 13, cell: 8, lidar: 4 },
  // The core plus ~14-16 km on every side.
  ring: { minX: -31_744, maxX: 21_504, minZ: -28_672, maxZ: 20_480, zoom: ringZoom, cell: cellFor(ringZoom) },
};

/**
 * Lakes, seeded at a point on their water. Each grid's data holds the lake as a flat surface (its
 * "data level", found at the seed); the fill takes connected cells from `below` under the lower of
 * that and the lake's level up to the higher, plus `above` (lidar: LIDAR_ABOVE). Lake Travis may
 * not reach far below, or it would spill over the dam into the Lake Austin valley 58 m lower;
 * `above` is wide enough for the terrarium ring's narrow arms, where it blends water with banks.
 * `level`: the surface the game draws (else the core's data level). Bottom: depth grows `slope` m
 * per m from the shore, up to `maxDepth`.
 */
const LAKES = [
  // Full pool, 681 ft (Travis's pick, 2026-12-08). The lidar has the lake flat at 207.96 m: flown
  // 22 March 2017 at 681.48 ft (TWDB), so it is the full lake ~0.25 m off in datum. In the ring
  // (terrarium, lake at 644 ft) the fill floods the banks up to it. fullPool: dry ground between a
  // lower level and it would be marked as bank.
  // damFace: the lake reaches the modeled dam's face, not the data's (see src/world/damGeometry.ts).
  {
    id: 1, name: 'Lake Travis', seed: { lat: 30.42, lon: -97.95 }, level: 207.57, below: 2, above: 1, slope: 0.15,
    maxDepth: 45, fullPool: 207.57, damFace: true,
  },
  // `below` stays small: downstream of Tom Miller Dam the river and Austin itself are lower still.
  // Below the dam Lake Austin is a gorge narrower than a cell, smeared upward in the data, so a
  // channel is traced along the lowest path from the dam's foot down to the lake's flat surface
  // (in the lidar it then takes in the river's own flat surface along the way).
  {
    // Held at 492.8 ft: the lidar has most of it flat at 149.99 m, a stretch near the seed at 146.92 m
    // (flown on another day, drawn down), which the fill takes in too.
    id: 2, name: 'Lake Austin', seed: { lat: 30.343, lon: -97.885 }, level: 150, below: 3, above: 0.6, slope: 0.12, maxDepth: 12,
    channels: [{ damToe: 0.45 }], // from the foot of the dam's spillway, down the gorge
  },
];
/**
 * How far upstream of the dam line the lake is cleared of the smeared dam, meters (and under the
 * crest, so the ground doesn't slope up out of the water to meet it). Only where the ground just
 * past the strip, straight out from the dam, is lake the fill would take (not the abutment hills).
 */
const DAM_FACE_STRIP = 60;
/** Ground under the dam's downstream face is kept this far below it, meters. */
const DAM_FACE_CLEARANCE = 3;

/** Half-width of a traced channel, meters (2 cells of 16 m, 1 of 64 m: 80 to 190 m across). */
const CHANNEL_HALF_WIDTH = 36;
/**
 * Lidar water is flat to the centimeter, but each arm at its own height: the lidar was flown over
 * days while the lake fell ~0.5 ft (Lake Travis's arms at 207.96 to 208.23 m). A fill takes cells
 * this far over the data level found at the seed.
 */
const LIDAR_ABOVE = 0.35;
/** Ring cells are coarser and smeared, so its fills get looser bounds. */
const RING_SLACK = { below: 1.5, above: 0.8 };
/** How far above the lake level a ring cell next to the lake may be and still be widened into it. */
const RING_WIDEN = 8;

/** Water map byte: 0 = land, a lake id = that lake's water, BANK | id = dry bed of that lake. */
const BANK = 0x80;

const HEIGHT_SCALE = 0.01; // stored as centimeters above HEIGHT_OFFSET
const HEIGHT_OFFSET = 0;

await main();

async function main() {
  const meta = {
    version: 1,
    source: `core: ${LIDAR_SOURCE}; ring: AWS Open Data Terrain Tiles (Mapzen/Tilezen terrarium; USGS 3DEP/NED, SRTM and others)`,
    origin: ORIGIN,
    heightScale: HEIGHT_SCALE,
    heightOffset: HEIGHT_OFFSET,
    lakes: [],
    grids: {},
  };
  const baked = {};
  for (const name of ['core', 'ring']) {
    const g = GRIDS[name];
    const nx = (g.maxX - g.minX) / g.cell + 1;
    const nz = (g.maxZ - g.minZ) / g.cell + 1;
    if (!Number.isInteger(nx) || !Number.isInteger(nz)) throw new Error(`${name}: extent not a multiple of cell ${g.cell}`);
    const grid = { ...g, nx, nz };
    console.log(`${name}: ${nx} x ${nz} cells of ${g.cell} m from ${g.lidar ? `3DEP lidar at ${g.lidar} m, else ` : ''}zoom ${g.zoom}`);
    const sampler = await loadSampler(grid);
    let h;
    if (g.lidar) {
      const lidar = await lidarHeights(grid, g.lidar, sampler);
      h = lidar.h;
      console.log(`  ${lidar.fell} of ${h.length} vertices outside the lidar (terrarium there)`);
    } else {
      h = new Float32Array(nx * nz);
      for (let j = 0; j < nz; j++) {
        for (let i = 0; i < nx; i++) {
          const { lat, lon } = worldToGeo(grid.minX + i * grid.cell, grid.minZ + j * grid.cell);
          h[j * nx + i] = sampler(lat, lon);
        }
      }
    }
    baked[name] = { grid, h, water: new Uint8Array(nx * nz) };
  }

  // Lakes: level from the fine core data, then fill both grids at that level.
  for (const lake of LAKES) {
    const core = baked.core;
    const seed = seedIndex(core.grid, lake.seed);
    const level = lake.level ?? estimateLevel(core.grid, core.h, seed);
    meta.lakes.push({ id: lake.id, name: lake.name, level: round(level, 2), ...(lake.fullPool ? { fullPool: lake.fullPool } : {}) });
    for (const name of ['core', 'ring']) {
      const { grid, h, water } = baked[name];
      const slack = name === 'ring' ? RING_SLACK : { below: 0, above: 0 };
      // A ring too coarse to hold a flat patch of the lake: take the lake's level.
      let dataLevel = level;
      try {
        dataLevel = estimateLevel(grid, h, seedIndex(grid, lake.seed), level);
      } catch (err) {
        if (name === 'core') throw err;
      }
      const lo = Math.min(level, dataLevel) - lake.below - slack.below;
      const hi = Math.max(level, dataLevel) + (grid.lidar ? LIDAR_ABOVE : lake.above + slack.above);
      console.log(`  ${lake.name}: ${name} data has it at ${dataLevel.toFixed(2)} m; fill ${lo.toFixed(2)}..${hi.toFixed(2)} m`);
      const start = nearestMatching(grid, h, seedIndex(grid, lake.seed), (v) => v >= lo && v <= hi);
      if (start < 0) {
        if (name === 'core') throw new Error(`${lake.name}: no core cell near the seed is at the lake level ${level.toFixed(2)}`);
        console.log(`  ${lake.name}: too narrow to find in the ${name} grid, left dry there`);
        continue;
      }
      if (lake.damFace) clearDamFace(grid, h, water, level, 'lake side', hi);
      let n = floodFill(grid, h, water, start, lake.id, lo, hi);
      // Ring cells are wider than many arms of the lake, whose cells the data blends with the banks:
      // widen the lake by a cell into low neighbours so it stays one ribbon, not a row of beads.
      if (name === 'ring') n += dilate(grid, h, water, lake.id, level + RING_WIDEN);
      for (const from of lake.channels ?? []) n += traceChannel(grid, h, water, from, lake.id, level);
      // The lidar holds the river below the dam as its own flat surface, wider than the channel and
      // apart from the rest of the lake within the grid (it leaves the core and comes back): take
      // in what the channel reaches.
      if (lake.channels && grid.lidar) n += spread(grid, h, water, lake.id, lo, hi);
      if (lake.fullPool > level + 0.01) markBanks(grid, h, water, lake.id, lo, lake.fullPool);
      carveBottom(grid, h, water, lake, level);
      // After the fill, so the lowered ground below the dam can't join this lake.
      if (lake.damFace) clearDamFace(grid, h, water, level, 'downstream', hi);
      const km2 = (n * grid.cell * grid.cell) / 1e6;
      console.log(`  ${lake.name} @ ${level.toFixed(2)} m (${(level * 3.28084).toFixed(0)} ft): ${name} ${n} cells, ${km2.toFixed(1)} km²`);
    }
  }

  // Where the grids overlap, the ring takes the core's heights and water, so the two meshes meet on
  // the same vertices along the core's edge instead of leaving a step the skirts have to hide.
  copyOverlap(baked.core, baked.ring);

  fs.mkdirSync(OUT, { recursive: true });
  for (const name of ['core', 'ring']) {
    const { grid, h, water } = baked[name];
    const heightFile = `${name}.height.bin`, waterFile = `${name}.water.bin`;
    const hb = encodeHeights(grid, h), wb = zlib.gzipSync(water, { level: 9 });
    fs.writeFileSync(path.join(OUT, heightFile), hb);
    fs.writeFileSync(path.join(OUT, waterFile), wb);
    let min = Infinity, max = -Infinity;
    for (const v of h) { min = Math.min(min, v); max = Math.max(max, v); }
    meta.grids[name] = {
      minX: grid.minX, minZ: grid.minZ, cell: grid.cell, nx: grid.nx, nz: grid.nz, zoom: grid.zoom,
      minHeight: round(min, 2), maxHeight: round(max, 2), height: heightFile, water: waterFile,
    };
    console.log(`  wrote ${name}: heights ${(hb.length / 1e6).toFixed(2)} MB, water ${(wb.length / 1e3).toFixed(0)} kB, ${min.toFixed(1)}..${max.toFixed(1)} m`);
  }
  fs.writeFileSync(path.join(OUT, 'terrain.json'), JSON.stringify(meta, null, 2) + '\n');
  console.log(`wrote ${path.relative(ROOT, OUT)}/terrain.json`);

  if (args.preview) {
    const file = String(args.preview), ringFile = file.replace(/(\.png)?$/, '-ring.png');
    writePreview(baked.core, file);
    writePreview(baked.ring, ringFile);
    console.log(`previews: ${file}, ${ringFile}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Tiles

/** Meters per world cell for a zoom: the tile resolution at the origin, rounded to a power of two. */
function cellFor(zoom) {
  const mpp = (156_543.03 / 2 ** zoom) * Math.cos((ORIGIN.lat * Math.PI) / 180);
  return 2 ** Math.round(Math.log2(mpp));
}

function mercator(lat, lon, zoom) {
  const n = 256 * 2 ** zoom, r = (lat * Math.PI) / 180;
  return { px: ((lon + 180) / 360) * n, py: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n };
}

/** Download (or read cached) tiles covering the grid; return a bilinear height sampler. */
async function loadSampler(grid) {
  const corners = [
    worldToGeo(grid.minX, grid.minZ), worldToGeo(grid.maxX, grid.minZ),
    worldToGeo(grid.minX, grid.maxZ), worldToGeo(grid.maxX, grid.maxZ),
  ].map(({ lat, lon }) => mercator(lat, lon, grid.zoom));
  const tx0 = Math.floor((Math.min(...corners.map((c) => c.px)) - 1) / 256);
  const tx1 = Math.floor((Math.max(...corners.map((c) => c.px)) + 1) / 256);
  const ty0 = Math.floor((Math.min(...corners.map((c) => c.py)) - 1) / 256);
  const ty1 = Math.floor((Math.max(...corners.map((c) => c.py)) + 1) / 256);
  const jobs = [];
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) jobs.push({ z: grid.zoom, x: tx, y: ty });
  console.log(`  ${jobs.length} tiles at zoom ${grid.zoom}`);
  const tiles = new Map();
  await pool(jobs, 8, async (t) => tiles.set(`${t.x},${t.y}`, decodeTerrarium(await getTile(t))));

  const pixel = (gx, gy) => {
    const tile = tiles.get(`${gx >> 8},${gy >> 8}`);
    if (!tile) throw new Error(`pixel ${gx},${gy} outside downloaded tiles`);
    return tile[(gy & 255) * 256 + (gx & 255)];
  };
  return (lat, lon) => {
    const { px, py } = mercator(lat, lon, grid.zoom);
    const x = px - 0.5, y = py - 0.5; // pixel centers
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const a = pixel(x0, y0), b = pixel(x0 + 1, y0), c = pixel(x0, y0 + 1), d = pixel(x0 + 1, y0 + 1);
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  };
}

async function getTile({ z, x, y }) {
  const file = path.join(CACHE, String(z), String(x), `${y}.png`);
  if (fs.existsSync(file)) return fs.readFileSync(file);
  const url = TILE_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'tfs-bake-terrain' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      decodePng(buf); // validate before caching
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf);
      return buf;
    } catch (err) {
      if (attempt >= 4) throw new Error(`${url}: ${err.message}`);
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
}

/** Terrarium: height = R*256 + G + B/256 - 32768 meters. */
function decodeTerrarium(buf) {
  const { width, height, channels, data } = decodePng(buf);
  if (width !== 256 || height !== 256) throw new Error(`unexpected tile size ${width}x${height}`);
  const out = new Float32Array(256 * 256);
  for (let i = 0; i < out.length; i++) {
    const p = i * channels;
    out[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
  }
  return out;
}

async function pool(items, size, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]);
  }));
}

// ---------------------------------------------------------------------------------------------
// Lakes

function seedIndex(grid, { lat, lon }) {
  const { x, z } = geoToWorld(lat, lon);
  const i = Math.round((x - grid.minX) / grid.cell), j = Math.round((z - grid.minZ) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) throw new Error(`seed ${lat},${lon} outside grid`);
  return j * grid.nx + i;
}

/** Closest cell (in rings around `start`, up to 12 cells out) whose height passes `ok`; -1 if none. */
function nearestMatching(grid, h, start, ok) {
  const si = start % grid.nx, sj = Math.floor(start / grid.nx);
  for (let r = 0; r <= 12; r++) {
    for (let dj = -r; dj <= r; dj++) {
      for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = si + di, j = sj + dj;
        if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) continue;
        if (ok(h[j * grid.nx + i])) return j * grid.nx + i;
      }
    }
  }
  return -1;
}

/**
 * The lake's flat surface in a grid's data: median height of the connected flat patch around the
 * seed (or the nearest cell within 15 m of `near`, when given and the seed itself isn't flat water).
 */
function estimateLevel(grid, h, seed, near) {
  const patch = new Uint8Array(h.length);
  if (near !== undefined) {
    // The data's lake may stand well below the level asked for (the ring's lake at 644 ft):
    // start from the flattest nearby cell that is lower than the level plus a margin.
    const start = nearestMatching(grid, h, seed, (v) => v <= near + 1 && v >= near - 15);
    if (start >= 0) seed = start;
  }
  const base = h[seed];
  floodFill(grid, h, patch, seed, 1, base - 0.5, base + 0.5);
  const values = [];
  for (let k = 0; k < h.length; k++) if (patch[k]) values.push(h[k]);
  if (values.length < 200) throw new Error(`seed is not on a flat lake surface (${values.length} cells near ${base.toFixed(2)} m)`);
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

/**
 * 8-connected fill of unclaimed cells with lo <= h <= hi; returns the cell count. Diagonal steps
 * matter: narrow arms of the lake are often only a cell or two wide, on the diagonal.
 */
function floodFill(grid, h, mask, start, id, lo, hi) {
  const { nx, nz } = grid;
  const stack = [start];
  mask[start] = id;
  let n = 0;
  while (stack.length) {
    const k = stack.pop();
    n++;
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const m = b * nx + a;
        if (!mask[m] && h[m] >= lo && h[m] <= hi) {
          mask[m] = id;
          stack.push(m);
        }
      }
    }
  }
  return n;
}

/** Widen a lake's cells into connected unclaimed ones with lo <= h <= hi; returns the cells added. */
function spread(grid, h, water, id, lo, hi) {
  const { nx, nz } = grid;
  const stack = [];
  for (let k = 0; k < water.length; k++) if (water[k] === id) stack.push(k);
  let n = 0;
  while (stack.length) {
    const k = stack.pop();
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const m = b * nx + a;
        if (!water[m] && h[m] >= lo && h[m] <= hi) {
          water[m] = id;
          stack.push(m);
          n++;
        }
      }
    }
  }
  return n;
}

/** Lat/lon just inside the foot of the dam's downstream face, `fraction` of the way along it. */
function damToeGeo(fraction) {
  const dam = damShape(MANSFIELD_DAM, geoToWorld);
  const { crest, crestWidth, downstreamSlope, base } = MANSFIELD_DAM;
  const toe = crestWidth + (crest - base) * downstreamSlope;
  const i = Math.min(dam.line.length - 2, Math.floor(fraction * (dam.line.length - 1)));
  const t = fraction * (dam.line.length - 1) - i;
  const a = dam.line[i], b = dam.line[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z);
  const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
  const x = a.x + (b.x - a.x) * t + nx * (toe - 8), z = a.z + (b.z - a.z) * t + nz * (toe - 8);
  return worldToGeo(x, z);
}

/**
 * Clear the smeared dam out of the data: on its lake side down to just under the lake, so the fill
 * reaches the dam's face, and under its downstream face down to below that face (and out of the
 * lake), so the modeled concrete isn't buried in ground or water. Not below the ground just past
 * its foot, though: there the face runs into the gorge floor instead of a trench. `lakeTop`: the
 * highest ground the lake's fill takes.
 */
function clearDamFace(grid, h, water, level, side, lakeTop) {
  const dam = damShape(MANSFIELD_DAM, geoToWorld);
  const { crest, crestWidth, downstreamSlope, base } = MANSFIELD_DAM;
  const toe = crestWidth + (crest - base) * downstreamSlope;
  const faceAt = (offset) => (offset <= crestWidth ? crest : crest - (offset - crestWidth) / downstreamSlope);
  const pad = Math.max(DAM_FACE_STRIP, toe) + grid.cell;
  const i0 = Math.max(0, Math.floor((dam.minX - pad - grid.minX) / grid.cell)), i1 = Math.min(grid.nx - 1, Math.ceil((dam.maxX + pad - grid.minX) / grid.cell));
  const j0 = Math.max(0, Math.floor((dam.minZ - pad - grid.minZ) / grid.cell)), j1 = Math.min(grid.nz - 1, Math.ceil((dam.maxZ + pad - grid.minZ) / grid.cell));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const k = j * grid.nx + i;
      const x = grid.minX + i * grid.cell, z = grid.minZ + j * grid.cell;
      const { inside, offset, normal } = damOffset(dam, x, z);
      if (!inside) continue;
      /** Ground straight out from the dam at offset `to`, or `missing` off the grid. */
      const groundAt = (to, missing) => {
        const fi = Math.round(i + (normal.x * (to - offset)) / grid.cell), fj = Math.round(j + (normal.z * (to - offset)) / grid.cell);
        return fi >= 0 && fj >= 0 && fi < grid.nx && fj < grid.nz ? h[fj * grid.nx + fi] : missing;
      };
      if (side === 'lake side') {
        // Under the crest too, a cell past it: a ground triangle reaching under the dam stays low.
        if (offset >= crestWidth + grid.cell || offset <= -DAM_FACE_STRIP) continue;
        if (groundAt(-DAM_FACE_STRIP - grid.cell, Infinity) <= lakeTop) h[k] = Math.min(h[k], level - 1);
      } else if (offset >= 0 && offset <= toe) {
        const floor = groundAt(toe + grid.cell, -Infinity);
        h[k] = Math.min(h[k], Math.max(faceAt(offset) - DAM_FACE_CLEARANCE, floor));
        water[k] = 0; // smeared dam cells the lake fill took are dry ground under the dam
      }
    }
  }
}

/** One step of growth: unclaimed cells next to the lake and no higher than `hi` join it. */
function dilate(grid, h, water, id, hi) {
  const { nx, nz } = grid;
  const add = [];
  for (let k = 0; k < water.length; k++) {
    if (water[k] || h[k] > hi) continue;
    const i = k % nx, j = (k - i) / nx;
    let near = false;
    for (let dj = -1; dj <= 1 && !near; dj++) {
      for (let di = -1; di <= 1 && !near; di++) {
        const a = i + di, b = j + dj;
        if (a >= 0 && b >= 0 && a < nx && b < nz && water[b * nx + a] === id) near = true;
      }
    }
    if (near) add.push(k);
  }
  for (const k of add) water[k] = id;
  return add.length;
}

/**
 * Mark dry land that is connected to the lake, no higher than its full pool and drains into it as
 * the lake's bank. The drain test keeps the band out of the next valley: Mansfield Dam is not in
 * the data, so at the same heights the land runs on past it into the Lake Austin gorge.
 */
function markBanks(grid, h, water, id, lo, hi) {
  const { nx, nz } = grid;
  const stack = [];
  for (let k = 0; k < water.length; k++) if (water[k] === id) stack.push(k);
  while (stack.length) {
    const k = stack.pop();
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const m = b * nx + a;
        if (!water[m] && h[m] >= lo && h[m] <= hi) {
          water[m] = BANK | id;
          stack.push(m);
        }
      }
    }
  }
  // Steepest descent from each bank cell must reach the lake (memoized: 1 = drains, 2 = not).
  const drains = new Uint8Array(water.length);
  const path = [];
  for (let k = 0; k < water.length; k++) {
    if (water[k] !== (BANK | id) || drains[k]) continue;
    let c = k, result = 0;
    path.length = 0;
    while (!result) {
      if (water[c] === id) { result = 1; break; }
      if (drains[c]) { result = drains[c]; break; }
      path.push(c);
      const i = c % nx, j = (c - i) / nx;
      let best = -1, bestDrop = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          const a = i + di, b = j + dj;
          if ((!di && !dj) || a < 0 || b < 0 || a >= nx || b >= nz) continue;
          const m = b * nx + a;
          const drop = (h[c] - h[m]) / (di && dj ? Math.SQRT2 : 1);
          if (drop > bestDrop) { bestDrop = drop; best = m; }
        }
      }
      if (best < 0) result = 2; // a pit
      else c = best;
    }
    for (const p of path) drains[p] = result;
  }
  for (let k = 0; k < water.length; k++) if (water[k] === (BANK | id) && drains[k] !== 1) water[k] = 0;
}

/**
 * Mark a channel of water from `from` along the lowest path (Dijkstra, cost = height over the lake
 * level plus distance) until it meets the lake or leaves the grid, about 2 * CHANNEL_HALF_WIDTH wide. Returns the cells
 * added. (Below Mansfield Dam the river loops out of the core and back in.)
 */
function traceChannel(grid, h, water, from, id, level) {
  const { nx, nz } = grid;
  const start = seedIndex(grid, from.damToe !== undefined ? damToeGeo(from.damToe) : from);
  const dist = new Float64Array(nx * nz).fill(Infinity);
  const prev = new Int32Array(nx * nz).fill(-1);
  const heap = [[0, start]];
  dist[start] = 0;
  let end = -1;
  const push = (item) => {
    heap.push(item);
    for (let c = heap.length - 1; c > 0;) {
      const p = (c - 1) >> 1;
      if (heap[p][0] <= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]];
      c = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let c = 0; ;) {
        const l = 2 * c + 1, r = l + 1;
        let m = c;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === c) break;
        [heap[m], heap[c]] = [heap[c], heap[m]];
        c = m;
      }
    }
    return top;
  };
  while (heap.length) {
    const [dk, k] = pop();
    if (dk > dist[k]) continue;
    const i = k % nx, j = (k - i) / nx;
    // Done at the lake, or where the river leaves the grid (the next grid takes it from there).
    if (water[k] === id || i === 0 || j === 0 || i === nx - 1 || j === nz - 1) { end = k; break; }
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
      const m = b * nx + a;
      if (water[m] && water[m] !== id) continue; // never cut through another lake
      const step = (di && dj ? Math.SQRT2 : 1) * (1 + Math.max(0, h[m] - level));
      if (dk + step < dist[m]) { dist[m] = dk + step; prev[m] = k; push([dk + step, m]); }
    }
  }
  if (end < 0) throw new Error(`channel from ${from.lat},${from.lon} never reached its lake`);
  let added = 0;
  const radius = Math.max(1, Math.round(CHANNEL_HALF_WIDTH / grid.cell));
  for (let k = water[end] === id ? prev[end] : end; k >= 0; k = prev[k]) {
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -radius; dj <= radius; dj++) {
      for (let di = -radius; di <= radius; di++) {
        if (Math.abs(di) + Math.abs(dj) > radius) continue;
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= nx || b >= nz) continue;
        const m = b * nx + a;
        if (water[m]) continue;
        water[m] = id;
        added++;
      }
    }
  }
  return added;
}

/** Lower the lake's cells: depth grows with distance from shore (two-pass chamfer distance). */
function carveBottom(grid, h, water, lake, level) {
  const { nx, nz, cell } = grid;
  const INF = 1e9;
  const d = new Float32Array(nx * nz);
  for (let k = 0; k < d.length; k++) d[k] = water[k] === lake.id ? INF : 0;
  const A = 1, B = Math.SQRT2;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (!d[k]) continue;
      let v = d[k];
      if (i > 0) v = Math.min(v, d[k - 1] + A);
      if (j > 0) {
        v = Math.min(v, d[k - nx] + A);
        if (i > 0) v = Math.min(v, d[k - nx - 1] + B);
        if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + B);
      }
      d[k] = v;
    }
  }
  for (let j = nz - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (!d[k]) continue;
      let v = d[k];
      if (i < nx - 1) v = Math.min(v, d[k + 1] + A);
      if (j < nz - 1) {
        v = Math.min(v, d[k + nx] + A);
        if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + B);
        if (i > 0) v = Math.min(v, d[k + nx - 1] + B);
      }
      d[k] = v;
    }
  }
  for (let k = 0; k < d.length; k++) {
    if (water[k] !== lake.id) continue;
    // A lake touching the grid edge has no shore there: treat the edge as far from shore.
    const depth = 0.6 + Math.min(lake.maxDepth, d[k] >= INF ? lake.maxDepth : lake.slope * d[k] * cell);
    h[k] = Math.min(h[k], level - depth);
  }
}

/** Copy core heights and water onto the ring vertices that coincide with core vertices. */
function copyOverlap(core, ring) {
  const c = core.grid, r = ring.grid;
  const step = r.cell / c.cell;
  if (!Number.isInteger(step) || !Number.isInteger((c.minX - r.minX) / c.cell) || !Number.isInteger((c.minZ - r.minZ) / c.cell)) {
    throw new Error('ring vertices do not land on core vertices');
  }
  let n = 0;
  for (let j = 0; j < r.nz; j++) {
    const cj = (r.minZ + j * r.cell - c.minZ) / c.cell;
    if (cj < 0 || cj > c.nz - 1) continue;
    for (let i = 0; i < r.nx; i++) {
      const ci = (r.minX + i * r.cell - c.minX) / c.cell;
      if (ci < 0 || ci > c.nx - 1) continue;
      ring.h[j * r.nx + i] = core.h[cj * c.nx + ci];
      ring.water[j * r.nx + i] = core.water[cj * c.nx + ci];
      n++;
    }
  }
  console.log(`  ring takes ${n} vertices from the core`);
}

// ---------------------------------------------------------------------------------------------
// Output

/** Heights as uint16 centimeters, delta-coded along rows, gzipped. */
function encodeHeights(grid, h) {
  const q = new Uint16Array(h.length);
  for (let k = 0; k < h.length; k++) {
    const v = Math.round((h[k] - HEIGHT_OFFSET) / HEIGHT_SCALE);
    if (v < 0 || v > 65535) throw new Error(`height ${h[k]} out of storable range`);
    q[k] = v;
  }
  const delta = new Uint16Array(h.length);
  for (let j = 0; j < grid.nz; j++) {
    let prev = 0;
    for (let i = 0; i < grid.nx; i++) {
      const k = j * grid.nx + i;
      delta[k] = (q[k] - prev) & 0xffff;
      prev = q[k];
    }
  }
  return zlib.gzipSync(Buffer.from(delta.buffer), { level: 9 });
}

/** Hillshade of a grid with its lakes, for checking a bake by eye. */
function writePreview({ grid, h, water }, file) {
  const { nx, nz, cell } = grid;
  const rgb = new Uint8Array(nx * nz * 3);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const dx = (h[k + (i < nx - 1 ? 1 : 0)] - h[k - (i > 0 ? 1 : 0)]) / (2 * cell);
      const dz = (h[k + (j < nz - 1 ? nx : 0)] - h[k - (j > 0 ? nx : 0)]) / (2 * cell);
      const shade = Math.max(0, Math.min(1, 0.6 + (-dx + dz) * 2.5));
      let c;
      if (water[k] === 1) c = [50, 100, 165];
      else if (water[k] === 2) c = [80, 150, 200];
      else if (water[k] & BANK) c = [215 * shade, 200 * shade, 170 * shade];
      else {
        const t = Math.min(1, (h[k] - 150) / 300);
        c = [130 + 90 * t, 140 + 60 * t, 100 + 70 * t].map((v) => v * shade);
      }
      rgb.set(c.map((v) => Math.max(0, Math.min(255, Math.round(v)))), k * 3);
    }
  }
  fs.writeFileSync(file, encodePngRgb(nx, nz, rgb));
}

function round(v, digits) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    out[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}
