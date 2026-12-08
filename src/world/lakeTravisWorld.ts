/**
 * The real Lake Travis world: baked elevation (core ~20 x 18 km at 16 m around Mansfield Dam and
 * Pace Bend, ring of hills at 64 m out to ~53 x 49 km), painted ground, Lake Travis and Lake Austin
 * at their own levels, sky, sun and haze.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshLambertMaterial, type PerspectiveCamera,
  type Scene, type WebGLRenderer,
} from 'three';
import type { World } from '../core/contracts';
import { loadTerrain, type LakeMeta, type TerrainGrid, type TerrainMeta } from './terrainData';
import { TerrainChunks, type Rect } from './terrainChunks';
import { Water } from './water';
import { Sky } from './sky';
import { terrainMaterial } from './terrainMaterial';

/** How far past the ring the flat apron reaches (it fills the view out to the haze). */
const APRON_REACH = 60_000;

export class LakeTravisWorld implements World {
  readonly bounds: Rect;
  /** The fine-detail flying area inside `bounds`. */
  readonly detailBounds: Rect;
  readonly lakes: readonly LakeMeta[];
  readonly root = new Group();
  private readonly levels: Map<number, number>;
  private readonly sky: Sky;
  private readonly water: Water;
  private readonly coreChunks: TerrainChunks;
  private readonly ringChunks: TerrainChunks;

  /** Load the baked terrain and add the world to the scene. */
  static async load(scene: Scene, renderer: WebGLRenderer, baseUrl = `${import.meta.env.BASE_URL}terrain/`): Promise<LakeTravisWorld> {
    const { meta, core, ring } = await loadTerrain(baseUrl);
    return new LakeTravisWorld(scene, renderer, meta, core, ring);
  }

  private constructor(
    scene: Scene,
    renderer: WebGLRenderer,
    meta: TerrainMeta,
    private readonly core: TerrainGrid,
    private readonly ring: TerrainGrid,
  ) {
    this.root.name = 'world';
    this.lakes = meta.lakes;
    this.levels = new Map(meta.lakes.map((l) => [l.id, l.level]));
    this.bounds = { minX: ring.minX, maxX: ring.maxX, minZ: ring.minZ, maxZ: ring.maxZ };
    this.detailBounds = { minX: core.minX, maxX: core.maxX, minZ: core.minZ, maxZ: core.maxZ };

    this.sky = new Sky(scene, renderer);

    const ground = terrainMaterial();
    // 1 km chunks at 16, 32, 64, 128, 256 m.
    this.coreChunks = new TerrainChunks(core, meta.lakes, ground, {
      chunkCells: 64, lodDistances: [1_500, 3_500, 7_000, 14_000],
    });
    // 4 km chunks at 64, 128, 256 m, with a hole where the core is.
    this.ringChunks = new TerrainChunks(ring, meta.lakes, ground, {
      chunkCells: 64, lodDistances: [5_000, 12_000], hole: this.detailBounds,
    });
    this.coreChunks.group.name = 'terrain (detail)';
    this.ringChunks.group.name = 'terrain (surroundings)';

    this.water = new Water([{ grid: core }, { grid: ring, hole: this.detailBounds }], meta.lakes, this.sky.envMap);
    this.root.add(this.coreChunks.group, this.ringChunks.group, ...this.water.meshes, apron(ring));
    scene.add(this.root);
  }

  heightAt(x: number, z: number): number {
    return this.gridAt(x, z).heightAt(x, z);
  }

  waterLevelAt(x: number, z: number): number | null {
    const grid = this.gridAt(x, z);
    const level = this.levels.get(grid.lakeOfCell(x, z));
    return level !== undefined && grid.heightAt(x, z) < level ? level : null;
  }

  isWater(x: number, z: number): boolean {
    return this.waterLevelAt(x, z) !== null;
  }

  update(dt: number, camera: PerspectiveCamera): void {
    this.sky.update(camera.position);
    this.water.update(dt);
    this.coreChunks.update(camera);
    this.ringChunks.update(camera);
  }

  /** Terrain triangles drawn now (before frustum culling). */
  get triangles(): number {
    return this.coreChunks.triangles + this.ringChunks.triangles;
  }

  private gridAt(x: number, z: number): TerrainGrid {
    return this.core.contains(x, z) ? this.core : this.ring;
  }
}

/** A flat skirt of land from the ring's edge out to the haze, so the world never ends in sky. */
function apron(ring: TerrainGrid): Mesh {
  // At the ring edge's typical height: it is 14+ km from the flying area, deep in the haze.
  const edge: number[] = [];
  for (let i = 0; i < ring.nx; i++) edge.push(ring.vertex(i, 0), ring.vertex(i, ring.nz - 1));
  for (let j = 0; j < ring.nz; j++) edge.push(ring.vertex(0, j), ring.vertex(ring.nx - 1, j));
  edge.sort((p, q) => p - q);
  const y = edge[edge.length >> 1] - 10;
  const a = { minX: ring.minX, maxX: ring.maxX, minZ: ring.minZ, maxZ: ring.maxZ };
  const b = { minX: a.minX - APRON_REACH, maxX: a.maxX + APRON_REACH, minZ: a.minZ - APRON_REACH, maxZ: a.maxZ + APRON_REACH };
  // Four strips around the ring: north, south, west, east.
  const rects = [
    [b.minX, b.minZ, b.maxX, a.minZ], [b.minX, a.maxZ, b.maxX, b.maxZ],
    [b.minX, a.minZ, a.minX, a.maxZ], [a.maxX, a.minZ, b.maxX, a.maxZ],
  ];
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, z0, x1, z1] of rects) {
    const v = pos.length / 3;
    pos.push(x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1);
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(idx);
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ color: new Color(0x5d6340) }));
  mesh.name = 'apron';
  return mesh;
}
