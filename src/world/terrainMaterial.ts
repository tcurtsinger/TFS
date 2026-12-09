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
 *
 * On steep banks (the shore map's slope, from the 8 m lidar grid: the same at every level of detail)
 * the photos give way to layered limestone. Taken from straight above, a photo spreads each pixel down
 * a face by 1 / cos of its slope, so cliffs smear into streaks; from ROCK_FROM to ROCK_FULL degrees the
 * rock takes over: beds a metre or so thick, wandering along the face, each its own tone, with a
 * shadowed ledge at its foot, joints across them and runoff streaks down the face, all fading to their
 * mean where a pixel covers more than they would show. It takes more of our sun's relief than the photo
 * (ROCK_RELIEF), so a face turned from the sun is in shade, as the photos' bluffs are.
 */
import { Color, MeshLambertMaterial } from 'three';
import type { GroundPhotos } from './photos';
import { GROUND_PHOTO_GLSL, photoLightGlsl, photoUniforms } from './photoShader';
import { SHORE_GLSL, type ShoreUniforms } from './shoreShader';
import { ROAD_GLSL, type RoadUniforms } from './roadShader';

/** The wet band's width on the bank, m from the waterline. */
const WET_BAND = 1.6;
/** The limestone on steep banks: from this slope, all rock by this one, degrees. */
const ROCK_FROM = 37;
const ROCK_FULL = 52;
/** Its colour: the photos' pale dry bank (tools/bake-imagery/bed.mjs BANK_DRY), sRGB. */
const ROCK_SRGB = [150, 148, 134] as const;
/** How much of our sun's relief the rock takes (the photo: PHOTO_RELIEF, photoShader.ts). */
const ROCK_RELIEF = 0.85;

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
  const rock = new Color().setRGB(ROCK_SRGB[0] / 255, ROCK_SRGB[1] / 255, ROCK_SRGB[2] / 255, 'srgb');
  const f = (x: number) => x.toFixed(4);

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
        #endif
        // A limestone face's shading along a horizontal axis a (m) at height y: joints across the beds
        // and runoff streaks down the face. sharp: 1 where a pixel shows them, 0 where it doesn't.
        float rockFace(float a, float y, float bed, float sharp, float pixel) {
          float joint = 1.0 - 0.45 * smoothstep(0.86, 0.95, terrainNoise(vec2(a / 1.9, bed * 3.1))) * sharp;
          float streak = 1.0 - 0.34 * smoothstep(0.45, 0.85, terrainNoise(vec2(a / 2.6, y / 22.0)))
            * (1.0 - smoothstep(3.0, 8.0, pixel));
          // Pitted, rough stone (a few decimetres to a metre and a half).
          float rough = terrainNoise(vec2(a / 0.45, y / 0.4)) * 0.45 + terrainNoise(vec2(a / 1.4, y / 1.1)) * 0.55;
          float pits = mix(1.0, mix(0.78, 1.12, rough), sharp);
          return joint * streak * pits;
        }
        // Limestone at p on a face whose (world) normal is n; pixel: ground covered by one pixel, m.
        // Joints and streaks run along the face: worked out along x and along z, blended by which way
        // the face looks (an axis turned with the face would swirl, this far from the origin).
        vec3 limestone(vec3 p, vec3 n, float pixel) {
          float sharp = 1.0 - smoothstep(0.35, 1.4, pixel);
          // Beds from about half a metre to two and a half thick, dipping and wandering a little over
          // tens of metres.
          float y = p.y + (terrainNoise(p.xz / 61.0) - 0.5) * 3.0;
          float t = y / 1.5 + 1.1 * terrainNoise(vec2(y / 4.3, 5.0));
          float bed = floor(t), f = fract(t);
          float tone = terrainHash(vec2(bed, 17.0));
          // Harder beds stand out in ledges, the overhang's shadow at their foot (broken along the face)
          // and their weathered tops lighter; softer ones recess, plainer and darker.
          float hard = step(0.45, tone);
          float lip = 0.1 + 0.14 * tone;
          float under = hard * (1.0 - smoothstep(0.0, lip, f)) * (0.3 + 0.5 * terrainNoise(p.xz / 6.0 + bed * 7.3));
          float top = hard * smoothstep(0.82, 0.97, f) * 0.1;
          float beds = mix(0.95, (1.0 - under + top) * mix(0.78, 1.06, tone), sharp);
          vec2 w = n.xz * n.xz;
          w /= max(w.x + w.y, 1e-4);
          float face = rockFace(p.z, p.y, bed, sharp, pixel) * w.x + rockFace(p.x, p.y, bed, sharp, pixel) * w.y;
          // Weathered grey and soil-stained patches over metres, cream and tan over tens of metres.
          float patch_ = terrainNoise(p.xz / 7.0 + p.y / 9.0);
          float hue = terrainNoise(p.xz / 47.0 + 11.0);
          vec3 base = vec3(${f(rock.r)}, ${f(rock.g)}, ${f(rock.b)}) * mix(vec3(0.95, 0.98, 1.03), vec3(1.06, 0.99, 0.86), hue);
          base *= mix(1.0, mix(0.62, 1.1, patch_), 0.5 + 0.5 * sharp);
          return base * beds * face;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float detailStrength = 1.0;
        float groundRock = 0.0;
        #ifdef GROUND_PHOTOS
        // Ground covered by one pixel, m (outside the branches below: derivatives need every pixel).
        float rockPixel = length(fwidth(vTerrainPos));
        if (usePhotos > 0.5) {
          diffuseColor.rgb = groundPhoto(vTerrainPos.xz);
          detailStrength = 0.5; // the photo has its own texture down to 4 m
          #ifdef SHORE_MAP
          // Steep banks: limestone where the photo would smear down the face.
          groundRock = smoothstep(${f(ROCK_FROM)}, ${f(ROCK_FULL)}, groundSlope(vTerrainPos.xz));
          if (groundRock > 0.0) {
            vec3 rockN = inverseTransformDirection(normalize(vNormal), viewMatrix);
            diffuseColor.rgb = mix(diffuseColor.rgb, limestone(vTerrainPos, rockN, rockPixel), groundRock);
          }
          #endif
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
      `${photoLightGlsl('true', `mix(photoRelief, ${f(ROCK_RELIEF)}, groundRock)`)}
      #include <opaque_fragment>`,
    );
    if (photos) shader.defines = { ...shader.defines, GROUND_PHOTOS: '' };
    if (shore) shader.defines = { ...shader.defines, SHORE_MAP: '' };
    if (roads) shader.defines = { ...shader.defines, ROADS: '' };
  };
  // Same program for every terrain chunk; tell three.js the shader differs from plain Lambert.
  material.customProgramCacheKey = () =>
    `${photos ? 'terrain-photos-v3' : 'terrain-detail-v1'}${shore ? '-shore-v2' : ''}${roads ? '-roads-v1' : ''}`;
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
