/**
 * Mansfield Dam's main section as a model: the concrete body (whose top surfaces are also part of
 * world.heightAt, see damGeometry.ts), the road across the crest and its parapet walls.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshLambertMaterial, type Material,
} from 'three';
import type { DamProfile, DamShape, Triangle } from './damGeometry';

const CONCRETE = 0xbcb5a5;
const ASPHALT = 0x4a4a48;
/**
 * Light the lake and the gorge bounce onto the concrete, as a share of its color: with the scene's
 * sky light alone, faces turned from the sun are near black (about 1/7 of a sunlit face).
 */
const BOUNCE = 0.15;
/** Road across the crest: offset from the upstream face to each edge, meters. */
const ROAD = { from: 1.6, to: 8.4, lift: 0.06 };
/** Parapet walls on both edges of the crest. */
const PARAPET = { width: 0.45, height: 1.1 };
/**
 * Spillway gate piers standing out of the downstream face along the middle of the dam: where
 * (fraction of the line's length), spacing, width, how far they stand out and how far down they run.
 */
const PIERS = { from: 0.22, to: 0.72, spacing: 15, width: 2.2, standOut: 1.8, reach: 0.5 };

export function buildDam(shape: DamShape, profile: DamProfile): Group {
  const group = new Group();
  group.name = 'Mansfield Dam';
  const concrete = new MeshLambertMaterial({ color: new Color(CONCRETE), emissive: new Color(CONCRETE).multiplyScalar(BOUNCE) });
  const asphalt = new MeshLambertMaterial({ color: new Color(ASPHALT), polygonOffset: true, polygonOffsetFactor: -2 });

  group.add(mesh([...shape.top, ...shape.sides], concrete, 'dam body'));

  const strip = (from: number, to: number, y: number) => ribbon(shape, from, to, y);
  group.add(mesh(strip(ROAD.from, ROAD.to, profile.crest + ROAD.lift), asphalt, 'dam road'));
  const wallTop = profile.crest + PARAPET.height;
  group.add(
    mesh(
      [
        ...wall(shape, 0, PARAPET.width, profile.crest, wallTop),
        ...wall(shape, profile.crestWidth - PARAPET.width, profile.crestWidth, profile.crest, wallTop),
      ],
      concrete,
      'dam parapets',
    ),
  );
  group.add(mesh(piers(shape, profile), concrete, 'dam spillway piers'));
  return group;
}

/** Gate piers: narrow ribs down the downstream face, rising a little above the crest. */
function piers(shape: DamShape, profile: DamProfile): Triangle[] {
  const { line } = shape;
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + Math.hypot(line[i].x - line[i - 1].x, line[i].z - line[i - 1].z));
  const total = lengths[lengths.length - 1];
  const { crest, crestWidth: W, downstreamSlope: k, base } = profile;
  const face = (o: number) => crest - (o - W) / k;
  const o0 = W, o1 = W + PIERS.reach * (crest - base) * k;
  const out: Triangle[] = [];
  for (let s = PIERS.from * total; s <= PIERS.to * total; s += PIERS.spacing) {
    let i = 0;
    while (i < line.length - 2 && lengths[i + 1] < s) i++;
    const a = line[i], b = line[i + 1], len = lengths[i + 1] - lengths[i];
    const t = (s - lengths[i]) / len;
    const dx = (b.x - a.x) / len, dz = (b.z - a.z) / len; // along the dam
    const nx = -dz, nz = dx; // downstream
    const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
    const pt = (o: number, side: number, y: number) => [px + nx * o + dx * side * PIERS.width / 2, y, pz + nz * o + dz * side * PIERS.width / 2];
    const lift = PIERS.standOut;
    // Corners: top surface at the crest end (u) and the lower end (l), left (-1) and right (+1).
    const uL = pt(o0, -1, crest + lift), uR = pt(o0, 1, crest + lift);
    const lL = pt(o1, -1, face(o1) + lift * 0.4), lR = pt(o1, 1, face(o1) + lift * 0.4);
    const uLb = pt(o0, -1, crest - 0.5), uRb = pt(o0, 1, crest - 0.5);
    const lLb = pt(o1, -1, face(o1) - 0.5), lRb = pt(o1, 1, face(o1) - 0.5);
    const outward = (x: number, y: number, z: number) => [x, y, z];
    quadFacing(out, uL, uR, lR, lL, outward(nx, 1 / k, nz)); // top
    quadFacing(out, uL, lL, lLb, uLb, outward(-dx, 0, -dz)); // left side
    quadFacing(out, uR, uRb, lRb, lR, outward(dx, 0, dz)); // right side
    quadFacing(out, lL, lR, lRb, lLb, outward(nx, -k, nz)); // lower end
    quadFacing(out, uL, uLb, uRb, uR, outward(-nx, 0, -nz)); // crest end
  }
  return out;
}

/** Add quad a-b-c-d as two triangles, wound so they face `outward`. */
function quadFacing(out: Triangle[], a: number[], b: number[], c: number[], d: number[], outward: number[]): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (nx * outward[0] + ny * outward[1] + nz * outward[2] >= 0) out.push(tri(a, b, c), tri(a, c, d));
  else out.push(tri(a, c, b), tri(a, d, c));
}

/** Point at `offset` meters downstream of line vertex i (mitered), height y. */
function at(shape: DamShape, i: number, offset: number, y: number): number[] {
  const p = shape.line[i], m = shape.miter[i];
  return [p.x + m.x * offset * m.scale, y, p.z + m.z * offset * m.scale];
}

function tri(a: number[], b: number[], c: number[]): Triangle {
  return [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]];
}

/** A flat band along the dam between two offsets, facing up. */
function ribbon(shape: DamShape, from: number, to: number, y: number): Triangle[] {
  const out: Triangle[] = [];
  for (let i = 0; i < shape.line.length - 1; i++) {
    const a = at(shape, i, from, y), b = at(shape, i, to, y), c = at(shape, i + 1, to, y), d = at(shape, i + 1, from, y);
    out.push(tri(a, b, c), tri(a, c, d));
  }
  return out;
}

/** A low wall along the dam between two offsets: its top and both sides, plus end caps. */
function wall(shape: DamShape, from: number, to: number, bottom: number, top: number): Triangle[] {
  const out: Triangle[] = [...ribbon(shape, from, to, top)];
  const n = shape.line.length;
  for (let i = 0; i < n - 1; i++) {
    // Upstream side faces the lake (-offset); downstream side faces the gorge.
    const ub = at(shape, i, from, bottom), ut = at(shape, i, from, top);
    const vb = at(shape, i + 1, from, bottom), vt = at(shape, i + 1, from, top);
    out.push(tri(ub, ut, vt), tri(ub, vt, vb));
    const db = at(shape, i, to, bottom), dt = at(shape, i, to, top);
    const eb = at(shape, i + 1, to, bottom), et = at(shape, i + 1, to, top);
    out.push(tri(db, eb, et), tri(db, et, dt));
  }
  for (const [i, sign] of [[0, 1], [n - 1, -1]]) {
    const a = at(shape, i, from, bottom), b = at(shape, i, to, bottom), c = at(shape, i, to, top), d = at(shape, i, from, top);
    if (sign > 0) out.push(tri(a, b, c), tri(a, c, d));
    else out.push(tri(a, c, b), tri(a, d, c));
  }
  return out;
}

function mesh(triangles: Triangle[], material: Material, name: string): Mesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(triangles.flat()), 3));
  geometry.computeVertexNormals(); // non-indexed: flat faces
  geometry.computeBoundingSphere();
  const m = new Mesh(geometry, material);
  m.name = name;
  return m;
}
