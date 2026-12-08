/**
 * Aerial photos on the ground. Two sets, the first that loads wins:
 *   - public/imagery-hd: the Texas state photos of January 2019, baked by
 *     tools/bake-imagery/bake-hd.mjs and downloaded by `npm run fetch:imagery` (too big for git);
 *   - public/imagery: the older USGS photos at 4 m, committed, so the game always has ground.
 * Layers, sharpest first:
 *   - sharp squares (imagery-hd only): 256 m at 33 cm per pixel, where land is near the water,
 *     streamed in within ~1 km of the camera (graphics.ts) into their own texture array;
 *   - 1 km detail tiles (2 m in imagery-hd, else 4 m), streamed in within ~3.5 km;
 *   - an overview of the whole detailed area at 8 m, used where no detail tile is loaded;
 *   - the ring of hills around it at 32 m.
 * A small index texture per streamed layer says which array slot holds each tile (0 = none), so
 * one material serves every terrain chunk (photoShader.ts). A new tile goes to the GPU on its own,
 * with its own mipmaps (TileLayer.upload), one per layer per frame.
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
/**
 * How far out to stream the sharp squares (m). They get a GPU slot each (3 MB for 768 px, plus
 * mipmaps), as many as a circle of that radius can touch wherever the camera is (sharpSlots).
 */
export interface SharpReach {
  radius: number;
}
/** Unless told otherwise: the high graphics setting's (core/graphics.ts). */
const SHARP: SharpReach = { radius: 1_000 };
/** Tile downloads in flight at once, per layer. */
const PARALLEL = 4;

/** One streamed layer of tiles: a texture array of slots and the index of which tile is where. */
export class TileLayer {
  readonly array: DataArrayTexture;
  /** Per tile: its slot + 1, or 0 (red channel, nearest). */
  readonly index: DataTexture;
  private readonly indexData: Uint8Array;
  private readonly slots: number[];
  /** Tiles downloading or downloaded and waiting for a slot. */
  private readonly loading = new Set<number>();
  private readonly failed = new Set<number>();
  /** Downloaded tiles, in the order they came. */
  private readonly ready: { tile: number; bitmap: ImageBitmap }[] = [];
  private readonly ctx2d: OffscreenCanvasRenderingContext2D;
  private wanted: number[] = [];
  /** Framebuffers for building a slot's mipmaps on the GPU; false once that has failed. */
  private mipFbs: { read: WebGLFramebuffer; draw: WebGLFramebuffer; checked: boolean } | null | false = null;

  constructor(
    private readonly baseUrl: string,
    private readonly origin: { minX: number; minZ: number },
    readonly grid: TileGrid,
    /** The tiles that exist (all when null). */
    private readonly have: ReadonlySet<number> | null,
    private readonly radius: number,
    slots: number,
    anisotropy: number,
    /** For uploading tiles one at a time (three.js otherwise rebuilds the whole array's mipmaps). */
    private readonly renderer: WebGLRenderer | null = null,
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

  /** Stream tiles toward the camera, placing at most `places` downloaded ones: call once per frame. */
  update(camera: Vector3, places = 1): void {
    this.wanted = wantedTiles(this.origin, this.grid, this.have, camera, this.radius, this.slots.length);
    for (let n = 0; n < places && this.ready.length; n++) {
      const { tile, bitmap } = this.ready.shift()!;
      this.place(tile, bitmap);
    }
    for (const tile of this.wanted) {
      if (this.loading.size >= PARALLEL) break;
      if (this.indexData[tile] || this.loading.has(tile) || this.failed.has(tile)) continue;
      void this.fetchTile(tile);
    }
  }

  dispose(): void {
    for (const { bitmap } of this.ready.splice(0)) bitmap.close();
    if (this.mipFbs && this.renderer) {
      const gl = this.renderer.getContext();
      gl.deleteFramebuffer(this.mipFbs.read);
      gl.deleteFramebuffer(this.mipFbs.draw);
    }
    this.array.dispose();
    this.index.dispose();
  }

  private async fetchTile(tile: number): Promise<void> {
    const { nx, file } = this.grid;
    const i = tile % nx, j = (tile - i) / nx;
    this.loading.add(tile);
    try {
      const bitmap = await loadImage(this.baseUrl + file.replace('{i}', String(i)).replace('{j}', String(j)));
      this.ready.push({ tile, bitmap });
    } catch (err) {
      // A missing tile falls back to the coarser layer; say so once.
      this.failed.add(tile);
      this.loading.delete(tile);
      console.warn(`photos: tile ${i},${j}:`, err);
    }
  }

  /** Put a downloaded tile in a slot, unless the camera has left it behind. */
  private place(tile: number, bitmap: ImageBitmap): void {
    this.loading.delete(tile);
    const slot = this.wanted.includes(tile) ? this.freeSlot() : -1;
    if (slot < 0) {
      bitmap.close();
      return;
    }
    const { px } = this.grid;
    this.ctx2d.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = this.ctx2d.getImageData(0, 0, px, px).data;
    const bytes = px * px * 4;
    const data = this.array.image.data as Uint8Array;
    data.set(pixels, slot * bytes);
    this.upload(slot, data.subarray(slot * bytes, (slot + 1) * bytes));
    this.slots[slot] = tile;
    this.indexData[tile] = slot + 1;
    this.index.needsUpdate = true;
  }

  /**
   * Send one slot to the GPU. Once the array is there, this writes the slot and builds its mipmaps
   * level by level with 2:1 blits (each averages 2x2 pixels), ~0.5 ms; three.js would rebuild the
   * mipmaps of every slot, ~6 ms a tile. Until then (or without WebGL 2 blits), three.js does it.
   */
  private upload(slot: number, pixels: Uint8Array): void {
    const r = this.renderer;
    const props = r?.properties.get(this.array) as { __webglTexture?: WebGLTexture; __version?: number } | undefined;
    if (r && this.mipFbs !== false && props?.__webglTexture && props.__version === this.array.version) {
      if (this.uploadSlot(r, props.__webglTexture, slot, pixels)) return;
      this.mipFbs = false;
    }
    this.array.addLayerUpdate(slot);
    this.array.needsUpdate = true;
  }

  /** Write a slot and its mipmaps straight to the GPU texture; false if the blits can't be done. */
  private uploadSlot(r: WebGLRenderer, texture: WebGLTexture, slot: number, pixels: Uint8Array): boolean {
    const gl = r.getContext() as WebGL2RenderingContext;
    const { state } = r;
    const { px } = this.grid;
    state.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    // Through three's state, which caches these.
    state.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    state.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    state.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    for (const p of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]) state.pixelStorei(p, 0);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, slot, px, px, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);

    const fbs = (this.mipFbs ||= { read: gl.createFramebuffer()!, draw: gl.createFramebuffer()!, checked: false });
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, fbs.read);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbs.draw);
    state.disable(gl.SCISSOR_TEST); // the only state a blit heeds (three sets it again per render)
    let ok = true;
    for (let level = 1, size = px; size > 1; level++, size >>= 1) {
      gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, level - 1, slot);
      gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, texture, level, slot);
      if (!fbs.checked) {
        // Once: the photos' sRGB format must be blittable (it is in WebGL 2).
        fbs.checked = true;
        ok = gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
          && gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
        if (!ok) break;
      }
      gl.blitFramebuffer(0, 0, size, size, 0, 0, size >> 1, size >> 1, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    }
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
    gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, null, 0, 0);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    return ok;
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

/**
 * The most squares of side `size` (m) a circle of `radius` round the camera reaches (as
 * wantedTiles counts them), wherever the camera is: so a layer with this many slots always has
 * room for every square in range. Found by moving the camera across one square (the count repeats
 * square to square) in steps of 1/32 of it, mirrored, which takes in its middle, edges and corners.
 */
export function sharpSlots(radius: number, size: number): number {
  const n = Math.ceil(radius / size) + 1;
  let most = 0;
  for (let b = 0; b <= 16; b++) {
    for (let a = 0; a <= b; a++) {
      // The camera at (a, b) / 32 of a square from its corner (the rest of the square by symmetry).
      const cx = (a / 32) * size, cz = (b / 32) * size;
      let count = 0;
      for (let j = -n; j <= n; j++) {
        for (let i = -n; i <= n; i++) {
          const dx = Math.max(i * size - cx, 0, cx - (i + 1) * size), dz = Math.max(j * size - cz, 0, cz - (j + 1) * size);
          if (Math.hypot(dx, dz) < radius) count++;
        }
      }
      most = Math.max(most, count);
    }
  }
  return most;
}

export class GroundPhotos {
  readonly overview: Texture;
  readonly ring: Texture;
  /** The 1 km detail tiles. */
  readonly detail: TileLayer;
  private sharpLayer: TileLayer | null = null;
  private sharpReach: SharpReach | null = null;
  private readonly anisotropy: number;

  /**
   * Load the metadata, the overview and the ring from the first of `baseUrls` that has them (the
   * tiles stream in later). `sharp`: how far to stream the sharp squares, when the set has them
   * (setSharp; null: not at all).
   */
  static async load(
    baseUrls: string[], renderer: WebGLRenderer, onProgress: (fraction: number) => void = () => {},
    sharp: SharpReach | null = SHARP,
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
    private readonly renderer: WebGLRenderer,
    sharp: SharpReach | null,
  ) {
    const anisotropy = (this.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    this.overview = photoTexture(overview, anisotropy);
    this.ring = photoTexture(ring, anisotropy);
    const { core } = meta;
    this.detail = new TileLayer(baseUrl, core, core.tiles, null, DETAIL.radius, DETAIL.slots, anisotropy, renderer);
    this.setSharp(sharp);
  }

  /** The sharp squares near the water: null with the older photos, or while they're off. */
  get sharp(): TileLayer | null {
    return this.sharpLayer;
  }

  /**
   * Stream the sharp squares (when this set has them) out to `reach`, or (null) drop them and free
   * their memory. A new reach starts a new layer, its slots sized to it (the squares come back
   * from the browser's cache); meanwhile the ground and roofs show the detail tiles.
   */
  setSharp(reach: SharpReach | null): void {
    const { core, sharp } = this.meta;
    const want = sharp ? reach : null;
    const same = want && this.sharpReach && want.radius === this.sharpReach.radius;
    if (same || (!want && !this.sharpLayer)) return;
    this.sharpLayer?.dispose();
    this.sharpLayer = null;
    this.sharpReach = want;
    if (want && sharp) {
      this.sharpLayer = new TileLayer(
        this.baseUrl, core, sharp, new Set(sharp.tiles), want.radius, sharpSlots(want.radius, sharp.size), this.anisotropy, this.renderer,
      );
    }
  }

  /** The detail tiles' pixels (RGBA, row 0 north) of tile i, j while it is loaded, else null. */
  tilePixels(i: number, j: number): Uint8Array | null {
    return this.detail.pixels(i, j);
  }

  /**
   * The overview photo's pixels (8 m) over a square of `size` m from (x0, z0), as RGBA with row 0 at
   * the north edge; pixels off the photo have alpha 0. Null where there's no canvas (tests).
   */
  overviewPixels(x0: number, z0: number, size: number): { pixels: Uint8ClampedArray; px: number } | null {
    if (typeof OffscreenCanvas === 'undefined') return null;
    const { minX, minZ, maxX, overview } = this.meta.core;
    const m = (maxX - minX) / overview.width;
    const px = Math.round(size / m);
    const ctx = new OffscreenCanvas(px, px).getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(this.overview.image as ImageBitmap, Math.round((x0 - minX) / m), Math.round((z0 - minZ) / m), px, px, 0, 0, px, px);
    return { pixels: ctx.getImageData(0, 0, px, px).data, px };
  }

  /**
   * The ring photo's pixels (32 m) over a square of `size` m from (x0, z0), as RGBA with row 0 at the
   * north edge; pixels off the photo have alpha 0. Null where there's no canvas (tests).
   */
  ringPixels(x0: number, z0: number, size: number): { pixels: Uint8ClampedArray; px: number } | null {
    if (typeof OffscreenCanvas === 'undefined') return null;
    const { minX, minZ, maxX, maxZ, width } = this.meta.ring;
    const m = (maxX - minX) / width;
    const px = Math.round(size / m);
    const ctx = new OffscreenCanvas(px, px).getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    // Only the part on the photo (a canvas drawn from off an image is left clear there).
    const ax = Math.max(x0, minX), az = Math.max(z0, minZ), bx = Math.min(x0 + size, maxX), bz = Math.min(z0 + size, maxZ);
    if (bx > ax && bz > az) {
      const sx = Math.round((ax - minX) / m), sz = Math.round((az - minZ) / m), w = Math.round((bx - ax) / m), h = Math.round((bz - az) / m);
      ctx.drawImage(this.ring.image as ImageBitmap, sx, sz, w, h, Math.round((ax - x0) / m), Math.round((az - z0) / m), w, h);
    }
    return { pixels: ctx.getImageData(0, 0, px, px).data, px };
  }

  /** Detail tiles in use (for checks). */
  get loadedTiles(): number {
    return this.detail.loaded;
  }

  /** Stream tiles toward the camera, placing at most `places` per layer: call once per frame. */
  update(camera: Vector3, places = 1): void {
    this.detail.update(camera, places);
    this.sharp?.update(camera, places);
  }

  /** Wait until the tiles around `camera` are in (for the loading screen, so no one-per-frame limit). */
  async preload(camera: Vector3, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    this.update(camera, Infinity);
    const total = this.missing;
    while (true) {
      const missing = this.missing;
      onProgress(total ? 1 - missing / total : 1);
      if (!missing) return;
      await new Promise((r) => setTimeout(r, 30));
      this.update(camera, Infinity);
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
