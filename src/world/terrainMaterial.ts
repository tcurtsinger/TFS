/**
 * Ground material: Lambert with either the aerial photos (see photos.ts) or the painted vertex
 * colors, plus fine brightness noise (bushes, rocks, tree crowns) below what either can carry. The
 * noise fades out with distance, where it would only shimmer.
 *
 * The photos already hold the real sun's light and shade, so they are not lit again: the ground shows
 * the photo's own colors, with only a touch of relief from our sun so the hills still read with the
 * trees and the aircraft, which our sun lights. (Like everything else they go through the tone
 * mapping, which leaves the photo's mid-tones about where they are and deepens its shadows a little.)
 */
import { MeshLambertMaterial, Vector2, Vector4 } from 'three';
import type { GroundPhotos } from './photos';

/** Share of our sun's shading laid over the photos (0: the photo as it is; 1: lit again in full). */
const PHOTO_RELIEF = 0.3;
/** Light a slope turned from our sun still gets, as a share of direct sun (keeps the relief gentle). */
const PHOTO_AMBIENT = 0.4;

export interface TerrainMaterial {
  material: MeshLambertMaterial;
  /** Show the photos (if any) or the painted colors. */
  setPhotos(on: boolean): void;
}

export function terrainMaterial(photos: GroundPhotos | null): TerrainMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'terrain';
  const m = photos?.meta;
  const uniforms = {
    usePhotos: { value: photos ? 1 : 0 },
    photoRelief: { value: PHOTO_RELIEF },
    photoAmbient: { value: PHOTO_AMBIENT },
    photoOverview: { value: photos?.overview ?? null },
    photoRing: { value: photos?.ring ?? null },
    photoTiles: { value: photos?.tiles ?? null },
    photoIndex: { value: photos?.index ?? null },
    // minX, minZ, width, depth (meters) of the detailed area and of the ring.
    photoCore: { value: m ? new Vector4(m.core.minX, m.core.minZ, m.core.maxX - m.core.minX, m.core.maxZ - m.core.minZ) : new Vector4() },
    photoRingRect: { value: m ? new Vector4(m.ring.minX, m.ring.minZ, m.ring.maxX - m.ring.minX, m.ring.maxZ - m.ring.minZ) : new Vector4() },
    // Detail tile size (m) and how many there are across.
    photoTileSize: { value: m?.core.tiles.size ?? 1 },
    photoTileCount: { value: m ? new Vector2(m.core.tiles.nx, m.core.tiles.nz) : new Vector2(1, 1) },
  };

  material.onBeforeCompile = (shader) => {
    if (photos) Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTerrainPos;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vTerrainPos;
        float terrainHash(vec2 p) {
          p = fract(p * vec2(0.1031, 0.1030));
          p += dot(p, p.yx + 33.33);
          return fract((p.x + p.y) * p.x);
        }
        float terrainNoise(vec2 p) {
          vec2 i = mod(floor(p), 1024.0), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(terrainHash(i), terrainHash(mod(i + vec2(1.0, 0.0), 1024.0)), u.x),
            mix(terrainHash(mod(i + vec2(0.0, 1.0), 1024.0)), terrainHash(mod(i + vec2(1.0, 1.0), 1024.0)), u.x),
            u.y);
        }
        #ifdef GROUND_PHOTOS
        uniform float usePhotos;
        uniform float photoRelief;
        uniform float photoAmbient;
        uniform sampler2D photoOverview;
        uniform sampler2D photoRing;
        uniform highp sampler2DArray photoTiles;
        uniform sampler2D photoIndex;
        uniform vec4 photoCore;
        uniform vec4 photoRingRect;
        uniform float photoTileSize;
        uniform vec2 photoTileCount;

        /** The photo at a ground position: detail tile if loaded, else the overview, else the ring. */
        vec3 groundPhoto(vec2 p) {
          // Gradients first, outside any branch, so mip levels stay right across tile edges.
          vec2 dpx = dFdx(p), dpy = dFdy(p);
          vec2 cu = (p - photoCore.xy) / photoCore.zw;
          if (all(greaterThanEqual(cu, vec2(0.0))) && all(lessThanEqual(cu, vec2(1.0)))) {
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
        #endif`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float detailStrength = 1.0;
        #ifdef GROUND_PHOTOS
        if (usePhotos > 0.5) {
          diffuseColor.rgb = groundPhoto(vTerrainPos.xz);
          detailStrength = 0.5; // the photo has its own texture down to 4 m
        }
        #endif
        {
          vec2 p = vTerrainPos.xz;
          float d = terrainNoise(p / 5.0) * 0.45 + terrainNoise(p / 17.0) * 0.35 + terrainNoise(p / 61.0) * 0.2;
          float fade = smoothstep(600.0, 2500.0, distance(vTerrainPos, cameraPosition));
          diffuseColor.rgb *= mix(1.0 + (0.56 * d - 0.28) * detailStrength, 1.0, fade);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `#ifdef GROUND_PHOTOS
      if (usePhotos > 0.5) {
        // The photo as it is, times a little of our sun's relief: a slope's light against flat ground's.
        float relief = 1.0;
        #if NUM_DIR_LIGHTS > 0
          vec3 toSun = directionalLights[0].direction;
          vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
          relief = (max(dot(normal, toSun), 0.0) + photoAmbient) / (max(dot(up, toSun), 0.0) + photoAmbient);
        #endif
        outgoingLight = diffuseColor.rgb * mix(1.0, relief, photoRelief);
      }
      #endif
      #include <opaque_fragment>`,
    );
    if (photos) shader.defines = { ...shader.defines, GROUND_PHOTOS: '' };
  };
  // Same program for every terrain chunk; tell three.js the shader differs from plain Lambert.
  material.customProgramCacheKey = () => (photos ? 'terrain-photos-v2' : 'terrain-detail-v1');
  return {
    material,
    setPhotos(on: boolean) {
      uniforms.usePhotos.value = photos && on ? 1 : 0;
    },
  };
}
