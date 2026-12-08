/**
 * The baked roads (public/roads, made by tools/bake-roads from OpenStreetMap): each road as a
 * centreline with its class, lanes, width and a few flags. The game paints them into the ground
 * (roads.ts, roadShader.ts), so no heights are baked.
 *
 * roads.bin: "TFSR", u16 version, u16 0, f32 origin x, f32 origin z, u32 roads; then each road:
 *   u8 class, u8 flags, u8 lanes, u8 width (0.1 m steps), u16 points,
 *   a bridge's name (u8 length, UTF-8; empty if it has none),
 *   then the points as zigzag varints in 0.1 m steps: the first from the origin, the rest from the
 *   point before.
 *
 * No three.js in here: the bake runs this file in Node.
 */

export const ROADS_VERSION = 2;
/** Coordinate and width step, m. */
export const STEP = 0.1;

/** What kind of road, for widths and markings. (Plain objects: the bake runs this file in Node.) */
export const RoadClass = {
  /** Highways and main roads: RR 620, TX 71, RM 2222. */
  Primary: 0,
  Secondary: 1,
  Tertiary: 2,
  /** Streets: residential and unclassified. */
  Street: 3,
  /** Service roads: marina and parking access, parking aisles. */
  Service: 4,
  /** Ramps and turning roads between main roads. */
  Link: 5,
} as const;
export type RoadClass = (typeof RoadClass)[keyof typeof RoadClass];

export const RoadFlag = {
  Oneway: 1,
  Bridge: 2,
  Tunnel: 4,
  /** Gravel, caliche or dirt: from OSM's `surface`, else read from the 2019 photos. */
  Unpaved: 8,
  /** Imported from the US Census map (TIGER) and never checked by a mapper: may sit metres off. */
  Unchecked: 16,
} as const;

export interface Road {
  cls: RoadClass;
  /** RoadFlag bits. */
  flags: number;
  /** Travel lanes, both ways together (a centre turn lane counts). */
  lanes: number;
  /** Paved width, edge to edge, m. */
  width: number;
  /** The centreline in world metres, x, z pairs. */
  points: Float32Array;
  /** A bridge's road, as signed ("RM 620", "Highlands Boulevard"), or empty. Only bridges keep one. */
  name?: string;
}

/** OSM `highway` values we keep, by class (driveways and the like are filtered by `service`). */
const CLASS_OF: Record<string, RoadClass> = {
  motorway: RoadClass.Primary,
  trunk: RoadClass.Primary,
  primary: RoadClass.Primary,
  secondary: RoadClass.Secondary,
  tertiary: RoadClass.Tertiary,
  residential: RoadClass.Street,
  unclassified: RoadClass.Street,
  living_street: RoadClass.Street,
  service: RoadClass.Service,
  motorway_link: RoadClass.Link,
  trunk_link: RoadClass.Link,
  primary_link: RoadClass.Link,
  secondary_link: RoadClass.Link,
  tertiary_link: RoadClass.Link,
};
/** Service roads we leave out: they're drawn by the photo, and there are thousands. */
const SKIP_SERVICE = new Set(['driveway', 'drive-through', 'slipway', 'emergency_access']);

/** The class of an OSM way, or null if it isn't a road we draw. */
export function classOf(tags: Readonly<Record<string, string>>): RoadClass | null {
  const cls = CLASS_OF[tags.highway ?? ''];
  if (cls === undefined) return null;
  if (cls === RoadClass.Service && tags.service && SKIP_SERVICE.has(tags.service)) return null;
  if (tags.area === 'yes') return null;
  return cls;
}

/** Per class: lane width, m; lanes when OSM doesn't say (two-way, one-way); shoulder each side, m. */
const SHAPE: Record<RoadClass, { lane: number; lanes: [number, number]; shoulder: number }> = {
  [RoadClass.Primary]: { lane: 3.6, lanes: [4, 2], shoulder: 2.4 },
  [RoadClass.Secondary]: { lane: 3.6, lanes: [2, 2], shoulder: 0.6 },
  [RoadClass.Tertiary]: { lane: 3.4, lanes: [2, 1], shoulder: 0.6 },
  [RoadClass.Street]: { lane: 3.0, lanes: [2, 1], shoulder: 0 },
  [RoadClass.Service]: { lane: 2.25, lanes: [2, 1], shoulder: 0 },
  [RoadClass.Link]: { lane: 3.6, lanes: [2, 1], shoulder: 1.2 },
};

/** Shoulder each side of the travel lanes, m (inside the paved width). */
export function shoulderOf(cls: RoadClass): number {
  return SHAPE[cls].shoulder;
}

/**
 * Lanes and paved width of a way: OSM's `width` if it's there and sensible, else lanes x the class's
 * lane width plus its shoulders. Measured against the 2019 state photos: streets
 * ~6 m, two-lane tertiaries 7-8 m, RR 620's four and five lanes with shoulders 19-23 m.
 */
export function shapeOf(cls: RoadClass, tags: Readonly<Record<string, string>>): { lanes: number; width: number } {
  const shape = SHAPE[cls];
  const oneway = isOneway(tags);
  const tagged = parseInt(tags.lanes ?? '', 10);
  const lanes = Number.isFinite(tagged) && tagged >= 1 && tagged <= 8 ? tagged : shape.lanes[oneway ? 1 : 0];
  const given = widthOf(tags.width);
  if (given !== null) return { lanes, width: given };
  if (cls === RoadClass.Service) return { lanes, width: tags.service === 'parking_aisle' ? 6 : 4.5 };
  return { lanes, width: lanes * shape.lane + 2 * shape.shoulder };
}

/** OSM `width` in metres ("7", "7.5 m", "29'8\""), or null if missing or not a road's width. */
export function widthOf(value: string | undefined): number | null {
  if (!value) return null;
  const feet = /^\s*(\d+(?:\.\d+)?)\s*'\s*(?:(\d+(?:\.\d+)?)\s*")?\s*$/.exec(value);
  const m = feet ? (Number(feet[1]) * 12 + Number(feet[2] ?? 0)) * 0.0254 : parseFloat(value);
  return Number.isFinite(m) && m >= 3 && m <= 40 ? m : null;
}

export function isOneway(tags: Readonly<Record<string, string>>): boolean {
  return tags.oneway === 'yes' || tags.oneway === '1' || tags.oneway === '-1' || tags.junction === 'roundabout';
}

/** Paved per OSM's `surface`: true, false, or null when it isn't tagged. */
export function pavedOf(surface: string | undefined): boolean | null {
  if (!surface) return null;
  if (/^(asphalt|paved|concrete|concrete:.*|paving_stones|sett|cobblestone|chipseal|metal|wood)$/.test(surface)) return true;
  return false;
}

/**
 * Whether the game paints a road: not bridges or tunnels (their decks come later), and not the
 * unpaved streets nobody has checked, which were found 3-9 m off (the photo shows them anyway).
 */
export function painted(road: Pick<Road, 'flags'>): boolean {
  const f = road.flags;
  if (f & (RoadFlag.Bridge | RoadFlag.Tunnel)) return false;
  return !(f & RoadFlag.Unpaved && f & RoadFlag.Unchecked);
}

export function encodeRoads(roads: readonly Road[], originX: number, originZ: number): Uint8Array {
  const out: number[] = [];
  const varint = (v: number) => {
    let u = v >= 0 ? v * 2 : -v * 2 - 1; // zigzag
    while (u >= 0x80) {
      out.push((u & 0x7f) | 0x80);
      u = Math.floor(u / 128);
    }
    out.push(u);
  };
  const header = new DataView(new ArrayBuffer(20));
  'TFSR'.split('').forEach((c, i) => header.setUint8(i, c.charCodeAt(0)));
  header.setUint16(4, ROADS_VERSION, true);
  header.setFloat32(8, originX, true);
  header.setFloat32(12, originZ, true);
  header.setUint32(16, roads.length, true);
  out.push(...new Uint8Array(header.buffer));
  for (const r of roads) {
    const n = r.points.length / 2;
    if (n < 2 || n > 0xffff) throw new Error(`road with ${n} points`);
    out.push(r.cls, r.flags, Math.min(255, r.lanes), Math.min(255, Math.round(r.width / STEP)), n & 0xff, n >> 8);
    if (r.flags & RoadFlag.Bridge) {
      const name = new TextEncoder().encode(r.name ?? '').slice(0, 255);
      out.push(name.length, ...name);
    }
    let px = 0, pz = 0;
    for (let k = 0; k < n; k++) {
      const x = Math.round((r.points[2 * k] - originX) / STEP), z = Math.round((r.points[2 * k + 1] - originZ) / STEP);
      varint(x - px);
      varint(z - pz);
      px = x;
      pz = z;
    }
  }
  return Uint8Array.from(out);
}

export function decodeRoads(bytes: Uint8Array): Road[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'TFSR') throw new Error('roads: not a roads file');
  const version = view.getUint16(4, true);
  if (version !== ROADS_VERSION) throw new Error(`roads: version ${version}, expected ${ROADS_VERSION}`);
  const ox = view.getFloat32(8, true), oz = view.getFloat32(12, true), count = view.getUint32(16, true);
  let at = 20;
  const varint = () => {
    let u = 0, scale = 1, b: number;
    do {
      b = bytes[at++];
      u += (b & 0x7f) * scale;
      scale *= 128;
    } while (b & 0x80);
    return u % 2 ? -(u + 1) / 2 : u / 2;
  };
  const roads: Road[] = [];
  for (let r = 0; r < count; r++) {
    const cls = bytes[at] as RoadClass, flags = bytes[at + 1], lanes = bytes[at + 2], width = bytes[at + 3] * STEP;
    const n = bytes[at + 4] | (bytes[at + 5] << 8);
    at += 6;
    let name: string | undefined;
    if (flags & RoadFlag.Bridge) {
      if (bytes[at]) name = new TextDecoder().decode(bytes.subarray(at + 1, at + 1 + bytes[at]));
      at += 1 + bytes[at];
    }
    const points = new Float32Array(n * 2);
    let x = 0, z = 0;
    for (let k = 0; k < n; k++) {
      x += varint();
      z += varint();
      points[2 * k] = ox + x * STEP;
      points[2 * k + 1] = oz + z * STEP;
    }
    roads.push(name === undefined ? { cls, flags, lanes, width, points } : { cls, flags, lanes, width, points, name });
  }
  return roads;
}
