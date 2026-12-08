/**
 * How the wind shows on the lake (water.ts draws it): how rough the surface is for a local wind, where
 * whitecaps start, and how sheltered each part of the lake is from the wind (the fetch: how far the
 * wind has blown over open water, less the shelter of the bank it came over). Pure, so it can be tested;
 * the water shader uses the same numbers.
 */

/** Below this wind the lake is glassy; at FULL_ROUGH and above, fully roughened, m/s. */
export const GLASSY_WIND = 0.4;
export const FULL_ROUGH_WIND = 10;
/** Whitecaps start at about 11 kn and cover WHITECAP_MAX of the water at about 23 kn, m/s. */
export const WHITECAP_FROM = 5.6;
export const WHITECAP_FULL = 12;
export const WHITECAP_MAX = 0.06;
/** Waves have built fully once the wind has crossed this much open water, m. */
export const FULL_FETCH = 900;
/** Water right under a windward bank keeps this share of the open lake's roughness. */
export const SHELTERED = 0.12;
/** A bank shelters the water for about this many times its height downwind. */
export const SHELTER_PER_HEIGHT = 6;
/** How far upwind to look for land, m (and the step), and the fetch map's cell, m. */
const MAX_FETCH = 1_600;
const FETCH_STEP = 32;
export const FETCH_CELL = 32;

export function smoothstep(e0: number, e1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** 0 (glassy) to 1 (fully roughened) for a local wind, m/s. */
export function roughness(wind: number): number {
  return smoothstep(GLASSY_WIND, FULL_ROUGH_WIND, wind);
}

/** Share of the water white with breaking crests at a local wind, m/s. */
export function whitecapCover(wind: number): number {
  return WHITECAP_MAX * smoothstep(WHITECAP_FROM, WHITECAP_FULL, wind);
}

/** How much of the open lake's wind reaches water with this effective fetch, 0..1. */
export function fetchShare(fetch: number): number {
  return SHELTERED + (1 - SHELTERED) * smoothstep(0, FULL_FETCH, fetch);
}

export interface FetchMap {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  /**
   * Per cell, row-major from (minX, minZ): fetchShare × 255. Land cells next to the water take their
   * water neighbours' mean (so blending across the shore adds nothing); land further in is 255.
   */
  data: Uint8Array;
}

/**
 * The shelter over a rectangle for wind blowing toward (towardX, towardZ): for each water cell, march
 * upwind to the first land; the fetch is that distance less SHELTER_PER_HEIGHT × the bank's height
 * above the water (its highest point in the next 100 m upwind).
 */
export function buildFetchMap(
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
  towardX: number, towardZ: number,
  levelAt: (x: number, z: number) => number | null,
  groundAt: (x: number, z: number) => number,
  cell = FETCH_CELL,
): FetchMap {
  const nx = Math.ceil((bounds.maxX - bounds.minX) / cell);
  const nz = Math.ceil((bounds.maxZ - bounds.minZ) / cell);
  const data = new Uint8Array(nx * nz).fill(255);
  let wet = new Uint8Array(nx * nz);
  const len = Math.hypot(towardX, towardZ);
  if (len < 1e-6) return { minX: bounds.minX, minZ: bounds.minZ, cell, nx, nz, data };
  const ux = -towardX / len, uz = -towardZ / len; // upwind
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = bounds.minX + (i + 0.5) * cell, z = bounds.minZ + (j + 0.5) * cell;
      const level = levelAt(x, z);
      if (level === null) continue;
      let fetch = MAX_FETCH;
      for (let d = FETCH_STEP; d <= MAX_FETCH; d += FETCH_STEP) {
        const px = x + ux * d, pz = z + uz * d;
        if (levelAt(px, pz) !== null) continue;
        let bank = 0;
        for (let e = 0; e <= 100; e += 25) bank = Math.max(bank, groundAt(px + ux * e, pz + uz * e) - level);
        fetch = Math.max(0, d - SHELTER_PER_HEIGHT * bank);
        break;
      }
      data[j * nx + i] = Math.round(fetchShare(fetch) * 255);
      wet[j * nx + i] = 1;
    }
  }
  // Carry the water's values two cells into the land, so the texture's blending stops at the shore.
  for (let pass = 0; pass < 2; pass++) {
    const next = wet.slice();
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (wet[k]) continue;
        let sum = 0, n = 0;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj;
          if (a < 0 || b < 0 || a >= nx || b >= nz || !wet[b * nx + a]) continue;
          sum += data[b * nx + a];
          n++;
        }
        if (n) {
          data[k] = Math.round(sum / n);
          next[k] = 1;
        }
      }
    }
    wet = next;
  }
  return { minX: bounds.minX, minZ: bounds.minZ, cell, nx, nz, data };
}

/** The fetch share at a point (bilinear between cell centres; 1 outside the map). */
export function fetchAt(map: FetchMap, x: number, z: number): number {
  const fx = (x - map.minX) / map.cell - 0.5, fz = (z - map.minZ) / map.cell - 0.5;
  if (fx < -0.5 || fz < -0.5 || fx > map.nx - 0.5 || fz > map.nz - 0.5) return 1;
  const i = Math.max(0, Math.min(map.nx - 2, Math.floor(fx))), j = Math.max(0, Math.min(map.nz - 2, Math.floor(fz)));
  const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j));
  const v = (a: number, b: number) => map.data[b * map.nx + a] / 255;
  return (v(i, j) * (1 - tx) + v(i + 1, j) * tx) * (1 - tz) + (v(i, j + 1) * (1 - tx) + v(i + 1, j + 1) * tx) * tz;
}
