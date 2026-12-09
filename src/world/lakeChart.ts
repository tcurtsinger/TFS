/**
 * A chart of the lakes for the boats (world/boats.ts): which spots a boat can run over (on a lake,
 * the bed at least DRAFT under the surface, no dock, private ones included), how far each is from the nearest spot it
 * can't, and the level of its lake. Built from the world when the game loads, on a CELL grid over
 * the detailed area, so it follows whatever the water is: a higher lake moves the shores with it.
 * Pure (no three.js), so it can be tested.
 */
import type { World } from '../core/contracts';

/** A boat needs at least this much water under it, m. */
export const DRAFT = 0.6;
/** The chart asks this much more at the points it samples, for the bed between them, m. */
const SAMPLE_MARGIN = 0.5;

export type Surface = Pick<World, 'heightAt' | 'waterLevelAt'>;

export interface ChartRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export class LakeChart {
  readonly minX: number;
  readonly minZ: number;
  readonly cell: number;
  readonly nx: number;
  readonly nz: number;
  /** Per cell: metres to the nearest cell a boat can't run over (0 on those). */
  readonly clear: Float32Array;
  /** Per cell: the lake's level (NaN off the lakes). */
  readonly level: Float32Array;

  /**
   * `blocked`: things on the water a boat must not run into (private docks, as circles); the cells
   * they reach into aren't open water.
   */
  constructor(surface: Surface, rect: ChartRect, cell = 25, blocked: readonly { x: number; z: number; radius: number }[] = []) {
    this.minX = rect.minX;
    this.minZ = rect.minZ;
    this.cell = cell;
    this.nx = Math.floor((rect.maxX - rect.minX) / cell);
    this.nz = Math.floor((rect.maxZ - rect.minZ) / cell);
    const n = this.nx * this.nz;
    this.clear = new Float32Array(n);
    this.level = new Float32Array(n).fill(Number.NaN);
    // A cell is open water only if its centre and all four corners are: the shore can cut a cell.
    const cx = this.nx + 1;
    const corner = new Float32Array(cx * (this.nz + 1));
    const deep = (x: number, z: number) => {
      const level = surface.waterLevelAt(x, z);
      return level !== null && surface.heightAt(x, z) < level - DRAFT - SAMPLE_MARGIN ? level : Number.NaN;
    };
    for (let j = 0; j <= this.nz; j++) {
      for (let i = 0; i <= this.nx; i++) corner[j * cx + i] = deep(this.minX + i * cell, this.minZ + j * cell);
    }
    for (let j = 0; j < this.nz; j++) {
      const z = this.minZ + (j + 0.5) * cell;
      for (let i = 0; i < this.nx; i++) {
        const x = this.minX + (i + 0.5) * cell;
        const level = surface.waterLevelAt(x, z);
        if (level === null) continue;
        this.level[j * this.nx + i] = level;
        const k = j * cx + i;
        const open = Math.abs(deep(x, z) - level) < 0.5 && Math.abs(corner[k] - level) < 0.5 && Math.abs(corner[k + 1] - level) < 0.5
          && Math.abs(corner[k + cx] - level) < 0.5 && Math.abs(corner[k + cx + 1] - level) < 0.5;
        if (open) this.clear[j * this.nx + i] = Infinity;
      }
    }
    for (const b of blocked) {
      const i0 = Math.max(0, Math.floor((b.x - b.radius - this.minX) / cell)), i1 = Math.min(this.nx - 1, Math.floor((b.x + b.radius - this.minX) / cell));
      const j0 = Math.max(0, Math.floor((b.z - b.radius - this.minZ) / cell)), j1 = Math.min(this.nz - 1, Math.floor((b.z + b.radius - this.minZ) / cell));
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          // The circle reaches into the cell.
          const x0 = this.minX + i * cell, z0 = this.minZ + j * cell;
          const dx = Math.max(x0 - b.x, 0, b.x - x0 - cell), dz = Math.max(z0 - b.z, 0, b.z - z0 - cell);
          if (dx * dx + dz * dz <= b.radius * b.radius) this.clear[j * this.nx + i] = 0;
        }
      }
    }
    // Edge of the chart: nothing to run onto.
    for (let i = 0; i < this.nx; i++) this.clear[i] = this.clear[(this.nz - 1) * this.nx + i] = 0;
    for (let j = 0; j < this.nz; j++) this.clear[j * this.nx] = this.clear[j * this.nx + this.nx - 1] = 0;
    chamfer(this.clear, this.nx, this.nz, cell);
  }

  private index(x: number, z: number): number {
    const i = Math.floor((x - this.minX) / this.cell), j = Math.floor((z - this.minZ) / this.cell);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  /** Metres of open water around (x, z): 0 where a boat can't be. */
  clearAt(x: number, z: number): number {
    const k = this.index(x, z);
    return k < 0 ? 0 : this.clear[k];
  }

  /** The lake's level at (x, z), or null off the lakes. */
  levelAt(x: number, z: number): number | null {
    const k = this.index(x, z);
    return k < 0 || Number.isNaN(this.level[k]) ? null : this.level[k];
  }

  /** Can a boat run straight from (x0, z0) to (x1, z1) keeping `margin` m of open water round it? */
  lineClear(x0: number, z0: number, x1: number, z1: number, margin: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0);
    const steps = Math.max(1, Math.ceil(d / (this.cell * 0.5)));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      if (this.clearAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t) < margin) return false;
    }
    return true;
  }

  /** Centres of the cells whose open water `ok` accepts, as [x0, z0, x1, z1, ...]. */
  cells(ok: (clear: number, x: number, z: number) => boolean): Float32Array {
    const out: number[] = [];
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        const c = this.clear[j * this.nx + i];
        if (c <= 0) continue;
        const x = this.minX + (i + 0.5) * this.cell, z = this.minZ + (j + 0.5) * this.cell;
        if (ok(c, x, z)) out.push(x, z);
      }
    }
    return Float32Array.from(out);
  }
}

/** Two-pass chamfer distance (3-4 weights, in metres) from the zero cells, in place. */
function chamfer(d: Float32Array, nx: number, nz: number, cell: number): void {
  const a = cell, b = cell * Math.SQRT2;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      let v = d[k];
      if (v === 0) continue;
      if (i > 0) v = Math.min(v, d[k - 1] + a);
      if (j > 0) {
        v = Math.min(v, d[k - nx] + a);
        if (i > 0) v = Math.min(v, d[k - nx - 1] + b);
        if (i < nx - 1) v = Math.min(v, d[k - nx + 1] + b);
      }
      d[k] = v;
    }
  }
  for (let j = nz - 1; j >= 0; j--) {
    for (let i = nx - 1; i >= 0; i--) {
      const k = j * nx + i;
      let v = d[k];
      if (v === 0) continue;
      if (i < nx - 1) v = Math.min(v, d[k + 1] + a);
      if (j < nz - 1) {
        v = Math.min(v, d[k + nx] + a);
        if (i < nx - 1) v = Math.min(v, d[k + nx + 1] + b);
        if (i > 0) v = Math.min(v, d[k + nx - 1] + b);
      }
      d[k] = v;
    }
  }
}
