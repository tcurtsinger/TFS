/**
 * Sky, sun and haze. The sky dome's horizon is exactly the fog color, so distant hills fade into
 * the sky with no seam. A small copy of the sky is baked into an environment map for reflections.
 */
import {
  BackSide, Color, DirectionalLight, FogExp2, HemisphereLight, Mesh, PMREMGenerator, Scene,
  ShaderMaterial, SphereGeometry, Vector3, type Texture, type WebGLRenderer,
} from 'three';

/** Afternoon sun in the south-west: compass azimuth and elevation, degrees. */
const SUN_AZIMUTH = 218;
const SUN_ELEVATION = 34;
/** Haze: about 8% at 5 km, 45% at 13 km, 90% at 25 km. */
const FOG_DENSITY = 6e-5;

const ZENITH = 0x3f74b8;
const HORIZON = 0xc6d6e2;
const SUN = 0xfff0d6;

export class Sky {
  /** Unit vector toward the sun (world space). */
  readonly sunDirection: Vector3;
  readonly fog: FogExp2;
  /** Prefiltered sky for reflections (water). */
  readonly envMap: Texture;
  private readonly dome: Mesh;

  constructor(scene: Scene, renderer: WebGLRenderer) {
    const az = (SUN_AZIMUTH * Math.PI) / 180, el = (SUN_ELEVATION * Math.PI) / 180;
    // Compass azimuth: 0 = north (-z), 90 = east (+x).
    this.sunDirection = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));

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
      void main() {
        vec3 d = normalize(vDirection);
        float up = max(d.y, 0.0);
        vec3 color = mix(horizon, zenith, pow(up, 0.5));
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
