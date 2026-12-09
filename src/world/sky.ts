/**
 * Sky, sun and haze. The sky dome's horizon is exactly the haze's color in each direction, so
 * distant hills fade into the sky with no seam. The haze is brighter and warmer toward the sun (its
 * light scattered forward through it) and a little bluer away from it: every fogged material gets
 * that from three.js's fog chunks, patched here (`hazeColor`). A small copy of the sky is baked into
 * an environment map for reflections.
 */
import {
  BackSide, Color, DirectionalLight, FogExp2, HemisphereLight, Mesh, PMREMGenerator, Scene,
  ShaderChunk, ShaderMaterial, SphereGeometry, Vector3, type Texture, type WebGLRenderer,
} from 'three';

/** Afternoon sun in the south-west: compass azimuth and elevation, degrees. */
const SUN_AZIMUTH = 218;
const SUN_ELEVATION = 34;
/** Haze: about 8% at 5 km, 45% at 13 km, 90% at 25 km. */
const FOG_DENSITY = 6e-5;

const ZENITH = 0x3f74b8;
const HORIZON = 0xc6d6e2;
const SUN = 0xfff0d6;
/**
 * The haze toward the sun: this much of the sun's color added looking straight at it, falling off
 * as the cosine to the sun cubed (about a third of it 45° off, none square to it). Away from the
 * sun it dims and blues a little, to AWAY.
 */
const SUN_HAZE = 0.26;
const AWAY = [0.9, 0.95, 1.02] as const;

const SUN_DIRECTION = sunVector(SUN_AZIMUTH, SUN_ELEVATION);

/**
 * GLSL `vec3 hazeColor(vec3 base, vec3 dir)`: the haze's color (base: its mean, linear) looking
 * along `dir` (world space, any length), as `base * hazeTint(dir) + hazeGlow(dir)`. The sun doesn't
 * move, so its direction is a constant.
 */
export const HAZE_GLSL = (() => {
  const f = (x: number) => x.toFixed(5);
  const sun = new Color(SUN), horizon = new Color(HORIZON);
  return /* glsl */ `
  const vec3 HAZE_BASE = vec3(${f(horizon.r)}, ${f(horizon.g)}, ${f(horizon.b)});
  float hazeSun(vec3 dir) {
    return dot(normalize(dir), vec3(${f(SUN_DIRECTION.x)}, ${f(SUN_DIRECTION.y)}, ${f(SUN_DIRECTION.z)}));
  }
  vec3 hazeTint(vec3 dir) {
    return mix(vec3(1.0), vec3(${AWAY.map(f).join(', ')}), max(-hazeSun(dir), 0.0));
  }
  vec3 hazeGlow(vec3 dir) {
    return vec3(${f(sun.r)}, ${f(sun.g)}, ${f(sun.b)}) * (${f(SUN_HAZE)} * pow(max(hazeSun(dir), 0.0), 3.0));
  }
  vec3 hazeColor(vec3 base, vec3 dir) {
    return base * hazeTint(dir) + hazeGlow(dir);
  }`;
})();

// Every fogged material: the view direction in world space, and the haze's color along it. (The
// standard shaders and ours all have mvPosition when they reach fog_vertex.) three.js mixes in the
// fog after tone mapping and output encoding, so the haze goes through both here, as the sky does:
// fully hazed hills are then exactly the sky's horizon.
if (!ShaderChunk.fog_fragment.includes('hazeColor')) {
  ShaderChunk.fog_pars_vertex = ShaderChunk.fog_pars_vertex.replace('varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogDir;');
  ShaderChunk.fog_vertex = ShaderChunk.fog_vertex.replace(
    'vFogDepth = - mvPosition.z;',
    'vFogDepth = - mvPosition.z;\n\tvFogDir = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;',
  );
  ShaderChunk.fog_pars_fragment = ShaderChunk.fog_pars_fragment.replace(
    'varying float vFogDepth;',
    `varying float vFogDepth;\n\tvarying vec3 vFogDir;\n${HAZE_GLSL}`,
  );
  ShaderChunk.fog_fragment = ShaderChunk.fog_fragment.replace(
    'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );',
    [
      'vec3 haze = hazeColor( HAZE_BASE, vFogDir );',
      '#if defined( TONE_MAPPING )',
      '\thaze = toneMapping( haze );',
      '#endif',
      'gl_FragColor.rgb = mix( gl_FragColor.rgb, linearToOutputTexel( vec4( haze, 1.0 ) ).rgb, fogFactor );',
    ].join('\n\t'),
  );
}

export class Sky {
  /** Unit vector toward the sun (world space). */
  readonly sunDirection: Vector3;
  readonly fog: FogExp2;
  /** Prefiltered sky for reflections (water). */
  readonly envMap: Texture;
  private readonly dome: Mesh;

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.sunDirection = SUN_DIRECTION.clone();

    const material = skyMaterial(this.sunDirection);
    this.fog = new FogExp2(HORIZON, FOG_DENSITY);
    scene.fog = this.fog;
    scene.background = null;

    this.dome = new Mesh(new SphereGeometry(1000, 32, 16), material);
    this.dome.name = 'sky';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    scene.add(this.dome);

    const sun = new DirectionalLight(SUN, 2.4);
    sun.name = 'sun';
    sun.position.copy(this.sunDirection).multiplyScalar(1000);
    scene.add(sun, sun.target);
    const ambient = new HemisphereLight(0xbcd2ea, 0x6a5e44, 0.95);
    ambient.name = 'sky light';
    scene.add(ambient);

    // Environment map from the same sky (the dome's shader is placed on the far plane, so its size
    // does not matter; the PMREM cube camera sits at its center).
    const envScene = new Scene();
    envScene.add(new Mesh(new SphereGeometry(10, 32, 16), material));
    const pmrem = new PMREMGenerator(renderer);
    this.envMap = pmrem.fromScene(envScene, 0, 0.1, 100).texture;
    pmrem.dispose();
  }

  update(cameraPosition: Vector3): void {
    this.dome.position.copy(cameraPosition);
  }
}

function skyMaterial(sunDirection: Vector3): ShaderMaterial {
  return new ShaderMaterial({
    name: 'sky',
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    uniforms: {
      zenith: { value: new Color(ZENITH) },
      horizon: { value: new Color(HORIZON) },
      sunColor: { value: new Color(SUN) },
      sunDirection: { value: sunDirection },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDirection;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vDirection = world.xyz - cameraPosition;
        gl_Position = projectionMatrix * viewMatrix * world;
        gl_Position.z = gl_Position.w * 0.99999; // on the far plane, never clipped
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 sunColor;
      uniform vec3 sunDirection;
      varying vec3 vDirection;
      ${HAZE_GLSL}
      void main() {
        vec3 d = normalize(vDirection);
        float up = max(d.y, 0.0);
        // At the horizon the sky is the haze along the same line, so the fogged hills meet it with no
        // seam; the haze's glow toward the sun fades out up the sky.
        vec3 flat_ = vec3(d.x, 0.0, d.z);
        vec3 color = mix(horizon, zenith, pow(up, 0.5)) * hazeTint(flat_) + hazeGlow(flat_) * (1.0 - smoothstep(0.0, 0.35, up));
        float s = max(dot(d, sunDirection), 0.0);
        // Glow around the sun, kept off the horizon so it doesn't outshine the haze there.
        color += sunColor * (pow(s, 8.0) * 0.18 + pow(s, 120.0) * 0.5) * smoothstep(0.0, 0.25, up);
        color += sunColor * smoothstep(0.99975, 0.99988, s) * 30.0;
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/** Unit vector toward the sun from a compass azimuth (0 = north, -z; 90 = east, +x) and elevation, degrees. */
function sunVector(azimuth: number, elevation: number): Vector3 {
  const az = (azimuth * Math.PI) / 180, el = (elevation * Math.PI) / 180;
  return new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}
