/**
 * Aerial photos on the ground (baked by tools/bake-imagery into public/imagery). Three layers:
 *   - 1 km detail tiles at 4 m per pixel, streamed in around the camera into one texture array;
 *   - an overview of the whole detailed area at 8 m, used where no detail tile is loaded;
 *   - the ring of hills around it at 32 m.
 * A small index texture says which array slot holds each detail tile (0 = none), so one terrain
 * material serves every chunk.
 */
import {
  DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, NearestFilter, RedFormat,
  RGBAFormat, SRGBColorSpace, Texture, UnsignedByteType, type Vector3, type WebGLRenderer,
} from 'three';

export interface ImageryMeta {
  version: number;
  credit: string;
  core: {
    minX: number; minZ: number; maxX: number; maxZ: number;
    overview: { file: string; width: number; height: number };
    tiles: { size: number; px: number; nx: number; nz: number; file: string };
  };
  ring: { minX: number; minZ: number; maxX: number; maxZ: number; file: string; width: number; height: number };
}

/** Detail tiles kept on the GPU at once (each 256 KB plus mipmaps). */
const SLOTS = 64;
/** Detail tiles are wanted within this distance of the camera (meters, flat), nearest first. */
const DETAIL_RADIUS = 3_500;
/** Tile downloads in flight at once. */
const PARALLEL = 4;

interface Slot {
  tile: number; // j * nx + i, or -1 when free
}

export class GroundPhotos {
  readonly overview: Texture;
  readonly ring: Texture;
  readonly tiles: DataArrayTexture;
  /** Per detail tile: its slot + 1, or 0 (red channel, nearest). */
  readonly index: DataTexture;
  private readonly indexData: Uint8Array;
  private readonly slots: Slot[] = Array.from({ length: SLOTS }, () => ({ tile: -1 }));
  private readonly loading = new Set<number>();
  private readonly failed = new Set<number>();
  private readonly canvas: OffscreenCanvas;
  private readonly ctx2d: OffscreenCanvasRenderingContext2D;
  private wanted: number[] = [];

  /** Load the metadata, the overview and the ring (the detail tiles stream in later). */
  static async load(
    baseUrl: string, renderer: WebGLRenderer, onProgress: (fraction: number) => void = () => {},
  ): Promise<GroundPhotos> {
    const res = await fetch(`${baseUrl}imagery.json`);
    if (!res.ok) throw new Error(`photos: imagery.json: HTTP ${res.status}`);
    const meta = (await res.json()) as ImageryMeta;
    if (meta.version !== 1) throw new Error(`photos: unsupported version ${meta.version}`);
    let done = 0;
    const step = <T>(p: Promise<T>) => p.then((v) => (onProgress(++done / 2), v));
    const [overview, ring] = await Promise.all([
      step(loadImage(baseUrl + meta.core.overview.file)),
      step(loadImage(baseUrl + meta.ring.file)),
    ]);
    return new GroundPhotos(baseUrl, meta, overview, ring, renderer);
  }

  private constructor(
    private readonly baseUrl: string,
    readonly meta: ImageryMeta,
    overview: ImageBitmap,
    ring: ImageBitmap,
    renderer: WebGLRenderer,
  ) {
    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.overview = photoTexture(overview, anisotropy);
    this.ring = photoTexture(ring, anisotropy);

    const { px, nx, nz } = meta.core.tiles;
    this.tiles = new DataArrayTexture(new Uint8Array(px * px * 4 * SLOTS), px, px, SLOTS);
    this.tiles.format = RGBAFormat;
    this.tiles.type = UnsignedByteType;
    this.tiles.colorSpace = SRGBColorSpace;
    this.tiles.minFilter = LinearMipmapLinearFilter;
    this.tiles.magFilter = LinearFilter;
    this.tiles.generateMipmaps = true;
    this.tiles.anisotropy = anisotropy;
    this.tiles.needsUpdate = true;

    this.indexData = new Uint8Array(nx * nz);
    this.index = new DataTexture(this.indexData, nx, nz, RedFormat, UnsignedByteType);
    this.index.minFilter = this.index.magFilter = NearestFilter;
    this.index.needsUpdate = true;

    this.canvas = new OffscreenCanvas(px, px);
    this.ctx2d = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }

  /** The 4 m pixels (RGBA, row 0 north) of detail tile i, j while it is loaded, else null. */
  tilePixels(i: number, j: number): Uint8Array | null {
    const { nx, nz, px } = this.meta.core.tiles;
    if (i < 0 || j < 0 || i >= nx || j >= nz) return null;
    const slot = this.indexData[j * nx + i] - 1;
    if (slot < 0) return null;
    const bytes = px * px * 4;
    return (this.tiles.image.data as Uint8Array).subarray(slot * bytes, (slot + 1) * bytes);
  }

  /** Detail tiles in use (for checks). */
  get loadedTiles(): number {
    return this.slots.filter((s) => s.tile >= 0).length;
  }

  /** Stream detail tiles toward the camera: call once per frame. */
  update(camera: Vector3): void {
    const { minX, minZ } = this.meta.core;
    const { size, nx, nz } = this.meta.core.tiles;
    const want: { tile: number; d: number }[] = [];
    const i0 = Math.max(0, Math.floor((camera.x - DETAIL_RADIUS - minX) / size));
    const i1 = Math.min(nx - 1, Math.floor((camera.x + DETAIL_RADIUS - minX) / size));
    const j0 = Math.max(0, Math.floor((camera.z - DETAIL_RADIUS - minZ) / size));
    const j1 = Math.min(nz - 1, Math.floor((camera.z + DETAIL_RADIUS - minZ) / size));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x0 = minX + i * size, z0 = minZ + j * size;
        const dx = Math.max(x0 - camera.x, 0, camera.x - x0 - size);
        const dz = Math.max(z0 - camera.z, 0, camera.z - z0 - size);
        const d = Math.hypot(dx, dz);
        if (d < DETAIL_RADIUS) want.push({ tile: j * nx + i, d });
      }
    }
    want.sort((a, b) => a.d - b.d);
    this.wanted = want.slice(0, SLOTS).map((w) => w.tile);
    for (const tile of this.wanted) {
      if (this.loading.size >= PARALLEL) break;
      if (this.indexData[tile] || this.loading.has(tile) || this.failed.has(tile)) continue;
      this.fetchTile(tile);
    }
  }

  /** Wait until the tiles around `camera` are in (for the loading screen). */
  async preload(camera: Vector3, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    this.update(camera);
    const total = this.wanted.length;
    while (true) {
      const missing = this.wanted.filter((t) => !this.indexData[t] && !this.failed.has(t)).length;
      onProgress(total ? 1 - missing / total : 1);
      if (!missing) return;
      await new Promise((r) => setTimeout(r, 30));
      this.update(camera);
    }
  }

  dispose(): void {
    this.overview.dispose();
    this.ring.dispose();
    this.tiles.dispose();
    this.index.dispose();
  }

  private async fetchTile(tile: number): Promise<void> {
    const { nx, px, file } = this.meta.core.tiles;
    const i = tile % nx, j = (tile - i) / nx;
    this.loading.add(tile);
    try {
      const bitmap = await loadImage(this.baseUrl + file.replace('{i}', String(i)).replace('{j}', String(j)));
      this.ctx2d.drawImage(bitmap, 0, 0);
      bitmap.close();
      const pixels = this.ctx2d.getImageData(0, 0, px, px).data;
      const slot = this.freeSlot();
      if (slot < 0) return;
      (this.tiles.image.data as Uint8Array).set(pixels, slot * px * px * 4);
      this.tiles.addLayerUpdate(slot);
      this.tiles.needsUpdate = true;
      this.slots[slot].tile = tile;
      this.indexData[tile] = slot + 1;
      this.index.needsUpdate = true;
    } catch (err) {
      // A missing tile falls back to the overview; say so once.
      this.failed.add(tile);
      console.warn(`photos: tile ${i},${j}:`, err);
    } finally {
      this.loading.delete(tile);
    }
  }

  /** A free slot, or the one holding the tile least wanted now (-1 if all are wanted). */
  private freeSlot(): number {
    const free = this.slots.findIndex((s) => s.tile < 0);
    if (free >= 0) return free;
    const rank = new Map(this.wanted.map((t, k) => [t, k]));
    let worst = -1, worstRank = -1;
    for (let s = 0; s < SLOTS; s++) {
      const r = rank.get(this.slots[s].tile) ?? Infinity;
      if (r > worstRank) {
        worst = s;
        worstRank = r;
      }
    }
    if (worstRank === Infinity || worstRank >= this.wanted.length - 1) {
      this.indexData[this.slots[worst].tile] = 0;
      return worst;
    }
    return -1;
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
