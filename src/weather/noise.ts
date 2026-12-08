/** Small deterministic noise helpers for weather (no allocation, no Math.random). */

/** Integer hash -> 0..1. */
export function hash3(i: number, j: number, k: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul(j | 0, 0x165667b1) ^ Math.imul(k | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

/** Smooth 3D value noise in -1..1, unit lattice. */
export function valueNoise3(x: number, y: number, z: number, seed = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = smooth(x - xi);
  const fy = smooth(y - yi);
  const fz = smooth(z - zi);
  const s = seed * 1013;
  const v = (a: number, b: number, c: number) => hash3(xi + a + s, yi + b, zi + c) * 2 - 1;
  const x00 = v(0, 0, 0) + (v(1, 0, 0) - v(0, 0, 0)) * fx;
  const x10 = v(0, 1, 0) + (v(1, 1, 0) - v(0, 1, 0)) * fx;
  const x01 = v(0, 0, 1) + (v(1, 0, 1) - v(0, 0, 1)) * fx;
  const x11 = v(0, 1, 1) + (v(1, 1, 1) - v(0, 1, 1)) * fx;
  const y0 = x00 + (x10 - x00) * fy;
  const y1 = x01 + (x11 - x01) * fy;
  return y0 + (y1 - y0) * fz;
}

/** Two octaves of value noise, roughly unit variance-ish (-1.4..1.4 at the extremes). */
export function fbm3(x: number, y: number, z: number, seed: number): number {
  return valueNoise3(x, y, z, seed) + 0.5 * valueNoise3(x * 2.03 + 17.1, y * 2.03 - 5.3, z * 2.03 + 9.7, seed + 7);
}
