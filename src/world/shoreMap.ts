/**
 * The shore map: for each vertex of a terrain grid, how far it is from the waterline, in metres
 * (land positive, water negative), so the ground can darken a wet band along the shore and the
 * water can clear over the shallows and lap at the bank (terrainMaterial.ts, water.ts).
 *
 * The waterline is where the grid's triangles (split as terrainChunks.ts and TerrainGrid.heightAt
 * split them) cross the lake's level, between a lake vertex and a land vertex. Land is measured
 * against its nearest lake within REACH cells (at Mansfield Dam one vertex can be near both lakes),
 * and kept at or above it: ground below a lake's level beside it (under the dam's body) is not water.
 * Land farther from any lake reads as far from the shore, so no line shows on low ground elsewhere.
 *
 * One byte per vertex, 128 + metres / STEP, clamped: ±12.7 m in 0.1 m steps (1 to 255; a vertex on the
 * line itself is 128). No three.js in here.
 */
import { lakeId, type LakeMeta, type TerrainGrid } from './terrainData';

/** Metres per step of the stored distance, and the farthest stored (land 255, water 0). */
export const SHORE_STEP = 0.1;
export const SHORE_MAX = 127 * SHORE_STEP;
/** Land vertices this many cells from a lake vertex are measured against that lake. */
const REACH = 3;
/** Land kept at least this far over the waterline, m (see above). */
const LAND_ABOVE = 0.05;

export interface ShoreMap {
  /** One byte per grid vertex, row-major like the grid. */
  data: Uint8Array;
  nx: number;
  nz: number;
  minX: number;
  minZ: number;
  cell: number;
}

/** Metres from the waterline stored in one byte of the map. */
export function shoreDistance(byte: number): number {
  return (byte - 128) * SHORE_STEP;
}

export function buildShoreMap(grid: TerrainGrid, lakes: readonly LakeMeta[]): ShoreMap {
  const { nx, nz, cell, heights, water } = grid;
  const n = nx * nz;
  const levels = new Map(lakes.map((l) => [l.id, l.level]));
  // Each vertex's height over its lake's level: lake vertices their own lake, land the nearest lake
  // vertex's (NaN: no lake near).
  const over = new Float32Array(n).fill(Number.NaN);
  const near = new Uint8Array(n).fill(255); // squared cells to that lake vertex
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, id = lakeId(water[k]);
      if (!id) continue;
      const level = levels.get(id);
      if (level === undefined) continue;
      over[k] = Math.min(heights[k] - level, -LAND_ABOVE);
      near[k] = 0;
      // A shore vertex: claim the land round it.
      if (!touchesLand(water, nx, nz, i, j)) continue;
      for (let dj = -REACH; dj <= REACH; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= nz) continue;
        for (let di = -REACH; di <= REACH; di++) {
          const ii = i + di;
          if (ii < 0 || ii >= nx) continue;
          const q = jj * nx + ii, d2 = di * di + dj * dj;
          if (lakeId(water[q]) || d2 >= near[q]) continue;
          near[q] = d2;
          over[q] = Math.max(heights[q] - level, LAND_ABOVE);
        }
      }
    }
  }

  // Start from "far": land far above the shore, water far out.
  const data = new Uint8Array(n);
  for (let k = 0; k < n; k++) data[k] = Number.isNaN(over[k]) || over[k] > 0 ? 255 : 1;

  // The waterline in each triangle that crosses it, and the distance to it from the vertices round.
  const seg: number[] = [];
  const cross = (x0: number, z0: number, f0: number, x1: number, z1: number, f1: number) => {
    const t = f0 / (f0 - f1);
    seg.push(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
  };
  const triangle = (ax: number, az: number, fa: number, bx: number, bz: number, fb: number, cx: number, cz: number, fc: number) => {
    seg.length = 0;
    if (fa > 0 !== fb > 0) cross(ax, az, fa, bx, bz, fb);
    if (fb > 0 !== fc > 0) cross(bx, bz, fb, cx, cz, fc);
    if (fc > 0 !== fa > 0) cross(cx, cz, fc, ax, az, fa);
    return seg.length === 4;
  };
  const stamp = (i0: number, j0: number) => {
    const [px, pz, qx, qz] = seg;
    for (let jj = Math.max(0, j0 - REACH); jj <= Math.min(nz - 1, j0 + 1 + REACH); jj++) {
      for (let ii = Math.max(0, i0 - REACH); ii <= Math.min(nx - 1, i0 + 1 + REACH); ii++) {
        const k = jj * nx + ii;
        if (Number.isNaN(over[k])) continue;
        const steps = Math.min(127, Math.round((segmentDistance(ii, jj, px, pz, qx, qz) * cell) / SHORE_STEP));
        if (steps < Math.abs(data[k] - 128)) data[k] = over[k] > 0 ? 128 + steps : 128 - steps;
      }
    }
  };
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      const fa = over[a], fb = over[b], fc = over[c], fd = over[d];
      // Only cells with both a lake vertex and land measured against a lake.
      if (Number.isNaN(fa) || Number.isNaN(fb) || Number.isNaN(fc) || Number.isNaN(fd)) continue;
      // In cell units from vertex (0, 0); the diagonal runs from b (+x, -z) to c (-x, +z).
      if (triangle(i, j, fa, i + 1, j, fb, i, j + 1, fc)) stamp(i, j);
      if (triangle(i + 1, j, fb, i, j + 1, fc, i + 1, j + 1, fd)) stamp(i, j);
    }
  }

  return { data, nx, nz, minX: grid.minX, minZ: grid.minZ, cell };
}

/** Whether lake vertex (i, j) has a land vertex among its eight neighbours. */
function touchesLand(water: Uint8Array, nx: number, nz: number, i: number, j: number): boolean {
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const ii = i + di, jj = j + dj;
      if (ii >= 0 && jj >= 0 && ii < nx && jj < nz && !lakeId(water[jj * nx + ii])) return true;
    }
  }
  return false;
}

/** Distance from point (x, z) to the segment (px, pz)-(qx, qz), in the same units. */
function segmentDistance(x: number, z: number, px: number, pz: number, qx: number, qz: number): number {
  const ux = qx - px, uz = qz - pz, len2 = ux * ux + uz * uz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - px) * ux + (z - pz) * uz) / len2)) : 0;
  return Math.hypot(x - (px + ux * t), z - (pz + uz * t));
}

/** Degrees per step of the stored slope (0 to 90° in a byte). */
export const SLOPE_STEP = 90 / 255;

/**
 * The ground's slope at each vertex of a terrain grid, in degrees (one byte, SLOPE_STEP each), from
 * the heights either side (one cell at the grid's edges): the steep banks where the photos, taken from
 * straight above, smear down the face (terrainMaterial.ts). Read from the grid, not the mesh, so it is
 * the same at every level of detail the mesh is drawn at.
 */
export function buildSlopeMap(grid: TerrainGrid): Uint8Array {
  const { nx, nz, cell, heights } = grid;
  const out = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    const j0 = Math.max(0, j - 1), j1 = Math.min(nz - 1, j + 1);
    for (let i = 0; i < nx; i++) {
      const i0 = Math.max(0, i - 1), i1 = Math.min(nx - 1, i + 1);
      const gx = (heights[j * nx + i1] - heights[j * nx + i0]) / ((i1 - i0) * cell);
      const gz = (heights[j1 * nx + i] - heights[j0 * nx + i]) / ((j1 - j0) * cell);
      const deg = (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
      out[j * nx + i] = Math.min(255, Math.round(deg / SLOPE_STEP));
    }
  }
  return out;
}
