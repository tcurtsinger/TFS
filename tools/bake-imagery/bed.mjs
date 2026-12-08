/**
 * Painting Lake Travis's bed over the aerial photos (used by the photo bakes). Under our water the
 * photo (its own lake, glint, seams between flights, banks it shows dry) gives way to a plain bed
 * that darkens with depth. Where a photo's lake stands higher than ours and shows water over ground
 * that is dry for us, the bed gets the color of the real exposed bank, with a darker wet band at the
 * waterline. (With our lake full, at 681 ft, both photo sets have theirs lower: only the first.)
 */
import { LAKE_ID, sampleGrid } from './terrain.mjs';

/**
 * Where the USGS photos' own lake stands (m): they show water everywhere up to `all` and none above
 * `none`; in between the photo's own color decides. Measured on the bank with our lake at 644 ft
 * (196.23 m): water-colored pixels hold at ~70% (as over deep water) up to +5 m and drop to the
 * land's ~8% by +8 m, so their lake is at ~667 ft.
 */
export const LAKE_IN_PHOTO = { all: 201.2, none: 204.2 };
/** sRGB colors measured on the photo: exposed bank (+8.5 to +10.5 m) and the wet band. */
export const BANK_DRY = [150, 148, 134];
const BANK_WET = [104, 100, 88];
/**
 * The lake bottom under our water: the photo there has sun glint and seams between flights, which
 * would show through the water, so it is replaced by a bed that darkens with depth.
 */
export const BED_DEEP = [58, 74, 76];

/**
 * Paint the bed into `rgb` (in place): under our water, and where the photo shows its lake over
 * ground above our level. `photoLake` is where the photo's own lake stands, m (LAKE_IN_PHOTO for
 * the USGS tiles). Returns true if it changed the pixel.
 */
export function paintBed(x, z, rgb, grid, lake, photoLake = LAKE_IN_PHOTO) {
  const basin = basinWeight(grid, x, z, lake.id);
  if (basin <= 0) return false;
  const { h } = sampleGrid(grid, x, z);
  const dh = h - lake.level;
  // The photo's lake, over ours.
  const inPhoto = { all: photoLake.all - lake.level, none: photoLake.none - lake.level };
  if (dh > Math.max(0, inPhoto.none + 0.5)) return false;

  // How sure we are that the photo shows water here: by height, then by its color in between.
  // Water is bluer and greener than red: dark teal in the deep, bright turquoise in the shallows.
  // Woods, grass and bare bank all have red at or above the blue-green average.
  const looksWet = clamp01(((rgb[1] + rgb[2]) / 2 - rgb[0] - 8) / 15);
  const byHeight = 1 - smoothstep(inPhoto.all - 0.5, inPhoto.all + 1, dh);
  const byColor = looksWet * (1 - smoothstep(inPhoto.none - 0.5, inPhoto.none + 0.5, dh));
  // Under our water it is all bed, whatever the photo shows there.
  const w = dh < 0 ? basin : Math.max(byHeight, byColor) * basin;
  if (w <= 0) return false;

  // Bed color: the real bank's, mottled, with faint bands along the old waterlines, darker and
  // wet at the water's edge.
  const n = valueNoise(x / 6, z / 6) * 0.45 + valueNoise(x / 23 + 7.1, z / 23 - 3.3) * 0.35 + valueNoise(x / 90 - 5, z / 90 + 9) * 0.2;
  const band = 1 + 0.05 * Math.sin(dh * 7 + valueNoise(x / 40, z / 40) * 4);
  const shade = (0.84 + 0.32 * n) * band;
  const wet = 1 - smoothstep(0, 1.2, dh);
  const deep = smoothstep(0.5, 6, -dh);
  const bed = [0, 1, 2].map((c) => (BANK_DRY[c] + (BANK_WET[c] - BANK_DRY[c]) * wet) * shade * (1 - deep) + BED_DEEP[c] * deep);
  for (let c = 0; c < 3; c++) rgb[c] = Math.max(0, Math.min(255, rgb[c] + (bed[c] - rgb[c]) * w));
  return true;
}

/** 0..1: how much of the area around x/z is this lake's water or dry bed (bilinear over vertices). */
function basinWeight(g, x, z, id) {
  const fx = (x - g.minX) / g.cell, fz = (z - g.minZ) / g.cell;
  const i = Math.floor(fx), j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= g.nx - 1 || j >= g.nz - 1) return 0;
  const u = fx - i, v = fz - j;
  const at = (a, b) => ((g.water[b * g.nx + a] & LAKE_ID) === id ? 1 : 0);
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0, e1, v) {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash(i, j) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1 (as src/world/paint.ts). */
function valueNoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
