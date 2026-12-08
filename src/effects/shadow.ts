/**
 * The aircraft's shadow on the water and the ground, cast along the sun. As the floats come down to
 * the water their shadow comes in to meet them, so the last few feet of a landing can be judged.
 *
 * The shadow is the aircraft seen from above, in two layers at their own heights (wing, tail and
 * boom; then the floats), drawn as a soft texture. Each frame every vertex of a small grid over each
 * layer is carried along the sun's rays down to the surface, so the shadow leans, stretches and
 * folds over banks and docks as the aircraft banks and climbs. One draw call.
 */
import {
  BufferAttribute, BufferGeometry, DataTexture, DoubleSide, LinearFilter, LinearMipmapLinearFilter, Mesh,
  MeshBasicMaterial, RGBAFormat, UnsignedByteType, Vector3, type Quaternion,
} from 'three';
import type { World } from '../core/contracts';

type Surface = Pick<World, 'heightAt' | 'waterLevelAt'>;

/** Darkness of the shadow on land and on the water (where it shows much less). */
const ON_LAND = 0.5;
const ON_WATER = 0.3;
/** Drawn this far above the surface, m. */
const LIFT = 0.06;
/** Fades out between these distances along the sun's ray from the aircraft, m. */
const FADE_FROM = 150;
const FADE_TO = 300;
/** Texture resolution, m per pixel, and the soft edge, m. */
const CELL = 0.04;
const SOFT = 0.12;
/** Grid over each layer (vertices across and along). */
const GX = 6;
const GZ = 6;

type Shape =
  | { rect: [number, number, number, number] } // minX, maxX, minZ, maxZ (body meters)
  | { line: [number, number, number, number]; r: number }; // x0, z0, x1, z1, radius

interface Layer {
  /** Body-frame height of the layer, m (+y up from the CG). */
  y: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  shapes: Shape[];
}

/** The float ultralight from above (aircraft/ultralightModel.ts): +x right, -z forward. */
export const LAYERS: readonly Layer[] = [
  {
    // Wing at 1.3 m, tail and boom lower: one layer between them.
    y: 1.0, minX: -5.3, maxX: 5.3, minZ: -2.3, maxZ: 4.9,
    shapes: [
      { rect: [-5, 5, -0.75, 0.75] }, // wing
      { rect: [-1.4, 1.4, 3.675, 4.575] }, // stabilizer and elevator
      { line: [0, 3.55, 0, 4.65], r: 0.05 }, // fin and rudder, edge on
      { line: [0, 0.4, 0, 4.15], r: 0.04 }, // tail boom
      { line: [0, -1.9, 0, 0.4], r: 0.04 }, // keel
      { rect: [-0.12, 0.3, 0.36, 0.8] }, // engine and air filter
      { line: [-0.75, 0.84, 0.75, 0.84], r: 0.06 }, // propeller, edge on
      { rect: [-0.25, 0.25, -1.1, -0.5] }, // seat and pilot
      { rect: [-0.22, 0.22, -1.8, -1.1] }, // the pilot's legs
      { line: [0, -1.6, 0, -1.45], r: 0.3 }, // instrument pod and windscreen
    ],
  },
  {
    // The floats, at their centre line.
    y: -1.1, minX: -1.4, maxX: 1.4, minZ: -2.2, maxZ: 2.1,
    shapes: [
      { line: [-1, -1.73, -1, 1.53], r: 0.22 },
      { line: [1, -1.73, 1, 1.53], r: 0.22 },
      { line: [-1, -1.0, 1, -1.0], r: 0.04 }, // spreader bars
      { line: [-1, 0.45, 1, 0.45], r: 0.04 },
    ],
  },
];

/** How much of the shadow covers body point x/z of a layer, 0..1, with a soft edge. */
export function coverage(layer: Layer, x: number, z: number): number {
  let d = Infinity;
  for (const s of layer.shapes) {
    if ('rect' in s) {
      const [x0, x1, z0, z1] = s.rect;
      const dx = Math.max(x0 - x, x - x1), dz = Math.max(z0 - z, z - z1);
      d = Math.min(d, dx > 0 && dz > 0 ? Math.hypot(dx, dz) : Math.max(dx, dz));
    } else {
      const [x0, z0, x1, z1] = s.line;
      const lx = x1 - x0, lz = z1 - z0;
      const t = Math.max(0, Math.min(1, ((x - x0) * lx + (z - z0) * lz) / (lx * lx + lz * lz)));
      d = Math.min(d, Math.hypot(x - x0 - lx * t, z - z0 - lz * t) - s.r);
    }
  }
  return Math.max(0, Math.min(1, 0.5 - d / SOFT));
}

/**
 * Where the sun's ray from point p meets the surface (water, ground, dam or dock deck): the distance
 * along the ray, m. `toSun` is a unit vector toward the sun. Starts from `guess` when given (a
 * neighbouring vertex's answer), else marches down from the point.
 */
export function rayToSurface(p: Vector3, toSun: Vector3, surface: Surface, guess?: number): number {
  const at = (t: number) => {
    const x = p.x - toSun.x * t, z = p.z - toSun.z * t;
    return p.y - toSun.y * t - (surface.waterLevelAt(x, z) ?? surface.heightAt(x, z));
  };
  let lo: number, hi: number;
  if (guess !== undefined) {
    // Bracket the crossing near the guess.
    lo = Math.max(0, guess - 4);
    hi = guess + 4;
    while (lo > 0 && at(lo) < 0) lo = Math.max(0, lo - 8);
    while (at(hi) > 0 && hi < guess + 200) hi += 8;
  } else {
    lo = 0;
    if (at(0) <= 0) return 0;
    hi = 4;
    while (at(hi) > 0 && hi < 2_000) {
      lo = hi;
      hi *= 1.5;
    }
  }
  // Halve the bracket down to a centimetre.
  while (hi - lo > 0.01) {
    const mid = (lo + hi) / 2;
    if (at(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** The soft top views of the layers, one above the other in a texture; each one's u width and v range. */
function shadowTexture(): { texture: DataTexture; u: number[]; v: [number, number][] } {
  const sizes = LAYERS.map((l) => ({ w: Math.ceil((l.maxX - l.minX) / CELL), h: Math.ceil((l.maxZ - l.minZ) / CELL) }));
  const width = Math.max(...sizes.map((s) => s.w));
  const gap = 4;
  const height = sizes.reduce((sum, s) => sum + s.h + gap, 0);
  const data = new Uint8Array(width * height * 4);
  const v: [number, number][] = [];
  let row = 0;
  LAYERS.forEach((layer, n) => {
    const { w, h } = sizes[n];
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const a = Math.round(255 * coverage(layer, layer.minX + (i + 0.5) * CELL, layer.minZ + (j + 0.5) * CELL));
        data.fill(a, ((row + j) * width + i) * 4, ((row + j) * width + i) * 4 + 4);
      }
    }
    v.push([row / height, (row + h) / height]);
    row += h + gap;
  });
  const texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return { texture, u: sizes.map((s) => s.w / width), v };
}

export class AircraftShadow {
  readonly object: Mesh;
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  private readonly toSun: Vector3;
  private readonly guess: number[] = [];

  constructor(sunDirection: Vector3) {
    this.toSun = sunDirection.clone().normalize();
    const { texture, u, v } = shadowTexture();
    const per = GX * GZ;
    const pos = new Float32Array(LAYERS.length * per * 3);
    const uv = new Float32Array(LAYERS.length * per * 2);
    const index: number[] = [];
    LAYERS.forEach((_, n) => {
      for (let j = 0; j < GZ; j++) {
        for (let i = 0; i < GX; i++) {
          const k = n * per + j * GX + i;
          uv[k * 2] = (i / (GX - 1)) * u[n];
          uv[k * 2 + 1] = v[n][0] + (j / (GZ - 1)) * (v[n][1] - v[n][0]);
          if (i < GX - 1 && j < GZ - 1) index.push(k, k + GX, k + 1, k + 1, k + GX, k + GX + 1);
        }
      }
    });
    const geometry = new BufferGeometry();
    this.position = new BufferAttribute(pos, 3);
    this.color = new BufferAttribute(new Float32Array(LAYERS.length * per * 4), 4);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('uv', new BufferAttribute(uv, 2));
    geometry.setAttribute('color', this.color);
    geometry.setIndex(index);
    const material = new MeshBasicMaterial({
      color: 0x000000, alphaMap: texture, vertexColors: true, transparent: true, depthWrite: false,
      // Upside down (a roll past 90°) the projected grid turns over.
      side: DoubleSide,
    });
    this.object = new Mesh(geometry, material);
    this.object.name = 'aircraft shadow';
    // Vertices are placed in world space each frame.
    this.object.frustumCulled = false;
    // Over the water (drawn at 1), with the spray.
    this.object.renderOrder = 2;
  }

  /** Cast the shadow of the aircraft at this pose (its drawn position and attitude). */
  update(pose: { position: Vector3; quaternion: Quaternion }, surface: Surface): void {
    const centre = rayToSurface(pose.position, this.toSun, surface);
    const fade = 1 - smoothstep(FADE_FROM, FADE_TO, centre);
    this.object.visible = fade > 0;
    if (!this.object.visible) return;
    const pos = this.position.array as Float32Array;
    const col = this.color.array as Float32Array;
    const per = GX * GZ;
    LAYERS.forEach((layer, n) => {
      for (let j = 0; j < GZ; j++) {
        for (let i = 0; i < GX; i++) {
          const k = n * per + j * GX + i;
          const x = layer.minX + (i / (GX - 1)) * (layer.maxX - layer.minX);
          const z = layer.minZ + (j / (GZ - 1)) * (layer.maxZ - layer.minZ);
          _p.set(x, layer.y, z).applyQuaternion(pose.quaternion).add(pose.position);
          const t = rayToSurface(_p, this.toSun, surface, this.guess[k] ?? centre);
          this.guess[k] = t;
          const hx = _p.x - this.toSun.x * t, hz = _p.z - this.toSun.z * t;
          const water = surface.waterLevelAt(hx, hz);
          pos[k * 3] = hx;
          pos[k * 3 + 1] = _p.y - this.toSun.y * t + LIFT;
          pos[k * 3 + 2] = hz;
          col[k * 4 + 3] = (water !== null ? ON_WATER : ON_LAND) * fade;
        }
      }
    });
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
  }
}

const _p = new Vector3();

function smoothstep(a: number, b: number, v: number): number {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
