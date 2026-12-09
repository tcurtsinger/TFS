/**
 * Lake surfaces: one flat mesh per lake and grid at that lake's level, covering every cell with a
 * corner in the lake (the shore rises through it). Small waves come from two generated normal maps
 * drifting downwind. They reflect the sky through an environment map, or on high graphics the lake's
 * mirror image of everything above the water (reflection.ts): shores, trees, docks, boats, the aircraft.
 *
 * The water shows the wind (waterWind.ts): glassy in a calm, rougher and darker as the wind rises,
 * darker cat's-paws where the weather's gusts are (the shader runs the weather's own gust noise, so a
 * patch on the water is a gust in the air above it), glassy water under windward banks and in coves the
 * wind can't reach, and whitecaps from about 11 kn.
 *
 * At the shore (with a shore map, shoreShader.ts) the water clears over the shallows so the bed shows,
 * its edge softens into the bank, and foam laps at the waterline: lines running in and a swash at the
 * edge, stronger as the wind roughens the water, faint in a glassy cove.
 */
import {
  BufferAttribute, BufferGeometry, ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter,
  Mesh, MeshPhysicalMaterial, RedFormat, RepeatWrapping, RGBAFormat, ShaderChunk, UnsignedByteType, Vector2,
  Vector4, type Texture,
} from 'three';
import { lakeId, type LakeMeta, type TerrainGrid } from './terrainData';
import type { Rect } from './terrainChunks';
import type { World } from '../core/contracts';
import type { GustField } from '../weather/lakeWeather';
import { SHORE_GLSL, type ShoreUniforms } from './shoreShader';
import type { MirrorUniforms } from './reflection';
import {
  FULL_ROUGH_WIND, GLASSY_WIND, WHITECAP_FROM, WHITECAP_FULL, WHITECAP_MAX, buildFetchMap, type FetchMap,
} from './waterWind';

/** Meters per repeat of the wave textures. */
const WAVE_TILE = 80;
/** The finer clearcoat waves repeat this many times per WAVE_TILE, and run this far off the wind, rad. */
const FINE_REPEAT = 2.7;
const FINE_TURN = 0.45;
/** Gust eddies over the water, m (lakeWeather.ts GUST_SCALE_OPEN), and the gust height the water shows. */
const GUST_SCALE = 160;
const GUST_HEIGHT = 10;
/** Cat's-paws are drawn this much stronger than the gust itself, so a pilot can read them. */
const PATCH_GAIN = 1.5;
/** Rebuild the shelter map when the wind turns more than this, rad. */
const REFETCH_TURN = 0.035;
/** The shallows the bed shows through, and the band foam laps in, m out from the waterline. */
const SHALLOWS = 7;
const LAP_BAND = 2.4;

/**
 * The lake's mirror image (reflection.ts). `mirrorSeen(n)`: what the water shows along the eye's ray
 * reflected about the (view-space) normal n, read where that ray is uMirrorReach past the water (less
 * for water nearer the eye). On flat water that is exactly the mirror image where the water is; the
 * ripples' tilt moves it about, more for a steeper slope. The reach is short (a few metres) because the
 * wave maps are steeper than real calm water: glassy water stays a clear mirror, and a breeze breaks
 * the reflection up.
 */
const MIRROR_GLSL = /* glsl */ `
  uniform sampler2D uMirror;
  uniform mat4 uMirrorMatrix;
  uniform float uMirrorLevel;
  uniform float uMirrorOn;
  uniform float uMirrorReach;
  vec3 mirrorSeen(vec3 viewNormal) {
    vec3 eye = vWaterPos - cameraPosition;
    float far_ = length(eye);
    vec3 ray = reflect(eye / far_, inverseTransformDirection(viewNormal, viewMatrix));
    ray.y = abs(ray.y);
    vec4 m = uMirrorMatrix * vec4(vWaterPos + ray * min(far_, uMirrorReach), 1.0);
    return textureLod(uMirror, m.xy / max(m.w, 1e-3), 0.0).rgb;
  }
`;

/** The weather's gust noise (weather/noise.ts hash3, valueNoise3, fbm3), exactly, in GLSL. */
const GUST_GLSL = /* glsl */ `
  uniform vec2 uWindToward;
  uniform float uWind10;
  uniform float uGustSigma;
  uniform vec2 uGustOffset;
  uniform float uGustTime;
  uniform float uWaterTime;
  uniform sampler2D uFetchMap;
  uniform float uWaterDebug;
  uniform vec4 uFetchBounds;
  varying vec3 vWaterPos;
  float wHash(int i, int j, int k) {
    uint h = uint(i) * 0x27d4eb2du ^ uint(j) * 0x165667b1u ^ uint(k) * 0x9e3779b1u;
    h = (h ^ (h >> 15u)) * 0x85ebca6bu;
    h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
    h ^= h >> 16u;
    return float(h) * (1.0 / 4294967296.0);
  }
  float wValue(vec3 p, int seed) {
    vec3 fl = floor(p);
    ivec3 i = ivec3(fl);
    vec3 f = p - fl;
    f = f * f * (3.0 - 2.0 * f);
    int s = seed * 1013;
    float v000 = wHash(i.x + s, i.y, i.z) * 2.0 - 1.0;
    float v100 = wHash(i.x + 1 + s, i.y, i.z) * 2.0 - 1.0;
    float v010 = wHash(i.x + s, i.y + 1, i.z) * 2.0 - 1.0;
    float v110 = wHash(i.x + 1 + s, i.y + 1, i.z) * 2.0 - 1.0;
    float v001 = wHash(i.x + s, i.y, i.z + 1) * 2.0 - 1.0;
    float v101 = wHash(i.x + 1 + s, i.y, i.z + 1) * 2.0 - 1.0;
    float v011 = wHash(i.x + s, i.y + 1, i.z + 1) * 2.0 - 1.0;
    float v111 = wHash(i.x + 1 + s, i.y + 1, i.z + 1) * 2.0 - 1.0;
    float y0 = mix(mix(v000, v100, f.x), mix(v010, v110, f.x), f.y);
    float y1 = mix(mix(v001, v101, f.x), mix(v011, v111, f.x), f.y);
    return mix(y0, y1, f.z);
  }
  float wFbm(vec3 p, int seed) {
    return wValue(p, seed) + 0.5 * wValue(p * 2.03 + vec3(17.1, -5.3, 9.7), seed + 7);
  }`;

export class Water {
  readonly meshes: Mesh[] = [];
  private readonly material: MeshPhysicalMaterial;
  private readonly mapA: Texture;
  private readonly mapB: Texture;
  /** What the shader knows of the wind, set each frame from the weather. */
  private readonly uniforms = {
    uWindToward: { value: new Vector2(0, 1) },
    uWind10: { value: 3 },
    uGustSigma: { value: 0 },
    uGustOffset: { value: new Vector2() },
    uGustTime: { value: 0 },
    uWaterTime: { value: 0 },
    uFetchMap: { value: null as Texture | null },
    uFetchBounds: { value: new Vector4(0, 0, 1, 1) },
    uWaterDebug: { value: 0 },
  };

  /** Dev check: 0 normal, 1 shows the shelter map, 2 the local wind the water shows. */
  set debug(mode: number) {
    this.uniforms.uWaterDebug.value = mode;
  }
  private fetchMap: DataTexture | null = null;
  /** The wind direction the shelter map was built for. */
  private fetchFor = new Vector2(Number.NaN, Number.NaN);
  private readonly field: GustField = { towardX: 0, towardZ: 1, speed10: 3, sigma: 0, time: 0 };

  constructor(
    grids: { grid: TerrainGrid; hole?: Rect }[],
    lakes: LakeMeta[],
    envMap: Texture,
    /** The detailed area, where coves and banks are sheltered from the wind. */
    private readonly shelterBounds?: Rect,
    /** Distance from the waterline over the detailed area (no shore effects without it). */
    shore?: ShoreUniforms,
    /** The lake's mirror image (reflection.ts): reflected in place of the sky where it is on. */
    mirror?: MirrorUniforms,
  ) {
    this.mapA = waveNormalMap(1);
    this.mapB = waveNormalMap(2);
    this.mapB.repeat.set(FINE_REPEAT, FINE_REPEAT);
    this.material = new MeshPhysicalMaterial({
      color: 0x1c4a57,
      roughness: 0.14,
      metalness: 0,
      normalMap: this.mapA,
      // The shader sets the ripple strength from the wind (normalScale and its clearcoat twin are 1).
      normalScale: new Vector2(1, 1),
      clearcoat: 1,
      clearcoatRoughness: 0.04,
      clearcoatNormalMap: this.mapB,
      clearcoatNormalScale: new Vector2(1, 1),
      envMap,
      envMapIntensity: 1,
      transparent: true,
      opacity: 0.88,
    });
    this.uniforms.uFetchMap.value = this.blankFetch();
    const glsl = (v: number) => v.toFixed(4);
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      if (shore) {
        Object.assign(shader.uniforms, shore);
        shader.defines = { ...shader.defines, SHORE_MAP: '' };
      }
      if (mirror) {
        Object.assign(shader.uniforms, mirror);
        shader.defines = { ...shader.defines, LAKE_MIRROR: '' };
      }
      shader.vertexShader = patch(shader.vertexShader, [
        ['#include <common>', '#include <common>\nvarying vec3 vWaterPos;'],
        ['#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'],
      ]);
      shader.fragmentShader = patch(shader.fragmentShader, [
        ['#include <common>', `#include <common>\n${GUST_GLSL}\n#ifdef SHORE_MAP\n${SHORE_GLSL}\n#endif\n#ifdef LAKE_MIRROR\n${MIRROR_GLSL}\n#endif`],
        [
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
          // Calm the ripples with distance: far away they only shimmer and tile.
          float waterDetail = 1.0 - 0.85 * smoothstep(150.0, 1800.0, length(vViewPosition));
          // The wind on the water here: the mean wind, the weather's own gust here (10 m up), the shelter.
          vec3 gustAt = vec3(
            vWaterPos.x / ${glsl(GUST_SCALE)} - uGustOffset.x,
            (vWaterPos.y + ${glsl(GUST_HEIGHT)}) / ${glsl(GUST_SCALE)},
            vWaterPos.z / ${glsl(GUST_SCALE)} - uGustOffset.y + uGustTime);
          float gust = uGustSigma > 0.0 ? wFbm(gustAt, 1) : 0.0;
          vec2 fetchUv = (vWaterPos.xz - uFetchBounds.xy) / uFetchBounds.zw;
          float shelter = any(lessThan(fetchUv, vec2(0.0))) || any(greaterThan(fetchUv, vec2(1.0))) ? 1.0 : texture2D(uFetchMap, fetchUv).r;
          float localWind = max(0.0, uWind10 + uGustSigma * gust * ${glsl(PATCH_GAIN)}) * shelter;
          float waterRough = smoothstep(${glsl(GLASSY_WIND)}, ${glsl(FULL_ROUGH_WIND)}, localWind);`,
        ],
        ['#include <normal_fragment_maps>', patch(ShaderChunk.normal_fragment_maps, [['mapN.xy *= normalScale;', 'mapN.xy *= normalScale * waterDetail * mix(0.02, 0.32, waterRough);']])],
        ['#include <clearcoat_normal_fragment_maps>', patch(ShaderChunk.clearcoat_normal_fragment_maps, [['clearcoatMapN.xy *= clearcoatNormalScale;', 'clearcoatMapN.xy *= clearcoatNormalScale * waterDetail * mix(0.015, 0.26, waterRough);']])],
        [
          '#include <lights_fragment_maps>',
          /* glsl */ `#include <lights_fragment_maps>
          #ifdef LAKE_MIRROR
          // The mirror image in place of the sky, on the lake it was drawn for.
          if (uMirrorOn > 0.5 && abs(vWaterPos.y - uMirrorLevel) < 0.5) {
            radiance = mirrorSeen(geometryNormal) * envMapIntensity;
            clearcoatRadiance = mirrorSeen(geometryClearcoatNormal) * envMapIntensity;
          }
          #endif`,
        ],
        [
          '#include <aomap_fragment>',
          /* glsl */ `#include <aomap_fragment>
          {
            // Rough water reflects less of the bright sky: wind lanes read darker, and a gust darker still
            // (cat's-paws), even far off where the ripples themselves have faded.
            // Stronger in gustier weather (sigma against the mean wind: 0.15 light, 0.32 strong).
            float pawGain = 0.35 * (0.3 + 2.0 * min(0.35, uGustSigma / max(uWind10, 1.5)));
            float paw = uGustSigma > 0.0 ? clamp(gust / 1.1, -1.0, 1.0) : 0.0;
            float sheen = mix(1.0, 0.6, waterRough) * (1.0 - pawGain * paw * shelter);
            reflectedLight.indirectSpecular *= sheen;
            clearcoatSpecularIndirect *= sheen;
          }`,
        ],
        [
          '#include <opaque_fragment>',
          /* glsl */ `{
            // Whitecaps: short crests across the wind, coming and going; far off, just a paler lake.
            // Ground covered by one pixel, m (outside the branch below: derivatives need every pixel).
            float pixel = length(fwidth(vWaterPos.xz));
            float cover = ${glsl(WHITECAP_MAX)} * smoothstep(${glsl(WHITECAP_FROM)}, ${glsl(WHITECAP_FULL)}, localWind);
            float foam = 0.0;
            if (cover > 0.0) {
              vec2 wd = uWindToward, wp = vec2(-wd.y, wd.x);
              vec2 q = vec2(dot(vWaterPos.xz, wd), dot(vWaterPos.xz, wp)); // along and across the wind, m
              vec3 crest = vec3(q.x / 2.0, q.y / 5.0, uWaterTime * 0.7);
              float n = wValue(crest, 5) * 0.7 + wValue(crest * 2.1 + 3.3, 6) * 0.3;
              float edge = 1.0 - 9.0 * cover;
              // Lace: fine streaks along the wind break each patch up; where a pixel covers more than
              // they do, just their mean.
              float lace = wValue(vec3(q.x / 0.9, q.y / 0.35, uWaterTime * 1.1), 7) * 0.6
                + wValue(vec3(q.x / 0.35, q.y / 0.2, uWaterTime * 1.7), 8) * 0.4;
              float detail = 1.0 - smoothstep(0.12, 0.5, pixel);
              lace = mix(0.55, smoothstep(-0.35, 0.45, lace), detail);
              // Ragged edges: the lace pushes the crest's outline in and out.
              n += (lace - 0.55) * 0.16 * detail;
              // The breaking crest, and the spent foam round it in streaks.
              float crestFoam = smoothstep(edge, edge + 0.07, n) * mix(0.35, 0.95, lace);
              float spent = smoothstep(edge - 0.16, edge - 0.01, n) * 0.4 * lace * lace;
              float near = 1.0 - smoothstep(250.0, 1400.0, length(vViewPosition));
              foam = mix(cover * 0.5, max(crestFoam, spent), near);
            }
            #ifdef SHORE_MAP
            {
              // Metres out from the waterline (past the detailed area: open water).
              float out_ = -shoreDistance(vWaterPos.xz, -1000.0);
              float shown = 1.0 - smoothstep(0.4, 1.4, pixel);
              // The shallows: clearer, and a little greener, so the bed shows; the edge itself fades
              // into the bank instead of ending in a line.
              float shallow = 1.0 - smoothstep(0.0, ${glsl(SHALLOWS)}, out_);
              outgoingLight *= mix(vec3(1.0), vec3(0.86, 1.04, 0.96), shallow * 0.6);
              float thin = mix(1.0, 0.55, shallow);
              diffuseColor.a *= thin * smoothstep(-0.05, 0.5, out_);
              // The thinner water lets the bed show, but what the surface reflects stays as strong (the
              // alpha would scale it with the rest): add back what it takes off the reflection.
              outgoingLight += (reflectedLight.indirectSpecular + clearcoatSpecularIndirect) * (1.0 / thin - 1.0);
              // Lapping: lines running in to the shore, broken along it, and the swash at the edge;
              // stronger on rougher water, faint in a glassy cove.
              float along = wValue(vec3(vWaterPos.xz / 3.5, uWaterTime * 0.12), 9) * 0.5 + 0.5;
              float lap = sin(out_ * 2.6 + uWaterTime * 1.7 + along * 5.0) * 0.5 + 0.5;
              float lines = smoothstep(0.8, 0.96, lap) * (1.0 - smoothstep(0.4, ${glsl(LAP_BAND)}, out_)) * along;
              float reach = 0.35 + 0.3 * (sin(uWaterTime * 1.1 + along * 6.0) * 0.5 + 0.5);
              float swash = 1.0 - smoothstep(0.05, reach, out_);
              float swell = mix(0.3, 1.0, waterRough) * shelter;
              foam = max(foam, max(lines * 0.75, swash * mix(0.5, 0.9, along)) * mix(0.35, 1.0, swell) * shown);
            }
            #endif
            outgoingLight = mix(outgoingLight, vec3(0.7, 0.74, 0.76), foam);
            diffuseColor.a = mix(diffuseColor.a, 1.0, foam);
            // Dev check (window.tfs.world.water.debug): 1 shows the shelter, 2 the local wind (0..15 m/s).
            if (uWaterDebug > 0.5) {
              float v = uWaterDebug < 1.5 ? shelter : localWind / 15.0;
              outgoingLight = vec3(v, v, v);
              diffuseColor.a = 1.0;
            }
          }
          #include <opaque_fragment>`,
        ],
      ]);
    };
    this.material.customProgramCacheKey = () => `lake-water-v3${shore ? '-shore-v2' : ''}${mirror ? '-mirror-v1' : ''}`;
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

  /**
   * Call once per frame. `weather` gives the wind the water shows; `world` the lake and banks for the
   * shelter map (rebuilt when the wind turns).
   */
  update(dt: number, weather?: { gustField?(out?: GustField): GustField } | null, world?: Pick<World, 'waterLevelAt' | 'heightAt'>): void {
    const f = weather?.gustField ? weather.gustField(this.field) : this.field;
    const u = this.uniforms;
    u.uWindToward.value.set(f.towardX, f.towardZ);
    u.uWind10.value = f.speed10;
    u.uGustSigma.value = f.sigma;
    // The gust field's drift, in eddies (small numbers, so the shader keeps its precision).
    u.uGustOffset.value.set((f.towardX * f.speed10 * f.time) / GUST_SCALE, (f.towardZ * f.speed10 * f.time) / GUST_SCALE);
    u.uGustTime.value = f.time * 0.05;
    u.uWaterTime.value = f.time;
    // Ripples drift downwind, faster in a stronger wind; the finer set runs a little off the wind.
    const speed = 0.4 + 0.18 * f.speed10;
    const c = Math.cos(FINE_TURN), s = Math.sin(FINE_TURN);
    this.mapA.offset.x = (this.mapA.offset.x - (f.towardX * speed * dt) / WAVE_TILE) % 1;
    this.mapA.offset.y = (this.mapA.offset.y - (f.towardZ * speed * dt) / WAVE_TILE) % 1;
    const fine = (1.3 * speed * dt * FINE_REPEAT) / WAVE_TILE;
    this.mapB.offset.x = (this.mapB.offset.x - (f.towardX * c - f.towardZ * s) * fine) % 1;
    this.mapB.offset.y = (this.mapB.offset.y - (f.towardX * s + f.towardZ * c) * fine) % 1;
    if (world && this.shelterBounds && f.speed10 > 0.1) {
      const turned = Math.acos(Math.max(-1, Math.min(1, f.towardX * this.fetchFor.x + f.towardZ * this.fetchFor.y)));
      if (!(turned < REFETCH_TURN)) this.setShelter(buildFetchMap(this.shelterBounds, f.towardX, f.towardZ, (x, z) => world.waterLevelAt(x, z), (x, z) => world.heightAt(x, z)), f);
    }
  }

  private setShelter(map: FetchMap, f: GustField): void {
    this.fetchFor.set(f.towardX, f.towardZ);
    const tex = new DataTexture(map.data, map.nx, map.nz, RedFormat, UnsignedByteType);
    tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
    tex.magFilter = tex.minFilter = LinearFilter;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    this.fetchMap?.dispose();
    this.fetchMap = tex;
    this.uniforms.uFetchMap.value = tex;
    this.uniforms.uFetchBounds.value.set(map.minX, map.minZ, map.nx * map.cell, map.nz * map.cell);
  }

  /** Open water everywhere until the first shelter map is built. */
  private blankFetch(): DataTexture {
    const tex = new DataTexture(new Uint8Array([255]), 1, 1, RedFormat, UnsignedByteType);
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    return tex;
  }

  dispose(): void {
    for (const m of this.meshes) m.geometry.dispose();
    this.material.dispose();
    this.mapA.dispose();
    this.mapB.dispose();
    this.fetchMap?.dispose();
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
