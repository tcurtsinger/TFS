/**
 * Ground material: Lambert with the painted vertex colors, plus fine brightness noise (bushes,
 * rocks, tree crowns) that the 16 m vertex colors cannot carry. The noise fades out with distance,
 * where it would only shimmer.
 */
import { MeshLambertMaterial } from 'three';

export function terrainMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true });
  material.name = 'terrain';
  material.onBeforeCompile = (shader) => {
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
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          vec2 p = vTerrainPos.xz;
          float d = terrainNoise(p / 5.0) * 0.45 + terrainNoise(p / 17.0) * 0.35 + terrainNoise(p / 61.0) * 0.2;
          float fade = smoothstep(600.0, 2500.0, distance(vTerrainPos, cameraPosition));
          diffuseColor.rgb *= mix(0.72 + 0.56 * d, 1.0, fade);
        }`,
      );
  };
  // Same program for every terrain chunk; tell three.js the shader differs from plain Lambert.
  material.customProgramCacheKey = () => 'terrain-detail-v1';
  return material;
}
