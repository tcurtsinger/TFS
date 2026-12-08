/**
 * Ground material: Lambert with either the aerial photos (see photos.ts) or the painted vertex
 * colors, plus fine brightness noise (bushes, rocks, tree crowns) below what either can carry. The
 * noise fades out with distance, where it would only shimmer.
 *
 * The photos already hold the real sun's light and shade, so they are not lit again: the ground shows
 * the photo's own colors, with only a touch of relief from our sun so the hills still read with the
 * trees and the aircraft, which our sun lights. (Like everything else they go through the tone
 * mapping, which leaves the photo's mid-tones about where they are and deepens its shadows a little.)
 *
 * With roads (roadShader.ts), they're painted over the ground after the noise, so the wet band
 * below darkens a road that runs into the water too.
 *
 * Along the lakes (with a shore map, shoreShader.ts) the ground is wet: darker in a ragged band up to
 * WET_BAND m from the waterline, and darker still under the water, fading out where a pixel is wider
 * than the band would show.
 */
import { MeshLambertMaterial } from 'three';
import type { GroundPhotos } from './photos';
import { GROUND_PHOTO_GLSL, photoLightGlsl, photoUniforms } from './photoShader';
import { SHORE_GLSL, type ShoreUniforms } from './shoreShader';
import { ROAD_GLSL, type RoadUniforms } from './roadShader';

/** The wet band's width on the bank, m from the waterline. */
const WET_BAND = 1.6;

export interface TerrainMaterial {
  material: MeshLambertMaterial;
  /** Show the photos (if any) or the painted colors. */
  setPhotos(on: boolean): void;
  /** Paint the roads (if any) or not. */
  setRoads(on: boolean): void;
}

export function terrainMaterial(photos: GroundPhotos | null, shore?: ShoreUniforms, roads?: RoadUniforms): TerrainMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'terrain';
  const uniforms = photoUniforms(photos);

  material.onBeforeCompile = (shader) => {
    if (photos) Object.assign(shader.uniforms, uniforms);
    if (shore) Object.assign(shader.uniforms, shore);
    if (roads) Object.assign(shader.uniforms, roads);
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
        ${GROUND_PHOTO_GLSL}
        ${ROAD_GLSL}
        #ifdef SHORE_MAP
        ${SHORE_GLSL}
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
        }
        #ifdef ROADS
        {
          // How the position changes to the next pixel (before the road loop: derivatives need every pixel).
          vec2 roadDx = dFdx(vTerrainPos.xz), roadDy = dFdy(vTerrainPos.xz);
          diffuseColor.rgb = roadPaint(diffuseColor.rgb, vTerrainPos.xz, roadDx, roadDy);
        }
        #endif
        #ifdef SHORE_MAP
        {
          // Ground covered by one pixel, m (before any branch: derivatives need every pixel).
          vec2 shorePx = fwidth(vTerrainPos.xz);
          float shown = 1.0 - smoothstep(0.7, 2.5, max(shorePx.x, shorePx.y));
          float sd = shoreDistance(vTerrainPos.xz, 1000.0);
          // Ragged, not ruled: the splash line wanders a little along the bank.
          float rag = (terrainNoise(vTerrainPos.xz / 1.3) - 0.5) * 0.7 + (terrainNoise(vTerrainPos.xz / 5.0) - 0.5) * 0.6;
          float wet = 1.0 - smoothstep(0.35 * ${WET_BAND.toFixed(2)}, ${WET_BAND.toFixed(2)}, sd + rag);
          float under = 1.0 - smoothstep(-0.6, 0.0, sd);
          vec3 c = diffuseColor.rgb;
          // Wet rock and soil: darker, a little richer in colour; the bed darker and greener still.
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          vec3 damp = mix(vec3(l), c, 1.25) * 0.68;
          vec3 bed = mix(vec3(l), c, 0.8) * vec3(0.5, 0.56, 0.52);
          diffuseColor.rgb = mix(c, mix(damp, bed, under), wet * shown);
        }
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `${photoLightGlsl('true')}
      #include <opaque_fragment>`,
    );
    if (photos) shader.defines = { ...shader.defines, GROUND_PHOTOS: '' };
    if (shore) shader.defines = { ...shader.defines, SHORE_MAP: '' };
    if (roads) shader.defines = { ...shader.defines, ROADS: '' };
  };
  // Same program for every terrain chunk; tell three.js the shader differs from plain Lambert.
  material.customProgramCacheKey = () =>
    `${photos ? 'terrain-photos-v2' : 'terrain-detail-v1'}${shore ? '-shore-v1' : ''}${roads ? '-roads-v1' : ''}`;
  return {
    material,
    setPhotos(on: boolean) {
      uniforms.usePhotos.value = photos && on ? 1 : 0;
    },
    setRoads(on: boolean) {
      if (roads) roads.roadsOn.value = on ? 1 : 0;
    },
  };
}
