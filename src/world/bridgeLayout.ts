/**
 * Where the bridges' decks, piers and abutments go (bridges.ts draws them), worked out at load from
 * the baked roads (roadData.ts, bridge ways keep their road's name) and the terrain, so new elevation
 * needs no rebake. Also what a point in the air hits (`obstacleAt`), for the aircraft.
 *
 * - A bridge whose ground sinks less than CULVERT_GAP below the line between its two ends is a
 *   culvert: the road is painted on over it (no deck).
 * - A bridge with an end under water (Low Water Crossing Rd, under RR 620, at Lake Austin's level)
 *   is left out.
 * - Each end of a deck meets the ground at its end node, where the lidar has the approach's
 *   embankment; between them the deck follows a smooth curve that matches the approaches' slopes, raised
 *   where needed to clear the water and the ground.
 *
 * No three.js in here.
 */
import { RoadClass, RoadFlag, type Road } from './roadData';

/** The ground the layout reads: the terrain, without docks or roofs. */
export interface BridgeGround {
  heightAt(x: number, z: number): number;
  waterLevelAt(x: number, z: number): number | null;
}

/** Below this, m, a bridge is a culvert and the road is painted over it. */
export const CULVERT_GAP = 1.5;
/** Deck samples, m apart. */
const SAMPLE = 4;
/** Barrier (parapet) height over the deck and its thickness, m. */
export const BARRIER_HEIGHT = 0.9;
export const BARRIER_WIDTH = 0.45;
/** Clearance kept under the deck over water, and over ground away from the ends, m. */
const OVER_WATER = 2;
const OVER_GROUND = 1;
/** Piers stand where the deck is more than this over the ground, m. */
const PIER_FROM = 4;
/** Trees keep out from under decks lower than this over the ground, m, and this far past their sides (crowns). */
export const TREE_UNDER = 12;
const TREE_SIDE = 4;

/**
 * Piers measured on the 2019 state photos (15 cm): RR 620's deck has expansion joints every ~128 m
 * (214, 339, 468 and 599 m from its north-west end) with a light pole halfway, so piers every ~64 m
 * from there. Elsewhere spans are equal.
 */
const MEASURED_PIERS: { name: string; from: { x: number; z: number }; first: number; spacing: number }[] = [
  { name: 'RM 620', from: { x: -637, z: -370 }, first: 214, spacing: 64.3 },
];

export interface Pier {
  /** Centre, and the deck's direction there (unit). */
  x: number;
  z: number;
  tx: number;
  tz: number;
  /** Column centres across the deck from the pier's centre, m (left positive). */
  columns: number[];
  /** Column half sizes along and across the deck, m. */
  colAlong: number;
  colAcross: number;
  /** Cap beam under the deck: half length across, half width along, depth, m. */
  capAcross: number;
  capAlong: number;
  capDepth: number;
  /** Bottom of the columns (sunk a little into the ground or bed) and the deck's underside, m. */
  base: number;
  top: number;
}

export interface Deck {
  /** For crash messages: "the RM 620 bridge", or "a bridge". */
  name: string;
  road: Road;
  /** Samples along the deck: distance along, centre, direction (unit), surface height. */
  s: Float32Array;
  x: Float32Array;
  z: Float32Array;
  tx: Float32Array;
  tz: Float32Array;
  top: Float32Array;
  length: number;
  /** Half the deck's width, barriers included, and half the driving surface between them, m. */
  halfWidth: number;
  roadHalf: number;
  /** Depth of the structure under the surface, m. */
  depth: number;
  piers: Pier[];
  /** Abutment blocks under each end: how far along from the end, and down to what height. */
  abutLength: number;
  abutBase: [number, number];
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number; minY: number; maxY: number };
}

export interface BridgeLayout {
  decks: Deck[];
  /** Bridges painted as plain road (culverts). */
  culverts: Set<Road>;
}

export function layoutBridges(roads: readonly Road[], ground: BridgeGround): BridgeLayout {
  const decks: Deck[] = [];
  const culverts = new Set<Road>();
  for (const road of roads) {
    if (!(road.flags & RoadFlag.Bridge) || road.flags & RoadFlag.Tunnel) continue;
    const line = resample(road.points);
    if (line.length < 2) continue;
    const n = line.s.length, L = line.length;
    const h0 = ground.heightAt(line.x[0], line.z[0]), h1 = ground.heightAt(line.x[n - 1], line.z[n - 1]);
    // What's under it: the ground, and water where there is any.
    const under = new Float32Array(n), water = new Float32Array(n).fill(-Infinity);
    let gap = 0, wet = false;
    for (let i = 0; i < n; i++) {
      under[i] = ground.heightAt(line.x[i], line.z[i]);
      const w = ground.waterLevelAt(line.x[i], line.z[i]);
      if (w !== null) {
        water[i] = w;
        wet = true;
      }
      gap = Math.max(gap, h0 + ((h1 - h0) * line.s[i]) / L - under[i]);
    }
    // An end in the water: a crossing at the water's level (left to the photo).
    const lowest = Math.max(...water);
    if (wet && Math.min(h0, h1) < lowest + 0.5) continue;
    if (gap < CULVERT_GAP) {
      culverts.add(road);
      continue;
    }
    decks.push(deckFor(road, line, h0, h1, under, water, ground));
  }
  return { decks, culverts };
}

function deckFor(road: Road, line: Line, h0: number, h1: number, under: Float32Array, water: Float32Array, ground: BridgeGround): Deck {
  const n = line.s.length, L = line.length;
  // The approaches' slopes, from the ground 15 m out past each end, held to road grades.
  const back = 15;
  const g0 = clamp((h0 - ground.heightAt(line.x[0] - line.tx[0] * back, line.z[0] - line.tz[0] * back)) / back, -0.08, 0.08);
  const g1 = clamp((ground.heightAt(line.x[n - 1] + line.tx[n - 1] * back, line.z[n - 1] + line.tz[n - 1] * back) - h1) / back, -0.08, 0.08);
  const top = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = line.s[i] / L, u2 = u * u, u3 = u2 * u;
    top[i] = (2 * u3 - 3 * u2 + 1) * h0 + (u3 - 2 * u2 + u) * L * g0 + (-2 * u3 + 3 * u2) * h1 + (u3 - u2) * L * g1;
  }
  const depth = L < 60 ? 1 : L < 200 ? 1.8 : 2.6;
  // Raise the middle where the deck would dip into the water or the ground (not near the ends, where
  // it meets the ground by design).
  let lift = 0;
  for (let i = 0; i < n; i++) {
    const bump = Math.sin((Math.PI * line.s[i]) / L);
    if (bump < 0.05) continue;
    const fromEnd = Math.min(line.s[i], L - line.s[i]);
    const need = Math.max(water[i] + OVER_WATER + depth, fromEnd > 8 ? under[i] + OVER_GROUND : -Infinity);
    lift = Math.max(lift, (need - top[i]) / bump);
  }
  if (lift > 0) for (let i = 0; i < n; i++) top[i] += lift * Math.sin((Math.PI * line.s[i]) / L);

  const wide = road.cls === RoadClass.Primary ? 1.6 : 0; // RR 620: ~25 m in the photos
  const halfWidth = road.width / 2 + 1 + wide, roadHalf = halfWidth - BARRIER_WIDTH;
  const piers = piersFor(road, line, top, under, depth, halfWidth, ground);
  const abutLength = Math.min(4, L / 4);
  // Down from the deck's underside into the ground, where the embankment falls away beside the road.
  const abutBase: [number, number] = [top[0] - depth - 2, top[n - 1] - depth - 2];

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, line.x[i]);
    maxX = Math.max(maxX, line.x[i]);
    minZ = Math.min(minZ, line.z[i]);
    maxZ = Math.max(maxZ, line.z[i]);
    minY = Math.min(minY, top[i] - depth);
    maxY = Math.max(maxY, top[i] + BARRIER_HEIGHT);
  }
  for (const p of piers) minY = Math.min(minY, p.base);
  minY = Math.min(minY, ...abutBase);
  const pad = halfWidth + TREE_SIDE; // lowDeckAt looks this far out
  return {
    name: road.name ? `the ${road.name.replace(/^the\s+/i, '')} bridge` : 'a bridge',
    road, s: line.s, x: line.x, z: line.z, tx: line.tx, tz: line.tz, top, length: L,
    halfWidth, roadHalf, depth, piers, abutLength, abutBase,
    bounds: { minX: minX - pad, maxX: maxX + pad, minZ: minZ - pad, maxZ: maxZ + pad, minY, maxY },
  };
}

function piersFor(
  road: Road, line: Line, top: Float32Array, under: Float32Array, depth: number, halfWidth: number, ground: BridgeGround,
): Pier[] {
  const n = line.s.length, L = line.length;
  // How high the underside stands over the ground (or the bed) at most: piers only under tall decks.
  let tallest = -Infinity;
  for (let i = 0; i < n; i++) tallest = Math.max(tallest, top[i] - depth - under[i]);
  if (tallest < PIER_FROM) return [];
  const at: number[] = [];
  const measured = MEASURED_PIERS.find((m) => m.name === road.name && L > 4 * m.spacing);
  if (measured) {
    // Count from the end nearest where it was measured.
    const flip = Math.hypot(line.x[0] - measured.from.x, line.z[0] - measured.from.z) >
      Math.hypot(line.x[n - 1] - measured.from.x, line.z[n - 1] - measured.from.z);
    const start = measured.first % measured.spacing;
    for (let s = start; s < L; s += measured.spacing) at.push(flip ? L - s : s);
  } else {
    const spacing = L < 60 ? 25 : 40;
    const spans = Math.max(1, Math.round(L / spacing));
    for (let k = 1; k < spans; k++) at.push((L * k) / spans);
  }
  const girder = depth > 1.5;
  const colAlong = girder ? 0.9 : 0.5, colAcross = girder ? 1.2 : 0.6;
  const columns = halfWidth > 7 ? [halfWidth - 3.2, -(halfWidth - 3.2)] : [0];
  const piers: Pier[] = [];
  for (const s of at) {
    if (s < 15 || s > L - 15) continue; // the abutments carry the ends
    const p = pointAt(line, s);
    const deckTop = valueAt(line.s, top, s);
    const bottom = deckTop - depth;
    // Sink the columns' foot a little into the lowest ground under them.
    let base = Infinity;
    for (const c of columns) {
      const cx = p.x - p.tz * c, cz = p.z + p.tx * c;
      base = Math.min(base, ground.heightAt(cx, cz));
    }
    if (bottom - base < 1) continue;
    piers.push({
      x: p.x, z: p.z, tx: p.tx, tz: p.tz, columns, colAlong, colAcross,
      capAcross: halfWidth - 0.5, capAlong: girder ? 1.1 : 0.6, capDepth: girder ? 1.4 : 0.8,
      base: base - 1, top: bottom,
    });
  }
  return piers;
}

/**
 * The bridges, for the aircraft (obstacleAt) and the trees (lowDeckAt).
 */
export class Bridges {
  readonly decks: readonly Deck[];

  constructor(decks: readonly Deck[]) {
    this.decks = decks;
  }

  /** The bridge a point in the air is inside (deck, barriers, piers or abutments), or null. */
  obstacleAt(x: number, y: number, z: number): string | null {
    for (const d of this.decks) {
      const b = d.bounds;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || y < b.minY || y > b.maxY) continue;
      if (hitsDeck(d, x, y, z) || hitsPiers(d, x, y, z)) return d.name;
    }
    return null;
  }

  /** Whether (x, z) is under a deck lower than TREE_UNDER over the ground (no tree there). */
  lowDeckAt(x: number, z: number, groundY: number): boolean {
    for (const d of this.decks) {
      const b = d.bounds;
      if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) continue;
      const q = nearest(d, x, z);
      if (q && Math.abs(q.across) <= d.halfWidth + TREE_SIDE && q.top - d.depth - groundY < TREE_UNDER) return true;
    }
    return false;
  }
}

function hitsDeck(d: Deck, x: number, y: number, z: number): boolean {
  const q = nearest(d, x, z);
  if (!q || Math.abs(q.across) > d.halfWidth) return false;
  const ceiling = Math.abs(q.across) > d.roadHalf ? q.top + BARRIER_HEIGHT : q.top;
  if (y <= ceiling && y >= q.top - d.depth) return true;
  // The abutments under each end.
  if (q.s < d.abutLength && y >= d.abutBase[0] && y <= q.top) return true;
  if (q.s > d.length - d.abutLength && y >= d.abutBase[1] && y <= q.top) return true;
  return false;
}

function hitsPiers(d: Deck, x: number, y: number, z: number): boolean {
  for (const p of d.piers) {
    if (y < p.base || y > p.top) continue;
    const dx = x - p.x, dz = z - p.z;
    const along = dx * p.tx + dz * p.tz, across = -dx * p.tz + dz * p.tx;
    // The cap beam under the deck.
    if (y >= p.top - p.capDepth && Math.abs(along) <= p.capAlong && Math.abs(across) <= p.capAcross) return true;
    if (Math.abs(along) > p.colAlong) continue;
    for (const c of p.columns) if (Math.abs(across - c) <= p.colAcross) return true;
  }
  return false;
}

/** The deck's centreline nearest (x, z), where (x, z) projects onto it: distance along, across (left +), surface height. */
function nearest(d: Deck, x: number, z: number): { s: number; across: number; top: number } | null {
  let best: { s: number; across: number; top: number } | null = null, bestD = Infinity;
  const n = d.s.length;
  for (let i = 0; i + 1 < n; i++) {
    const ax = d.x[i], az = d.z[i], ux = d.x[i + 1] - ax, uz = d.z[i + 1] - az;
    const len2 = ux * ux + uz * uz;
    if (len2 === 0) continue;
    const t = ((x - ax) * ux + (z - az) * uz) / len2;
    if (t < -0.01 || t > 1.01) continue;
    const tc = clamp(t, 0, 1);
    const px = ax + ux * tc, pz = az + uz * tc;
    const dist = Math.hypot(x - px, z - pz);
    if (dist < bestD) {
      bestD = dist;
      const len = Math.sqrt(len2);
      best = { s: d.s[i] + tc * len, across: (-(x - ax) * uz + (z - az) * ux) / len, top: d.top[i] + (d.top[i + 1] - d.top[i]) * tc };
    }
  }
  return best;
}

interface Line {
  s: Float32Array;
  x: Float32Array;
  z: Float32Array;
  tx: Float32Array;
  tz: Float32Array;
  length: number;
}

/** The road's centreline every ~SAMPLE m (its own corners kept), with directions. */
function resample(points: Float32Array): Line {
  const out: { s: number; x: number; z: number }[] = [];
  let s = 0;
  for (let k = 0; k + 1 < points.length / 2; k++) {
    const ax = points[2 * k], az = points[2 * k + 1], bx = points[2 * k + 2], bz = points[2 * k + 3];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const steps = Math.max(1, Math.ceil(len / SAMPLE));
    for (let j = 0; j < steps; j++) out.push({ s: s + (len * j) / steps, x: ax + ((bx - ax) * j) / steps, z: az + ((bz - az) * j) / steps });
    s += len;
  }
  const n = points.length / 2;
  out.push({ s, x: points[2 * n - 2], z: points[2 * n - 1] });
  const m = out.length;
  const line: Line = {
    s: new Float32Array(m), x: new Float32Array(m), z: new Float32Array(m), tx: new Float32Array(m), tz: new Float32Array(m), length: s,
  };
  out.forEach((p, i) => {
    line.s[i] = p.s;
    line.x[i] = p.x;
    line.z[i] = p.z;
  });
  for (let i = 0; i < m; i++) {
    const a = Math.max(0, i - 1), b = Math.min(m - 1, i + 1);
    const dx = line.x[b] - line.x[a], dz = line.z[b] - line.z[a], len = Math.hypot(dx, dz) || 1;
    line.tx[i] = dx / len;
    line.tz[i] = dz / len;
  }
  return line;
}

function pointAt(line: Line, s: number): { x: number; z: number; tx: number; tz: number } {
  const i = indexAt(line.s, s);
  const t = (s - line.s[i]) / Math.max(1e-6, line.s[i + 1] - line.s[i]);
  const tx = line.tx[i] + (line.tx[i + 1] - line.tx[i]) * t, tz = line.tz[i] + (line.tz[i + 1] - line.tz[i]) * t, len = Math.hypot(tx, tz) || 1;
  return { x: line.x[i] + (line.x[i + 1] - line.x[i]) * t, z: line.z[i] + (line.z[i + 1] - line.z[i]) * t, tx: tx / len, tz: tz / len };
}

function valueAt(s: Float32Array, v: Float32Array, at: number): number {
  const i = indexAt(s, at);
  const t = (at - s[i]) / Math.max(1e-6, s[i + 1] - s[i]);
  return v[i] + (v[i + 1] - v[i]) * t;
}

function indexAt(s: Float32Array, at: number): number {
  let i = 0;
  while (i < s.length - 2 && s[i + 1] < at) i++;
  return i;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
