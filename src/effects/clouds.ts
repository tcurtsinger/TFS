/**
 * Fair-weather cumulus over the stronger thermals (placement in weather/cumulus.ts). Each cloud is a
 * dome of soft camera-facing puffs with a flat grey base and sunlit tops, drawn as one instanced
 * mesh, fogged into the haze like the hills. Clouds build and dissolve with their thermals; turning
 * thermals off clears the sky over a few seconds.
 */
import {
  BufferAttribute, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  NormalBlending, ShaderMaterial, UniformsLib, UniformsUtils, Vector3,
} from 'three';
import { cumulusFrom, type Cumulus } from '../weather/cumulus';
import type { ThermalInfo } from '../weather/lakeWeather';

/** Clouds are looked for this far around the camera, m (the haze hides them beyond). */
const RANGE = 15_000;
/** At most this many clouds, nearest first. */
const MAX_CLOUDS = 80;
const MAX_PUFFS = MAX_CLOUDS * 12;
/** Seconds between fresh cloud lists (thermals change over minutes). */
const REFRESH = 1;
/** Seconds for a cloud to appear or clear when it comes or goes from the list. */
const EASE = 2;
/** A camera jump this far (reset, a new activity) shows the new sky at once, m. */
const JUMP = 2_000;

/** What the clouds need from the weather. */
export interface CloudSource {
  thermalsNear(x: number, z: number, range: number): ThermalInfo[];
  readonly settings: { readonly thermals: boolean };
}

interface Shown {
  cloud: Cumulus;
  /** Opacity drawn now, easing toward `target`. */
  alpha: number;
  target: number;
}

export class ThermalClouds {
  readonly object: Mesh;
  private readonly geometry: InstancedBufferGeometry;
  private readonly center: InstancedBufferAttribute;
  private readonly size: InstancedBufferAttribute;
  private readonly alpha: InstancedBufferAttribute;
  private readonly base: InstancedBufferAttribute;
  private readonly shown = new Map<string, Shown>();
  private sinceRefresh = Infinity;
  private readonly lastRefresh = new Vector3(Infinity, 0, Infinity);
  // Scratch for sorting puffs back to front.
  private readonly order: number[] = [];
  private readonly dist = new Float32Array(MAX_PUFFS);
  private readonly px = new Float32Array(MAX_PUFFS);
  private readonly py = new Float32Array(MAX_PUFFS);
  private readonly pz = new Float32Array(MAX_PUFFS);
  private readonly ps = new Float32Array(MAX_PUFFS);
  private readonly pa = new Float32Array(MAX_PUFFS);
  private readonly pb = new Float32Array(MAX_PUFFS);

  constructor(private readonly source: CloudSource) {
    const g = (this.geometry = new InstancedBufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const attr = (n: number) => new InstancedBufferAttribute(new Float32Array(MAX_PUFFS * n), n).setUsage(DynamicDrawUsage);
    g.setAttribute('iCenter', (this.center = attr(3)));
    g.setAttribute('iSize', (this.size = attr(1)));
    g.setAttribute('iAlpha', (this.alpha = attr(1)));
    g.setAttribute('iBase', (this.base = attr(1)));
    g.instanceCount = 0;

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      fog: true,
      uniforms: UniformsUtils.clone(UniformsLib.fog),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 iCenter;
        attribute float iSize;
        attribute float iAlpha;
        attribute float iBase;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vY;
        varying float vBase;
        varying vec2 vSeed;
        void main() {
          vSeed = fract(iCenter.xz * 0.0137);
          // Face the camera: spread the quad along the view's right and up axes.
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vec3 world = iCenter + (right * position.x + up * position.y) * iSize;
          vUv = position.xy;
          // Fade a puff as the camera nears its middle: a flat card would vanish all at once when the
          // camera passes through it, so leaving a cloud would pop from white to clear sky.
          vAlpha = iAlpha * smoothstep(0.4 * iSize, 1.2 * iSize, distance(iCenter, cameraPosition));
          vY = world.y;
          vBase = iBase;
          vec4 mvPosition = viewMatrix * vec4(world, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        varying vec2 vUv;
        varying float vAlpha;
        varying float vY;
        varying float vBase;
        varying vec2 vSeed;
        float cloudHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
        }
        float cloudNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(cloudHash(i), cloudHash(i + vec2(1.0, 0.0)), u.x),
                     mix(cloudHash(i + vec2(0.0, 1.0)), cloudHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          #include <logdepthbuf_fragment>
          // Lumpy edges: the puff's outline wanders with a little noise, different on every puff.
          vec2 q = vUv * 2.2 + vSeed * 37.0;
          float lump = 0.65 * cloudNoise(q) + 0.35 * cloudNoise(q * 2.3);
          float r = length(vUv) + 0.28 * (lump - 0.5);
          float a = (1.0 - smoothstep(0.38, 0.95, r)) * vAlpha;
          // A flat base: nothing below it, softened over a few meters.
          a *= smoothstep(vBase - 6.0, vBase + 25.0, vY);
          if (a < 0.004) discard;
          // Grey underneath, sunlit on top; each puff a little brighter on its upper side.
          float tall = clamp((vY - vBase) / 260.0, 0.0, 1.0);
          float lit = clamp(0.25 * (0.5 + 0.5 * vUv.y) + 0.85 * tall, 0.0, 1.0);
          vec3 color = mix(vec3(0.42, 0.46, 0.53), vec3(1.25, 1.24, 1.2), lit);
          gl_FragColor = vec4(color, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          // Haze last, as three.js's own materials do, so far clouds fade to the same blue as the hills.
          #include <fog_fragment>
        }`,
    });
    this.object = new Mesh(g, material);
    this.object.name = 'cumulus';
    // Puffs are placed in world space by the shader; the mesh itself never moves.
    this.object.frustumCulled = false;
    this.object.renderOrder = 10;
  }

  /** Clouds drawn now (for checks). */
  get count(): number {
    let n = 0;
    for (const s of this.shown.values()) if (s.alpha > 0.01) n++;
    return n;
  }

  /** Call once per rendered frame with the camera's position. */
  update(dt: number, camera: Vector3): void {
    this.sinceRefresh += dt;
    const jumped = Math.hypot(camera.x - this.lastRefresh.x, camera.z - this.lastRefresh.z) > JUMP;
    if (this.sinceRefresh >= REFRESH || jumped) this.refresh(camera, jumped);

    const k = 1 - Math.exp(-dt / EASE);
    for (const [id, s] of this.shown) {
      s.alpha += (s.target - s.alpha) * k;
      if (s.target === 0 && s.alpha < 0.005) this.shown.delete(id);
    }
    this.fill(camera);
  }

  private refresh(camera: Vector3, snap: boolean): void {
    this.sinceRefresh = 0;
    this.lastRefresh.copy(camera);
    const clouds = this.source.settings.thermals
      ? cumulusFrom(this.source.thermalsNear(camera.x, camera.z, RANGE))
          .sort((a, b) => Math.hypot(a.x - camera.x, a.z - camera.z) - Math.hypot(b.x - camera.x, b.z - camera.z))
          .slice(0, MAX_CLOUDS)
      : [];
    if (snap) this.shown.clear();
    for (const s of this.shown.values()) s.target = 0;
    for (const cloud of clouds) {
      const s = this.shown.get(cloud.id);
      if (s) {
        s.cloud = cloud;
        s.target = cloud.opacity;
      } else {
        this.shown.set(cloud.id, { cloud, alpha: snap ? cloud.opacity : 0, target: cloud.opacity });
      }
    }
  }

  /** Every visible puff into the instance buffers, farthest first (they blend over each other). */
  private fill(camera: Vector3): void {
    let n = 0;
    for (const { cloud, alpha } of this.shown.values()) {
      if (alpha <= 0.005) continue;
      for (const p of cloud.puffs) {
        if (n >= MAX_PUFFS) break;
        const x = cloud.x + p.dx, y = cloud.base + p.dy, z = cloud.z + p.dz;
        this.px[n] = x;
        this.py[n] = y;
        this.pz[n] = z;
        this.ps[n] = p.size;
        this.pa[n] = alpha;
        this.pb[n] = cloud.base;
        this.dist[n] = (x - camera.x) ** 2 + (y - camera.y) ** 2 + (z - camera.z) ** 2;
        n++;
      }
    }
    const order = this.order;
    order.length = n;
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((a, b) => this.dist[b] - this.dist[a]);
    const c = this.center.array as Float32Array, s = this.size.array as Float32Array;
    const a = this.alpha.array as Float32Array, b = this.base.array as Float32Array;
    for (let k = 0; k < n; k++) {
      const i = order[k];
      c[3 * k] = this.px[i];
      c[3 * k + 1] = this.py[i];
      c[3 * k + 2] = this.pz[i];
      s[k] = this.ps[i];
      a[k] = this.pa[i];
      b[k] = this.pb[i];
    }
    this.geometry.instanceCount = n;
    // A clear sky: nothing to send (an empty update range would re-send the whole buffer).
    if (n === 0) return;
    for (const attr of [this.center, this.size, this.alpha, this.base]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, n * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
}
