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
import { MeshLambertMaterial } from 'three';
import type { GroundPhotos } from './photos';
import { GROUND_PHOTO_GLSL, photoLightGlsl, photoUniforms } from './photoShader';

export interface TerrainMaterial {
  material: MeshLambertMaterial;
  /** Show the photos (if any) or the painted colors. */
  setPhotos(on: boolean): void;
}

export function terrainMaterial(photos: GroundPhotos | null): TerrainMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'terrain';
  const uniforms = photoUniforms(photos);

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
        ${GROUND_PHOTO_GLSL}`,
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
      `${photoLightGlsl('true')}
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
