/**
 * Bake the lakes' private boat docks into public/docks (npm run bake:docks), from the 2019 Texas
 * state photos (tools/stratmap.mjs, cached in tools/.cache/stratmap-1m). In January 2019 the lake
 * stood at 682.3-682.6 ft, within 0.5 m of the game's full lake, so floating docks show where they
 * sit at our level.
 *
 * - Over our own water (the baked terrain, 3 m in from its shore and out to 200 m), the photo's water
 *   is dark and even. Anything clearly brighter or of another colour than the water around it is a
 *   structure (tree canopy hanging over the bank isn't).
 * - Each connected patch is fitted with the smallest rectangle around it. Patches of 16-400 m² that
 *   fill most of their rectangle, are at least 3 m across and reach within 45 m of the shore are
 *   docks; farther out, only wide bright roofs (boathouses on long walkways). Boats are narrower,
 *   smaller and duller, wakes too thin and ragged, and the photo's own bank (where it pokes past our
 *   shore) small and dull or beige.
 * - Bigger patches (marina rows) are listed in tools/.cache/docks/marinas.json for a person to trace;
 *   traced marinas (marinaDocks.ts, otherMarinas.ts) are skipped.
 * - A dock with a bright or coloured top is a boathouse (covered); a duller one an open deck.
 *
 * Photos: TxGIO StratMap 2019 CapArea, CC0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAKE_ID, readTerrain } from '../bake-imagery/terrain.mjs';
import { PHOTO_TILE, photoTile } from '../stratmap.mjs';
import { MARINA_DOCKS } from '../../src/world/marinaDocks.ts';
import { OTHER_MARINAS } from '../../src/world/otherMarinas.ts';
import { encodeDocks } from '../../src/world/dockData.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/docks');
const DEBUG = path.join(ROOT, 'tools/.cache/docks');

/** Each photo square is read with this much of its neighbours around it, m (patches across its edge). */
const MARGIN = 48;
/** Leave this much of our water by the shore alone (the photo's bank), and look this far out, m. */
const SHRINK = 3;
const REACH = 200;
/** The water's own colour is taken per block of this many metres. */
const BLOCK = 32;
/** A structure: this much brighter than the water around it, or this far from its colour. */
const BRIGHTER = 20;
const OTHER = 45;
/** Dock patches: area, m²; at least this wide, m; filling this much of their rectangle; within this of the shore, m. */
const MIN_AREA = 16;
const MAX_DOCK = 400;
const MAX_PATCH = 4000;
const MIN_WIDTH = 3.5;
const MIN_FILL = 0.5;
/**
 * The photo's own bank (rock, caliche, shadow) where it pokes past our shore: patches touching the
 * left-alone band unless big and bright or coloured, small dull ones near it, and ones running along
 * the shore this many times longer than they reach out.
 */
const BANK_RATIO = 2.2;
const BANK_AREA = 60;
const BANK_LUM = 130;
const BANK_NEAR = 12;
/** Longer than this many times their width: a boat and its wake, or a walkway. */
const MAX_ASPECT = 4;
/** An open deck is at least this bright (0-255); darker patches are shadow or a dark hull. */
const OPEN_LUM = 75;
const NEAR_SHORE = 45;
/** Farther out, only boathouses at least this wide (m) and big (m²): docks on long walkways, not boats. */
const FAR_WIDTH = 4.5;
const FAR_AREA = 40;
/** Open (dull) patches smaller than this are boats or lifts, m². */
const MIN_OPEN = 40;

const { meta, grids } = readTerrain();
const core = grids.core;
const levels = new Map(meta.lakes.map((l) => [l.id, l.level]));
const N = PHOTO_TILE + 2 * MARGIN;

/** The traced marinas (the landmarks' and the others): within this of one of their rows, m. */
const TRACED_PAD = 25;
const tracedRows = [...MARINA_DOCKS, ...OTHER_MARINAS].flatMap((m) => m.rows);
const inTraced = (x, z) => tracedRows.some((r) => {
  const [ax, az] = r.from, [bx, bz] = r.to, ux = bx - ax, uz = bz - az, len2 = ux * ux + uz * uz;
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / len2)) : 0;
  return Math.hypot(x - ax - ux * t, z - az - uz * t) <= r.width / 2 + TRACED_PAD;
});

/** Patches checked by eye on the photo and found not to be docks (a boat under way in a landing lane), x/z. */
const NOT_DOCKS = [[-10098, 2508]];
const notDock = (x, z) => NOT_DOCKS.some(([nx, nz]) => Math.hypot(x - nx, z - nz) < 5);

/** Our ground at (x, z): its height (bilinear) and the lake id of the nearest lake vertex around it (0: none). */
function ground(x, z) {
  const fx = (x - core.minX) / core.cell, fz = (z - core.minZ) / core.cell;
  if (fx < 0 || fz < 0 || fx >= core.nx - 1 || fz >= core.nz - 1) return null;
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * core.nx + i;
  const H = core.heights, W = core.water;
  const h = (H[k] * (1 - u) + H[k + 1] * u) * (1 - v) + (H[k + core.nx] * (1 - u) + H[k + core.nx + 1] * u) * v;
  const lake = (W[k] & LAKE_ID) || (W[k + 1] & LAKE_ID) || (W[k + core.nx] & LAKE_ID) || (W[k + core.nx + 1] & LAKE_ID);
  return { h, lake };
}

const photos = new Map();
async function photoAt(i, j) {
  const key = `${i}_${j}`;
  if (!photos.has(key)) {
    if (photos.size > 12) photos.delete(photos.keys().next().value);
    photos.set(key, await photoTile(core.minX + i * PHOTO_TILE, core.minZ + j * PHOTO_TILE, 'tfs-bake-docks/1.0'));
  }
  return photos.get(key);
}

const tilesX = Math.ceil((core.maxX - core.minX) / PHOTO_TILE), tilesZ = Math.ceil((core.maxZ - core.minZ) / PHOTO_TILE);
const docks = [], marinas = [], found = [];
let fetched = 0, tilesRead = 0;
const t0 = Date.now();
/** `--tiles i,j i,j`: only these photo squares (for checking the detector). */
const only = process.argv.includes('--tiles') ? new Set(process.argv.slice(process.argv.indexOf('--tiles') + 1)) : null;
for (let tj = 0; tj < tilesZ; tj++) {
  for (let ti = 0; ti < tilesX; ti++) {
    if (only && !only.has(`${ti},${tj}`)) continue;
    const x0 = core.minX + ti * PHOTO_TILE - MARGIN, z0 = core.minZ + tj * PHOTO_TILE - MARGIN;
    // Our water in the window (cell centres at +0.5 m), by lake.
    const lake = new Uint8Array(N * N);
    let any = false;
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const g = ground(x0 + c + 0.5, z0 + r + 0.5);
        if (g && g.lake && g.h < levels.get(g.lake)) {
          lake[r * N + c] = g.lake;
          any = true;
        }
      }
    }
    if (!any) continue;
    tilesRead++;
    // Distance from our shore, m (chamfer).
    const dist = new Float32Array(N * N);
    for (let k = 0; k < N * N; k++) dist[k] = lake[k] ? 1e6 : 0;
    chamfer(dist, N);
    // The photo over the window (up to four photo squares).
    const near = new Map();
    for (let pj = Math.max(0, tj - 1); pj <= Math.min(tilesZ - 1, tj + 1); pj++) {
      for (let pi = Math.max(0, ti - 1); pi <= Math.min(tilesX - 1, ti + 1); pi++) {
        const ax = core.minX + pi * PHOTO_TILE, az = core.minZ + pj * PHOTO_TILE;
        if (ax >= x0 + N || ax + PHOTO_TILE <= x0 || az >= z0 + N || az + PHOTO_TILE <= z0) continue;
        const photo = await photoAt(pi, pj);
        if (photo.fetched) {
          fetched++;
          photo.fetched = false;
        }
        near.set(pj * tilesX + pi, photo);
      }
    }
    const rgb = new Uint8Array(N * N * 3);
    for (let r = 0; r < N; r++) {
      const z = z0 + r + 0.5, pj = Math.floor((z - core.minZ) / PHOTO_TILE);
      for (let c = 0; c < N; c++) {
        const k = r * N + c;
        if (!lake[k] || dist[k] > REACH + 20) continue;
        const x = x0 + c + 0.5, photo = near.get(pj * tilesX + Math.floor((x - core.minX) / PHOTO_TILE));
        const p = photo?.at(x, z);
        if (p) rgb.set(p, k * 3);
      }
    }
    // The water's own colour, per block: the median of its open water.
    const nb = Math.ceil(N / BLOCK);
    const bg = new Float32Array(nb * nb * 3).fill(-1);
    for (let bj = 0; bj < nb; bj++) {
      for (let bi = 0; bi < nb; bi++) {
        const rs = [], gs = [], bs = [];
        for (let r = bj * BLOCK; r < Math.min(N, (bj + 1) * BLOCK); r++) {
          for (let c = bi * BLOCK; c < Math.min(N, (bi + 1) * BLOCK); c++) {
            const k = r * N + c;
            if (!lake[k] || dist[k] < SHRINK + 2 || dist[k] > REACH + 20) continue;
            rs.push(rgb[k * 3]);
            gs.push(rgb[k * 3 + 1]);
            bs.push(rgb[k * 3 + 2]);
          }
        }
        if (rs.length < 64) continue;
        const o = (bj * nb + bi) * 3;
        bg[o] = median(rs);
        bg[o + 1] = median(gs);
        bg[o + 2] = median(bs);
      }
    }
    fillBlocks(bg, nb);
    // Structures over the water.
    const mask = new Uint8Array(N * N);
    for (let r = 0; r < N; r++) {
      for (let c = 0; c < N; c++) {
        const k = r * N + c;
        if (!lake[k] || dist[k] < SHRINK || dist[k] > REACH) continue;
        const o = (Math.floor(r / BLOCK) * nb + Math.floor(c / BLOCK)) * 3;
        if (bg[o] < 0) continue;
        const R = rgb[k * 3], G = rgb[k * 3 + 1], B = rgb[k * 3 + 2];
        if (G > R + 8 && G > B + 15) continue; // canopy over the bank
        const lum = 0.3 * R + 0.59 * G + 0.11 * B, bgLum = 0.3 * bg[o] + 0.59 * bg[o + 1] + 0.11 * bg[o + 2];
        const far = Math.hypot(R - bg[o], G - bg[o + 1], B - bg[o + 2]);
        if ((lum - bgLum >= BRIGHTER) || (far >= OTHER && lum >= bgLum + 5)) mask[k] = 1; // not tree shadow
      }
    }
    // Cut thin links (walkways, wakes, the bank's edge): erode, then grow back, by one cell.
    open3(mask, N);
    // Patches.
    const seen = new Uint8Array(N * N), stack = new Int32Array(N * N);
    for (let start = 0; start < N * N; start++) {
      if (!mask[start] || seen[start]) continue;
      const px = [];
      let top = 0;
      stack[top++] = start;
      seen[start] = 1;
      while (top) {
        const k = stack[--top];
        px.push(k);
        const r = Math.floor(k / N), c = k - r * N;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const rr = r + dr, cc = c + dc;
            if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
            const kk = rr * N + cc;
            if (mask[kk] && !seen[kk]) {
              seen[kk] = 1;
              stack[top++] = kk;
            }
          }
        }
      }
      if (px.length < MIN_AREA) continue;
      const patch = describe(px, N, x0, z0, dist, rgb, lake);
      // Each patch belongs to the square its centre is in.
      if (patch.x < x0 + MARGIN || patch.x >= x0 + MARGIN + PHOTO_TILE || patch.z < z0 + MARGIN || patch.z >= z0 + MARGIN + PHOTO_TILE) continue;
      patch.why = px.length > MAX_PATCH ? 'too big'
        : patch.shore > NEAR_SHORE && !(patch.covered && patch.width >= FAR_WIDTH && px.length >= FAR_AREA) ? 'off shore'
        : patch.width < MIN_WIDTH ? 'narrow'
        : patch.fill < MIN_FILL ? 'ragged'
        : !patch.covered && px.length < MIN_OPEN ? 'small'
        : patch.shore <= SHRINK + 1 && patch.across > BANK_RATIO * patch.length ? 'bank'
        : Math.max(patch.length, patch.across) > MAX_ASPECT * patch.width ? 'long'
        : !patch.covered && patch.lum < OPEN_LUM ? 'dark'
        : patch.shore <= SHRINK + 2 && !roofLike(patch) ? 'bank'
        : !patch.covered && px.length < BANK_AREA && patch.shore < BANK_NEAR ? 'bank'
        : inTraced(patch.x, patch.z) ? 'traced marina'
        : notDock(patch.x, patch.z) ? 'checked: not a dock'
        : px.length > MAX_DOCK ? 'marina' : 'dock';
      found.push(patch);
      if (patch.why === 'dock') docks.push(patch);
      else if (patch.why === 'marina') marinas.push(patch);
    }
  }
  process.stdout.write(`\rrow ${tj + 1}/${tilesZ}: ${docks.length} docks, ${marinas.length} marina patches, ${fetched} photos fetched`);
}
process.stdout.write('\n');

/**
 * Where a patch touches the band we leave alone by the shore: a roof (big and bright or coloured, or
 * a light cool grey), not the bank's beige rock or its shadows.
 */
function roofLike(patch) {
  const cool = patch.color[0] - patch.color[2] <= 2;
  return (patch.area >= BANK_AREA && (patch.lum >= BANK_LUM || patch.spread >= 40)) || (patch.area >= 40 && patch.lum >= 110 && cool);
}

/** A patch's centre, rectangle, colour and distance from the shore. */
function describe(px, n, x0, z0, dist, rgb, lake) {
  let sx = 0, sz = 0, shore = Infinity, R = 0, G = 0, B = 0;
  const lakes = new Map();
  for (const k of px) {
    const r = Math.floor(k / n), c = k - r * n;
    sx += c;
    sz += r;
    shore = Math.min(shore, dist[k]);
    R += rgb[k * 3];
    G += rgb[k * 3 + 1];
    B += rgb[k * 3 + 2];
    lakes.set(lake[k], (lakes.get(lake[k]) ?? 0) + 1);
  }
  const cx = sx / px.length, cz = sz / px.length;
  // The smallest rectangle, over 2° steps.
  let best = null;
  for (let deg = 0; deg < 90; deg += 2) {
    const a = (deg * Math.PI) / 180, ux = Math.cos(a), uz = Math.sin(a);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const k of px) {
      const r = Math.floor(k / n), c = k - r * n, dx = c - cx, dz = r - cz;
      const p = dx * ux + dz * uz, q = -dx * uz + dz * ux;
      if (p < a0) a0 = p;
      if (p > a1) a1 = p;
      if (q < b0) b0 = q;
      if (q > b1) b1 = q;
    }
    const L = a1 - a0 + 1, W = b1 - b0 + 1;
    if (!best || L * W < best.L * best.W) best = { a, L, W, mid: [(a0 + a1) / 2, (b0 + b1) / 2] };
  }
  const ux = Math.cos(best.a), uz = Math.sin(best.a);
  const mx = cx + ux * best.mid[0] - uz * best.mid[1], mz = cz + uz * best.mid[0] + ux * best.mid[1];
  // Out from the shore: up the distance field at the centre.
  const at = (c, r) => dist[Math.max(0, Math.min(n - 1, Math.round(r))) * n + Math.max(0, Math.min(n - 1, Math.round(c)))];
  let gx = at(mx + 4, mz) - at(mx - 4, mz), gz = at(mx, mz + 4) - at(mx, mz - 4);
  if (!gx && !gz) gx = 1;
  // The rectangle's axis nearer that direction, pointing out.
  const along = Math.abs(gx * ux + gz * uz) >= Math.abs(-gx * uz + gz * ux);
  let hx = along ? ux : -uz, hz = along ? uz : ux;
  if (hx * gx + hz * gz < 0) {
    hx = -hx;
    hz = -hz;
  }
  const color = [R / px.length, G / px.length, B / px.length];
  const lum = 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2], spread = Math.max(...color) - Math.min(...color);
  return {
    x: x0 + mx + 0.5, z: z0 + mz + 0.5, heading: Math.atan2(hz, hx),
    length: along ? best.L : best.W, width: Math.min(best.L, best.W), across: along ? best.W : best.L,
    area: px.length, fill: px.length / (best.L * best.W), shore,
    color, lum, spread, covered: lum >= 105 || spread >= 50,
    lake: [...lakes.entries()].sort((a, b) => b[1] - a[1])[0][0],
  };
}

/** In place: a morphological opening with a 3 x 3 square. */
function open3(mask, n) {
  const eroded = new Uint8Array(n * n);
  for (let r = 1; r < n - 1; r++) {
    for (let c = 1; c < n - 1; c++) {
      const k = r * n + c;
      eroded[k] = mask[k] & mask[k - 1] & mask[k + 1] & mask[k - n] & mask[k + n] &
        mask[k - n - 1] & mask[k - n + 1] & mask[k + n - 1] & mask[k + n + 1];
    }
  }
  mask.fill(0);
  for (let r = 1; r < n - 1; r++) {
    for (let c = 1; c < n - 1; c++) {
      if (!eroded[r * n + c]) continue;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) mask[(r + dr) * n + c + dc] = 1;
    }
  }
}

/** In place: each cell's distance to the nearest zero cell, m (3-4 chamfer). */
function chamfer(d, n) {
  const D = Math.SQRT2;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const k = r * n + c;
      if (!d[k]) continue;
      let v = d[k];
      if (c > 0) v = Math.min(v, d[k - 1] + 1);
      if (r > 0) {
        v = Math.min(v, d[k - n] + 1);
        if (c > 0) v = Math.min(v, d[k - n - 1] + D);
        if (c < n - 1) v = Math.min(v, d[k - n + 1] + D);
      }
      d[k] = v;
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    for (let c = n - 1; c >= 0; c--) {
      const k = r * n + c;
      if (!d[k]) continue;
      let v = d[k];
      if (c < n - 1) v = Math.min(v, d[k + 1] + 1);
      if (r < n - 1) {
        v = Math.min(v, d[k + n] + 1);
        if (c < n - 1) v = Math.min(v, d[k + n + 1] + D);
        if (c > 0) v = Math.min(v, d[k + n - 1] + D);
      }
      d[k] = v;
    }
  }
}

/** Blocks with too little open water take their nearest neighbour's colour. */
function fillBlocks(bg, nb) {
  for (let pass = 0; pass < nb; pass++) {
    let missing = 0;
    const prev = bg.slice();
    for (let j = 0; j < nb; j++) {
      for (let i = 0; i < nb; i++) {
        const o = (j * nb + i) * 3;
        if (prev[o] >= 0) continue;
        missing++;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii < 0 || jj < 0 || ii >= nb || jj >= nb) continue;
          const q = (jj * nb + ii) * 3;
          if (prev[q] >= 0) {
            bg.set(prev.subarray(q, q + 3), o);
            break;
          }
        }
      }
    }
    if (!missing) return;
  }
}

function median(values) {
  values.sort((a, b) => a - b);
  return values[values.length >> 1];
}

const round = (v, s) => Math.round(v / s) * s;
const out = docks.map((d) => ({
  x: d.x, z: d.z, heading: d.heading, length: d.length, width: d.across, covered: d.covered, lake: d.lake, color: d.color,
}));
fs.mkdirSync(OUT, { recursive: true });
const bytes = encodeDocks(out);
fs.writeFileSync(path.join(OUT, 'docks.bin'), bytes);
fs.writeFileSync(path.join(OUT, 'docks.json'), `${JSON.stringify({
  source: 'TxGIO StratMap 2019 CapArea (Texas state photos, January 2019), CC0; docks found by tools/bake-docks',
  docks: out.length, covered: out.filter((d) => d.covered).length, bytes: bytes.length,
}, null, 2)}\n`);
fs.mkdirSync(DEBUG, { recursive: true });
fs.writeFileSync(path.join(DEBUG, 'found.json'), JSON.stringify(found.map((p) => ({
  ...p, x: round(p.x, 0.1), z: round(p.z, 0.1), color: p.color.map(Math.round), fill: round(p.fill, 0.01), shore: round(p.shore, 0.1),
}))));
fs.writeFileSync(path.join(DEBUG, 'marinas.json'), JSON.stringify(marinas.map((p) => ({ x: Math.round(p.x), z: Math.round(p.z), area: p.area }))));
console.log(`${tilesRead} squares read in ${((Date.now() - t0) / 1000).toFixed(0)} s: ${out.length} docks (${out.filter((d) => d.covered).length} covered), ${marinas.length} marina patches, ${bytes.length} bytes`);
