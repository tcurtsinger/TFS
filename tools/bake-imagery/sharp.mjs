/**
 * Where the sharp photos go: the squares of the detailed area with land near the water, which is
 * where people fly low (take-offs, landings, the shore). Out over the hills the 2 m photos do.
 */
import { BANK, LAKE_ID } from './terrain.mjs';

/** Distance (m) from every vertex of a terrain grid to the nearest water at our levels (chamfer). */
export function distanceToWater(g) {
  const { nx, nz, cell } = g;
  const d = new Float32Array(nx * nz).fill(Infinity);
  for (let k = 0; k < d.length; k++) if (g.water[k] & LAKE_ID && !(g.water[k] & BANK)) d[k] = 0;
  const diag = cell * Math.SQRT2;
  const relax = (k, n, step) => {
    if (d[n] + step < d[k]) d[k] = d[n] + step;
  };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (i > 0) relax(k, k - 1, cell);
      if (j > 0) {
        relax(k, k - nx, cell);
        if (i > 0) relax(k, k - nx - 1, diag);
        if (i < nx - 1) relax(k, k - nx + 1, diag);
      }
    }
  }
  for (let j = nz - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      if (i < nx - 1) relax(k, k + 1, cell);
      if (j < nz - 1) {
        relax(k, k + nx, cell);
        if (i < nx - 1) relax(k, k + nx + 1, diag);
        if (i > 0) relax(k, k + nx - 1, diag);
      }
    }
  }
  return d;
}

/**
 * The squares (`size` m, from the grid's corner) holding land within `band` m of the water, as
 * j * nx + i, with nx and nz.
 */
export function sharpTiles(g, size, band) {
  const d = distanceToWater(g);
  const per = size / g.cell;
  if (!Number.isInteger(per)) throw new Error(`sharp tiles: ${size} m is not whole cells`);
  const nx = Math.floor((g.nx - 1) / per), nz = Math.floor((g.nz - 1) / per);
  const tiles = [];
  for (let tj = 0; tj < nz; tj++) {
    for (let ti = 0; ti < nx; ti++) {
      let near = false;
      for (let j = tj * per; j <= (tj + 1) * per && !near; j++) {
        for (let i = ti * per; i <= (ti + 1) * per; i++) {
          const v = d[j * g.nx + i];
          if (v > 0 && v <= band) {
            near = true;
            break;
          }
        }
      }
      if (near) tiles.push(tj * nx + ti);
    }
  }
  return { tiles, nx, nz };
}
