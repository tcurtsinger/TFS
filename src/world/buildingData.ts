/**
 * The baked buildings (public/buildings, made by tools/bake-buildings from OpenStreetMap): one small
 * binary of footprints, grouped by the aerial photos' 1 km detail tiles, and a JSON index. Only
 * footprints and tags are baked; the game finds each building's ground from the terrain when it
 * loads, so new elevation needs no rebake.
 *
 * Each building in the binary:
 *   u8 points (3..255), u8 kind << 4 | roof, u8 height (0.25 m steps, 0 = not known),
 *   then the ring as zigzag varints in 0.2 m steps: the first point from the tile's corner, the
 *   rest from the point before.
 */

export const BUILDINGS_VERSION = 1;
/** Coordinate step, m. */
export const STEP = 0.2;
/** Height step, m. */
export const HEIGHT_STEP = 0.25;

/** What the building is, for crash messages and defaults. (Plain objects: the bake runs this file in Node.) */
export const Kind = {
  /** building=yes: guessed from its size. */
  Unknown: 0,
  House: 1,
  /** Shops, offices, schools, churches, hangars... */
  Other: 2,
  /** A roof on posts (carports, fuel canopies) or a shed. */
  Small: 3,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

export const Roof = { Auto: 0, Flat: 1, Gabled: 2, Hipped: 3, Pyramid: 4 } as const;
export type Roof = (typeof Roof)[keyof typeof Roof];

export interface BuildingIndex {
  version: number;
  credit: string;
  /** The photo tile grid the buildings are grouped on (same as imagery.json's core tiles). */
  grid: { minX: number; minZ: number; size: number; nx: number; nz: number };
  file: string;
  /** Per tile (j * nx + i): [byte offset, building count]. */
  tiles: [number, number][];
}

export interface Footprint {
  /** Open ring in world meters, wound as in footprint.ts. */
  ring: Float32Array;
  kind: Kind;
  roof: Roof;
  /** Total height to the top of the roof, m (0 = not known). */
  height: number;
}

/** Write buildings of one tile (corner x0, z0) into bytes. */
export function encodeTile(buildings: readonly Footprint[], x0: number, z0: number): Uint8Array {
  const out: number[] = [];
  const varint = (v: number) => {
    let u = v >= 0 ? v * 2 : -v * 2 - 1; // zigzag
    while (u >= 0x80) {
      out.push((u & 0x7f) | 0x80);
      u = Math.floor(u / 128);
    }
    out.push(u);
  };
  for (const b of buildings) {
    const n = b.ring.length / 2;
    if (n < 3 || n > 255) throw new Error(`buildings: ${n} points`);
    out.push(n, ((b.kind & 15) << 4) | (b.roof & 15), Math.min(255, Math.round(b.height / HEIGHT_STEP)));
    let px = 0, pz = 0;
    for (let k = 0; k < n; k++) {
      const qx = Math.round((b.ring[2 * k] - x0) / STEP), qz = Math.round((b.ring[2 * k + 1] - z0) / STEP);
      varint(qx - px);
      varint(qz - pz);
      px = qx;
      pz = qz;
    }
  }
  return Uint8Array.from(out);
}

/** Read `count` buildings of one tile (corner x0, z0) from `bytes` at `offset`. */
export function decodeTile(bytes: Uint8Array, offset: number, count: number, x0: number, z0: number): Footprint[] {
  let at = offset;
  const varint = () => {
    let u = 0, mul = 1, b: number;
    do {
      b = bytes[at++];
      u += (b & 0x7f) * mul;
      mul *= 128;
    } while (b & 0x80);
    return u % 2 ? -(u + 1) / 2 : u / 2;
  };
  const out: Footprint[] = [];
  for (let k = 0; k < count; k++) {
    const n = bytes[at++], tags = bytes[at++], h = bytes[at++];
    const ring = new Float32Array(n * 2);
    let qx = 0, qz = 0;
    for (let p = 0; p < n; p++) {
      qx += varint();
      qz += varint();
      ring[2 * p] = x0 + qx * STEP;
      ring[2 * p + 1] = z0 + qz * STEP;
    }
    out.push({ ring, kind: (tags >> 4) as Kind, roof: (tags & 15) as Roof, height: h * HEIGHT_STEP });
  }
  return out;
}

/** OSM building=* values that are homes. */
const HOUSE = new Set(['house', 'detached', 'residential', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'apartments', 'dormitory']);
/** ...and small ones: roofs on posts and sheds. */
const SMALL = new Set(['roof', 'carport', 'shed', 'garage', 'garages', 'hut', 'kiosk', 'toilets', 'greenhouse']);

/** The kind of building from its OSM tags. */
export function kindOf(tags: Record<string, string>): Kind {
  const b = tags.building ?? 'yes';
  if (HOUSE.has(b)) return Kind.House;
  if (SMALL.has(b)) return Kind.Small;
  return b === 'yes' ? Kind.Unknown : Kind.Other;
}

/** The roof shape from roof:shape. */
export function roofOf(tags: Record<string, string>): Roof {
  const r = tags['roof:shape'];
  if (r === 'flat') return Roof.Flat;
  if (r === 'gabled' || r === 'saltbox' || r === 'gambrel') return Roof.Gabled;
  if (r === 'hipped' || r === 'half-hipped' || r === 'side_hipped') return Roof.Hipped;
  if (r === 'pyramidal' || r === 'cone' || r === 'dome') return Roof.Pyramid;
  return Roof.Auto;
}

/** Total height in meters from height=* (meters, "8 m", or feet as 26' / "26 ft"), else building:levels; 0 if neither. */
export function heightOf(tags: Record<string, string>): number {
  const h = tags.height?.trim();
  if (h) {
    const feet = /^([\d.]+)\s*(?:'|ft)$/.exec(h);
    const v = feet ? parseFloat(feet[1]) * 0.3048 : parseFloat(h);
    if (Number.isFinite(v) && v > 1 && v < 60) return v;
  }
  const levels = parseFloat(tags['building:levels'] ?? '');
  if (Number.isFinite(levels) && levels >= 1 && levels < 15) return levels * 3 + 1.5;
  return 0;
}
