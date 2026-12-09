/**
 * The aerial photos (photos.ts) in a shader: the uniforms, `groundPhoto(xz)` to sample them at a
 * ground position, and how they are lit. Shared by the ground (terrainMaterial.ts) and the roofs
 * (buildings.ts), so anything that changes how photos are kept or lit changes both.
 *
 * The photos already hold the real sun's light and shade, so they are not lit again: they show
 * their own colors, with only a touch of relief from our sun (a slope's light against flat ground's).
 */
import { DataArrayTexture, DataTexture, RedFormat, Vector2, Vector4 } from 'three';
import type { GroundPhotos } from './photos';

/** Share of our sun's shading laid over the photos (0: the photo as it is; 1: lit again in full). */
const PHOTO_RELIEF = 0.3;
/** Light a slope turned from our sun still gets, as a share of direct sun (keeps the relief gentle). */
const PHOTO_AMBIENT = 0.4;

/** Stand-ins for the sharp layer when the photos have none: one empty slot, and no tile in it. */
const NO_SHARP = (() => {
  const array = new DataArrayTexture(new Uint8Array(4), 1, 1, 1);
  array.needsUpdate = true;
  const index = new DataTexture(new Uint8Array(1), 1, 1, RedFormat);
  index.needsUpdate = true;
  return { array, index };
})();

/** The stand-in index's size: one square, so a lookup never reads past it. */
const ONE_SQUARE = new Vector2(1, 1);

/** The uniforms `GROUND_PHOTO_GLSL` reads (add them to the shader when there are photos). */
export function photoUniforms(photos: GroundPhotos | null) {
  const m = photos?.meta;
  const sharpCount = m?.sharp ? new Vector2(m.sharp.nx, m.sharp.nz) : ONE_SQUARE;
  return {
    usePhotos: { value: photos ? 1 : 0 },
    photoRelief: { value: PHOTO_RELIEF },
    photoAmbient: { value: PHOTO_AMBIENT },
    photoOverview: { value: photos?.overview ?? null },
    photoRing: { value: photos?.ring ?? null },
    photoTiles: { value: photos?.detail.array ?? null },
    photoIndex: { value: photos?.detail.index ?? null },
    // The sharp squares near the water: an empty index, so none, with the older photos or while
    // they are turned off (the low graphics setting). Read each frame, so they follow GroundPhotos.setSharp.
    photoSharp: { get value() { return photos?.sharp?.array ?? NO_SHARP.array; } },
    photoSharpIndex: { get value() { return photos?.sharp?.index ?? NO_SHARP.index; } },
    photoSharpSize: { value: m?.sharp?.size ?? 1 },
    photoSharpCount: { get value() { return photos?.sharp ? sharpCount : ONE_SQUARE; } },
    // minX, minZ, width, depth (meters) of the detailed area and of the ring.
    photoCore: { value: m ? new Vector4(m.core.minX, m.core.minZ, m.core.maxX - m.core.minX, m.core.maxZ - m.core.minZ) : new Vector4() },
    photoRingRect: { value: m ? new Vector4(m.ring.minX, m.ring.minZ, m.ring.maxX - m.ring.minX, m.ring.maxZ - m.ring.minZ) : new Vector4() },
    // Detail tile size (m) and how many there are across.
    photoTileSize: { value: m?.core.tiles.size ?? 1 },
    photoTileCount: { value: m ? new Vector2(m.core.tiles.nx, m.core.tiles.nz) : new Vector2(1, 1) },
  };
}

/** Fragment-shader declarations and `vec3 groundPhoto(vec2 p)`, inside #ifdef GROUND_PHOTOS. */
export const GROUND_PHOTO_GLSL = /* glsl */ `
  #ifdef GROUND_PHOTOS
  uniform float usePhotos;
  uniform float photoRelief;
  uniform float photoAmbient;
  uniform sampler2D photoOverview;
  uniform sampler2D photoRing;
  uniform highp sampler2DArray photoTiles;
  uniform sampler2D photoIndex;
  uniform highp sampler2DArray photoSharp;
  uniform sampler2D photoSharpIndex;
  uniform float photoSharpSize;
  uniform vec2 photoSharpCount;
  uniform vec4 photoCore;
  uniform vec4 photoRingRect;
  uniform float photoTileSize;
  uniform vec2 photoTileCount;

  /**
   * The photo at a ground position: the sharp square if loaded, else the detail tile, else the
   * overview, else the ring.
   */
  vec3 groundPhoto(vec2 p) {
    // Gradients first, outside any branch, so mip levels stay right across tile edges.
    vec2 dpx = dFdx(p), dpy = dFdy(p);
    vec2 cu = (p - photoCore.xy) / photoCore.zw;
    if (all(greaterThanEqual(cu, vec2(0.0))) && all(lessThanEqual(cu, vec2(1.0)))) {
      vec2 s = (p - photoCore.xy) / photoSharpSize;
      ivec2 si = clamp(ivec2(floor(s)), ivec2(0), ivec2(photoSharpCount) - 1);
      float sharpSlot = floor(texelFetch(photoSharpIndex, si, 0).r * 255.0 + 0.5);
      if (sharpSlot > 0.5) {
        return textureGrad(photoSharp, vec3(s - vec2(si), sharpSlot - 1.0), dpx / photoSharpSize, dpy / photoSharpSize).rgb;
      }
      vec2 t = (p - photoCore.xy) / photoTileSize;
      ivec2 ti = clamp(ivec2(floor(t)), ivec2(0), ivec2(photoTileCount) - 1);
      float slot = floor(texelFetch(photoIndex, ti, 0).r * 255.0 + 0.5);
      if (slot > 0.5) {
        return textureGrad(photoTiles, vec3(t - vec2(ti), slot - 1.0), dpx / photoTileSize, dpy / photoTileSize).rgb;
      }
      return textureGrad(photoOverview, cu, dpx / photoCore.zw, dpy / photoCore.zw).rgb;
    }
    vec2 ru = (p - photoRingRect.xy) / photoRingRect.zw;
    return textureGrad(photoRing, ru, dpx / photoRingRect.zw, dpy / photoRingRect.zw).rgb;
  }
  #endif`;

/**
 * Lambert fragment code to put before #include <opaque_fragment>: where `condition` (GLSL) holds,
 * the light is the photo color (diffuseColor) as it is, times a little of our sun's relief (`relief`,
 * GLSL: how much, 0..1; PHOTO_RELIEF unless given).
 */
export function photoLightGlsl(condition: string, relief = 'photoRelief'): string {
  return /* glsl */ `
    #ifdef GROUND_PHOTOS
    if (usePhotos > 0.5 && (${condition})) {
      float relief = 1.0;
      #if NUM_DIR_LIGHTS > 0
        vec3 toSun = directionalLights[0].direction;
        vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
        relief = (max(dot(normal, toSun), 0.0) + photoAmbient) / (max(dot(up, toSun), 0.0) + photoAmbient);
      #endif
      outgoingLight = diffuseColor.rgb * mix(1.0, relief, ${relief});
    }
    #endif`;
}
