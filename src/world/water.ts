/**
 * Lake surfaces: one flat mesh per lake and grid at that lake's level, covering every cell with a
 * corner in the lake (the shore rises through it). Small waves come from two generated normal maps
 * drifting in different directions; the sky is reflected through an environment map.
 */
import {
  BufferAttribute, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, Mesh,
  MeshPhysicalMaterial, RepeatWrapping, RGBAFormat, ShaderChunk, Vector2, type Texture,
} from 'three';
import { lakeId, type LakeMeta, type TerrainGrid } from './terrainData';
import type { Rect } from './terrainChunks';

/** Meters per repeat of the wave textures. */
const WAVE_TILE = 80;
const DRIFT_A = new Vector2(0.011, 0.006);
const DRIFT_B = new Vector2(-0.007, 0.013);

export class Water {
  readonly meshes: Mesh[] = [];
  private readonly material: MeshPhysicalMaterial;
  private readonly mapA: Texture;
  private readonly mapB: Texture;

  constructor(grids: { grid: TerrainGrid; hole?: Rect }[], lakes: LakeMeta[], envMap: Texture) {
    this.mapA = waveNormalMap(1);
    this.mapB = waveNormalMap(2);
    this.mapB.repeat.set(2.7, 2.7);
    this.material = new MeshPhysicalMaterial({
      color: 0x1c4a57,
      roughness: 0.14,
      metalness: 0,
      normalMap: this.mapA,
      normalScale: new Vector2(0.15, 0.15),
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      clearcoatNormalMap: this.mapB,
      clearcoatNormalScale: new Vector2(0.12, 0.12),
      envMap,
      envMapIntensity: 1,
      transparent: true,
      opacity: 0.88,
    });
    this.material.onBeforeCompile = (shader) => {
      shader.fragmentShader = patch(shader.fragmentShader, [
        // Calm the ripples with distance: far away they only shimmer and tile.
        ['#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nfloat waterDetail = 1.0 - 0.85 * smoothstep(150.0, 1800.0, length(vViewPosition));'],
        ['#include <normal_fragment_maps>', patch(ShaderChunk.normal_fragment_maps, [['mapN.xy *= normalScale;', 'mapN.xy *= normalScale * waterDetail;']])],
        ['#include <clearcoat_normal_fragment_maps>', patch(ShaderChunk.clearcoat_normal_fragment_maps, [['clearcoatMapN.xy *= clearcoatNormalScale;', 'clearcoatMapN.xy *= clearcoatNormalScale * waterDetail;']])],
      ]);
    };
    this.material.customProgramCacheKey = () => 'lake-water-v1';
    for (const { grid, hole } of grids) {
      for (const lake of lakes) {
        const geometry = lakeGeometry(grid, lake, hole);
        if (!geometry) continue;
        const mesh = new Mesh(geometry, this.material);
        mesh.name = `${lake.name} water`;
        mesh.renderOrder = 1;
        this.meshes.push(mesh);
      }
    }
  }

  update(dt: number): void {
    this.mapA.offset.addScaledVector(DRIFT_A, dt);
    this.mapB.offset.addScaledVector(DRIFT_B, dt);
    this.mapA.offset.set(this.mapA.offset.x % 1, this.mapA.offset.y % 1);
    this.mapB.offset.set(this.mapB.offset.x % 1, this.mapB.offset.y % 1);
  }

  dispose(): void {
    for (const m of this.meshes) m.geometry.dispose();
    this.material.dispose();
    this.mapA.dispose();
    this.mapB.dispose();
  }
}

/** Replace each `from` in a shader once; fail loudly if three.js changed it. */
function patch(source: string, edits: [string, string][]): string {
  for (const [from, to] of edits) {
    if (!source.includes(from)) throw new Error(`water shader: '${from}' not found`);
    source = source.replace(from, to);
  }
  return source;
}

/** Quads for each row's runs of lake cells (outside `hole`), at the lake's level. */
function lakeGeometry(grid: TerrainGrid, lake: LakeMeta, hole?: Rect): BufferGeometry | null {
  const { nx, nz, cell, water } = grid;
  const inLake = (k: number) => lakeId(water[k]) === lake.id;
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const quad = (x0: number, z0: number, x1: number, z1: number) => {
    const v = pos.length / 3;
    for (const [x, z] of [[x0, z0], [x1, z0], [x0, z1], [x1, z1]]) {
      pos.push(x, lake.level, z);
      uv.push(x / WAVE_TILE, z / WAVE_TILE);
    }
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  };
  for (let j = 0; j < nz - 1; j++) {
    const z0 = grid.minZ + j * cell, z1 = z0 + cell;
    let run = -1;
    for (let i = 0; i <= nx - 1; i++) {
      let wet = false;
      if (i < nx - 1) {
        const k = j * nx + i;
        wet = inLake(k) || inLake(k + 1) || inLake(k + nx) || inLake(k + nx + 1);
        if (wet && hole) {
          const x0 = grid.minX + i * cell;
          wet = !(x0 >= hole.minX && x0 + cell <= hole.maxX && z0 >= hole.minZ && z1 <= hole.maxZ);
        }
      }
      if (wet && run < 0) run = i;
      if (!wet && run >= 0) {
        quad(grid.minX + run * cell, z0, grid.minX + i * cell, z1);
        run = -1;
      }
    }
  }
  if (!idx.length) return null;
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  const normals = new Float32Array(pos.length);
  for (let k = 1; k < normals.length; k += 3) normals[k] = 1;
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geometry.setIndex(pos.length / 3 > 65535 ? new BufferAttribute(new Uint32Array(idx), 1) : new BufferAttribute(new Uint16Array(idx), 1));
  geometry.computeBoundingSphere();
  return geometry;
}

/** A tiling normal map of small crossing waves (integer wave numbers, so it repeats seamlessly). */
function waveNormalMap(seed: number): DataTexture {
  const N = 256;
  const waves: { kx: number; ky: number; a: number; phase: number }[] = [];
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let n = 0; n < 14; n++) {
    const k = 2 + Math.floor(rnd() * 10);
    const angle = rnd() * Math.PI * 2;
    const kx = Math.round(Math.cos(angle) * k), ky = Math.round(Math.sin(angle) * k);
    if (!kx && !ky) continue;
    waves.push({ kx, ky, a: 1 / Math.hypot(kx, ky), phase: rnd() * Math.PI * 2 });
  }
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let du = 0, dv = 0;
      for (const w of waves) {
        const c = Math.cos(2 * Math.PI * (w.kx * x / N + w.ky * y / N) + w.phase) * w.a * 2 * Math.PI;
        du += c * w.kx;
        dv += c * w.ky;
      }
      const nxv = -du * 0.08, nyv = -dv * 0.08, len = Math.hypot(nxv, nyv, 1);
      const p = (y * N + x) * 4;
      data[p] = Math.round((nxv / len * 0.5 + 0.5) * 255);
      data[p + 1] = Math.round((nyv / len * 0.5 + 0.5) * 255);
      data[p + 2] = Math.round((1 / len * 0.5 + 0.5) * 255);
      data[p + 3] = 255;
    }
  }
  const tex = new DataTexture(data, N, N, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}
