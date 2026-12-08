/**
 * The baked terrain (tools/bake-terrain → public/terrain): two height grids in world meters, the
 * fine `core` flying area and the coarse `ring` of hills around it, each with a water map.
 * No three.js in here, so Node checks can use it too.
 */
import { geoToWorld } from '../core/geo';
import { MANSFIELD_DAM, damHeightAt, damShape, type DamShape } from './damGeometry';

export interface GridMeta {
  minX: number;
  minZ: number;
  cell: number;
  nx: number;
  nz: number;
  zoom: number;
  minHeight: number;
  maxHeight: number;
  height: string;
  water: string;
}

export interface LakeMeta {
  id: number;
  name: string;
  /** Water surface, meters MSL. */
  level: number;
  /** Full-pool level, meters MSL, when the lake has dry bed (bank) marked below it. */
  fullPool?: number;
}

export interface TerrainMeta {
  version: number;
  source: string;
  origin: { lat: number; lon: number };
  heightScale: number;
  heightOffset: number;
  lakes: LakeMeta[];
  grids: { core: GridMeta; ring: GridMeta };
}

/** Water map byte: 0 = land, a lake id = that lake's water, BANK | id = dry bed of that lake. */
export const BANK = 0x80;
export const LAKE_ID = 0x7f;

export class TerrainGrid {
  readonly maxX: number;
  readonly maxZ: number;

  constructor(
    readonly minX: number,
    readonly minZ: number,
    readonly cell: number,
    readonly nx: number,
    readonly nz: number,
    /** Meters MSL per vertex, row-major (z rows of x). Lake bottoms already lowered. */
    readonly heights: Float32Array,
    /** Water map per vertex (see BANK). */
    readonly water: Uint8Array,
  ) {
    this.maxX = minX + (nx - 1) * cell;
    this.maxZ = minZ + (nz - 1) * cell;
  }

  contains(x: number, z: number): boolean {
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ;
  }

  /** Height at vertex (i, j), indices clamped into the grid. */
  vertex(i: number, j: number): number {
    i = i < 0 ? 0 : i >= this.nx ? this.nx - 1 : i;
    j = j < 0 ? 0 : j >= this.nz ? this.nz - 1 : j;
    return this.heights[j * this.nx + i];
  }

  /**
   * Height at x/z (clamped into the grid) on the mesh triangles: each cell is split along the
   * diagonal from its (+x, -z) corner to its (-x, +z) corner, as terrainChunks.ts builds it.
   */
  heightAt(x: number, z: number): number {
    const { nx, nz, heights: h } = this;
    let u = (x - this.minX) / this.cell;
    let v = (z - this.minZ) / this.cell;
    u = u < 0 ? 0 : u > nx - 1 ? nx - 1 : u;
    v = v < 0 ? 0 : v > nz - 1 ? nz - 1 : v;
    const i = Math.min(Math.floor(u), nx - 2);
    const j = Math.min(Math.floor(v), nz - 2);
    const fx = u - i, fz = v - j;
    const k = j * nx + i;
    const a = h[k], b = h[k + 1], c = h[k + nx], d = h[k + nx + 1];
    return fx + fz <= 1
      ? a + (b - a) * fx + (c - a) * fz
      : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
  }

  /**
   * The lake whose water is drawn over the cell holding x/z (the water mesh covers every cell with
   * a corner in a lake), or 0. x/z clamped into the grid.
   */
  lakeOfCell(x: number, z: number): number {
    const { nx, nz, water: w } = this;
    const i = Math.max(0, Math.min(Math.floor((x - this.minX) / this.cell), nx - 2));
    const j = Math.max(0, Math.min(Math.floor((z - this.minZ) / this.cell), nz - 2));
    const k = j * nx + i;
    return lakeId(w[k]) || lakeId(w[k + 1]) || lakeId(w[k + nx]) || lakeId(w[k + nx + 1]);
  }
}

/**
 * Height and water queries over both grids: the core where it has data, the ring around it,
 * clamped to the ring's edge outside, plus Mansfield Dam's body on top. (The World contract's
 * heightAt / waterLevelAt.)
 */
export class Terrain {
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  readonly dam: DamShape;
  private readonly levels: Map<number, number>;

  constructor(
    readonly meta: TerrainMeta,
    readonly core: TerrainGrid,
    readonly ring: TerrainGrid,
  ) {
    this.levels = new Map(meta.lakes.map((l) => [l.id, l.level]));
    this.bounds = { minX: ring.minX, maxX: ring.maxX, minZ: ring.minZ, maxZ: ring.maxZ };
    this.dam = damShape(MANSFIELD_DAM, geoToWorld);
  }

  /** Ground, lake bottom or dam top, meters MSL. */
  heightAt(x: number, z: number): number {
    return Math.max(this.gridAt(x, z).heightAt(x, z), damHeightAt(this.dam, x, z));
  }

  /** "Mansfield Dam" where the dam's body is the surface at x/z, else null. */
  structureAt(x: number, z: number): string | null {
    return damHeightAt(this.dam, x, z) > this.gridAt(x, z).heightAt(x, z) ? 'Mansfield Dam' : null;
  }

  /** The lake's level where its water is drawn over ground lower than it, else null. */
  waterLevelAt(x: number, z: number): number | null {
    const level = this.levels.get(this.gridAt(x, z).lakeOfCell(x, z));
    return level !== undefined && this.heightAt(x, z) < level ? level : null;
  }

  private gridAt(x: number, z: number): TerrainGrid {
    return this.core.contains(x, z) ? this.core : this.ring;
  }
}

/** The lake id if this water-map byte is water (not bank), else 0. */
export function lakeId(byte: number): number {
  return byte & BANK ? 0 : byte;
}

/** Fetch and decode the baked terrain from `baseUrl` (ending in '/'). */
export async function loadTerrain(baseUrl: string): Promise<Terrain> {
  const get = async (name: string) => {
    const res = await fetch(baseUrl + name);
    if (!res.ok) throw new Error(`terrain: ${name}: HTTP ${res.status}`);
    return res;
  };
  const meta = (await (await get('terrain.json')).json()) as TerrainMeta;
  if (meta.version !== 1) throw new Error(`terrain: unsupported version ${meta.version}`);
  const files = await Promise.all(
    [meta.grids.core.height, meta.grids.core.water, meta.grids.ring.height, meta.grids.ring.water].map(async (f) =>
      gunzip(await (await get(f)).arrayBuffer()),
    ),
  );
  return new Terrain(
    meta,
    decodeGrid(meta, meta.grids.core, files[0], files[1]),
    decodeGrid(meta, meta.grids.ring, files[2], files[3]),
  );
}

/** Build a grid from its decompressed files: heights are uint16 steps, delta-coded along rows. */
export function decodeGrid(meta: TerrainMeta, g: GridMeta, heightBytes: ArrayBuffer, waterBytes: ArrayBuffer): TerrainGrid {
  const n = g.nx * g.nz;
  const delta = new Uint16Array(heightBytes);
  const water = new Uint8Array(waterBytes);
  if (delta.length !== n || water.length !== n) throw new Error(`terrain: grid size mismatch (${delta.length}, ${water.length}, ${n})`);
  const heights = new Float32Array(n);
  for (let j = 0; j < g.nz; j++) {
    let q = 0;
    for (let i = 0; i < g.nx; i++) {
      const k = j * g.nx + i;
      q = (q + delta[k]) & 0xffff;
      heights[k] = q * meta.heightScale + meta.heightOffset;
    }
  }
  return new TerrainGrid(g.minX, g.minZ, g.cell, g.nx, g.nz, heights, water);
}

/** Gunzip if the bytes are gzip (a server may already have undone it via Content-Encoding). */
export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(buf);
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buf;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}
