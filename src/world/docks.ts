/**
 * Marina docks on Lake Travis (layouts in marinaDocks.ts): floating walkways, covered and open slips
 * with boats in about two of three, gangways up to the shore, and a windsock on the shore at each
 * marina that swings and fills with the wind. Each marina is one merged mesh (one draw call); the
 * five windsocks are one more.
 *
 * The decks are solid: `deckAt` gives their top for the world's `heightAt`, so a float or wingtip
 * strike says what it hit, and the landing picker sees them as obstacles.
 */
import {
  BufferAttribute, BufferGeometry, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh, Matrix4,
  Mesh, MeshLambertMaterial, Quaternion, Vector3,
} from 'three';
import type { Weather, World } from '../core/contracts';
import { landmark } from '../core/landmarks';
import type { MarinaDocks } from './marinaDocks';

/** Deck top above the lake, m, and its depth (the floats under it). */
export const DECK_TOP = 0.45;
const DECK_DEPTH = 0.55;
/** A slipped row: walkway down the middle, a finger between slips, slips this far apart, m. */
const WALKWAY = 2.4;
const FINGER = 0.9;
const SLIP = 4.8;
/** Covered rows: roof eaves and ridge above the lake, overhang past the slips, m. */
const EAVE = 4.3;
const RIDGE = 5.5;
const OVERHANG = 0.5;
/** Slips with a boat in them. */
const OCCUPIED = 0.65;
/** Gangways: deck this far over the ground, built in pieces this long, m. */
const RAMP_CLEAR = 0.35;
const RAMP_STEP = 3;
/** Windsock: pole height, sock length, mouth and tail radius, m; full out at this wind, m/s (~15 kn). */
const POLE = 6.5;
const SOCK = 3.6;
const SOCK_MOUTH = 0.45;
const SOCK_TAIL = 0.2;
const SOCK_FULL = 7.7;

const COLORS = {
  deck: 0xb3a994,
  finger: 0xa39a86,
  post: 0x55534e,
  pole: 0x6b6d70,
  hulls: [0xf2f1ec, 0xf2f1ec, 0xf2f1ec, 0xe9e6dc, 0x23395a, 0x8c2f27],
  tops: [0xf4f4f0, 0xdedcd4, 0x2f5d8a, 0xb9a27c, 0x3b4a3c],
  mast: 0xc9cbcc,
  roof: 0xdcdedb,
  sockA: 0xf26a1b,
  sockB: 0xf4f1ea,
};

type Ground = Pick<World, 'heightAt'>;

/** A row's footprint for `deckAt`: centre, unit direction, half length and half width. */
interface Footprint {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  half: number;
  halfWidth: number;
  /** Gangways: deck top every RAMP_STEP along from `from`; others are flat at the lake + DECK_TOP. */
  tops?: number[];
}

interface Marina {
  name: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  rows: Footprint[];
}

export class Docks {
  readonly group = new Group();
  private readonly marinas: Marina[] = [];
  private readonly socks: InstancedMesh;
  private readonly sockAt: { x: number; y: number; z: number; yaw: number; droop: number }[] = [];
  private time = 0;

  constructor(layouts: readonly MarinaDocks[], private readonly level: number, ground: Ground) {
    this.group.name = 'marinas';
    const material = new MeshLambertMaterial({ vertexColors: true });
    for (const docks of layouts) {
      const marina = footprints(docks, level, ground);
      this.marinas.push(marina);
      const mesh = new Mesh(buildMarina(docks, marina, level, ground), material);
      mesh.name = `${marina.name} docks`;
      mesh.position.set((marina.minX + marina.maxX) / 2, 0, (marina.minZ + marina.maxZ) / 2);
      mesh.geometry.translate(-mesh.position.x, 0, -mesh.position.z);
      this.group.add(mesh);
      const [x, z] = docks.windsock;
      this.sockAt.push({ x, y: ground.heightAt(x, z) + POLE - 0.2, z, yaw: 0, droop: 1.3 });
    }
    this.socks = new InstancedMesh(sockGeometry(), new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), layouts.length);
    this.socks.name = 'windsocks';
    this.socks.frustumCulled = false;
    this.group.add(this.socks);
    this.update(0, null);
  }

  /** Deck top (meters MSL) where a dock is at x/z, or -Infinity. */
  deckAt(x: number, z: number): number {
    for (const m of this.marinas) {
      if (x < m.minX || x > m.maxX || z < m.minZ || z > m.maxZ) continue;
      let top = -Infinity;
      for (const r of m.rows) {
        const dx = x - r.cx, dz = z - r.cz;
        const along = dx * r.ux + dz * r.uz;
        if (Math.abs(along) > r.half || Math.abs(dz * r.ux - dx * r.uz) > r.halfWidth) continue;
        top = Math.max(top, r.tops ? rampTop(r.tops, along + r.half) : this.level + DECK_TOP);
      }
      if (top > -Infinity) return top;
    }
    return -Infinity;
  }

  /** "the Lakeway Marina docks" where a dock is at x/z, else null. */
  nameAt(x: number, z: number): string | null {
    for (const m of this.marinas) {
      if (x < m.minX || x > m.maxX || z < m.minZ || z > m.maxZ) continue;
      if (this.deckAt(x, z) > -Infinity) return `the ${m.name} docks`;
    }
    return null;
  }

  /** Swing the windsocks with the wind at their tops (no weather: hang them still). Call once per frame. */
  update(dt: number, weather: Pick<Weather, 'windAt'> | null): void {
    this.time += dt;
    const k = 1 - Math.exp(-dt / 0.6);
    this.sockAt.forEach((s, i) => {
      if (weather) {
        weather.windAt(s.x, s.y, s.z, _wind);
        const speed = Math.hypot(_wind.x, _wind.z);
        // Downwind; a sock barely moving keeps its heading.
        if (speed > 0.3) s.yaw += wrapAngle(Math.atan2(-_wind.z, _wind.x) - s.yaw) * k;
        s.droop += ((Math.PI / 2 - 0.12) * (1 - Math.min(1, speed / SOCK_FULL)) - s.droop) * k;
      }
      const flutter = 0.05 * Math.sin(this.time * 6.3 + i * 1.7) * (1 - s.droop / Math.PI);
      _q.setFromAxisAngle(_y, s.yaw + flutter).multiply(_q2.setFromAxisAngle(_z, -s.droop));
      this.socks.setMatrixAt(i, _m.compose(_p.set(s.x, s.y, s.z), _q, _one));
    });
    this.socks.instanceMatrix.needsUpdate = true;
  }
}

const _wind = new Vector3();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _m = new Matrix4();
const _p = new Vector3();
const _one = new Vector3(1, 1, 1);
const _y = new Vector3(0, 1, 0);
const _z = new Vector3(0, 0, 1);

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function rampTop(tops: number[], along: number): number {
  const f = Math.max(0, Math.min(tops.length - 1, along / RAMP_STEP));
  const i = Math.min(tops.length - 2, Math.floor(f));
  return tops[i] + (tops[i + 1] - tops[i]) * (f - i);
}

/** The deck footprints of a marina's rows, and its bounding box. */
function footprints(docks: MarinaDocks, level: number, ground: Ground): Marina {
  const m: Marina = { name: landmark(docks.id).name, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, rows: [] };
  for (const row of docks.rows) {
    const [x0, z0] = row.from, [x1, z1] = row.to;
    const length = Math.hypot(x1 - x0, z1 - z0);
    const ux = (x1 - x0) / length, uz = (z1 - z0) / length;
    const f: Footprint = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, ux, uz, half: length / 2, halfWidth: row.width / 2 };
    if (row.kind === 'ramp') {
      const n = Math.max(1, Math.ceil(length / RAMP_STEP));
      f.tops = [];
      for (let i = 0; i <= n; i++) {
        const a = Math.min(length, i * RAMP_STEP);
        f.tops.push(Math.max(level + DECK_TOP, ground.heightAt(x0 + ux * a, z0 + uz * a) + RAMP_CLEAR));
      }
    }
    m.rows.push(f);
    for (const sx of [-1, 1]) for (const sw of [-1, 1]) {
      const x = f.cx + sx * ux * f.half - sw * uz * f.halfWidth, z = f.cz + sx * uz * f.half + sw * ux * f.halfWidth;
      m.minX = Math.min(m.minX, x); m.maxX = Math.max(m.maxX, x);
      m.minZ = Math.min(m.minZ, z); m.maxZ = Math.max(m.maxZ, z);
    }
  }
  return m;
}

/** Deterministic 0..1 from integers. */
function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 374761393) ^ Math.imul(b + 0x7f4a7c15, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Collects boxes (any three half-extent axes) into one non-indexed geometry with face normals and colors. */
class Boxes {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly col: number[] = [];
  private readonly color = new Color();

  /** A box centred on c, with half-extent vectors a, b, c2 (need not be axis-aligned). */
  box(c: Vector3, a: Vector3, b: Vector3, d: Vector3, hex: number): void {
    this.color.setHex(hex);
    for (const [n, s, t] of [[a, b, d], [b, d, a], [d, a, b]] as const) {
      for (const sign of [1, -1]) {
        const ox = c.x + n.x * sign, oy = c.y + n.y * sign, oz = c.z + n.z * sign;
        const p = [
          [ox - s.x - t.x, oy - s.y - t.y, oz - s.z - t.z],
          [ox + s.x - t.x, oy + s.y - t.y, oz + s.z - t.z],
          [ox + s.x + t.x, oy + s.y + t.y, oz + s.z + t.z],
          [ox - s.x + t.x, oy - s.y + t.y, oz - s.z + t.z],
        ];
        const len = Math.hypot(n.x, n.y, n.z) * sign;
        const nx = n.x / len, ny = n.y / len, nz = n.z / len;
        // Wind each triangle to face along the normal.
        const ex = p[1][0] - p[0][0], ey = p[1][1] - p[0][1], ez = p[1][2] - p[0][2];
        const fx = p[2][0] - p[0][0], fy = p[2][1] - p[0][1], fz = p[2][2] - p[0][2];
        const facing = (ey * fz - ez * fy) * nx + (ez * fx - ex * fz) * ny + (ex * fy - ey * fx) * nz;
        const order = facing >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
        for (const k of order) {
          this.pos.push(p[k][0], p[k][1], p[k][2]);
          this.nor.push(nx, ny, nz);
          this.col.push(this.color.r, this.color.g, this.color.b);
        }
      }
    }
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.computeBoundingSphere();
    return g;
  }
}

const _c = new Vector3();
const _a = new Vector3();
const _b = new Vector3();
const _d = new Vector3();
const UP = new Vector3(0, 1, 0);

/** One marina's docks, boats, roofs, gangways and windsock pole, in world coordinates. */
function buildMarina(docks: MarinaDocks, marina: Marina, level: number, ground: Ground): BufferGeometry {
  const out = new Boxes();
  const deckY = level + DECK_TOP - DECK_DEPTH / 2;
  docks.rows.forEach((row, n) => {
    const f = marina.rows[n];
    const u = new Vector3(f.ux, 0, f.uz); // along the row
    const v = new Vector3(-f.uz, 0, f.ux); // across it
    const at = (along: number, across: number, y: number) =>
      _c.set(f.cx + u.x * along + v.x * across, y, f.cz + u.z * along + v.z * across);

    if (row.kind === 'ramp') {
      const tops = f.tops!;
      for (let i = 0; i < tops.length - 1; i++) {
        const a0 = i * RAMP_STEP, a1 = Math.min(2 * f.half, (i + 1) * RAMP_STEP);
        if (a1 <= a0) continue;
        const rise = tops[i + 1] - tops[i];
        at((a0 + a1) / 2 - f.half, 0, (tops[i] + tops[i + 1]) / 2 - 0.15);
        _a.copy(u).multiplyScalar((a1 - a0) / 2 + 0.05).setY(rise / 2);
        _b.copy(UP).multiplyScalar(0.15);
        _d.copy(v).multiplyScalar(row.width / 2);
        out.box(_c, _a, _b, _d, COLORS.deck);
      }
      return;
    }

    // Walkway the whole length (a plain walk is all walkway).
    const walk = row.kind === 'walk' ? row.width : WALKWAY;
    out.box(at(0, 0, deckY), _a.copy(u).multiplyScalar(f.half), _b.copy(UP).multiplyScalar(DECK_DEPTH / 2), _d.copy(v).multiplyScalar(walk / 2), COLORS.deck);
    if (row.kind === 'walk') return;

    // Slips each side: fingers between them, boats in most, posts and a roof over covered rows.
    const depth = Math.max(2, row.width / 2 - WALKWAY / 2 - 0.2);
    const slips = Math.max(1, Math.floor((2 * f.half) / SLIP));
    const start = -((slips * SLIP) / 2);
    for (const side of [-1, 1]) {
      const mid = side * (WALKWAY / 2 + depth / 2);
      for (let k = 0; k <= slips; k++) {
        const a = start + k * SLIP;
        out.box(at(a, mid, deckY + 0.05), _a.copy(u).multiplyScalar(FINGER / 2), _b.copy(UP).multiplyScalar(DECK_DEPTH / 2 - 0.05), _d.copy(v).multiplyScalar(depth / 2), COLORS.finger);
        if (row.kind === 'covered' && k % 2 === 0) {
          const postY = (level + DECK_TOP + level + EAVE) / 2;
          out.box(at(a, side * (WALKWAY / 2 + depth), postY), _a.copy(u).multiplyScalar(0.12), _b.copy(UP).multiplyScalar((EAVE - DECK_TOP) / 2), _d.copy(v).multiplyScalar(0.12), COLORS.post);
        }
        if (k === slips) continue;
        const h = hash(n * 1000 + k, side + docks.id.length * 7);
        if (h > OCCUPIED) continue;
        const outward = v.clone().multiplyScalar(side);
        const r = hash(k, n * 31 + side);
        // Sailboats are longer than these slips and stand out past the fingers.
        const length = docks.boats === 'sail' ? 7 + 2.5 * r : Math.min(11, Math.max(4.5, depth * (0.75 + 0.25 * r)));
        const centre = at(a + SLIP / 2, side * (WALKWAY / 2 + 0.4 + length / 2), 0).clone();
        boat(out, centre, u, outward.negate(), length, level, docks.boats, r);
      }
    }
    if (row.kind !== 'covered') return;
    // Gable roof: two sloping sheets meeting over the walkway.
    const span = row.width / 2 + OVERHANG;
    for (const side of [-1, 1]) {
      at(0, (side * span) / 2, level + (EAVE + RIDGE) / 2);
      _a.copy(u).multiplyScalar(f.half + OVERHANG);
      _d.copy(v).multiplyScalar((side * span) / 2).setY((EAVE - RIDGE) / 2);
      _b.crossVectors(_d, _a).normalize().multiplyScalar(0.08);
      if (_b.y < 0) _b.negate();
      out.box(_c, _a, _b, _d, docks.roof ?? COLORS.roof);
    }
  });

  // Windsock pole (the sock itself is drawn by the windsock mesh).
  const [x, z] = docks.windsock;
  const base = ground.heightAt(x, z);
  out.box(_c.set(x, base + POLE / 2, z), _a.set(0.08, 0, 0), _b.set(0, POLE / 2, 0), _d.set(0, 0, 0.08), COLORS.pole);
  out.box(_c.set(x, base + 0.3, z), _a.set(0.35, 0, 0), _b.set(0, 0.3, 0), _d.set(0, 0, 0.35), COLORS.post);
  return out.geometry();
}

/**
 * A boat `length` long, centred at `c` on the water, its bow pointing along `bow` (toward the walkway);
 * `u` is across it. Motorboats get a console or a canvas top; sailboats a cabin, mast and boom.
 */
function boat(out: Boxes, c: Vector3, u: Vector3, bow: Vector3, length: number, level: number, kind: 'power' | 'sail', r: number): void {
  const beam = Math.min(3.4, Math.max(2, length * 0.34));
  const hull = COLORS.hulls[Math.floor(r * 97) % COLORS.hulls.length];
  const body = length - beam / 2;
  const y = level + 0.3;
  // Hull, then a pointed bow: a square turned 45 degrees at the front end.
  const centre = c.clone().addScaledVector(bow, -beam / 4).setY(y);
  out.box(centre, _a.copy(bow).multiplyScalar(body / 2), _b.copy(UP).multiplyScalar(0.55), _d.copy(u).multiplyScalar(beam / 2), hull);
  const tip = c.clone().addScaledVector(bow, body / 2 - beam / 4).setY(y);
  _a.copy(bow).add(u).multiplyScalar(beam / 4);
  _d.copy(bow).sub(u).multiplyScalar(beam / 4);
  out.box(tip, _a, _b.copy(UP).multiplyScalar(0.55), _d, hull);
  // Topsides.
  const top = COLORS.tops[Math.floor(r * 53) % COLORS.tops.length];
  if (kind === 'sail') {
    out.box(c.clone().addScaledVector(bow, -length * 0.05).setY(y + 0.8), _a.copy(bow).multiplyScalar(length * 0.18), _b.copy(UP).multiplyScalar(0.3), _d.copy(u).multiplyScalar(beam * 0.32), 0xf4f4f0);
    const mastAt = c.clone().addScaledVector(bow, length * 0.12);
    const mast = length * 1.35;
    out.box(mastAt.clone().setY(y + 0.5 + mast / 2), _a.set(0.08, 0, 0), _b.set(0, mast / 2, 0), _d.set(0, 0, 0.08), COLORS.mast);
    out.box(mastAt.clone().addScaledVector(bow, -length * 0.2).setY(y + 1.9), _a.copy(bow).multiplyScalar(length * 0.2), _b.set(0, 0.07, 0), _d.copy(u).multiplyScalar(0.07), COLORS.mast);
  } else if (r < 0.5) {
    // Open boat with a console.
    out.box(c.clone().setY(y + 0.85), _a.copy(bow).multiplyScalar(0.45), _b.copy(UP).multiplyScalar(0.35), _d.copy(u).multiplyScalar(beam * 0.25), 0xe8e8e4);
  } else {
    // Canvas top over the cockpit.
    out.box(c.clone().addScaledVector(bow, -length * 0.15).setY(y + 0.85), _a.copy(bow).multiplyScalar(length * 0.25), _b.copy(UP).multiplyScalar(0.35), _d.copy(u).multiplyScalar(beam * 0.42), top);
  }
}

/** The sock: an open cone in five stripes, its mouth at the origin, streaming along +x. */
function sockGeometry(): BufferGeometry {
  // Cylinder top (y +) is the tail: lay it along -x, then turn it round to +x, mouth at the origin.
  const g = new CylinderGeometry(SOCK_TAIL, SOCK_MOUTH, SOCK, 10, 5, true).toNonIndexed();
  g.rotateZ(Math.PI / 2);
  g.rotateY(Math.PI);
  g.translate(SOCK / 2, 0, 0);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const a = new Color(COLORS.sockA), b = new Color(COLORS.sockB);
  // One color per triangle, from its middle, so the stripes have sharp edges.
  for (let t = 0; t < pos.count; t += 3) {
    const x = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
    const c = Math.floor((x / SOCK) * 5) % 2 === 0 ? a : b;
    for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (t + k) * 3);
  }
  g.setAttribute('color', new BufferAttribute(colors, 3));
  return g;
}
