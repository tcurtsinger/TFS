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

/** One stage of a hip roof: a ring at `from` m in from the walls, and the same points at `to`. */
export interface HipStage {
  outer: number[];
  inner: number[];
  from: number;
  to: number;
}

/** A hip roof: its slopes in stages, how far in the highest reaches (m), and any flat tops left. */
export interface HipRoof {
  stages: HipStage[];
  inset: number;
  tops: { ring: number[]; at: number }[];
}

/**
 * A hip roof over the ring, up to `limit` m in from the walls (flat on top past that): its straight
 * skeleton, in stages. Each stage moves the ring in until an edge shrinks to nothing (the edge drops
 * out) or a reflex corner runs into another wall (the ring splits in two, each carrying on), so an
 * L, a T or a wall with a jog still gets slopes all the way up to its ridges. Null if the ring
 * defeats it (very sharp corners): the caller keeps a simpler roof.
 */
export function hipRoof(r: Ring, limit: number): HipRoof | null {
  const stages: HipStage[] = [];
  const tops: { ring: number[]; at: number }[] = [];
  let inset = 0, budget = 160;
  const work = [{ ring: clean(Array.from(r)), at: 0 }];
  if (!validRing(work[0].ring)) return null;
  while (work.length) {
    let { ring: cur, at } = work.pop()!;
    while (cur.length >= 6) {
      if (--budget < 0) return null;
      if (at >= limit - 1e-6) {
        tops.push({ ring: cur, at });
        break;
      }
      // Each event a hair short of it: right on it, rounding can flip a closing edge over or put a
      // corner just past a wall (clean() drops what is left of the edge).
      const edge = maxInset(cur) * (1 - 1e-6);
      let d = Math.min(edge, limit - at);
      // A reflex corner reaching another wall first splits the ring there.
      const hit = splitEvent(cur);
      let split: [number, number] | null = null;
      if (hit && hit.d * (1 - 1e-6) <= d) {
        d = hit.d * (1 - 1e-6);
        split = [hit.corner, hit.edge];
      }
      if (d > 1e-4) {
        const next = offsetRing(cur, d);
        if (!simple(next)) return null;
        stages.push({ outer: cur, inner: next, from: at, to: at + d });
        cur = next;
        at += d;
      }
      if (split) {
        const [i, j] = split, n = cur.length / 2;
        const a: number[] = [], b: number[] = [];
        for (let k = i; ; k = (k + 1) % n) {
          a.push(cur[2 * k], cur[2 * k + 1]);
          if (k === j) break;
        }
        b.push(cur[2 * i], cur[2 * i + 1]);
        for (let k = (j + 1) % n; k !== i; k = (k + 1) % n) b.push(cur[2 * k], cur[2 * k + 1]);
        for (const part of [clean(a), clean(b)]) {
          if (part.length < 6 || signedArea(part) < 1e-3) continue; // closed up: a ridge
          if (!validRing(part)) return null;
          work.push({ ring: part, at });
        }
        cur = [];
      } else cur = clean(cur);
    }
    inset = Math.max(inset, at);
  }
  // The slopes and tops must cover the footprint once, no more and no less (else a hole or an
  // overlap would show): rare tangles fall back.
  let covered = 0;
  for (const s of stages) covered += signedArea(s.outer) - signedArea(s.inner);
  for (const t of tops) covered += signedArea(t.ring);
  if (Math.abs(covered - signedArea(r)) > 0.01 * signedArea(r)) return null;
  return { stages, inset, tops };
}

/**
 * A piece of a roof slope: its corners as [x, z] pairs, foot first and top last (a, b, b', a'; b'
 * and a' the same point where it ends in a triangle), and how far in from the walls its foot and
 * top are, m.
 */
export interface RoofPiece {
  p: number[];
  from: number;
  to: number;
}

/**
 * The roof's slopes in as few pieces as they go: a stage's piece of a slope runs on into the next
 * stage's wherever both its corners carry straight on (neither took part in the event between), so
 * most slopes are one piece from the eaves to their ridge.
 */
export function roofPieces(roof: HipRoof): RoofPiece[] {
  const pieces: RoofPiece[] = [];
  for (const s of roof.stages) {
    const { outer: o, inner: n } = s, m = o.length / 2;
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      pieces.push({ p: [o[2 * i], o[2 * i + 1], o[2 * j], o[2 * j + 1], n[2 * j], n[2 * j + 1], n[2 * i], n[2 * i + 1]], from: s.from, to: s.to });
    }
  }
  const key = (ax: number, az: number, bx: number, bz: number) =>
    `${Math.round(ax * 1e3)},${Math.round(az * 1e3)},${Math.round(bx * 1e3)},${Math.round(bz * 1e3)}`;
  const byFoot = new Map<string, number>();
  pieces.forEach((q, k) => byFoot.set(key(q.p[0], q.p[1], q.p[2], q.p[3]), k));
  // A corner carries straight on if it moves the same way per metre of inset before and after.
  const straight = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number, ab: number, bc: number) =>
    Math.abs((bx - ax) / ab - (cx - bx) / bc) < 1e-3 && Math.abs((bz - az) / ab - (cz - bz) / bc) < 1e-3;
  const used = new Uint8Array(pieces.length);
  const out: RoofPiece[] = [];
  pieces.forEach((first, k) => {
    if (used[k]) return;
    used[k] = 1;
    let q = first;
    for (;;) {
      const next = byFoot.get(key(q.p[6], q.p[7], q.p[4], q.p[5]));
      if (next === undefined || used[next]) break;
      const r = pieces[next], ab = q.to - q.from, bc = r.to - r.from;
      if (!straight(q.p[0], q.p[1], q.p[6], q.p[7], r.p[6], r.p[7], ab, bc) || !straight(q.p[2], q.p[3], q.p[4], q.p[5], r.p[4], r.p[5], ab, bc)) break;
      used[next] = 1;
      q = { p: [q.p[0], q.p[1], q.p[2], q.p[3], r.p[4], r.p[5], r.p[6], r.p[7]], from: q.from, to: r.to };
    }
    out.push(q);
  });
  return out;
}

/** Simple enough to carry on from: its edges don't cross (touching, as at an edge collapse, is fine). */
function simple(ring: number[]): boolean {
  return signedArea(ring) > -1e-6 && !selfIntersects(ring);
}

function validRing(ring: number[]): boolean {
  return ring.length >= 6 && signedArea(ring) > 0 && !selfIntersects(ring);
}

/** How each corner of the ring moves as it goes in: per metre of inset (as offsetRing moves it). */
function corners(r: number[]): Float64Array {
  const n = r.length / 2, w = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    let ax = r[2 * i] - r[2 * p], az = r[2 * i + 1] - r[2 * p + 1];
    let bx = r[2 * q] - r[2 * i], bz = r[2 * q + 1] - r[2 * i + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    const n1x = -az, n1z = ax, n2x = -bz, n2z = bx;
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) {
      mx = n1x; mz = n1z;
    } else {
      mx /= ml; mz /= ml;
    }
    const cos = Math.max(mx * n1x + mz * n1z, 0.17);
    w[2 * i] = mx / cos;
    w[2 * i + 1] = mz / cos;
  }
  return w;
}

/**
 * The first split event as the ring goes in: a reflex corner reaching another wall (each wall
 * moving in at 1 m per metre, the corner at its own pace), within that wall's ends at the time.
 * Worked out exactly, as symmetric footprints (all right angles and equal widths) make walls meet
 * along whole lengths, which a test for crossing edges would miss.
 */
function splitEvent(r: number[]): { d: number; corner: number; edge: number } | null {
  const n = r.length / 2, w = corners(r);
  let best: { d: number; corner: number; edge: number } | null = null;
  for (let i = 0; i < n; i++) {
    const p = (i + n - 1) % n, q = (i + 1) % n;
    const turn = (r[2 * i] - r[2 * p]) * (r[2 * q + 1] - r[2 * i + 1]) - (r[2 * i + 1] - r[2 * p + 1]) * (r[2 * q] - r[2 * i]);
    if (turn >= -1e-9) continue; // convex or straight (the ring turns left at its convex corners)
    const vx = r[2 * i], vz = r[2 * i + 1], wx = w[2 * i], wz = w[2 * i + 1];
    for (let j = 0; j < n; j++) {
      const j2 = (j + 1) % n;
      if (j === i || j2 === i) continue;
      const ax = r[2 * j], az = r[2 * j + 1], ex = r[2 * j2] - ax, ez = r[2 * j2 + 1] - az;
      const l = Math.hypot(ex, ez);
      if (l < 1e-9) continue;
      const nx = -ez / l, nz = ex / l; // inward
      const closing = 1 - (wx * nx + wz * nz);
      if (closing <= 1e-9) continue;
      const d = ((vx - ax) * nx + (vz - az) * nz) / closing;
      if (!(d > 1e-6) || (best && d >= best.d)) continue;
      // Where the corner is then, and the wall's ends then.
      const hx = vx + wx * d, hz = vz + wz * d;
      const sx = ax + w[2 * j] * d, sz = az + w[2 * j + 1] * d;
      const tx = r[2 * j2] + w[2 * j2] * d - sx, tz = r[2 * j2 + 1] + w[2 * j2 + 1] * d - sz;
      const tl2 = tx * tx + tz * tz;
      const along = tl2 > 0 ? ((hx - sx) * tx + (hz - sz) * tz) / tl2 : 0;
      if (along < -1e-6 || along > 1 + 1e-6) continue;
      best = { d, corner: i, edge: j };
    }
  }
  return best;
}

/**
 * The ring without repeated points (within 1 cm) and without spikes, where it doubles straight back
 * on itself: what an edge collapse leaves, and the ridge of an arm that has closed up.
 */
function clean(r: number[]): number[] {
  let out = r;
  for (let changed = true; changed && out.length >= 6; ) {
    changed = false;
    const n = out.length / 2;
    const keep: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = (i + n - 1) % n, q = (i + 1) % n;
      const ax = out[2 * i] - out[2 * p], az = out[2 * i + 1] - out[2 * p + 1];
      const bx = out[2 * q] - out[2 * i], bz = out[2 * q + 1] - out[2 * i + 1];
      const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
      const same = la < 0.01;
      const spike = la >= 0.01 && lb >= 0.01 && (ax * bx + az * bz) / (la * lb) < -0.9995;
      if (same || spike) {
        changed = true;
        continue;
      }
      keep.push(out[2 * i], out[2 * i + 1]);
    }
    out = keep;
  }
  return out;
}
