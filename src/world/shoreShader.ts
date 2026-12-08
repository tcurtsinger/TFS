/**
 * The shore map (shoreMap.ts) on the GPU, for the ground's wet band (terrainMaterial.ts) and the
 * water's shallows and lapping (water.ts): one byte per terrain vertex, filtered linearly, so the
 * distance from the waterline is smooth between the 8 m vertices.
 */
import { ClampToEdgeWrapping, DataTexture, LinearFilter, RedFormat, UnsignedByteType, Vector4 } from 'three';
import { SHORE_STEP, type ShoreMap } from './shoreMap';

export interface ShoreUniforms {
  uShoreMap: { value: DataTexture };
  /** Texel-centred: x, z of the corner before vertex (0, 0)'s texel, and 1 / the map's width and depth, m. */
  uShoreBounds: { value: Vector4 };
}

export function shoreUniforms(map: ShoreMap): ShoreUniforms {
  const tex = new DataTexture(map.data, map.nx, map.nz, RedFormat, UnsignedByteType);
  tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
  tex.magFilter = tex.minFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  const half = map.cell / 2;
  return {
    uShoreMap: { value: tex },
    uShoreBounds: { value: new Vector4(map.minX - half, map.minZ - half, 1 / (map.nx * map.cell), 1 / (map.nz * map.cell)) },
  };
}

/** GLSL: `shoreDistance(xz, outside)`, metres from the waterline (land +, water −); `outside` past the map. */
export const SHORE_GLSL = /* glsl */ `
  uniform sampler2D uShoreMap;
  uniform vec4 uShoreBounds;
  float shoreDistance(vec2 xz, float outside) {
    vec2 uv = (xz - uShoreBounds.xy) * uShoreBounds.zw;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return outside;
    return (texture2D(uShoreMap, uv).r * 255.0 - 128.0) * ${SHORE_STEP.toFixed(4)};
  }`;
