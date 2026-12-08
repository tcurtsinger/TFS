/**
 * Building footprint geometry on the ground plane: rings of x/z points (meters), shared by the
 * buildings bake (tools/bake-buildings) and the game (buildings.ts). Rings are open (the first
 * point isn't repeated) and wound so `signedArea` is positive ("counter-clockwise" in x/z), which
 * puts the outside on the right of each edge as you walk it: (dz, −dx) is the outward normal.
 */

/** A ring as [x0, z0, x1, z1, ...]. */
export type Ring = ArrayLike<number>;

/** Twice-signed area halved: positive for the winding used here. */
export function signedArea(r: Ring): number {
  const n = r.length / 2;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += r[2 * j] * r[2 * i + 1] - r[2 * i] * r[2 * j + 1];
  return a / 2;
}

/** The ring wound the way used here (a copy if it had to turn). */
export function wound(r: number[]): number[] {
  if (signedArea(r) >= 0) return r;
  const out: number[] = [];
  for (let i = r.length / 2 - 1; i >= 0; i--) out.push(r[2 * i], r[2 * i + 1]);
  return out;
}

/** The ring's centroid (area-weighted). */
export function centroid(r: Ring): { x: number; z: number } {
  const n = r.length / 2;
  let a = 0, cx = 0, cz = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const f = r[2 * j] * r[2 * i + 1] - r[2 * i] * r[2 * j + 1];
    a += f;
    cx += (r[2 * j] + r[2 * i]) * f;
    cz += (r[2 * j + 1] + r[2 * i + 1]) * f;
  }
  if (Math.abs(a) < 1e-9) return { x: r[0], z: r[1] };
  return { x: cx / (3 * a), z: cz / (3 * a) };
}

/** Is (x, z) inside the ring (even-odd)? */
export function inside(r: Ring, x: number, z: number): boolean {
  const n = r.length / 2;
  let c = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[2 * i], zi = r[2 * i + 1], xj = r[2 * j], zj = r[2 * j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** Distance from (x, z) to the ring's nearest edge. */
export function edgeDistance(r: Ring, x: number, z: number): number {
  const n = r.length / 2;
  let best = Infinity;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = r[2 * j], az = r[2 * j + 1], bx = r[2 * i], bz = r[2 * i + 1];
    const dx = bx - ax, dz = bz - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, z - az - t * dz));
  }
  return best;
}

/**
 * Simplify a ring: Douglas-Peucker to `tolerance` m, then drop points closer than `minEdge` to the
 * one before and points in a straight line with their neighbours.
 */
export function simplify(r: number[], tolerance: number, minEdge = 0.3): number[] {
  const n = r.length / 2;
  if (n <= 3) return r.slice();
  // Split the ring at its two farthest-apart points (the first point and the one farthest from it).
  let far = 0, farD = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(r[2 * i] - r[0], r[2 * i + 1] - r[1]);
    if (d > farD) (farD = d), (far = i);
  }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const dp = (a: number, b: number) => {
    // Points strictly between a and b (indices may wrap past the end).
    const ax = r[2 * a], az = r[2 * a + 1], bx = r[2 * (b % n)], bz = r[2 * (b % n) + 1];
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
    let worst = -1, worstD = tolerance;
    for (let k = a + 1; k < b; k++) {
      const p = k % n;
      const d = Math.abs((r[2 * p] - ax) * dz - (r[2 * p + 1] - az) * dx) / l;
      if (d > worstD) (worstD = d), (worst = k);
    }
    if (worst >= 0) {
      keep[worst % n] = 1;
      dp(a, worst);
      dp(worst, b);
    }
  };
  dp(0, far);
  dp(far, n);
  let out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(r[2 * i], r[2 * i + 1]);
  // Short edges and straight runs.
  for (let pass = 0; pass < 2 && out.length > 6; pass++) {
    const m = out.length / 2;
    const next: number[] = [];
    for (let i = 0; i < m; i++) {
      const px = out[2 * ((i + m - 1) % m)], pz = out[2 * ((i + m - 1) % m) + 1];
      const x = out[2 * i], z = out[2 * i + 1];
      const nx = out[2 * ((i + 1) % m)], nz = out[2 * ((i + 1) % m) + 1];
      const lp = Math.hypot(x - px, z - pz), ln = Math.hypot(nx - x, nz - z);
      const cross = Math.abs((x - px) * (nz - z) - (z - pz) * (nx - x));
      if (lp < minEdge || (lp > 0 && ln > 0 && cross / (lp + ln) < tolerance * 0.25)) continue;
      next.push(x, z);
    }
    if (next.length >= 6) out = next;
  }
  return out;
}

/**
 * The ring moved inward by `d` m (outward for negative d): each edge shifted along its normal, and
 * neighbouring edges met again. Corners sharper than ~20° are capped so they don't spike out.
 */
export function offsetRing(r: Ring, d: number): number[] {
  const n = r.length / 2;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    // Inward normals of the edges into and out of point i (left of the direction of travel).
    let ax = r[2 * i] - r[2 * p], az = r[2 * i + 1] - r[2 * p + 1];
    let bx = r[2 * q] - r[2 * i], bz = r[2 * q + 1] - r[2 * i + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    const n1x = -az, n1z = ax, n2x = -bz, n2z = bx;
    // Along the bisector of the two normals, as far as keeps both edges d away.
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      mx = n1x; mz = n1z;
    } else {
      mx /= ml; mz /= ml;
    }
    const cos = Math.max(mx * n1x + mz * n1z, 0.17);
    out.push(r[2 * i] + (mx * d) / cos, r[2 * i + 1] + (mz * d) / cos);
  }
  return out;
}

/**
 * How far a ring can be moved inward before an edge shrinks to nothing (the hip roof's ridge): for
 * each edge, its length over the sum of cot(half the corner angle) at its two ends.
 */
export function maxInset(r: Ring): number {
  const n = r.length / 2;
  const cotHalf: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const ax = r[2 * p] - r[2 * i], az = r[2 * p + 1] - r[2 * i + 1];
    const bx = r[2 * q] - r[2 * i], bz = r[2 * q + 1] - r[2 * i + 1];
    // Interior angle at i (counter-clockwise ring: from b round to a).
    let ang = Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
    ang = ang < 0 ? -ang : 2 * Math.PI - ang;
    cotHalf.push(1 / Math.tan(ang / 2));
  }
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const q = (i + 1) % n;
    const s = cotHalf[i] + cotHalf[q];
    if (s <= 1e-6) continue;
    best = Math.min(best, Math.hypot(r[2 * q] - r[2 * i], r[2 * q + 1] - r[2 * i + 1]) / s);
  }
  return best;
}

/** Do any two non-neighbouring edges of the ring cross? */
export function selfIntersects(r: Ring): boolean {
  const n = r.length / 2;
  const cross = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) =>
    (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    for (let j = i + 2; j < n; j++) {
      const j2 = (j + 1) % n;
      if (j2 === i) continue;
      const [ax, az, bx, bz] = [r[2 * i], r[2 * i + 1], r[2 * i2], r[2 * i2 + 1]];
      const [cx, cz, dx, dz] = [r[2 * j], r[2 * j + 1], r[2 * j2], r[2 * j2 + 1]];
      const d1 = cross(ax, az, bx, bz, cx, cz), d2 = cross(ax, az, bx, bz, dx, dz);
      const d3 = cross(cx, cz, dx, dz, ax, az), d4 = cross(cx, cz, dx, dz, bx, bz);
      if (d1 * d2 < 0 && d3 * d4 < 0) return true;
    }
  }
  return false;
}
