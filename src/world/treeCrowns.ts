/**
 * Trees on the real crowns (trees.ts uses this where the sharp 0.5 m photo squares are loaded): find
 * the canopy in the photo at 1 m, measure how far each canopy metre is from the canopy's edge, and
 * stand trees on it from the widest places down, each as wide as the canopy there allows and none
 * crowding another. A lone tree in the photo gets one crown on its middle, its own size; a wood
 * gets crowns packed through it; lawns, roads, roofs and water get none.
 */
import type { World } from '../core/contracts';
import { CEDAR, LIVE_OAK, TREE_STRIDE, USGS_CANOPY, cliffKeep, isCanopy, slopeAt, type CanopyLimits, type TreeSet } from './trees';

/** Crowns are found on a grid of this many metres (the photo is averaged to it). */
const CELL = 1;
/** Crown radius, m: smaller canopy blobs are shrubs or noise; bigger crowns are split up. */
export const CROWN_MIN = 1.5;
export const CROWN_MAX = 5.5;
/** Two crowns stand at least this share of their radii's sum apart (canopies interlock a little). */
const SPACING = 0.8;
/** A crown is this much wider than the canopy blob's inner radius × 2 (its edge is soft in the photo). */
const WIDTH_GAIN = 1.1;

export interface CrownInput {
  /** RGBA pixels, `px` x `px`, row 0 at the north edge (z0); alpha 0 is off the photo. */
  pixels: ArrayLike<number>;
  px: number;
  x0: number;
  z0: number;
  size: number;
  seed: number;
  canopy?: CanopyLimits;
  /**
   * Crowns already standing next to the square (each array x, z, r, ...: world m), from its
   * neighbours' `crowns`: the new ones keep clear of them, so crowns pack across the squares' edges
   * as inside them.
   */
  fixed?: readonly ArrayLike<number>[];
}

/** The trees on a square's crowns, and the crowns themselves (x, z, r: world m) for its neighbours. */
export interface CrownSet extends TreeSet {
  crowns: Float32Array;
}

let scratch: {
  n: number; rgb: Float32Array; raw: Uint8Array; tmp: Uint8Array; mask: Uint8Array; dist: Float32Array;
  keys: Uint8Array; order: Int32Array; room: Float32Array;
} | null = null;
/** Candidates are sorted into this many steps of width (a counting sort: no comparisons). */
const KEY_STEPS = 256;

/** Trees standing on the crowns in a photo square, in rank order (TreeSet). */
export function findCrowns(input: CrownInput, world: Pick<World, 'heightAt' | 'waterLevelAt' | 'structureAt'>): CrownSet {
  const steps = crownSteps(input, world);
  for (;;) {
    const s = steps.next();
    if (s.done) return s.value;
  }
}

/**
 * findCrowns in three steps of a few ms each, one per frame. The first step reads all the pixels,
 * so they need only last till then (a photo slot can be reused after). One job at a time: the
 * steps share their buffers.
 */
export function* crownSteps(
  input: CrownInput, world: Pick<World, 'heightAt' | 'waterLevelAt' | 'structureAt'>,
): Generator<void, CrownSet, void> {
  const { pixels, px, x0, z0, size, seed } = input;
  const limits = input.canopy ?? USGS_CANOPY;
  const m = size / px;
  const f = Math.max(1, Math.round(CELL / m)); // photo pixels per cell, each way
  const n = Math.floor(px / f), cell = m * f, N = n * n;
  if (!scratch || scratch.n !== n) {
    scratch = {
      n, rgb: new Float32Array(N * 3), raw: new Uint8Array(N), tmp: new Uint8Array(N), mask: new Uint8Array(N),
      dist: new Float32Array(N), keys: new Uint8Array(N), order: new Int32Array(N), room: new Float32Array(N),
    };
  }
  const { rgb, raw, tmp, mask, dist, keys, order, room } = scratch;

  // Mean colour per cell, and whether it is canopy.
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let r = 0, g = 0, b = 0, c = 0;
      for (let v = 0; v < f; v++) {
        let k = ((j * f + v) * px + i * f) * 4;
        for (let u = 0; u < f; u++, k += 4) {
          if (pixels[k + 3] === 0) continue;
          r += pixels[k]; g += pixels[k + 1]; b += pixels[k + 2]; c++;
        }
      }
      const q = j * n + i;
      if (!c) {
        raw[q] = 0;
        continue;
      }
      r /= c; g /= c; b /= c;
      rgb[3 * q] = r; rgb[3 * q + 1] = g; rgb[3 * q + 2] = b;
      raw[q] = isCanopy(r, g, b, limits) ? 1 : 0;
    }
  }
  // Majority of 3 x 3 (row sums, then column sums): drops lone shadow pixels on lawns and fills
  // pinholes in crowns.
  for (let j = 0; j < n; j++) {
    const row = j * n;
    for (let i = 0; i < n; i++) tmp[row + i] = raw[row + i] + (i > 0 ? raw[row + i - 1] : 0) + (i < n - 1 ? raw[row + i + 1] : 0);
  }
  for (let q = 0; q < N; q++) mask[q] = tmp[q] + (q >= n ? tmp[q - n] : 0) + (q < N - n ? tmp[q + n] : 0) >= 5 ? 1 : 0;
  yield;

  // Distance from each canopy cell to the nearest cell that isn't (chamfer 3-4), m.
  chamfer(mask, dist, n, cell);
  // Candidates from the widest down (ties shuffled, so woods fill evenly): a counting sort on the
  // width with a little shuffle.
  const lo = CROWN_MIN, hi = CROWN_MAX + 0.6;
  const starts = new Int32Array(KEY_STEPS + 1);
  for (let q = 0; q < N; q++) {
    if (dist[q] < CROWN_MIN) continue;
    const w = Math.min(dist[q], CROWN_MAX) + 0.6 * hash(seed, q, 0, 11);
    const k = KEY_STEPS - 1 - Math.min(KEY_STEPS - 1, Math.floor(((w - lo) / (hi - lo)) * KEY_STEPS));
    keys[q] = k;
    starts[k + 1]++;
  }
  for (let k = 0; k < KEY_STEPS; k++) starts[k + 1] += starts[k];
  const count = starts[KEY_STEPS];
  for (let q = 0; q < N; q++) if (dist[q] >= CROWN_MIN) order[starts[keys[q]]++] = q;
  yield;

  // Packed: each candidate takes the canopy's width there, unless it would crowd a crown already
  // placed. room[q] is the widest crown that still fits at q (its radius, m); each crown placed
  // lowers it round itself.
  room.fill(Infinity);
  const near = stencil(cell);
  // Two crowns stand at least SPACING x their radii's sum apart: past SPACING x (r + CROWN_MAX) a
  // crown of radius r crowds none. (i, j) may be off the square (a neighbour's crown).
  const claim = (i: number, j: number, r: number) => {
    const reach = SPACING * (r + CROWN_MAX);
    for (let s = 0; s < near.d.length && near.d[s] < reach; s++) {
      const ii = i + near.di[s], jj = j + near.dj[s];
      if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const qq = jj * n + ii;
      const fits = near.d[s] / SPACING - r;
      if (fits < room[qq]) room[qq] = fits;
    }
  };
  // The neighbours' crowns stand on the same 1 m grid (the squares' corners are whole cells apart).
  const margin = SPACING * 2 * CROWN_MAX + cell;
  for (const fixed of input.fixed ?? []) {
    for (let k = 0; k + 2 < fixed.length; k += 3) {
      const fx = fixed[k] - x0, fz = fixed[k + 1] - z0;
      if (fx < -margin || fz < -margin || fx > n * cell + margin || fz > n * cell + margin) continue;
      claim(Math.round(fx / cell - 0.5), Math.round(fz / cell - 0.5), fixed[k + 2]);
    }
  }
  const cx: number[] = [], cz: number[] = [], cr: number[] = [];
  for (let c = 0; c < count; c++) {
    const q = order[c];
    const r = Math.min(dist[q], CROWN_MAX);
    if (r > room[q]) continue;
    const i = q % n, j = (q - i) / n;
    cx.push((i + 0.5) * cell);
    cz.push((j + 0.5) * cell);
    cr.push(r);
    claim(i, j, r);
  }

  // Trees: on the land (not water, not a roof or a dock), coloured by the canopy round the crown.
  const found: number[] = [];
  const ranks: number[] = [];
  for (let k = 0; k < cx.length; k++) {
    const h1 = hash(seed, k, 1, 12), h2 = hash(seed, k, 2, 12), h3 = hash(seed, k, 3, 12);
    const x = x0 + cx[k] + (h1 - 0.5) * 0.6 * cell, z = z0 + cz[k] + (h2 - 0.5) * 0.6 * cell;
    if (world.waterLevelAt(x, z) !== null || world.structureAt?.(x, z)) continue;
    // Fewer on cliff faces (the shadowed face of a bluff can read as canopy, too).
    if (hash(seed, k, 6, 12) > cliffKeep(slopeAt(world, x, z))) continue;
    const r = cr[k];
    // Broad crowns are mostly live oaks; small ones mostly cedars (about 6 in 10 overall).
    const oak = h3 < (r > 3.5 ? 0.65 : 0.25);
    const width = 2 * r * WIDTH_GAIN;
    const height = oak ? width * 0.67 : Math.max(3, width * 1.15);
    const [red, green, blue] = crownColor(rgb, mask, n, cx[k] / cell - 0.5, cz[k] / cell - 0.5, r / cell);
    found.push(x, world.heightAt(x, z) - 0.4, z, width, height, hash(seed, k, 4, 12) * Math.PI * 2,
      red / 255, green / 255, blue / 255, oak ? LIVE_OAK : CEDAR);
    ranks.push(hash(seed, k, 5, 12));
  }
  const total = ranks.length;
  const rank = Array.from({ length: total }, (_, k) => k).sort((a, b) => ranks[a] - ranks[b]);
  const data = new Float32Array(total * TREE_STRIDE);
  rank.forEach((k, slot) => data.set(found.slice(k * TREE_STRIDE, (k + 1) * TREE_STRIDE), slot * TREE_STRIDE));
  const crowns = new Float32Array(cx.length * 3);
  for (let k = 0; k < cx.length; k++) crowns.set([x0 + cx[k], z0 + cz[k], cr[k]], 3 * k);
  return { count: total, data, crowns };
}

let stencilCache: { cell: number; di: Int16Array; dj: Int16Array; d: Float32Array } | null = null;
/** The cells round a crown that it can crowd (offsets and distances, m), nearest first. */
function stencil(cell: number): { di: Int16Array; dj: Int16Array; d: Float32Array } {
  if (stencilCache?.cell === cell) return stencilCache;
  const reach = SPACING * 2 * CROWN_MAX, w = Math.ceil(reach / cell);
  const cells: [number, number, number][] = [];
  for (let dj = -w; dj <= w; dj++) {
    for (let di = -w; di <= w; di++) {
      const d = Math.hypot(di, dj) * cell;
      if (d < reach) cells.push([di, dj, d]);
    }
  }
  cells.sort((a, b) => a[2] - b[2]);
  stencilCache = {
    cell, di: Int16Array.from(cells, (c) => c[0]), dj: Int16Array.from(cells, (c) => c[1]), d: Float32Array.from(cells, (c) => c[2]),
  };
  return stencilCache;
}

/** Mean colour of the canopy cells within radius r (cells) of (ci, cj), sampled on a few rings. */
function crownColor(rgb: Float32Array, mask: Uint8Array, n: number, ci: number, cj: number, r: number): [number, number, number] {
  let red = 0, green = 0, blue = 0, c = 0;
  for (const [fr, steps] of [[0, 1], [0.45, 6], [0.8, 10]] as const) {
    for (let s = 0; s < steps; s++) {
      const a = (2 * Math.PI * s) / steps;
      const i = Math.round(ci + Math.cos(a) * fr * r), j = Math.round(cj + Math.sin(a) * fr * r);
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const q = j * n + i;
      if (!mask[q]) continue;
      red += rgb[3 * q]; green += rgb[3 * q + 1]; blue += rgb[3 * q + 2]; c++;
    }
  }
  return c ? [red / c, green / c, blue / c] : [rgb[0], rgb[1], rgb[2]];
}

/** Two-pass chamfer distance (3-4 weights) from the cells outside the mask, in metres. */
function chamfer(mask: Uint8Array, d: Float32Array, n: number, cell: number): void {
  const a = cell, b = cell * Math.SQRT2;
  for (let q = 0; q < n * n; q++) d[q] = mask[q] ? 1e9 : 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const q = j * n + i;
      let v = d[q];
      if (v === 0) continue;
      // The square's edge counts as the canopy going on: a wood cut by the edge isn't an edge.
      if (i > 0) v = Math.min(v, d[q - 1] + a);
      if (j > 0) {
        v = Math.min(v, d[q - n] + a);
        if (i > 0) v = Math.min(v, d[q - n - 1] + b);
        if (i < n - 1) v = Math.min(v, d[q - n + 1] + b);
      }
      d[q] = v;
    }
  }
  for (let j = n - 1; j >= 0; j--) {
    for (let i = n - 1; i >= 0; i--) {
      const q = j * n + i;
      let v = d[q];
      if (v === 0) continue;
      if (i < n - 1) v = Math.min(v, d[q + 1] + a);
      if (j < n - 1) {
        v = Math.min(v, d[q + n] + a);
        if (i < n - 1) v = Math.min(v, d[q + n + 1] + b);
        if (i > 0) v = Math.min(v, d[q + n - 1] + b);
      }
      d[q] = v;
    }
  }
  // A square that is all canopy has no edge inside: cap it.
  for (let q = 0; q < n * n; q++) if (d[q] > 1e8) d[q] = CROWN_MAX;
}

/** Deterministic 0..1 from integers. */
function hash(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35) ^ Math.imul(c, 0x27d4eb2f) ^ Math.imul(d, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
