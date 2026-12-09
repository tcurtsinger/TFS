/**
 * Trees: Ashe juniper ("cedar") and live oak crowns standing where the aerial photos show woods.
 * They are placed from the detail photo tiles already loaded around the camera (photos.ts), so they
 * need no download of their own: every ~9 m spot whose patch of photo is dark green canopy gets a
 * crown, tinted the photo's own color there. One instanced mesh per 1 km photo tile; nearby tiles
 * draw all their trees, farther ones a share, and crowns shrink away toward the edge of the range.
 *
 * Both kinds share one mesh, and the vertex shader shapes each crown: a cedar is dense and
 * irregular, tapering to a blunt top with its skirt near the ground; a live oak is broad, in big
 * lobes, with a flat underside held up on a short thick trunk. Every crown gets its own lumps (noise
 * seeded by where it stands), and the fragment shader shades leaf clumps into it, with a matching
 * bump, fading out with distance before they could shimmer.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, IcosahedronGeometry, InstancedBufferAttribute,
  InstancedMesh, MeshLambertMaterial, OctahedronGeometry, Vector2, type Material, type Vector3,
} from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { World } from '../core/contracts';
import { GRAPHICS, type GraphicsLevel } from '../core/graphics';
import type { GroundPhotos } from './photos';
import { crownSteps, type CrownSet } from './treeCrowns';
import { TreeGrid } from './treeStrikes';

/** Meters between tree spots (each spot gets at most one tree, jittered within it). */
export const TREE_SPACING = 9;
/** The photo is read in patches this wide (m): the size the canopy test was tuned on. */
const PATCH = 4;
/**
 * Trees stand within the graphics level's range of the camera (flat, core/graphics.ts), shrinking
 * away over the last FADE m.
 */
const FADE = 500;
/** Beyond NEAR, tiles draw a falling share of their trees: down to FAR_SHARE at the range. */
const NEAR = 900;
const FAR_SHARE = 0.35;
/**
 * Tiles nearer than this draw rounder crowns with a trunk (180 + 12 triangles, or 80 + 12 on the
 * low graphics setting, instead of 20).
 */
const ROUND_NEAR = 600;
/** Tile meshes built per frame (each is a few ms). */
const BUILDS_PER_FRAME = 1;
/**
 * The far layer, past the range out to the graphics level's `far`: cheap crowns (8 triangles) placed
 * from the 8 m overview photo every FAR_SPACING m, FAR_SCALE times the size so the woods stay as
 * full, in blocks of FAR_BLOCK x FAR_BLOCK photo tiles (one draw call each). They grow in where the
 * near trees shrink away, and shrink away themselves over the last FAR_FADE m; past FAR_NEAR, blocks
 * draw a falling share of their trees, down to FAR_LAST_SHARE at the far edge.
 */
const FAR_SPACING = 18;
const FAR_SCALE = 1.3;
const FAR_BLOCK = 2;
const FAR_FADE = 1_000;
const FAR_NEAR = 3_000;
const FAR_LAST_SHARE = 0.5;
/**
 * Past the detailed area the far layer goes on over the ring of hills, from the ring photo (32 m),
 * in the same 2 km blocks (they line up with both edges). No near trees stand there, so these are
 * fully grown from the camera out; a little sparser, and bigger to cover about as much ground as
 * the far blocks do from the overview (checked over the detailed area, where both photos are).
 */
const RING_SPACING = 24;
const RING_SCALE = 1.85;
/**
 * Crowns are a little lighter than the photo under them, which already holds their shadows. Our sun
 * lights the crowns but not the photo, so this makes up for the light the sun takes off them.
 */
const COLOR_GAIN = 1.6;

/** Floats per tree in a TreeSet: x, y, z, width, height, turn, r, g, b (sRGB 0..1), kind. */
export const TREE_STRIDE = 10;
/** The kind of tree, last in its TreeSet entry. */
export const CEDAR = 0;
export const LIVE_OAK = 1;
/**
 * Each kind's tint on the photo's color (linear): cedars darker and bluer, live oaks lighter and
 * more olive, as they look from the air here.
 */
const KIND_TINT = [
  [0.88, 0.97, 0.98],
  [1.06, 1.06, 0.9],
] as const;

export interface TreeSet {
  count: number;
  /** TREE_STRIDE floats per tree, in rank order: any prefix is an even thinning of the whole. */
  data: Float32Array;
}

/** How dark canopy is in a set of photos (mean sRGB 0..255): green below `lum`, or any dark below `dark`. */
export interface CanopyLimits {
  lum: number;
  dark: number;
}

/** In the committed USGS photos. (Each photo set can carry its own: ImageryMeta.canopy.) */
export const USGS_CANOPY: CanopyLimits = { lum: 75, dark: 52 };

/**
 * Is this photo color (sRGB 0..255) tree canopy: dark green, or the near-black of shaded woods?
 */
export function isCanopy(r: number, g: number, b: number, limits: CanopyLimits = USGS_CANOPY): boolean {
  const lum = (r + g + b) / 3;
  return (lum < limits.lum && g - r >= 3 && g >= b) || (lum < limits.dark && g >= r && b - g <= 10);
}

/**
 * Photos this coarse (m per pixel) or more mix canopy and the ground between in each pixel, so
 * trees there go by how much of a pixel is canopy (canopyCover) and not by canopy or not.
 */
const COARSE = 16;
/** Canopy brightness in the ring photo (mean sRGB of its woods): coarse pixels' trees take it. */
const COVER_LUM = 83;

/**
 * How much of a coarse photo pixel (sRGB 0..255) is tree canopy, 0..1: all of it as dark as woods,
 * less the lighter it is, and less again where it is redder than green (bare ground, roofs, roads).
 * Fitted to the NAIP ring photo (32 m) against the canopy in the 8 m overview over the detailed area.
 */
export function canopyCover(r: number, g: number, b: number): number {
  if (b - g > 10) return 0;
  const t = (140 - (r + g + b) / 3 - (g < r ? 10 : 0)) / 60;
  return t <= 0 ? 0 : t >= 1 ? 1 : t * Math.sqrt(t);
}

export interface TileInput {
  /** RGBA pixels, `px` x `px`, row 0 at the north edge (z0). */
  pixels: ArrayLike<number>;
  px: number;
  /** North-west corner and side of the tile, meters. */
  x0: number;
  z0: number;
  size: number;
  /** Seeds the placement, so a tile always gets the same trees. */
  seed: number;
  /** How dark canopy is in these photos (USGS_CANOPY if not given). */
  canopy?: CanopyLimits;
  /** Meters between tree spots (TREE_SPACING if not given), and a size factor for the crowns. */
  spacing?: number;
  scale?: number;
  /** Spots to leave out (where trees stand on the real crowns instead: treeCrowns.ts). */
  skip?: (x: number, z: number) => boolean;
}

/**
 * Place the trees of one photo tile. Skips water, built structures, pixels off the photo (alpha 0)
 * and anything not canopy.
 */
/** Trees on a cliff face: all kept up to CLIFF_FROM degrees of slope, fewer above, CLIFF_KEEP of them from CLIFF_FULL. */
export const CLIFF_FROM = 40;
export const CLIFF_FULL = 55;
export const CLIFF_KEEP = 0.15;
/** Ground heights this far either side give the slope under a tree, m. */
const CLIFF_STEP = 3;

/** The ground's slope at (x, z), degrees. */
export function slopeAt(world: Pick<World, 'heightAt'>, x: number, z: number): number {
  const gx = (world.heightAt(x + CLIFF_STEP, z) - world.heightAt(x - CLIFF_STEP, z)) / (2 * CLIFF_STEP);
  const gz = (world.heightAt(x, z + CLIFF_STEP) - world.heightAt(x, z - CLIFF_STEP)) / (2 * CLIFF_STEP);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
}

/**
 * The share of trees kept on ground this steep: on a cliff (where the ground shows limestone,
 * terrainMaterial.ts) cedars cling to ledges here and there, not a wall of crowns up the face.
 */
export function cliffKeep(slope: number): number {
  return 1 - (1 - CLIFF_KEEP) * Math.min(1, Math.max(0, (slope - CLIFF_FROM) / (CLIFF_FULL - CLIFF_FROM)));
}

export function placeTrees(tile: TileInput, world: Pick<World, 'heightAt' | 'waterLevelAt' | 'structureAt'>): TreeSet {
  const { pixels, px, x0, z0, size, seed } = tile;
  const spacing = tile.spacing ?? TREE_SPACING;
  const m = size / px; // meters per pixel
  const coarse = m >= COARSE;
  const n = Math.floor(size / spacing);
  const found: number[] = [];
  const ranks: number[] = [];
  for (let cj = 0; cj < n; cj++) {
    for (let ci = 0; ci < n; ci++) {
      const h1 = hash(seed, ci, cj, 1), h2 = hash(seed, ci, cj, 2), h3 = hash(seed, ci, cj, 3), h4 = hash(seed, ci, cj, 4);
      const x = x0 + (ci + 0.15 + 0.7 * h1) * spacing;
      const z = z0 + (cj + 0.15 + 0.7 * h2) * spacing;
      if (tile.skip?.(x, z)) continue;
      // Canopy share and mean canopy color over 3 x 3 patches of 4 m (12 m) around the spot: a
      // patch is one pixel of 4 m photos, or the mean of the pixels in it of sharper ones. (Of
      // coarse photos, a patch is one pixel, and the share each holds; trees go by that share.)
      const step = Math.max(1, Math.round(PATCH / m));
      const pi = Math.floor((x - x0) / m) - (step >> 1), pj = Math.floor((z - z0) / m) - (step >> 1);
      let canopy = 0, cr = 0, cg = 0, cb = 0, seen = 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          let r = 0, g = 0, b = 0, n = 0;
          for (let v = 0; v < step; v++) {
            for (let u = 0; u < step; u++) {
              const a = pi + di * step + u, c = pj + dj * step + v;
              if (a < 0 || c < 0 || a >= px || c >= px) continue;
              const k = (c * px + a) * 4;
              if (pixels[k + 3] === 0) continue;
              r += pixels[k]; g += pixels[k + 1]; b += pixels[k + 2]; n++;
            }
          }
          if (!n) continue;
          seen++;
          if (coarse) {
            // A share of canopy, its color darkened to the woods' from the lighter mix.
            const f = canopyCover(r / n, g / n, b / n);
            const q = (f * Math.min(1, (COVER_LUM * 3 * n) / (r + g + b))) / n;
            canopy += f;
            cr += r * q; cg += g * q; cb += b * q;
          } else if (isCanopy(r / n, g / n, b / n, tile.canopy)) {
            canopy++;
            cr += r / n; cg += g / n; cb += b / n;
          }
        }
      }
      const share = seen ? canopy / seen : 0;
      if (h3 > (coarse ? share : smoothstep(0.3, 0.75, share))) continue;
      if (world.waterLevelAt(x, z) !== null || world.structureAt?.(x, z)) continue;
      if (hash(seed, ci, cj, 8) > cliffKeep(slopeAt(world, x, z))) continue;
      // Live oak: broad and rounded; cedar: narrower and taller for its width. About 6 in 10 are
      // cedar. Crowns are bigger where the woods are thick, so the canopy closes up there.
      const oak = h4 < 0.4;
      const s = (0.75 + 0.5 * hash(seed, ci, cj, 5)) * (0.8 + 0.4 * share) * (tile.scale ?? 1);
      const width = (oak ? 10.5 : 6.5) * s, height = (oak ? 7 : 7.5) * s;
      found.push(
        x, world.heightAt(x, z) - 0.4, z, width, height, hash(seed, ci, cj, 6) * Math.PI * 2,
        cr / canopy / 255, cg / canopy / 255, cb / canopy / 255, oak ? LIVE_OAK : CEDAR,
      );
      ranks.push(hash(seed, ci, cj, 7));
    }
  }
  const count = ranks.length;
  const order = Array.from({ length: count }, (_, k) => k).sort((a, b) => ranks[a] - ranks[b]);
  const data = new Float32Array(count * TREE_STRIDE);
  order.forEach((k, slot) => data.set(found.slice(k * TREE_STRIDE, (k + 1) * TREE_STRIDE), slot * TREE_STRIDE));
  return { count, data };
}

/**
 * A tree's instance color (linear): the photo's canopy color, lightened and tinted by kind. The kind
 * rides on the sign (live oaks negative); the shader shapes each crown from it, so both kinds share
 * one mesh and one draw call.
 */
export function instanceTint(entry: ArrayLike<number>, c = new Color()): [number, number, number] {
  c.setRGB(entry[6] * COLOR_GAIN, entry[7] * COLOR_GAIN, entry[8] * COLOR_GAIN, 'srgb');
  const kind = entry[9] === LIVE_OAK ? LIVE_OAK : CEDAR, tint = KIND_TINT[kind], sign = kind === LIVE_OAK ? -1 : 1;
  return [sign * c.r * tint[0], sign * c.g * tint[1], sign * c.b * tint[2]];
}

interface Block {
  mesh: InstancedMesh;
  /** Trees placed in the tile (its buffers hold at least one, so an empty tile's are not this). */
  trees: number;
  cx: number;
  cz: number;
  /**
   * Which of the tile's k x k sharp squares (bit dj * k + di, from its north-west corner) it stands
   * on the real crowns of (treeCrowns.ts).
   */
  sharp?: number;
  /** Where its trees stand, for what the aircraft hits (near tiles and the ring's blocks). */
  grid?: TreeGrid;
}

/**
 * Two sets as one, in one rank order (by where each tree stands, so the order doesn't depend on
 * which set a tree came from).
 */
export function mergeSets(sets: TreeSet[]): TreeSet {
  const count = sets.reduce((n, t) => n + t.count, 0);
  const all = new Float32Array(count * TREE_STRIDE);
  let k = 0;
  for (const t of sets) {
    all.set(t.data.subarray(0, t.count * TREE_STRIDE), k * TREE_STRIDE);
    k += t.count;
  }
  const rank = new Float32Array(count);
  for (let t = 0; t < count; t++) rank[t] = hash(Math.round(all[t * TREE_STRIDE] * 8), Math.round(all[t * TREE_STRIDE + 2] * 8), 0, 13);
  const order = Array.from({ length: count }, (_, t) => t).sort((a, b) => rank[a] - rank[b]);
  const data = new Float32Array(count * TREE_STRIDE);
  order.forEach((t, slot) => data.set(all.subarray(t * TREE_STRIDE, (t + 1) * TREE_STRIDE), slot * TREE_STRIDE));
  return { count, data };
}

/** The trees around the camera, one instanced mesh per 1 km photo tile. */
export class Trees {
  readonly group = new Group();
  private readonly blocks = new Map<number, Block>();
  /** Rounder crowns for near tiles (by graphics level), cheaper ones farther out. */
  private readonly crowns = [crownGeometry(0), crownGeometry(1), crownGeometry(2)] as const;
  private round: BufferGeometry;
  private readonly rough = this.crowns[0];
  /** Near tiles drawing the cheaper crowns for the lake's mirror (mirrorDetail). */
  private readonly swapped: Block[] = [];
  private readonly material: MeshLambertMaterial;
  private readonly range: { value: Vector2 };
  private radius = 0;
  /** The far layer: its blocks, crowns and material (no leaf clumps), and its reach (0: none). */
  private readonly farBlocks = new Map<number, Block>();
  private readonly farCrown = crownGeometry('far');
  private readonly farMaterial: MeshLambertMaterial;
  private readonly farRange: { value: Vector2 };
  private readonly farGrow: { value: Vector2 };
  /** The ring's far blocks: the same crowns, fully grown (no near trees to grow in after). */
  private readonly ringMaterial: MeshLambertMaterial;
  private readonly ringRange: { value: Vector2 };
  private far = 0;
  /** Trees found on the real crowns of each sharp photo square (by square), kept while near. */
  private readonly crownSets = new Map<number, CrownSet>();
  /** The square whose crowns are being found, a step a frame. */
  private crownJob: { key: number; steps: Generator<void, CrownSet, void> } | null = null;
  private readonly sharpTiles: ReadonlySet<number>;

  constructor(
    private readonly photos: GroundPhotos,
    private readonly world: Pick<World, 'heightAt' | 'waterLevelAt' | 'structureAt'>,
    level: GraphicsLevel['trees'] = GRAPHICS.high.trees,
  ) {
    this.group.name = 'trees';
    ({ material: this.material, range: this.range } = crownMaterial(true));
    ({ material: this.farMaterial, range: this.farRange, grow: this.farGrow } = crownMaterial(false));
    this.farMaterial.name = 'tree crowns (far)';
    ({ material: this.ringMaterial, range: this.ringRange } = crownMaterial(false));
    this.ringMaterial.name = 'tree crowns (ring)';
    this.sharpTiles = new Set(photos.meta.sharp?.tiles ?? []);
    this.round = this.crowns[level.nearDetail];
    this.setLevel(level);
  }

  /** Range, near crowns and leaf clumps by graphics level (core/graphics.ts). */
  setLevel(level: GraphicsLevel['trees']): void {
    this.radius = level.radius;
    this.range.value.set(level.radius - FADE, level.radius);
    this.round = this.crowns[level.nearDetail];
    const leaves = 'TREE_LEAVES' in this.material.defines!;
    if (leaves !== level.leaves) {
      if (level.leaves) this.material.defines!.TREE_LEAVES = '';
      else delete this.material.defines!.TREE_LEAVES;
      this.material.needsUpdate = true;
    }
    // The far layer grows in where the near trees shrink away.
    this.far = level.far > level.radius ? level.far : 0;
    this.farRange.value.set(this.far - FAR_FADE, this.far);
    this.ringRange.value.copy(this.farRange.value);
    this.farGrow.value.set(level.radius - FADE, level.radius);
    if (!this.far) {
      for (const b of this.farBlocks.values()) {
        this.group.remove(b.mesh);
        b.mesh.dispose();
      }
      this.farBlocks.clear();
    }
    // The next update gives near tiles the new crowns, and shares and drops tiles by the new range.
  }

  /** Triangles in the crowns drawn now, before culling (for checks). */
  get triangles(): number {
    let n = 0;
    for (const b of [...this.blocks.values(), ...this.farBlocks.values()]) n += (b.mesh.count * b.mesh.geometry.index!.count) / 3;
    return n;
  }

  /** Trees drawn now, near ones (for checks). */
  get drawn(): number {
    let n = 0;
    for (const b of this.blocks.values()) n += b.mesh.count;
    return n;
  }

  /** Far-layer trees drawn now (for checks). */
  get farDrawn(): number {
    let n = 0;
    for (const b of this.farBlocks.values()) n += b.mesh.count;
    return n;
  }

  /**
   * "a tree" if (x, y, z) is inside a tree on screen (a near tile's, or a ring block's past the
   * detailed area), else null. None while the trees are hidden.
   */
  obstacleAt(x: number, y: number, z: number): string | null {
    if (!this.group.visible) return null;
    for (const blocks of [this.blocks, this.farBlocks]) {
      for (const b of blocks.values()) if (b.grid?.hit(x, y, z, b.mesh.count)) return 'a tree';
    }
    return null;
  }

  /**
   * For the lake's mirror (reflection.ts): the near tiles' rounder crowns swapped for the cheaper ones
   * drawn farther out (cheap), and back. In a rippled reflection at half size the difference doesn't
   * show, and the rounder crowns are most of the triangles near the camera.
   */
  mirrorDetail(cheap: boolean): void {
    if (cheap) {
      if (this.round === this.rough) return;
      for (const b of this.blocks.values()) {
        if (b.mesh.geometry !== this.round) continue;
        b.mesh.geometry = this.rough;
        this.swapped.push(b);
      }
    } else {
      for (const b of this.swapped) b.mesh.geometry = this.round;
      this.swapped.length = 0;
    }
  }

  update(camera: Vector3): void {
    const { minX, minZ, tiles } = this.photos.meta.core;
    const { size, nx, nz } = tiles;
    const radius = this.radius;
    const reach = radius + size;
    const rebuild: { tile: number; i: number; j: number; d: number }[] = [];
    // Drop tiles out of range; kept ones draw nothing until the loop below finds them in range.
    for (const [tile, b] of this.blocks) {
      if (Math.hypot(b.cx - camera.x, b.cz - camera.z) > reach + 500) {
        this.group.remove(b.mesh);
        b.mesh.dispose();
        this.blocks.delete(tile);
      } else b.mesh.count = 0;
    }
    // Build missing tiles in range, nearest first; set each tile's share of its trees.
    const todo: { tile: number; i: number; j: number; d: number }[] = [];
    const i0 = Math.max(0, Math.floor((camera.x - radius - minX) / size)), i1 = Math.min(nx - 1, Math.floor((camera.x + radius - minX) / size));
    const j0 = Math.max(0, Math.floor((camera.z - radius - minZ) / size)), j1 = Math.min(nz - 1, Math.floor((camera.z + radius - minZ) / size));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = minX + i * size, z = minZ + j * size;
        const d = Math.hypot(Math.max(x - camera.x, 0, camera.x - x - size), Math.max(z - camera.z, 0, camera.z - z - size));
        if (d > radius) continue;
        const tile = j * nx + i;
        const block = this.blocks.get(tile);
        if (block) {
          block.mesh.count = Math.ceil(block.trees * share(d, radius));
          block.mesh.geometry = d < ROUND_NEAR ? this.round : this.rough;
          // Crowns found since it was built: build it again on them. (Only once no crowns are left
          // to find in range, below: so once for all its squares that have come in, not for each.)
          if (this.crownMask(i, j) & ~(block.sharp ?? 0)) rebuild.push({ tile, i, j, d });
        }
        else todo.push({ tile, i, j, d });
      }
    }
    // One piece of work a frame, nearest first: a missing tile, else the crowns of a sharp square
    // that has come in, else a tile built again on crowns found since.
    todo.sort((a, b) => a.d - b.d);
    let built = 0;
    for (const t of todo) {
      if (built >= BUILDS_PER_FRAME) break;
      if (this.build(t, radius)) built++;
    }
    if (!built && this.findSomeCrowns(camera, radius)) built++;
    if (!built) {
      rebuild.sort((a, b) => a.d - b.d);
      for (const t of rebuild) {
        if (this.build(t, radius)) {
          built++;
          break;
        }
      }
    }
    this.updateFar(camera, built === 0);
  }

  /** Build (or build again) a tile's trees: on the real crowns where they're found, else on spots. */
  private build(t: { tile: number; i: number; j: number; d: number }, radius: number): boolean {
    const { minX, minZ, tiles } = this.photos.meta.core;
    const size = tiles.size, half = size / 2;
    const pixels = this.photos.tilePixels(t.i, t.j);
    if (!pixels) return false;
    const mask = this.crownMask(t.i, t.j);
    const x0 = minX + t.i * size, z0 = minZ + t.j * size;
    const k = this.squaresPerTile(), side = size / k;
    const square = (x: number, z: number) =>
      Math.min(k - 1, Math.floor((z - z0) / side)) * k + Math.min(k - 1, Math.floor((x - x0) / side));
    const spots = placeTrees({
      pixels, px: tiles.px, x0, z0, size, seed: t.tile, canopy: this.photos.meta.canopy,
      skip: mask ? (x, z) => ((mask >>> square(x, z)) & 1) === 1 : undefined,
    }, this.world);
    const keys = this.squareKeys(t.i, t.j);
    const set = mask && keys
      ? mergeSets([spots, ...keys.filter((_, q) => (mask >>> q) & 1).map((key) => this.crownSets.get(key)!)])
      : spots;
    const old = this.blocks.get(t.tile);
    if (old) {
      this.group.remove(old.mesh);
      old.mesh.dispose();
    }
    const mesh = this.instances(set, t.d < ROUND_NEAR ? this.round : this.rough);
    mesh.count = Math.ceil(set.count * share(t.d, radius));
    this.blocks.set(t.tile, { mesh, trees: set.count, cx: x0 + half, cz: z0 + half, sharp: mask, grid: new TreeGrid(set, false) });
    this.group.add(mesh);
    return true;
  }

  /** Sharp squares along a tile's side (k x k to a tile), or 0 when they don't divide the tiles. */
  private squaresPerTile(): number {
    const s = this.photos.meta.sharp;
    if (!s) return 0;
    const k = this.photos.meta.core.tiles.size / s.size;
    // A tile's squares are bits of a 32-bit mask.
    return Number.isInteger(k) && k >= 1 && k * k <= 31 ? k : 0;
  }

  /**
   * The sharp squares of tile (i, j), from its north-west corner a row at a time (−1 where there's
   * none), or null when they don't divide the tiles.
   */
  private squareKeys(i: number, j: number): number[] | null {
    const s = this.photos.meta.sharp, k = this.squaresPerTile();
    if (!s || !k) return null;
    return Array.from({ length: k * k }, (_, q) => {
      const si = k * i + (q % k), sj = k * j + Math.floor(q / k), key = sj * s.nx + si;
      return si < s.nx && sj < s.nz && this.sharpTiles.has(key) ? key : -1;
    });
  }

  /** Bits of the squares of tile (i, j) whose crowns have been found. */
  private crownMask(i: number, j: number): number {
    const keys = this.crownSets.size ? this.squareKeys(i, j) : null;
    let mask = 0;
    keys?.forEach((key, q) => {
      if (key >= 0 && this.crownSets.has(key)) mask |= 1 << q;
    });
    return mask;
  }

  /**
   * Find the crowns in the nearest sharp square that has come in (within the trees' range) and isn't
   * done yet; forget those of squares left far behind. True if it found some.
   */
  private findSomeCrowns(camera: Vector3, radius: number): boolean {
    const s = this.photos.meta.sharp, layer = this.photos.sharp;
    const { minX, minZ } = this.photos.meta.core;
    if (!s || !layer || !this.squaresPerTile()) return false;
    for (const key of this.crownSets.keys()) {
      const si = key % s.nx, sj = (key - si) / s.nx;
      if (Math.hypot(minX + (si + 0.5) * s.size - camera.x, minZ + (sj + 0.5) * s.size - camera.z) > radius + 2_000) this.crownSets.delete(key);
    }
    if (this.crownJob) {
      const step = this.crownJob.steps.next();
      if (step.done) {
        this.crownSets.set(this.crownJob.key, step.value);
        this.crownJob = null;
      }
      return true;
    }
    let next: { key: number; si: number; sj: number; d: number; pixels: Uint8Array } | null = null;
    const i0 = Math.max(0, Math.floor((camera.x - radius - minX) / s.size)), i1 = Math.min(s.nx - 1, Math.floor((camera.x + radius - minX) / s.size));
    const j0 = Math.max(0, Math.floor((camera.z - radius - minZ) / s.size)), j1 = Math.min(s.nz - 1, Math.floor((camera.z + radius - minZ) / s.size));
    for (let sj = j0; sj <= j1; sj++) {
      for (let si = i0; si <= i1; si++) {
        const key = sj * s.nx + si;
        if (!this.sharpTiles.has(key) || this.crownSets.has(key)) continue;
        const d = squareDistance(minX + si * s.size, minZ + sj * s.size, s.size, camera);
        if (d > radius || (next && d >= next.d)) continue;
        const pixels = layer.pixels(si, sj);
        if (pixels) next = { key, si, sj, d, pixels };
      }
    }
    if (!next) return false;
    // Crowns found next door, so the new ones pack against them across the edges.
    const fixed: Float32Array[] = [];
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const ni = next.si + di, nj = next.sj + dj;
        if ((di || dj) && ni >= 0 && nj >= 0 && ni < s.nx && nj < s.nz) {
          const set = this.crownSets.get(nj * s.nx + ni);
          if (set) fixed.push(set.crowns);
        }
      }
    }
    // The first step reads the pixels now, while the square is surely loaded.
    const steps = crownSteps({
      pixels: next.pixels, px: s.px, x0: minX + next.si * s.size, z0: minZ + next.sj * s.size, size: s.size,
      seed: 700_001 + next.key, canopy: this.photos.meta.canopy, fixed,
    }, this.world);
    steps.next();
    this.crownJob = { key: next.key, steps };
    return true;
  }

  /**
   * The far layer: share out the blocks in reach, and build the nearest missing one if `build`.
   * Blocks run on from the detailed area's over the ring of hills round it (keys from the ring's
   * north-west block); those wholly in the detailed area grow in past the near trees.
   */
  private updateFar(camera: Vector3, build: boolean): void {
    if (!this.far) return;
    const { minX, minZ, tiles } = this.photos.meta.core;
    const size = tiles.size * FAR_BLOCK;
    const nbx = Math.ceil(tiles.nx / FAR_BLOCK), nbz = Math.ceil(tiles.nz / FAR_BLOCK);
    // The ring's blocks (none without a ring photo, as in tests): indices from the core's corner.
    const ring = this.photos.meta.ring;
    const ri0 = ring ? Math.floor((ring.minX - minX) / size) : 0, ri1 = ring ? Math.ceil((ring.maxX - minX) / size) - 1 : nbx - 1;
    const rj0 = ring ? Math.floor((ring.minZ - minZ) / size) : 0, rj1 = ring ? Math.ceil((ring.maxZ - minZ) / size) - 1 : nbz - 1;
    const across = ri1 - ri0 + 1;
    const far = this.far, from = this.radius - FADE;
    for (const [key, b] of this.farBlocks) {
      if (Math.hypot(b.cx - camera.x, b.cz - camera.z) > far + size + 500) {
        this.group.remove(b.mesh);
        b.mesh.dispose();
        this.farBlocks.delete(key);
      } else b.mesh.count = 0;
    }
    let next: { key: number; i: number; j: number; x: number; z: number; d: number; inCore: boolean } | null = null;
    const i0 = Math.max(ri0, Math.floor((camera.x - far - minX) / size)), i1 = Math.min(ri1, Math.floor((camera.x + far - minX) / size));
    const j0 = Math.max(rj0, Math.floor((camera.z - far - minZ) / size)), j1 = Math.min(rj1, Math.floor((camera.z + far - minZ) / size));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const inCore = i >= 0 && j >= 0 && i < nbx && j < nbz;
        const x = minX + i * size, z = minZ + j * size;
        const dx = Math.max(x - camera.x, 0, camera.x - x - size), dz = Math.max(z - camera.z, 0, camera.z - z - size);
        const d = Math.hypot(dx, dz);
        const reach = Math.hypot(Math.max(camera.x - x, x + size - camera.x), Math.max(camera.z - z, z + size - camera.z));
        // Past the far edge, or (in the detailed area) all of it still inside the near trees' range.
        if (d > far || (inCore && reach < from)) continue;
        const key = (j - rj0) * across + (i - ri0);
        const block = this.farBlocks.get(key);
        if (block) block.mesh.count = Math.ceil(block.trees * farShare(d, far));
        else if (build && (!next || d < next.d)) next = { key, i, j, x, z, d, inCore };
      }
    }
    if (!next) return;
    const photo = next.inCore ? this.photos.overviewPixels(next.x, next.z, size) : this.photos.ringPixels?.(next.x, next.z, size);
    if (!photo) return;
    const set = placeTrees({
      pixels: photo.pixels, px: photo.px, x0: next.x, z0: next.z, size, canopy: this.photos.meta.canopy,
      ...(next.inCore
        ? { seed: 100_003 + next.j * nbx + next.i, spacing: FAR_SPACING, scale: FAR_SCALE }
        : { seed: 200_003 + next.key, spacing: RING_SPACING, scale: RING_SCALE }),
    }, this.world);
    const mesh = this.instances(set, this.farCrown, next.inCore ? this.farMaterial : this.ringMaterial);
    mesh.name = next.inCore ? 'trees (far block)' : 'trees (ring block)';
    mesh.count = Math.ceil(set.count * farShare(next.d, far));
    // The ring's trees stand fully grown right round the camera (no near trees out there): solid too.
    this.farBlocks.set(next.key, {
      mesh, trees: set.count, cx: next.x + size / 2, cz: next.z + size / 2, grid: next.inCore ? undefined : new TreeGrid(set, true),
    });
    this.group.add(mesh);
  }

  dispose(): void {
    for (const b of [...this.blocks.values(), ...this.farBlocks.values()]) b.mesh.dispose();
    this.blocks.clear();
    this.farBlocks.clear();
    for (const g of [...this.crowns, this.farCrown]) g.dispose();
    this.material.dispose();
    this.farMaterial.dispose();
    this.ringMaterial.dispose();
  }

  private instances(set: TreeSet, geometry: BufferGeometry, material: Material = this.material): InstancedMesh {
    const mesh = new InstancedMesh(geometry, material, Math.max(1, set.count));
    mesh.name = 'trees (tile)';
    const mat = mesh.instanceMatrix.array as Float32Array;
    const colors = new Float32Array(Math.max(1, set.count) * 3);
    const c = new Color();
    for (let k = 0; k < set.count; k++) {
      const d = set.data.subarray(k * TREE_STRIDE, (k + 1) * TREE_STRIDE);
      const [x, y, z, w, h, turn] = d;
      const cos = Math.cos(turn), sin = Math.sin(turn);
      // Column-major: rotate about y, scale (w, h, w), translate.
      mat.set([cos * w, 0, -sin * w, 0, 0, h, 0, 0, sin * w, 0, cos * w, 0, x, y, z, 1], k * 16);
      colors.set(instanceTint(d, c), k * 3);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor = new InstancedBufferAttribute(colors, 3);
    mesh.count = set.count;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/** How far the camera is from a square (corner x, z; side `size`) on the ground, m: 0 over it. */
function squareDistance(x: number, z: number, size: number, camera: { x: number; z: number }): number {
  return Math.hypot(Math.max(x - camera.x, 0, camera.x - x - size), Math.max(z - camera.z, 0, camera.z - z - size));
}

/** Share of a tile's trees drawn at distance `d` from the camera, with trees out to `radius`. */
function share(d: number, radius: number): number {
  return d <= NEAR ? 1 : 1 - (1 - FAR_SHARE) * smoothstep(NEAR, radius, d);
}

/** Share of a far block's trees drawn at distance `d`, with the far layer out to `far`. */
export function farShare(d: number, far: number): number {
  return d <= FAR_NEAR ? 1 : 1 - (1 - FAR_LAST_SHARE) * smoothstep(FAR_NEAR, far, d);
}

/**
 * A unit crown, 1 m wide and standing on y = 0, for the shader to shape: a ball (20, 80 or 180
 * triangles; 8 for the far layer) around (0, 0.5, 0) with normals pointing out from its middle, and
 * for near trees a six-sided trunk from y = 0 to 1 and radius 1 (the shader sizes it by kind).
 * `part` is 0 on the crown, 1 on the trunk.
 */
export function crownGeometry(detail: 0 | 1 | 2 | 'far'): BufferGeometry {
  const shape = detail === 'far' ? new OctahedronGeometry(0.5, 0) : new IcosahedronGeometry(0.5, detail);
  const ball = mergeVertices(shape.deleteAttribute('normal').deleteAttribute('uv'));
  const bp = ball.getAttribute('position') as BufferAttribute;
  const bi = ball.getIndex()!;
  const pos: number[] = [], nor: number[] = [], part: number[] = [], index: number[] = [];
  for (let v = 0; v < bp.count; v++) {
    const x = bp.getX(v), y = bp.getY(v), z = bp.getZ(v), l = Math.hypot(x, y, z);
    pos.push(x, y + 0.5, z);
    nor.push(x / l, y / l, z / l);
    part.push(0);
  }
  for (let k = 0; k < bi.count; k++) index.push(bi.getX(k));
  if (detail === 1 || detail === 2) {
    const sides = 6, first = pos.length / 3;
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides, cx = Math.cos(a), sz = Math.sin(a);
      pos.push(cx, 0, sz, cx, 1, sz);
      nor.push(cx, 0, sz, cx, 0, sz);
      part.push(1, 1);
    }
    for (let k = 0; k < sides; k++) {
      const a = first + 2 * k, b = first + 2 * ((k + 1) % sides);
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setAttribute('part', new BufferAttribute(new Float32Array(part), 1));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Smooth 3D value noise, 0..1 (GLSL). */
const NOISE_GLSL = /* glsl */ `
  float treeHash(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float treeNoise(vec3 x) {
    vec3 i = floor(x), f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(treeHash(i), treeHash(i + vec3(1, 0, 0)), f.x), mix(treeHash(i + vec3(0, 1, 0)), treeHash(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(treeHash(i + vec3(0, 0, 1)), treeHash(i + vec3(1, 0, 1)), f.x), mix(treeHash(i + vec3(0, 1, 1)), treeHash(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }`;

/** Leaf clumps fade out between these distances, m (before they get small enough to shimmer). */
const LEAF_NEAR = 150;
const LEAF_FAR = 700;

/**
 * Lambert, tinted per tree. The vertex shader shapes each crown by kind (see the top of this file),
 * darker toward the bottom, growing in over `grow` (where it starts and ends, m; the far layer's,
 * where the near trees shrink away) and shrinking away over `range`; with `leaves` (TREE_LEAVES
 * defined), the fragment shader adds leaf clumps and their bump.
 */
function crownMaterial(leaves: boolean): { material: MeshLambertMaterial; range: { value: Vector2 }; grow: { value: Vector2 } } {
  const material = new MeshLambertMaterial({ color: 0xffffff });
  material.name = 'tree crowns';
  material.defines = leaves ? { TREE_LEAVES: '' } : {};
  const range = { value: new Vector2() };
  // Fully grown from the camera out, unless set.
  const grow = { value: new Vector2(-2, -1) };
  const varyings = 'varying float vCrownY;\nvarying float vTreeKind;\nvarying float vTreePart;\nvarying vec3 vLeaf;';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.treeRange = range;
    shader.uniforms.treeGrow = grow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${varyings}\nattribute float part;\nuniform vec2 treeRange;\nuniform vec2 treeGrow;\nfloat treeKind;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_vertex>',
        /* glsl */ `#include <color_vertex>
        #ifdef USE_INSTANCING_COLOR
          // Live oaks carry a negative tint.
          treeKind = instanceColor.g < 0.0 ? 1.0 : 0.0;
          vColor.rgb = abs(instanceColor.rgb);
        #else
          treeKind = 0.0;
        #endif
        vTreeKind = treeKind;
        vTreePart = part;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        {
          vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          vec3 seed = vec3(fract(base.x * 0.0131), fract(base.z * 0.0173), fract((base.x - base.z) * 0.0071)) * 40.0;
          if (part < 0.5) {
            vec3 dir = normalize(position - vec3(0.0, 0.5, 0.0));
            if (treeKind > 0.5) {
              // Live oak: broad lobes, a flatter underside held up on the trunk.
              float r = 0.5 * (0.72 + 0.5 * treeNoise(dir * 1.7 + seed));
              transformed = vec3(dir.x * r, 0.56 + dir.y * r * (dir.y < 0.0 ? 0.55 : 0.9), dir.z * r);
            } else {
              // Ashe juniper: dense and irregular, tapering to a blunt top, skirted near the ground.
              float r = 0.5 * (0.78 + 0.4 * treeNoise(dir * 2.6 + seed));
              float t = 0.5 + 0.5 * dir.y;
              float taper = mix(1.0, 0.42, smoothstep(0.45, 1.0, t)) * mix(0.78, 1.0, smoothstep(0.0, 0.3, t));
              transformed = vec3(dir.x * r * taper, 0.5 + dir.y * r, dir.z * r * taper);
            }
          } else {
            // A short thick trunk under an oak; a cedar's is mostly hidden in its skirt.
            float radius = treeKind > 0.5 ? 0.045 : 0.03;
            float height = treeKind > 0.5 ? 0.5 : 0.3;
            transformed = vec3(position.x * radius, position.y * height, position.z * radius);
          }
          vCrownY = transformed.y;
          // Leaf noise in meters around the tree (small numbers: no float trouble far from the origin).
          vLeaf = mat3(instanceMatrix) * transformed + seed;
          float d = distance(base.xz, cameraPosition.xz);
          transformed *= (1.0 - smoothstep(treeRange.x, treeRange.y, d)) * smoothstep(treeGrow.x, treeGrow.y, d);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${varyings}\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        #ifdef TREE_LEAVES
          float leafFade = (1.0 - smoothstep(${LEAF_NEAR.toFixed(1)}, ${LEAF_FAR.toFixed(1)}, length(vViewPosition))) * (1.0 - vTreePart);
          // Clumps of leaves about 1.5 m across on an oak, 1 m on a cedar, with dark gaps between.
          float leafScale = vTreeKind > 0.5 ? 0.62 : 0.95;
          float leaf = 0.65 * treeNoise(vLeaf * leafScale) + 0.35 * treeNoise(vLeaf * leafScale * 2.3 + 7.0);
          leaf = mix(0.5, smoothstep(0.22, 0.78, leaf), leafFade);
        #else
          // Low graphics: the crown's even mid-tone, no clumps.
          float leaf = 0.5;
        #endif
        diffuseColor.rgb *= mix(0.55, 1.1, clamp(vCrownY, 0.0, 1.0)) * mix(0.62, 1.24, leaf);
        // Bark: grey-brown.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.07, 0.055), vTreePart);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `#include <normal_fragment_maps>
        #ifdef TREE_LEAVES
        {
          // Bump the leaf clumps (the standard derivative bump, from the clump noise).
          vec3 bp = -vViewPosition;
          vec3 dpx = dFdx(bp), dpy = dFdy(bp);
          float dhx = dFdx(leaf), dhy = dFdy(leaf);
          vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
          normal = normalize(abs(det) * normal - grad * 0.5 * leafFade);
        }
        #endif`,
      );
  };
  material.customProgramCacheKey = () => 'tree-crowns-v3';
  return { material, range, grow };
}

function smoothstep(e0: number, e1: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Deterministic 0..1 from integers. */
function hash(a: number, b: number, c: number, d: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35) ^ Math.imul(c, 0x27d4eb2f) ^ Math.imul(d, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
