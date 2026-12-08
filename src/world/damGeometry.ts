/**
 * Mansfield Dam's main concrete section, which the elevation data smears into a slope. Its line was
 * traced from USGS aerial photos (zoom 16, ~2 m per pixel). The long east embankment is already in
 * the elevation data, so the model ends where it meets it.
 *
 * Pure data and math, no three.js and no imports: the terrain bake (Node) uses it too.
 */

export interface DamProfile {
  /** Crest height, meters MSL (750 ft). */
  crest: number;
  /** Width of the flat top, meters, measured from the upstream face. */
  crestWidth: number;
  /** Downstream face: horizontal meters per vertical meter (a concrete gravity dam's lean). */
  downstreamSlope: number;
  /** Bottom of the model, meters MSL (below the riverbed, out of sight). */
  base: number;
  /**
   * The upstream crest edge, north abutment to the east embankment, as lat/lon. Walking along it,
   * the lake is on the left and the gorge below the dam on the right.
   */
  line: readonly (readonly [lat: number, lon: number])[];
}

export const MANSFIELD_DAM: DamProfile = {
  crest: 228.6,
  crestWidth: 10,
  downstreamSlope: 0.75,
  base: 135,
  line: [
    [30.39465, -97.90848], // north abutment, run a little into the hillside
    [30.39186, -97.9066],
    [30.38941, -97.90501],
    [30.38849, -97.90424], // meets the east embankment
  ],
};

export type ToWorld = (lat: number, lon: number) => { x: number; z: number };

/** A triangle: three [x, y, z] corners, counter-clockwise seen from outside. */
export type Triangle = [number, number, number, number, number, number, number, number, number];

export interface DamShape {
  /** Upstream crest edge in world x/z. */
  line: { x: number; z: number }[];
  /** Per line vertex: unit miter direction toward downstream, and its length factor. */
  miter: { x: number; z: number; scale: number }[];
  /** Surfaces you can land on or hit from above: the crest and the downstream face. */
  top: Triangle[];
  /** Vertical upstream face and the end caps. */
  sides: Triangle[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The dam's solid body as triangles in world meters. */
export function damShape(profile: DamProfile, toWorld: ToWorld): DamShape {
  const line = profile.line.map(([lat, lon]) => toWorld(lat, lon));
  const n = line.length;
  // Right-hand (downstream) normal of each segment: for direction (dx, dz), right is (-dz, dx).
  const normals: { x: number; z: number }[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = line[i + 1].x - line[i].x, dz = line[i + 1].z - line[i].z, len = Math.hypot(dx, dz);
    normals.push({ x: -dz / len, z: dx / len });
  }
  const miter = line.map((_, i) => {
    const a = normals[Math.max(0, i - 1)], b = normals[Math.min(n - 2, i)];
    const mx = a.x + b.x, mz = a.z + b.z, len = Math.hypot(mx, mz);
    const x = mx / len, z = mz / len;
    return { x, z, scale: 1 / Math.max(0.5, x * b.x + z * b.z) };
  });
  const { crest, crestWidth, downstreamSlope, base } = profile;
  const toe = crestWidth + (crest - base) * downstreamSlope;
  // Cross-section corners at each vertex: upstream top, crest edge, toe, upstream bottom.
  const at = (i: number, s: number, y: number): [number, number, number] => [
    line[i].x + miter[i].x * s * miter[i].scale, y, line[i].z + miter[i].z * s * miter[i].scale,
  ];
  const corners = line.map((_, i) => ({
    up: at(i, 0, crest), edge: at(i, crestWidth, crest), toe: at(i, toe, base), bottom: at(i, 0, base),
  }));
  const tri = (a: number[], b: number[], c: number[]): Triangle => [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]];
  // Quad a-b-c-d (in order around it), counter-clockwise seen from outside.
  const quad = (out: Triangle[], a: number[], b: number[], c: number[], d: number[]) => out.push(tri(a, b, c), tri(a, c, d));
  const top: Triangle[] = [], sides: Triangle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const p = corners[i], q = corners[i + 1];
    quad(top, p.up, p.edge, q.edge, q.up); // crest
    quad(top, p.edge, p.toe, q.toe, q.edge); // downstream face
    quad(sides, p.bottom, p.up, q.up, q.bottom); // upstream face
  }
  const f = corners[0], l = corners[n - 1];
  quad(sides, f.bottom, f.toe, f.edge, f.up);
  quad(sides, l.up, l.edge, l.toe, l.bottom);

  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const t of [...top, ...sides]) {
    for (let k = 0; k < 9; k += 3) {
      minX = Math.min(minX, t[k]); maxX = Math.max(maxX, t[k]);
      minZ = Math.min(minZ, t[k + 2]); maxZ = Math.max(maxZ, t[k + 2]);
    }
  }
  return { line, miter, top, sides, minX, maxX, minZ, maxZ };
}

/** Height of the dam's top surfaces at x/z, or -Infinity where the dam isn't. */
export function damHeightAt(shape: DamShape, x: number, z: number): number {
  if (x < shape.minX || x > shape.maxX || z < shape.minZ || z > shape.maxZ) return -Infinity;
  let best = -Infinity;
  for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of shape.top) {
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
    const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    best = Math.max(best, l1 * ay + l2 * by + l3 * cy);
  }
  return best;
}

/**
 * Where x/z is relative to the dam line, from its nearest segment: `inside` when not past either
 * end of the line (a bend's outer wedge counts as inside), `offset` in meters toward downstream
 * (negative = lake side), and that segment's unit `normal` toward downstream.
 */
export function damOffset(
  shape: DamShape, x: number, z: number,
): { inside: boolean; offset: number; normal: { x: number; z: number } } {
  const { line } = shape;
  let best = { d: Infinity, offset: 0, inside: false, normal: { x: 0, z: 0 } };
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz;
    const t = ((x - a.x) * dx + (z - a.z) * dz) / len2;
    const tc = Math.max(0, Math.min(1, t));
    const px = a.x + dx * tc, pz = a.z + dz * tc;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) {
      const len = Math.sqrt(len2);
      const normal = { x: -dz / len, z: dx / len };
      const inside = (t >= 0 || i > 0) && (t <= 1 || i < line.length - 2);
      best = { d, offset: (x - a.x) * normal.x + (z - a.z) * normal.z, inside, normal };
    }
  }
  return { inside: best.inside, offset: best.offset, normal: best.normal };
}
