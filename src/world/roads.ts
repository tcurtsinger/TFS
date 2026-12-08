/**
 * The roads the ground paints (roadData.ts, from OpenStreetMap): their straight pieces, with what
 * the shader needs to draw each (width, lanes, markings), on a grid of ROAD_CELL m cells over the
 * detailed area, each listing the pieces that reach into it. The shader (roadShader.ts) reads the
 * same arrays as textures; here they also answer "how far is the nearest road?" on the CPU, so
 * trees keep off the roads.
 *
 * No three.js in here.
 */
import type { World } from '../core/contracts';
import type { Bridges } from './bridgeLayout';
import { RoadClass, RoadFlag, decodeRoads, painted, shoulderOf, type Road } from './roadData';

/** Grid cell, m: small, so most ground pixels find no road in theirs and skip the search. */
export const ROAD_CELL = 16;
/** Pieces listed past a road's edge, m: room for the soft edge and anti-aliasing. */
const REACH = 2;
/** Floats per piece: ax, az, bx, bz, then half width, travel half width, distance along at a, code. */
export const SEG_STRIDE = 8;

/** What the shader draws besides the surface (code bits 4-5). */
export const Markings = {
  None: 0,
  /** Two-way: double yellow centre line (or a centre turn lane), white edge lines, white dashed lane lines. */
  TwoWay: 1,
  /** One-way: white edge lines and white dashed lane lines. */
  OneWay: 2,
  /** Not a road: the ground under a bridge deck, shaded (bridgeLayout.ts). */
  Shade: 3,
} as const;

/** A strip of ground to shade under a bridge deck: its centreline (x, z pairs) and half width, m. */
export interface ShadeStrip {
  points: ArrayLike<number>;
  halfWidth: number;
}

export interface RoadRect {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export class RoadNetwork {
  /** SEG_STRIDE floats per piece, coordinates in world metres. */
  readonly segments: Float32Array;
  readonly count: number;
  /** Per cell (j * nx + i): where its list starts in `list`, and how long it is. */
  readonly cellStart: Uint32Array;
  readonly cellCount: Uint16Array;
  /** Piece indices, cell after cell. */
  readonly list: Uint32Array;
  readonly nx: number;
  readonly nz: number;
  /** The most pieces any cell lists. */
  readonly maxPerCell: number;
  /** The area the grid covers (the detailed area). */
  readonly rect: RoadRect;

  constructor(roads: readonly Road[], rect: RoadRect, shade: readonly ShadeStrip[] = []) {
    this.rect = rect;
    const segs: number[] = [];
    let id = 0;
    const add = (points: ArrayLike<number>, half: number, travel: number, code: number) => {
      let along = 0;
      for (let k = 0; k + 1 < points.length / 2; k++) {
        const ax = points[2 * k], az = points[2 * k + 1], bx = points[2 * k + 2], bz = points[2 * k + 3];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        segs.push(ax, az, bx, bz, half, travel, along, code);
        along += len;
      }
    };
    for (const r of roads) if (painted(r)) add(r.points, r.width / 2, travelWidth(r) / 2, codeOf(r) + 128 * id++);
    for (const strip of shade) add(strip.points, strip.halfWidth, 0, 16 * Markings.Shade + 128 * id++);
    this.segments = Float32Array.from(segs);
    this.count = segs.length / SEG_STRIDE;

    this.nx = Math.ceil((rect.maxX - rect.minX) / ROAD_CELL);
    this.nz = Math.ceil((rect.maxZ - rect.minZ) / ROAD_CELL);
    const cells: number[][] = Array.from({ length: this.nx * this.nz }, () => []);
    const s = this.segments;
    for (let n = 0; n < this.count; n++) {
      const o = n * SEG_STRIDE;
      const ax = s[o], az = s[o + 1], bx = s[o + 2], bz = s[o + 3], reach = s[o + 4] + REACH;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach - rect.minX) / ROAD_CELL));
      const i1 = Math.min(this.nx - 1, Math.floor((Math.max(ax, bx) + reach - rect.minX) / ROAD_CELL));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach - rect.minZ) / ROAD_CELL));
      const j1 = Math.min(this.nz - 1, Math.floor((Math.max(az, bz) + reach - rect.minZ) / ROAD_CELL));
      // Only cells the piece really reaches: its distance from the cell's centre, less the cell's half diagonal.
      const half = (ROAD_CELL * Math.SQRT2) / 2;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const cx = rect.minX + (i + 0.5) * ROAD_CELL, cz = rect.minZ + (j + 0.5) * ROAD_CELL;
          if (segmentDistance(cx, cz, ax, az, bx, bz) <= reach + half) cells[j * this.nx + i].push(n);
        }
      }
    }
    this.cellStart = new Uint32Array(cells.length);
    this.cellCount = new Uint16Array(cells.length);
    const list: number[] = [];
    let most = 0;
    cells.forEach((c, k) => {
      this.cellStart[k] = list.length;
      this.cellCount[k] = c.length;
      most = Math.max(most, c.length);
      for (const n of c) list.push(n);
    });
    this.list = Uint32Array.from(list);
    this.maxPerCell = most;
  }

  /**
   * How far (x, z) is outside the nearest painted road's edge, m (negative on it); Infinity with no
   * road within REACH of the edge. (The shade under bridges isn't a road.)
   */
  clearance(x: number, z: number): number {
    const i = Math.floor((x - this.rect.minX) / ROAD_CELL), j = Math.floor((z - this.rect.minZ) / ROAD_CELL);
    if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) return Infinity;
    const k = j * this.nx + i, start = this.cellStart[k], s = this.segments;
    let best = Infinity;
    for (let m = 0; m < this.cellCount[k]; m++) {
      const o = this.list[start + m] * SEG_STRIDE;
      if (Math.floor(s[o + 7] / 16) % 4 === Markings.Shade) continue;
      const d = segmentDistance(x, z, s[o], s[o + 1], s[o + 2], s[o + 3]) - s[o + 4];
      if (d < best) best = d;
    }
    return best <= REACH ? best : Infinity;
  }
}

/** Trees keep at least this far off a painted road's edge, m. */
export const TREE_ROAD_GAP = 1;

type TreeGround = Pick<World, 'heightAt' | 'waterLevelAt' | 'structureAt'>;

/**
 * The ground as the trees see it: the world, with painted roads (and TREE_ROAD_GAP past their
 * edges) taken as built on, so no tree stands there, and under (or beside) a low bridge deck. Roads
 * the ground doesn't paint keep their trees: their lines may be metres off the photo's road.
 */
export function treesKeepOffRoads(world: TreeGround, roads: RoadNetwork, bridges?: Pick<Bridges, 'lowDeckAt'>): TreeGround {
  return {
    heightAt: (x, z) => world.heightAt(x, z),
    waterLevelAt: (x, z) => world.waterLevelAt(x, z),
    structureAt: (x, z) =>
      world.structureAt?.(x, z) ??
      (roads.clearance(x, z) < TREE_ROAD_GAP ? 'road' : null) ??
      (bridges?.lowDeckAt(x, z, world.heightAt(x, z)) ? 'bridge' : null),
  };
}

/** Load public/roads (from tools/bake-roads). */
export async function loadRoads(baseUrl: string): Promise<Road[]> {
  const res = await fetch(`${baseUrl}roads.bin`);
  if (!res.ok) throw new Error(`roads: HTTP ${res.status}`);
  return decodeRoads(new Uint8Array(await res.arrayBuffer()));
}

/** A road's markings for the shader (`roadMarkings`): its code (lanes, markings) and travel half width, m. */
export function markingsOf(r: Road): { code: number; travelHalf: number } {
  return { code: codeOf(r), travelHalf: travelWidth(r) / 2 };
}

/** Width of the travel lanes, m: the paved width less the class's shoulders (at least 2.5 m a lane). */
function travelWidth(r: Road): number {
  return Math.min(r.width, Math.max(r.lanes * 2.5, r.width - 2 * shoulderOf(r.cls)));
}

/** lanes (bits 0-3), markings (bits 4-5), unpaved (bit 6). */
function codeOf(r: Road): number {
  const marked = !(r.flags & RoadFlag.Unpaved) && r.cls !== RoadClass.Street && r.cls !== RoadClass.Service;
  const markings = !marked ? Markings.None : r.flags & RoadFlag.Oneway ? Markings.OneWay : Markings.TwoWay;
  return Math.min(15, r.lanes) + 16 * markings + (r.flags & RoadFlag.Unpaved ? 64 : 0);
}

/** Distance from (x, z) to the segment (ax, az)-(bx, bz). */
function segmentDistance(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
  const ux = bx - ax, uz = bz - az, len2 = ux * ux + uz * uz;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / len2)) : 0;
  return Math.hypot(x - (ax + ux * t), z - (az + uz * t));
}
