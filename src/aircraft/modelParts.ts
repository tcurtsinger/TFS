/**
 * Geometry helpers for the procedural aircraft (aircraft/ultralightModel.ts): a bin that merges many
 * coloured pieces into one mesh's geometry (one draw call per material), tubes placed between two
 * points, lofted grids and polygon caps.
 */
import { BufferAttribute, BufferGeometry, Color, CylinderGeometry, Matrix4, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const KEEP = new Set(['position', 'normal', 'uv']);

/**
 * Where the pieces added with each tag ended up in a merged geometry: [first vertex, count] pairs.
 * Kept as the geometry's `userData.tags`, so `paint` can recolour them (aircraft colour schemes).
 */
export type PieceTags = Record<string, [number, number][]>;

/** Pieces for one mesh: each placed by a matrix and given one vertex colour, merged at the end. */
export class PartBin {
  private readonly pieces: BufferGeometry[] = [];
  private readonly tagged: (string | undefined)[] = [];

  /** `tag`: name the piece, so `paint` can recolour it later. */
  add(geometry: BufferGeometry, color: number, matrix?: Matrix4, tag?: string): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!KEEP.has(name)) g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const n = g.getAttribute('position').count;
    if (!g.getAttribute('uv')) g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2));
    if (matrix) g.applyMatrix4(matrix);
    const c = new Color(color);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[3 * i] = c.r;
      col[3 * i + 1] = c.g;
      col[3 * i + 2] = c.b;
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.clearGroups();
    this.pieces.push(g);
    this.tagged.push(tag);
    return this;
  }

  get empty(): boolean {
    return this.pieces.length === 0;
  }

  merge(): BufferGeometry {
    const tags: PieceTags = {};
    let first = 0;
    this.pieces.forEach((p, i) => {
      const n = p.getAttribute('position').count;
      const tag = this.tagged[i];
      if (tag) (tags[tag] ??= []).push([first, n]);
      first += n;
    });
    const g = mergeGeometries(this.pieces, false);
    if (!g) throw new Error('aircraft model: pieces could not be merged');
    for (const p of this.pieces) p.dispose();
    this.pieces.length = 0;
    this.tagged.length = 0;
    g.userData = Object.keys(tags).length ? { tags } : {};
    g.computeBoundingSphere();
    return g;
  }
}

const _color = new Color();

/** Recolour a merged geometry: the pieces added with `tag`, or all of it. */
export function paint(g: BufferGeometry, color: number, tag?: string): void {
  const col = g.getAttribute('color') as BufferAttribute;
  const ranges = tag ? ((g.userData.tags as PieceTags | undefined)?.[tag] ?? []) : [[0, col.count]];
  _color.set(color);
  for (const [first, count] of ranges) {
    for (let i = first; i < first + count; i++) col.setXYZ(i, _color.r, _color.g, _color.b);
  }
  col.needsUpdate = true;
}

const _y = new Vector3();
const _z = new Vector3();
const _x = new Vector3();
const AFT = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);

/**
 * The matrix that takes a unit-height piece built along +y (centred on the origin) onto the line from
 * a to b, with its local +z turned as near as it can to `facing` (body aft by default: a streamlined
 * strut's long axis lies along the airflow).
 */
export function alongMatrix(a: Vector3, b: Vector3, facing: Vector3 = AFT): Matrix4 {
  _y.subVectors(b, a).normalize();
  _z.copy(facing).addScaledVector(_y, -facing.dot(_y));
  if (_z.lengthSq() < 1e-6) _z.copy(UP).addScaledVector(_y, -UP.dot(_y));
  _z.normalize();
  _x.crossVectors(_y, _z);
  const m = new Matrix4().makeBasis(_x, _y, _z);
  m.setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return m;
}

/** A round tube from a to b; `streamline` > 1 stretches it fore and aft into a faired strut. */
export function tube(bin: PartBin, a: Vector3, b: Vector3, radius: number, color: number, streamline = 1, sides = 8): void {
  const g = new CylinderGeometry(radius, radius, a.distanceTo(b), sides, 1);
  if (streamline !== 1) g.scale(1, 1, streamline);
  bin.add(g, color, alongMatrix(a, b));
}

/**
 * A surface over a grid: `at(i, j)` gives vertex (i, j) as [x, y, z, u, v], for i in 0..rows−1 and
 * j in 0..cols−1. Normals are smooth across the grid. `flip` reverses the winding.
 */
export function grid(
  rows: number, cols: number,
  at: (i: number, j: number) => readonly [number, number, number, number, number],
  flip = false,
): BufferGeometry {
  const pos = new Float32Array(rows * cols * 3);
  const uv = new Float32Array(rows * cols * 2);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const [x, y, z, u, v] = at(i, j);
      const k = i * cols + j;
      pos.set([x, y, z], 3 * k);
      uv.set([u, v], 2 * k);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j, b = (i + 1) * cols + j, c = (i + 1) * cols + j + 1, d = i * cols + j + 1;
      if (flip) index.push(a, d, b, b, d, c);
      else index.push(a, b, d, b, c, d);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** A flat cap over a (roughly convex) outline: a fan from its centre. uv is the same for all. */
export function cap(points: readonly Vector3[], u = 0, v = 0, flip = false): BufferGeometry {
  const c = new Vector3();
  for (const p of points) c.add(p);
  c.divideScalar(points.length);
  const pos: number[] = [];
  for (let k = 0; k < points.length; k++) {
    const p = points[k], q = points[(k + 1) % points.length];
    if (flip) pos.push(c.x, c.y, c.z, q.x, q.y, q.z, p.x, p.y, p.z);
    else pos.push(c.x, c.y, c.z, p.x, p.y, p.z, q.x, q.y, q.z);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = u;
    uv[i + 1] = v;
  }
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

/** Translation-only placement. */
export function at(x: number, y: number, z: number): Matrix4 {
  return new Matrix4().makeTranslation(x, y, z);
}
