/**
 * Aerial photos on the ground. Two sets, the first that loads wins:
 *   - public/imagery-hd: USDA NAIP 2022, baked by tools/bake-imagery/bake-naip.mjs and downloaded by
 *     `npm run fetch:imagery` (too big for git);
 *   - public/imagery: the older USGS photos at 4 m, committed, so the game always has ground.
 * Layers, sharpest first:
 *   - sharp squares (NAIP only): 512 m at 0.5 m per pixel, where land is near the water, streamed in
 *     within ~1 km of the camera into their own texture array;
 *   - 1 km detail tiles (2 m with NAIP, else 4 m), streamed in within ~3.5 km;
 *   - an overview of the whole detailed area at 8 m, used where no detail tile is loaded;
 *   - the ring of hills around it at 32 m.
 * A small index texture per streamed layer says which array slot holds each tile (0 = none), so
 * one material serves every terrain chunk (photoShader.ts).
 */
import {
  DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat,
  RGBAFormat, SRGBColorSpace, Texture, UnsignedByteType, type Vector3, type WebGLRenderer,
} from 'three';
import type { CanopyLimits } from './trees';

/** A grid of square tiles over the detailed area, from its north-west corner. */
export interface TileGrid {
  /** Tile size (m), pixels across, tiles across and down, file pattern with {i} and {j}. */
  size: number;
  px: number;
  nx: number;
  nz: number;
  file: string;
}

export interface ImageryMeta {
  version: number;
  credit: string;
  core: {
    minX: number; minZ: number; maxX: number; maxZ: number;
    overview: { file: string; width: number; height: number };
    tiles: TileGrid;
  };
  /** Version 2: sharp squares near the water (only those listed in `tiles`, as j * nx + i). */
  sharp?: TileGrid & { tiles: number[] };
  /** Version 2: the lake level the bed was painted for. */
  lake?: { name: string; level: number };
  /** Version 2: how dark tree canopy is in these photos (trees.ts; USGS_CANOPY if not given). */
  canopy?: CanopyLimits;
  ring: { minX: number; minZ: number; maxX: number; maxZ: number; file: string; width: number; height: number };
}

/** The detail tiles: GPU slots (each 256 KB at 4 m, 1 MB at 2 m, plus mipmaps) and their range (m). */
const DETAIL = { slots: 64, radius: 3_500 };
/** The sharp squares: GPU slots (4 MB each plus mipmaps) and their range (m). */
const SHARP = { slots: 24, radius: 1_000 };
/** Tile downloads in flight at once, per layer. */
const PARALLEL = 4;

/** One streamed layer of tiles: a texture array of slots and the index of which tile is where. */
export class TileLayer {
  readonly array: DataArrayTexture;
  /** Per tile: its slot + 1, or 0 (red channel, nearest). */
  readonly index: DataTexture;
  private readonly indexData: Uint8Array;
  private readonly slots: number[];
  private readonly loading = new Set<number>();
  private readonly failed = new Set<number>();
  private readonly ctx2d: OffscreenCanvasRenderingContext2D;
  private wanted: number[] = [];

  constructor(
    private readonly baseUrl: string,
    private readonly origin: { minX: number; minZ: number },
    readonly grid: TileGrid,
    /** The tiles that exist (all when null). */
    private readonly have: ReadonlySet<number> | null,
    private readonly radius: number,
    slots: number,
    anisotropy: number,
  ) {
    const { px, nx, nz } = grid;
    this.slots = new Array<number>(slots).fill(-1);
    this.array = new DataArrayTexture(new Uint8Array(px * px * 4 * slots), px, px, slots);
    this.array.format = RGBAFormat;
    this.array.type = UnsignedByteType;
    this.array.colorSpace = SRGBColorSpace;
    this.array.minFilter = LinearMipmapLinearFilter;
    this.array.magFilter = LinearFilter;
    this.array.generateMipmaps = true;
    this.array.anisotropy = anisotropy;
    this.array.needsUpdate = true;

    this.indexData = new Uint8Array(nx * nz);
    this.index = new DataTexture(this.indexData, nx, nz, RedFormat, UnsignedByteType);
    this.index.minFilter = this.index.magFilter = NearestFilter;
    this.index.needsUpdate = true;

    this.ctx2d = new OffscreenCanvas(px, px).getContext('2d', { willReadFrequently: true })!;
  }

  /** The pixels (RGBA, row 0 north) of tile i, j while it is loaded, else null. */
  pixels(i: number, j: number): Uint8Array | null {
    const { nx, nz, px } = this.grid;
    if (i < 0 || j < 0 || i >= nx || j >= nz) return null;
    const slot = this.indexData[j * nx + i] - 1;
    if (slot < 0) return null;
    const bytes = px * px * 4;
    return (this.array.image.data as Uint8Array).subarray(slot * bytes, (slot + 1) * bytes);
  }

  /** Tiles in use. */
  get loaded(): number {
    return this.slots.filter((t) => t >= 0).length;
  }

  /** Tiles wanted near the camera that are neither in nor given up on. */
  get missing(): number {
    return this.wanted.filter((t) => !this.indexData[t] && !this.failed.has(t)).length;
  }

  /** Stream tiles toward the camera: call once per frame. */
  update(camera: Vector3): void {
    this.wanted = wantedTiles(this.origin, this.grid, this.have, camera, this.radius, this.slots.length);
    for (const tile of this.wanted) {
      if (this.loading.size >= PARALLEL) break;
      if (this.indexData[tile] || this.loading.has(tile) || this.failed.has(tile)) continue;
      void this.fetchTile(tile);
    }
  }

  dispose(): void {
    this.array.dispose();
    this.index.dispose();
  }

  private async fetchTile(tile: number): Promise<void> {
    const { nx, px, file } = this.grid;
    const i = tile % nx, j = (tile - i) / nx;
    this.loading.add(tile);
    try {
      const bitmap = await loadImage(this.baseUrl + file.replace('{i}', String(i)).replace('{j}', String(j)));
      this.ctx2d.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = this.ctx2d.getImageData(0, 0, px, px).data;
      const slot = this.freeSlot();
      if (slot < 0) return;
      (this.array.image.data as Uint8Array).set(pixels, slot * px * px * 4);
      this.array.addLayerUpdate(slot);
      this.array.needsUpdate = true;
      this.slots[slot] = tile;
      this.indexData[tile] = slot + 1;
      this.index.needsUpdate = true;
    } catch (err) {
      // A missing tile falls back to the coarser layer; say so once.
      this.failed.add(tile);
      console.warn(`photos: tile ${i},${j}:`, err);
    } finally {
      this.loading.delete(tile);
    }
  }

  /** A free slot, or the one holding the tile least wanted now (-1 if all are wanted). */
  private freeSlot(): number {
    const free = this.slots.indexOf(-1);
    if (free >= 0) return free;
    const rank = new Map(this.wanted.map((t, k) => [t, k]));
    let worst = -1, worstRank = -1;
    this.slots.forEach((t, s) => {
      const r = rank.get(t) ?? Infinity;
      if (r > worstRank) {
        worst = s;
        worstRank = r;
      }
    });
    if (worstRank === Infinity || worstRank >= this.wanted.length - 1) {
      this.indexData[this.slots[worst]] = 0;
      return worst;
    }
    return -1;
  }
}

/**
 * The tiles of a grid within `radius` (m, flat) of the camera, nearest first, at most `max`;
 * only those in `have` when it is given.
 */
export function wantedTiles(
  origin: { minX: number; minZ: number }, grid: TileGrid, have: ReadonlySet<number> | null,
  camera: { x: number; z: number }, radius: number, max: number,
): number[] {
  const { minX, minZ } = origin;
  const { size, nx, nz } = grid;
  const want: { tile: number; d: number }[] = [];
  const i0 = Math.max(0, Math.floor((camera.x - radius - minX) / size));
  const i1 = Math.min(nx - 1, Math.floor((camera.x + radius - minX) / size));
  const j0 = Math.max(0, Math.floor((camera.z - radius - minZ) / size));
  const j1 = Math.min(nz - 1, Math.floor((camera.z + radius - minZ) / size));
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const tile = j * nx + i;
      if (have && !have.has(tile)) continue;
      const x0 = minX + i * size, z0 = minZ + j * size;
      const dx = Math.max(x0 - camera.x, 0, camera.x - x0 - size);
      const dz = Math.max(z0 - camera.z, 0, camera.z - z0 - size);
      const d = Math.hypot(dx, dz);
      if (d < radius) want.push({ tile, d });
    }
  }
  want.sort((a, b) => a.d - b.d);
  return want.slice(0, max).map((w) => w.tile);
}

export class GroundPhotos {
  readonly overview: Texture;
  readonly ring: Texture;
  /** The 1 km detail tiles. */
  readonly detail: TileLayer;
  private sharpLayer: TileLayer | null = null;
  private readonly anisotropy: number;

  /**
   * Load the metadata, the overview and the ring from the first of `baseUrls` that has them (the
   * tiles stream in later). `sharp`: stream the sharp squares, when the set has them (setSharp).
   */
  static async load(
    baseUrls: string[], renderer: WebGLRenderer, onProgress: (fraction: number) => void = () => {}, sharp = true,
  ): Promise<GroundPhotos> {
    let lastError: unknown = null;
    for (const baseUrl of baseUrls) {
      let meta: ImageryMeta;
      try {
        const res = await fetch(`${baseUrl}imagery.json`);
        if (!res.ok) throw new Error(`photos: ${baseUrl}imagery.json: HTTP ${res.status}`);
        meta = (await res.json()) as ImageryMeta;
        if (meta.version !== 1 && meta.version !== 2) throw new Error(`photos: unsupported version ${meta.version}`);
      } catch (err) {
        // Not there (a dev checkout without `npm run fetch:imagery`): try the next set.
        lastError = err;
        continue;
      }
      let done = 0;
      const step = <T>(p: Promise<T>) => p.then((v) => (onProgress(++done / 2), v));
      const [overview, ring] = await Promise.all([
        step(loadImage(baseUrl + meta.core.overview.file)),
        step(loadImage(baseUrl + meta.ring.file)),
      ]);
      return new GroundPhotos(baseUrl, meta, overview, ring, renderer, sharp);
    }
    throw lastError ?? new Error('photos: no photo set');
  }

  private constructor(
    private readonly baseUrl: string,
    readonly meta: ImageryMeta,
    overview: ImageBitmap,
    ring: ImageBitmap,
    renderer: WebGLRenderer,
    sharp: boolean,
  ) {
    const anisotropy = (this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    this.overview = photoTexture(overview, anisotropy);
    this.ring = photoTexture(ring, anisotropy);
    const { core } = meta;
    this.detail = new TileLayer(baseUrl, core, core.tiles, null, DETAIL.radius, DETAIL.slots, anisotropy);
    this.setSharp(sharp);
  }

  /** The sharp squares near the water: null with the older photos, or while turned off. */
  get sharp(): TileLayer | null {
    return this.sharpLayer;
  }

  /**
   * Stream the sharp squares (when this set has them), or drop them and free their memory (the
   * low graphics setting). The ground and roofs fall back to the detail tiles at once.
   */
  setSharp(on: boolean): void {
    const { core, sharp } = this.meta;
    if (on && sharp && !this.sharpLayer) {
      this.sharpLayer = new TileLayer(this.baseUrl, core, sharp, new Set(sharp.tiles), SHARP.radius, SHARP.slots, this.anisotropy);
    } else if (!on && this.sharpLayer) {
      this.sharpLayer.dispose();
      this.sharpLayer = null;
    }
  }

  /** The detail tiles' pixels (RGBA, row 0 north) of tile i, j while it is loaded, else null. */
  tilePixels(i: number, j: number): Uint8Array | null {
    return this.detail.pixels(i, j);
  }

  /** Detail tiles in use (for checks). */
  get loadedTiles(): number {
    return this.detail.loaded;
  }

  /** Stream tiles toward the camera: call once per frame. */
  update(camera: Vector3): void {
    this.detail.update(camera);
    this.sharp?.update(camera);
  }

  /** Wait until the tiles around `camera` are in (for the loading screen). */
  async preload(camera: Vector3, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    this.update(camera);
    const total = this.missing;
    while (true) {
      const missing = this.missing;
      onProgress(total ? 1 - missing / total : 1);
      if (!missing) return;
      await new Promise((r) => setTimeout(r, 30));
      this.update(camera);
    }
  }

  dispose(): void {
    this.overview.dispose();
    this.ring.dispose();
    this.detail.dispose();
    this.sharp?.dispose();
  }

  private get missing(): number {
    return this.detail.missing + (this.sharp?.missing ?? 0);
  }
}

async function loadImage(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`photos: ${url}: HTTP ${res.status}`);
  return createImageBitmap(await res.blob());
}

function photoTexture(image: ImageBitmap, anisotropy: number): Texture {
  const t = new Texture(image);
  t.flipY = false; // row 0 is the north edge, at v = 0
  t.colorSpace = SRGBColorSpace;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}
