/**
 * Houses and buildings from OpenStreetMap footprints (baked by tools/bake-buildings; buildingData.ts).
 *
 * Each building stands on the terrain at its lowest corner, with walls up to the eaves and a hipped
 * roof (flat on big ones and where tagged). Most footprints here carry a measured total height.
 * Roofs are colored by the aerial photo right under them, through the same lookup as the ground
 * (photoShader.ts), so every roof keeps its real look and sharpens with the photos; walls take a
 * palette of the local stone, stucco and brick, with rows of windows a storey apart.
 *
 * One merged mesh per 1 km photo tile, built near the camera a few milliseconds a frame; past
 * the range − FADE buildings sink into the ground, so tiles come and go unseen. They are solid through
 * a 32 m grid of footprints (heightAt, nameAt), which the world adds to its own.
 */
import {
  BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, ShapeUtils, Vector2, type Vector3,
} from 'three';
import { decodeTile, Kind, Roof, type BuildingIndex, type Footprint } from './buildingData';
import { centroid, edgeDistance, inside, maxInset, offsetRing, selfIntersects, signedArea } from './footprint';
import { GROUND_PHOTO_GLSL, photoLightGlsl, photoUniforms } from './photoShader';
import type { GroundPhotos } from './photos';
import { GRAPHICS } from '../core/graphics';

/**
 * Buildings are drawn within the graphics level's range of the camera (flat, core/graphics.ts),
 * sinking away over the last FADE m.
 */
const FADE = 700;
/** Mesh building per frame, ms. */
const BUILD_MS = 3;
/** Collision grid cell, m. */
const CELL = 32;
/** Roof pitch (rise over run): about 5 in 12, the usual here. */
const PITCH = 0.42;
/** A hip roof's slopes run at most this far in from the walls before the top goes flat, m. */
const MAX_INSET = 7;
/** Walls start this far under the lowest corner, so slopes don't show a gap. */
const SINK = 0.5;
/** Eaves stand at least this high over the highest corner, m. */
const MIN_EAVES = 2.4;
/** Footprints bigger than this get flat roofs (shops, schools, big barns), m². */
const FLAT_AREA = 1_200;
/**
 * Lake Travis's full pool, 681 ft (m): footprints below it beside the lake are docks on the dry bed
 * while our water is lower. Absolute, so it still holds when the water rises to full pool.
 */
const TRAVIS_FULL_POOL = 207.6;

/** Walls: limestone, cream and white stucco, tan and red-brown brick, grey stone (sRGB). */
const WALLS = [0xd8c9ab, 0xe4ddcf, 0xcdb48c, 0xb9b3a6, 0xa97a5c, 0xd2c3a2, 0xc9c4b8, 0x9f9584];
/** Roofs when the ground is painted (no photo): asphalt shingle greys and browns, and metal. */
const ROOFS = [0x5b5753, 0x6a5d50, 0x4c4c50, 0x7d858b, 0x6e6258];

export interface BuildingData {
  index: BuildingIndex;
  bytes: Uint8Array;
}

/** Fetch the baked buildings (null if they aren't there). */
export async function loadBuildingData(baseUrl: string): Promise<BuildingData> {
  const res = await fetch(`${baseUrl}buildings.json`);
  if (!res.ok) throw new Error(`buildings: buildings.json: HTTP ${res.status}`);
  const index = (await res.json()) as BuildingIndex;
  if (index.version !== 1) throw new Error(`buildings: unsupported version ${index.version}`);
  const bin = await fetch(baseUrl + index.file);
  if (!bin.ok) throw new Error(`buildings: ${index.file}: HTTP ${bin.status}`);
  return { index, bytes: new Uint8Array(await bin.arrayBuffer()) };
}

/** A building ready to draw and hit. */
export interface Building {
  ring: Float32Array;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  /** Bottom of the walls, eaves and the hip's inset (0: flat roof), m. */
  base: number;
  eaves: number;
  inset: number;
  /** The hip's top ring (inset), or null for a flat roof. */
  top: Float32Array | null;
  house: boolean;
  /** Seeds its colors. */
  seed: number;
}

/** What the buildings need from the ground. */
export interface Ground {
  heightAt(x: number, z: number): number;
  waterLevelAt(x: number, z: number): number | null;
}

/**
 * Stand a footprint on the ground: find its ground, height and roof. Null for ones that aren't
 * on land: in the lake (boathouses), or on Lake Travis's dry bed below full pool (docks left high
 * and dry at our 644 ft; the marinas' own docks are docks.ts).
 */
export function standBuilding(f: Footprint, ground: Ground, travisLevel: number, seed: number): Building | null {
  const r = f.ring;
  const n = r.length / 2;
  let gmin = Infinity, gmax = -Infinity, minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  const c = centroid(r);
  for (let k = 0; k <= n; k++) {
    const x = k < n ? r[2 * k] : c.x, z = k < n ? r[2 * k + 1] : c.z;
    if (ground.waterLevelAt(x, z) !== null) return null;
    const g = ground.heightAt(x, z);
    gmin = Math.min(gmin, g);
    gmax = Math.max(gmax, g);
    if (k < n) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    }
  }
  if (gmin < TRAVIS_FULL_POOL && nearLevel(ground, c.x, c.z, travisLevel)) return null;

  const area = signedArea(r);
  const house = f.kind === Kind.House || (f.kind === Kind.Unknown && area < 450);
  const h = hash(seed, 1);
  // Total height: measured, or a storey or two for houses, more for big buildings.
  const height = f.height > 0 ? f.height
    : f.kind === Kind.Small ? 3
    : house ? (area > 180 && h < 0.45 ? 8.5 : 6.2)
    : area < 1_500 ? 7.5 : 9.5;
  let inset = 0;
  let top: Float32Array | null = null;
  const flat = f.roof === Roof.Flat || f.kind === Kind.Small || area > FLAT_AREA || (f.kind === Kind.Other && area > 400);
  if (!flat) {
    let d = Math.min(0.96 * maxInset(r), MAX_INSET);
    for (let tries = 0; tries < 3 && d >= 1; tries++, d *= 0.6) {
      const ring = offsetRing(r, d);
      if (signedArea(ring) > 0 && !selfIntersects(ring)) {
        inset = d;
        top = Float32Array.from(ring);
        break;
      }
    }
  }
  const rise = inset * PITCH;
  // Heights are to the top of the roof from the lowest ground.
  const eaves = Math.max(gmin + height - rise, gmax + MIN_EAVES);
  return { ring: r, minX, minZ, maxX, maxZ, base: gmin - SINK, eaves, inset, top, house, seed };
}

/** The height of a building's roof at (x, z), or −Infinity outside it. */
export function roofHeightAt(b: Building, x: number, z: number): number {
  if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ || !inside(b.ring, x, z)) return -Infinity;
  return b.eaves + Math.min(edgeDistance(b.ring, x, z), b.inset) * PITCH;
}

/** Is water at `level` within ~40 m of (x, z)? */
function nearLevel(ground: Ground, x: number, z: number, level: number): boolean {
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    for (const d of [15, 40]) {
      const w = ground.waterLevelAt(x + Math.cos(a) * d, z + Math.sin(a) * d);
      if (w !== null && Math.abs(w - level) < 0.5) return true;
    }
  }
  return false;
}

/** Vertex buffers for one tile, grown as buildings are added. */
class TileBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  /** Per vertex: the building's wall bottom and eaves, and the distance along its walls. */
  span: number[] = [];
  wallU: number[] = [];
  idx: number[] = [];

  add(b: Building): void {
    const r = b.ring, n = r.length / 2;
    const wall = WALLS[Math.floor(hash(b.seed, 2) * WALLS.length)];
    const roof = ROOFS[Math.floor(hash(b.seed, 3) * ROOFS.length)];
    // Walls: one quad per edge, facing out ((dz, −dx) is outward).
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = r[2 * i], az = r[2 * i + 1], bx = r[2 * j], bz = r[2 * j + 1];
      const l = Math.hypot(bx - ax, bz - az) || 1;
      const nx = (bz - az) / l, nz = -(bx - ax) / l;
      this.quad(
        [ax, b.base, az, bx, b.base, bz, bx, b.eaves, bz, ax, b.eaves, az],
        [nx, 0, nz], wall, 0, b, [u, u + l, u + l, u],
      );
      u += l;
    }
    const top = b.top;
    if (top) {
      // Hip slopes from each wall top up to the inset ring.
      const ridge = b.eaves + b.inset * PITCH;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const p = [r[2 * i], b.eaves, r[2 * i + 1], r[2 * j], b.eaves, r[2 * j + 1], top[2 * j], ridge, top[2 * j + 1], top[2 * i], ridge, top[2 * i + 1]];
        this.quad(p, faceNormal(p), roof, 1, b);
      }
      this.cap(top, ridge, roof, b);
    } else {
      this.cap(r, b.eaves, roof, b);
    }
  }

  /** a, b at the bottom, b', a' at the top, all seen from outside: two triangles. */
  private quad(p: number[], normal: number[], color: number, roof: number, b: Building, u = [0, 0, 0, 0]): void {
    const v = this.pos.length / 3;
    for (let k = 0; k < 4; k++) this.vertex(p[3 * k], p[3 * k + 1], p[3 * k + 2], normal, color, roof, b, u[k]);
    this.idx.push(v, v + 2, v + 1, v, v + 3, v + 2);
  }

  /** A flat polygon at height y, facing up. */
  private cap(ring: ArrayLike<number>, y: number, color: number, b: Building): void {
    const n = ring.length / 2;
    const contour: Vector2[] = [];
    for (let k = 0; k < n; k++) contour.push(new Vector2(ring[2 * k], ring[2 * k + 1]));
    const tris = ShapeUtils.triangulateShape(contour, []);
    const v = this.pos.length / 3;
    for (let k = 0; k < n; k++) this.vertex(ring[2 * k], y, ring[2 * k + 1], [0, 1, 0], color, 1, b, 0);
    for (const [a, b, c] of tris) {
      // Facing up needs the opposite turn to the ring's in x/z.
      const s = (contour[b].x - contour[a].x) * (contour[c].y - contour[a].y) - (contour[b].y - contour[a].y) * (contour[c].x - contour[a].x);
      if (s > 0) this.idx.push(v + a, v + c, v + b);
      else this.idx.push(v + a, v + b, v + c);
    }
  }

  private vertex(x: number, y: number, z: number, n: number[], color: number, roof: number, b: Building, u: number): void {
    this.pos.push(x, y, z);
    this.nrm.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127));
    this.col.push((color >> 16) & 255, (color >> 8) & 255, color & 255, roof * 255);
    this.span.push(b.base, b.eaves);
    this.wallU.push(u);
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(this.nrm), 3, true));
    g.setAttribute('color', new BufferAttribute(new Uint8Array(this.col), 4, true));
    g.setAttribute('buildingSpan', new BufferAttribute(new Float32Array(this.span), 2));
    g.setAttribute('wallU', new BufferAttribute(new Float32Array(this.wallU), 1));
    const verts = this.pos.length / 3;
    g.setIndex(new BufferAttribute(verts > 65_535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    return g;
  }

  get triangles(): number {
    return this.idx.length / 3;
  }
}

/** The normal of a quad's first triangle (a, b', b) as the walls and roofs wind them. */
function faceNormal(p: number[]): number[] {
  const ux = p[6] - p[0], uy = p[7] - p[1], uz = p[8] - p[2];
  const vx = p[3] - p[0], vy = p[4] - p[1], vz = p[5] - p[2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

interface TileMesh {
  mesh: Mesh;
  cx: number;
  cz: number;
  triangles: number;
}

/** The buildings of the detailed area: drawn near the camera, solid everywhere. */
export class Buildings {
  readonly group = new Group();
  /** Every building that stands, by photo tile. */
  private readonly byTile: Building[][];
  private readonly grid: { minX: number; minZ: number; nx: number; nz: number; start: Uint32Array; items: Uint32Array };
  private readonly all: Building[] = [];
  private readonly meshes = new Map<number, TileMesh>();
  private building: { tile: number; next: number; builder: TileBuilder } | null = null;
  private readonly material: MeshLambertMaterial;
  private readonly photosOn: { value: number };
  /** Where sinking starts and ends (m): the range − FADE, and the range. */
  private readonly range: { value: Vector2 };
  private radius = 0;
  private readonly hasPhotos: boolean;
  /** The photo tile grid the buildings are grouped on. */
  private readonly tiles: BuildingIndex['grid'];

  constructor(
    data: BuildingData,
    ground: Ground,
    travisLevel: number,
    photos: GroundPhotos | null,
    radius = GRAPHICS.high.buildingRadius,
  ) {
    this.group.name = 'buildings';
    const { grid, tiles } = data.index;
    this.tiles = grid;
    this.byTile = tiles.map(([offset, count], t) => {
      const i = t % grid.nx, j = (t - i) / grid.nx;
      const out: Building[] = [];
      decodeTile(data.bytes, offset, count, grid.minX + i * grid.size, grid.minZ + j * grid.size).forEach((f, k) => {
        const b = standBuilding(f, ground, travisLevel, t * 4096 + k);
        if (b) out.push(b);
      });
      this.all.push(...out);
      return out;
    });
    this.grid = buildGrid(this.all, grid.minX, grid.minZ, Math.ceil((grid.nx * grid.size) / CELL), Math.ceil((grid.nz * grid.size) / CELL));
    ({ material: this.material, usePhotos: this.photosOn, range: this.range } = buildingMaterial(photos));
    this.hasPhotos = photos !== null;
    this.setRange(radius);
  }

  /** How far out buildings are drawn, m (by graphics level, core/graphics.ts). */
  setRange(radius: number): void {
    this.radius = radius;
    this.range.value.set(radius - FADE, radius);
  }

  /** Roofs from the aerial photos, or the painted roof colors (follows the ground's look). */
  setPhotos(on: boolean): void {
    this.photosOn.value = this.hasPhotos && on ? 1 : 0;
  }

  /** Buildings standing in the detailed area. */
  get count(): number {
    return this.all.length;
  }

  /** Triangles in the tile meshes now. */
  get triangles(): number {
    let n = 0;
    for (const m of this.meshes.values()) n += m.triangles;
    return n;
  }

  /** The top of the building at (x, z) (its roof there), or −Infinity where there's none. */
  heightAt(x: number, z: number): number {
    const b = this.at(x, z);
    return b ? roofHeightAt(b, x, z) : -Infinity;
  }

  /** "a house" or "a building" at (x, z), or null. */
  nameAt(x: number, z: number): string | null {
    const b = this.at(x, z);
    return b ? (b.house ? 'a house' : 'a building') : null;
  }

  /** Build meshes toward the camera (BUILD_MS a frame) and drop far ones: call once per frame. */
  update(camera: Vector3): void {
    const { minX, minZ, size, nx, nz } = this.tiles;
    const radius = this.radius;
    for (const [tile, m] of this.meshes) {
      if (Math.hypot(m.cx - camera.x, m.cz - camera.z) > radius + size) {
        this.group.remove(m.mesh);
        m.mesh.geometry.dispose();
        this.meshes.delete(tile);
      }
    }
    const t0 = performance.now();
    while (performance.now() - t0 < BUILD_MS) {
      if (!this.building) {
        // The nearest tile in range that has buildings and no mesh.
        let best = -1, bestD = Infinity;
        const i0 = Math.max(0, Math.floor((camera.x - radius - minX) / size)), i1 = Math.min(nx - 1, Math.floor((camera.x + radius - minX) / size));
        const j0 = Math.max(0, Math.floor((camera.z - radius - minZ) / size)), j1 = Math.min(nz - 1, Math.floor((camera.z + radius - minZ) / size));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const t = j * nx + i;
            if (this.meshes.has(t) || !this.byTile[t].length) continue;
            const x = minX + i * size, z = minZ + j * size;
            const d = Math.hypot(Math.max(x - camera.x, 0, camera.x - x - size), Math.max(z - camera.z, 0, camera.z - z - size));
            if (d < radius && d < bestD) (best = t), (bestD = d);
          }
        }
        if (best < 0) return;
        this.building = { tile: best, next: 0, builder: new TileBuilder() };
      }
      const job = this.building;
      const list = this.byTile[job.tile];
      while (job.next < list.length && performance.now() - t0 < BUILD_MS) job.builder.add(list[job.next++]);
      if (job.next < list.length) return;
      const i = job.tile % nx, j = (job.tile - i) / nx;
      const mesh = new Mesh(job.builder.geometry(), this.material);
      mesh.name = 'buildings (tile)';
      this.meshes.set(job.tile, { mesh, cx: minX + (i + 0.5) * size, cz: minZ + (j + 0.5) * size, triangles: job.builder.triangles });
      this.group.add(mesh);
      this.building = null;
    }
  }

  dispose(): void {
    for (const m of this.meshes.values()) m.mesh.geometry.dispose();
    this.meshes.clear();
    this.material.dispose();
  }

  private at(x: number, z: number): Building | null {
    const g = this.grid;
    const ci = Math.floor((x - g.minX) / CELL), cj = Math.floor((z - g.minZ) / CELL);
    if (ci < 0 || cj < 0 || ci >= g.nx || cj >= g.nz) return null;
    const c = cj * g.nx + ci;
    for (let k = g.start[c]; k < g.start[c + 1]; k++) {
      const b = this.all[g.items[k]];
      if (roofHeightAt(b, x, z) > -Infinity) return b;
    }
    return null;
  }
}

/** Each grid cell's buildings (by bounding box), packed: cell c's are items[start[c]..start[c+1]). */
function buildGrid(all: Building[], minX: number, minZ: number, nx: number, nz: number) {
  const count = new Uint32Array(nx * nz + 1);
  const cells = (b: Building, fn: (c: number) => void) => {
    const i0 = Math.max(0, Math.floor((b.minX - minX) / CELL)), i1 = Math.min(nx - 1, Math.floor((b.maxX - minX) / CELL));
    const j0 = Math.max(0, Math.floor((b.minZ - minZ) / CELL)), j1 = Math.min(nz - 1, Math.floor((b.maxZ - minZ) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(j * nx + i);
  };
  for (const b of all) cells(b, (c) => count[c + 1]++);
  for (let c = 0; c < nx * nz; c++) count[c + 1] += count[c];
  const start = count.slice();
  const fill = count.slice();
  const items = new Uint32Array(start[nx * nz]);
  all.forEach((b, k) => cells(b, (c) => (items[fill[c]++] = k)));
  return { minX, minZ, nx, nz, start, items };
}

/**
 * Lambert, with the roofs' color from the aerial photo under them, shown and lit as the ground
 * shows it (vertex color where there's no photo), and the walls' from the vertex color; past
 * the range − FADE, buildings sink into the ground (`range`: where that starts and ends, m).
 */
function buildingMaterial(photos: GroundPhotos | null): { material: MeshLambertMaterial; usePhotos: { value: number }; range: { value: Vector2 } } {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'buildings';
  const range = { value: new Vector2() };
  const uniforms = { ...photoUniforms(photos), buildingRange: range };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 buildingSpan;\nattribute float wallU;\nuniform vec2 buildingRange;\nvarying vec3 vBuildingPos;\nvarying vec3 vWall;\nvarying float vRoof;',
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          // Sink toward the base over the last stretch of the range.
          float d = distance(transformed.xz, cameraPosition.xz);
          transformed.y = mix(buildingSpan.x, transformed.y, 1.0 - smoothstep(buildingRange.x, buildingRange.y, d));
        }
        vBuildingPos = transformed;
        // Height above the wall bottom, below the eaves, and along the walls (for windows).
        vWall = vec3(transformed.y - buildingSpan.x, buildingSpan.y - transformed.y, wallU);
        vRoof = color.a;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vBuildingPos;\nvarying vec3 vWall;\nvarying float vRoof;\n${GROUND_PHOTO_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        diffuseColor.a = 1.0;
        if (vRoof < 0.5) {
          // Windows: a row a storey (3 m) apart from the ground floor up, one every 3.2 m along the
          // walls, none in the last 0.7 m under the eaves. Farther off they blend to their average,
          // where single windows would only shimmer.
          float fy = fract((vWall.x - 1.3) / 3.0), fu = fract(vWall.z / 3.2);
          float win = step(0.3, fy) * step(fy, 0.75) * step(0.25, fu) * step(fu, 0.7)
            * step(1.3, vWall.x) * step(0.7, vWall.y);
          float far = smoothstep(220.0, 600.0, distance(vBuildingPos, cameraPosition));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.15, 0.19), mix(win, 0.16, far) * 0.85);
        }
        #ifdef GROUND_PHOTOS
        // Sampled outside the roof test: groundPhoto takes screen derivatives, which need every
        // pixel of a 2x2 quad to run it, and roofs and walls can share a quad.
        vec3 roofPhoto = groundPhoto(vBuildingPos.xz);
        if (usePhotos > 0.5 && vRoof > 0.5) diffuseColor.rgb = roofPhoto;
        #endif`,
      )
      // Roofs show the photo as the ground does; walls are lit as usual.
      .replace('#include <opaque_fragment>', `${photoLightGlsl('vRoof > 0.5')}\n#include <opaque_fragment>`);
    if (photos) shader.defines = { ...shader.defines, GROUND_PHOTOS: '' };
  };
  material.customProgramCacheKey = () => (photos ? 'buildings-photos-v2' : 'buildings-v1');
  return { material, usePhotos: uniforms.usePhotos, range };
}

function hash(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
