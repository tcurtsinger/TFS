/**
 * Trees you can hit: where each drawn tree's crown and trunk are, for `World.obstacleAt` (the
 * aircraft checks its wingtips, nose, tail and floats against it). Shapes follow the crown shader
 * in trees.ts (`crownMaterial`), at the crowns' mean size and a little inside it, since the drawn
 * crowns are lumpy:
 *
 * - Live oak: broad, centred at 0.56 of its height, with a flat underside at about 0.3 of it, held
 *   up on a trunk (0.045 of its width across, to half its height).
 * - Ashe juniper (cedar): centred at half its height, tapering to the top, skirted near the ground,
 *   on a thin trunk (0.03 across, to 0.3 of its height).
 * - Far (and ring) crowns are octahedra, so a double cone of the same reach, and no trunk.
 *
 * No three.js in here.
 */
import { LIVE_OAK, TREE_STRIDE, type TreeSet } from './trees';

/** Lookup cells, m. */
export const STRIKE_CELL = 16;
/** A crown is solid this far in from its drawn mean size (its lumps reach out and in). */
const SHRINK = 0.85;
/** Floats per tree kept: x, base y, z, width, height, kind. */
const KEEP = 6;

/** The crowns' mean half-reach (unit tree) and where they sit, from the shader. */
const OAK_R = 0.485, OAK_CENTRE = 0.56, OAK_UNDER = 0.55, OAK_OVER = 0.9;
const CEDAR_R = 0.49, CEDAR_CENTRE = 0.5;
const OAK_TRUNK = { radius: 0.045, top: 0.5 }, CEDAR_TRUNK = { radius: 0.03, top: 0.3 };

/**
 * Is (dx, u, dz) inside a tree: dx, dz from its trunk in units of its width, u up from its base in
 * units of its height. `far`: an octahedron crown with no trunk.
 */
export function insideTree(dx: number, u: number, dz: number, oak: boolean, far: boolean): boolean {
  if (u < 0 || u > 1) return false;
  const d = Math.hypot(dx, dz);
  const trunk = oak ? OAK_TRUNK : CEDAR_TRUNK;
  if (!far && u <= trunk.top && d <= trunk.radius) return true;
  let reach: number, s: number;
  if (oak) {
    s = (u - OAK_CENTRE) / (OAK_R * (u < OAK_CENTRE ? OAK_UNDER : OAK_OVER));
    reach = OAK_R;
  } else {
    s = (u - CEDAR_CENTRE) / CEDAR_R;
    // The shader's taper: narrower toward the top, and a little in at the skirt.
    const t = 0.5 + 0.5 * s;
    reach = CEDAR_R * mix(1, 0.42, smoothstep(0.45, 1, t)) * mix(0.78, 1, smoothstep(0, 0.3, t));
  }
  if (s <= -1 || s >= 1) return false;
  return d <= reach * SHRINK * (far ? 1 - Math.abs(s) : Math.sqrt(1 - s * s));
}

/** One tile's or block's trees, with a STRIKE_CELL grid listing each tree in every cell its crown reaches. */
export class TreeGrid {
  readonly minX: number;
  readonly minZ: number;
  readonly maxX: number;
  readonly maxZ: number;
  private readonly nx: number;
  private readonly nz: number;
  private readonly trees: Float32Array;
  private readonly start: Uint32Array;
  private readonly list: Uint32Array;

  /** `far`: octahedron crowns, no trunks (the far layer's). */
  constructor(set: TreeSet, private readonly far: boolean) {
    const n = set.count;
    this.trees = new Float32Array(n * KEEP);
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < n; k++) {
      const e = set.data.subarray(k * TREE_STRIDE, (k + 1) * TREE_STRIDE);
      this.trees.set([e[0], e[1], e[2], e[3], e[4], e[9]], k * KEEP);
      const r = e[3] / 2;
      minX = Math.min(minX, e[0] - r);
      maxX = Math.max(maxX, e[0] + r);
      minZ = Math.min(minZ, e[2] - r);
      maxZ = Math.max(maxZ, e[2] + r);
    }
    if (!n) minX = minZ = maxX = maxZ = 0;
    this.minX = minX;
    this.minZ = minZ;
    this.maxX = maxX;
    this.maxZ = maxZ;
    this.nx = Math.max(1, Math.ceil((maxX - minX) / STRIKE_CELL));
    this.nz = Math.max(1, Math.ceil((maxZ - minZ) / STRIKE_CELL));
    // Count, then fill (each tree in every cell its crown's square reaches).
    const counts = new Uint32Array(this.nx * this.nz + 1);
    const span = (k: number, f: (cell: number) => void) => {
      const x = this.trees[k * KEEP], z = this.trees[k * KEEP + 2], r = this.trees[k * KEEP + 3] / 2;
      const i0 = this.cellX(x - r), i1 = this.cellX(x + r), j0 = this.cellZ(z - r), j1 = this.cellZ(z + r);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(j * this.nx + i);
    };
    for (let k = 0; k < n; k++) span(k, (c) => counts[c + 1]++);
    for (let c = 0; c < this.nx * this.nz; c++) counts[c + 1] += counts[c];
    this.start = counts;
    this.list = new Uint32Array(counts[this.nx * this.nz]);
    const fill = counts.slice(0, this.nx * this.nz);
    for (let k = 0; k < n; k++) span(k, (c) => (this.list[fill[c]++] = k));
  }

  /** Is (x, y, z) inside one of the first `drawn` trees (the ones on screen: a set is in rank order)? */
  hit(x: number, y: number, z: number, drawn: number): boolean {
    if (x < this.minX || x > this.maxX || z < this.minZ || z > this.maxZ) return false;
    const c = this.cellZ(z) * this.nx + this.cellX(x);
    const t = this.trees;
    for (let m = this.start[c]; m < this.start[c + 1]; m++) {
      const k = this.list[m];
      if (k >= drawn) continue;
      const o = k * KEEP, w = t[o + 3];
      if (insideTree((x - t[o]) / w, (y - t[o + 1]) / t[o + 4], (z - t[o + 2]) / w, t[o + 5] === LIVE_OAK, this.far)) return true;
    }
    return false;
  }

  private cellX(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.minX) / STRIKE_CELL)));
  }

  private cellZ(z: number): number {
    return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.minZ) / STRIKE_CELL)));
  }
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
