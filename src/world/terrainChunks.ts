/**
 * Terrain meshes for one grid, in square chunks that each pick a level of detail (LOD) from their
 * distance to the camera. LOD n uses every 2^n-th vertex. Every chunk edge has a skirt hanging
 * down, which hides the cracks between neighbours at different LODs and between the grids.
 * Cells are split on the diagonal TerrainGrid.heightAt uses, so at LOD 0 physics and picture agree.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, Vector3, type Material, type PerspectiveCamera,
} from 'three';
import { BANK, LAKE_ID, lakeId, type LakeMeta, type TerrainGrid } from './terrainData';
import { paint } from './paint';

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ChunkOptions {
  /** Cells per chunk side at LOD 0 (a power of two). */
  chunkCells: number;
  /** A chunk uses LOD n while its distance to the camera is under lodDistances[n]; past the last, the next LOD. */
  lodDistances: number[];
  /** Cells inside this rectangle are not drawn (a finer grid covers it). Must align to the coarsest cells. */
  hole?: Rect;
}

interface Chunk {
  i0: number;
  j0: number;
  box: { min: Vector3; max: Vector3 };
  mesh: Mesh | null;
  lod: number;
}

const color = new Color();

export class TerrainChunks {
  readonly group = new Group();
  private readonly chunks: Chunk[] = [];
  private readonly maxLod: number;
  private readonly lakes: Map<number, LakeMeta>;
  private started = false;

  constructor(
    private readonly grid: TerrainGrid,
    lakes: LakeMeta[],
    private readonly material: Material,
    private readonly opts: ChunkOptions,
  ) {
    this.lakes = new Map(lakes.map((l) => [l.id, l]));
    this.maxLod = opts.lodDistances.length;
    if (opts.chunkCells >> this.maxLod < 1) throw new Error('chunkCells too small for the LOD count');
    const { nx, nz, cell } = grid;
    const n = opts.chunkCells;
    for (let j0 = 0; j0 < nz - 1; j0 += n) {
      for (let i0 = 0; i0 < nx - 1; i0 += n) {
        const rect = {
          minX: grid.minX + i0 * cell, maxX: grid.minX + Math.min(i0 + n, nx - 1) * cell,
          minZ: grid.minZ + j0 * cell, maxZ: grid.minZ + Math.min(j0 + n, nz - 1) * cell,
        };
        const hole = opts.hole;
        if (hole && rect.minX >= hole.minX && rect.maxX <= hole.maxX && rect.minZ >= hole.minZ && rect.maxZ <= hole.maxZ) continue;
        let minY = Infinity, maxY = -Infinity;
        for (let j = j0; j <= Math.min(j0 + n, nz - 1); j++) {
          for (let i = i0; i <= Math.min(i0 + n, nx - 1); i++) {
            const h = grid.heights[j * nx + i];
            if (h < minY) minY = h;
            if (h > maxY) maxY = h;
          }
        }
        this.chunks.push({
          i0, j0, mesh: null, lod: -1,
          box: { min: new Vector3(rect.minX, minY, rect.minZ), max: new Vector3(rect.maxX, maxY, rect.maxZ) },
        });
      }
    }
  }

  /**
   * Bring chunks to the LOD the camera wants, nearest first, rebuilding at most `budget` meshes
   * per call. The first call builds them all, so the first frame shows the whole world.
   */
  update(camera: PerspectiveCamera, budget = 6): void {
    if (!this.started) {
      budget = Infinity;
      this.started = true;
    }
    const p = camera.position;
    const pending: { chunk: Chunk; dist: number; lod: number }[] = [];
    for (const chunk of this.chunks) {
      const dist = distanceToBox(p, chunk.box);
      let lod = this.lodFor(dist);
      // Hysteresis: only coarsen once clearly past the threshold, so chunks don't flicker.
      if (chunk.lod >= 0 && lod > chunk.lod && dist < this.opts.lodDistances[chunk.lod] * 1.15) lod = chunk.lod;
      if (lod !== chunk.lod) pending.push({ chunk, dist, lod });
    }
    pending.sort((a, b) => a.dist - b.dist);
    for (let k = 0; k < pending.length && k < budget; k++) this.setLod(pending[k].chunk, pending[k].lod);
  }

  /** Number of triangles currently drawn (for checks). */
  get triangles(): number {
    let n = 0;
    for (const c of this.chunks) if (c.mesh) n += (c.mesh.geometry.index?.count ?? 0) / 3;
    return n;
  }

  dispose(): void {
    for (const c of this.chunks) c.mesh?.geometry.dispose();
  }

  private lodFor(dist: number): number {
    const d = this.opts.lodDistances;
    for (let n = 0; n < d.length; n++) if (dist < d[n]) return n;
    return d.length;
  }

  private setLod(chunk: Chunk, lod: number): void {
    const geometry = this.build(chunk, lod);
    if (chunk.mesh) {
      chunk.mesh.geometry.dispose();
      chunk.mesh.geometry = geometry;
    } else {
      chunk.mesh = new Mesh(geometry, this.material);
      chunk.mesh.position.set(chunk.box.min.x, 0, chunk.box.min.z);
      chunk.mesh.matrixAutoUpdate = false;
      chunk.mesh.updateMatrix();
      this.group.add(chunk.mesh);
    }
    chunk.lod = lod;
  }

  private build(chunk: Chunk, lod: number): BufferGeometry {
    const g = this.grid;
    const { nx, nz, cell } = g;
    const step = 1 << lod;
    const cellsX = Math.min(this.opts.chunkCells, nx - 1 - chunk.i0) / step;
    const cellsZ = Math.min(this.opts.chunkCells, nz - 1 - chunk.j0) / step;
    const vx = cellsX + 1;
    const size = step * cell;
    const ox = chunk.box.min.x, oz = chunk.box.min.z;
    const hole = this.opts.hole;
    const drawn = (ci: number, cj: number) => {
      if (ci < 0 || cj < 0 || ci >= cellsX || cj >= cellsZ) return false;
      if (!hole) return true;
      const x0 = ox + ci * size, z0 = oz + cj * size;
      return !(x0 >= hole.minX && x0 + size <= hole.maxX && z0 >= hole.minZ && z0 + size <= hole.maxZ);
    };

    const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
    const normal = new Vector3();
    // Grid vertices of this chunk at this LOD.
    for (let cj = 0; cj <= cellsZ; cj++) {
      for (let ci = 0; ci <= cellsX; ci++) {
        const i = chunk.i0 + ci * step, j = chunk.j0 + cj * step;
        const h = g.heights[j * nx + i];
        pos.push(ci * size, h, cj * size);
        this.normalAt(i, j, step, normal);
        nor.push(normal.x, normal.y, normal.z);
        this.colorAt(i, j, h);
        col.push(color.r, color.g, color.b);
      }
    }
    // Skirts: a lowered copy of an edge vertex, made on demand.
    const depth = 10 + 2 * size;
    const skirtOf = new Map<number, number>();
    const skirt = (v: number) => {
      let s = skirtOf.get(v);
      if (s === undefined) {
        s = pos.length / 3;
        pos.push(pos[v * 3], pos[v * 3 + 1] - depth, pos[v * 3 + 2]);
        nor.push(nor[v * 3], nor[v * 3 + 1], nor[v * 3 + 2]);
        col.push(col[v * 3], col[v * 3 + 1], col[v * 3 + 2]);
        skirtOf.set(v, s);
      }
      return s;
    };
    // ta -> tb runs so that (ta, tb, skirt(ta)) faces away from the cell.
    const wall = (ta: number, tb: number) => {
      const ba = skirt(ta), bb = skirt(tb);
      idx.push(ta, tb, ba, tb, bb, ba);
    };
    for (let cj = 0; cj < cellsZ; cj++) {
      for (let ci = 0; ci < cellsX; ci++) {
        if (!drawn(ci, cj)) continue;
        const a = cj * vx + ci, b = a + 1, c = a + vx, d = c + 1;
        idx.push(a, c, b, b, c, d);
        if (!drawn(ci, cj - 1)) wall(a, b); // north (-z)
        if (!drawn(ci + 1, cj)) wall(b, d); // east (+x)
        if (!drawn(ci, cj + 1)) wall(d, c); // south (+z)
        if (!drawn(ci - 1, cj)) wall(c, a); // west (-x)
      }
    }

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
    geometry.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(col), 3));
    geometry.setIndex(pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(idx), 1) : new BufferAttribute(new Uint16Array(idx), 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }

  /** Ground normal at vertex (i, j) from height differences `step` vertices apart. */
  private normalAt(i: number, j: number, step: number, out: Vector3): Vector3 {
    const g = this.grid;
    const dx = (g.vertex(i + step, j) - g.vertex(i - step, j)) / (2 * step * g.cell);
    const dz = (g.vertex(i, j + step) - g.vertex(i, j - step)) / (2 * step * g.cell);
    return out.set(-dx, 1, -dz).normalize();
  }

  /** Paint vertex (i, j) into `color`; slope always from the finest grid so every LOD matches. */
  private colorAt(i: number, j: number, h: number): void {
    const g = this.grid;
    const w = g.water[j * g.nx + i];
    const lake = this.lakes.get(lakeId(w));
    const bankLake = w & BANK ? this.lakes.get(w & LAKE_ID) : undefined;
    const ny = this.normalAt(i, j, 1, tmpNormal).y;
    paint(
      {
        x: g.minX + i * g.cell, z: g.minZ + j * g.cell, h, ny,
        waterLevel: lake ? lake.level : null,
        bank: bankLake?.fullPool !== undefined ? { level: bankLake.level, fullPool: bankLake.fullPool } : null,
      },
      color,
    );
  }
}

const tmpNormal = new Vector3();

function distanceToBox(p: Vector3, box: { min: Vector3; max: Vector3 }): number {
  const dx = Math.max(box.min.x - p.x, 0, p.x - box.max.x);
  const dy = Math.max(box.min.y - p.y, 0, p.y - box.max.y);
  const dz = Math.max(box.min.z - p.z, 0, p.z - box.max.z);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
