/**
 * Draws the wake (logic in wakeTrail.ts): two arms of foam spreading in a V behind the floats, a
 * churned strip straight behind them, and ripple rings. One dynamic mesh laid just above the lake
 * surface, with streaky foam from noise, fogged and tone-mapped like the water around it.
 */
import {
  BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, Mesh, NormalBlending, ShaderMaterial,
  UniformsLib, UniformsUtils, Vector3,
} from 'three';
import type { Aircraft, World } from '../core/contracts';
import {
  HALF_TRACK, STRIP_LIFE, WakeTrail, armAlpha, armSpread, ringNow, stripAlpha, type WakeDrop,
} from './wakeTrail';

/** Foam sits this far above the water so it never fights the surface for depth, m. */
const LIFT = 0.08;
/** Midway between the float sterns, body space (+z is aft). */
const STERN = new Vector3(0, -1.15, 1.6);
/** Vertices: 3 ribbons per drop pair (6 each), and 6 per ring; the boats' trails share the rest. */
const MAX_DROPS = 260;
const MAX_RINGS = 40;
const BOAT_VERTS = 16_000;
const MAX_VERTS = MAX_DROPS * 3 * 6 + MAX_RINGS * 6 + BOAT_VERTS;
/** Past this distance from the camera a boat's wake has only its V, no churned strip, m. */
const STRIP_NEAR = 400;

const _stern = new Vector3();

export class Wake {
  readonly object: Mesh;
  readonly trail = new WakeTrail();
  /** Other trails to draw in the same mesh (the boats'), set by their owner each frame. */
  others: readonly WakeTrail[] = [];
  private camera = new Vector3();
  private readonly geometry = new BufferGeometry();
  private readonly pos = new Float32Array(MAX_VERTS * 3);
  private readonly uv = new Float32Array(MAX_VERTS * 2);
  private readonly alpha = new Float32Array(MAX_VERTS);
  private readonly kind = new Float32Array(MAX_VERTS);
  private n = 0;

  constructor() {
    const g = this.geometry;
    const attr = (a: Float32Array, size: number) => new BufferAttribute(a, size).setUsage(DynamicDrawUsage);
    g.setAttribute('position', attr(this.pos, 3));
    g.setAttribute('uv', attr(this.uv, 2));
    g.setAttribute('alpha', attr(this.alpha, 1));
    g.setAttribute('kind', attr(this.kind, 1));
    g.setDrawRange(0, 0);

    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      // Ribbons wind either way depending on which side of the track they are; draw both faces.
      side: DoubleSide,
      fog: true,
      uniforms: UniformsUtils.clone(UniformsLib.fog),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        attribute float alpha;
        attribute float kind;
        varying vec2 vUv;
        varying float vAlpha;
        varying float vKind;
        varying vec2 vWorld;
        void main() {
          vUv = uv;
          vAlpha = alpha;
          vKind = kind;
          vWorld = position.xz;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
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
        varying float vKind;
        varying vec2 vWorld;
        float foamHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float foamNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(mix(foamHash(i), foamHash(i + vec2(1.0, 0.0)), u.x),
                     mix(foamHash(i + vec2(0.0, 1.0)), foamHash(i + vec2(1.0, 1.0)), u.x), u.y);
        }
        void main() {
          #include <logdepthbuf_fragment>
          float a;
          if (vKind < 0.5) {
            // A ribbon: soft across its width, broken into streaks and patches of foam.
            float across = 4.0 * vUv.x * (1.0 - vUv.x);
            float foam = 0.6 * foamNoise(vWorld * 0.9) + 0.4 * foamNoise(vWorld * 2.7);
            a = vAlpha * across * smoothstep(0.25, 0.75, foam + 0.25 * across);
          } else {
            // A ring: a thin bright band near its edge.
            float r = length(vUv * 2.0 - 1.0);
            a = vAlpha * smoothstep(0.7, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r));
          }
          if (a < 0.004) discard;
          gl_FragColor = vec4(0.9, 0.94, 0.96, a * 0.85);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.object = new Mesh(this.geometry, material);
    this.object.name = 'wake';
    this.object.frustumCulled = false;
    // After the lake (renderOrder 1), so the foam lies on top of it.
    this.object.renderOrder = 2;
  }

  /** Call once per rendered frame, after physics (reads this frame's touchdown events). */
  update(dt: number, aircraft: Aircraft, world: World, paused: boolean, camera?: Vector3): void {
    if (camera) this.camera.copy(camera);
    const s = aircraft.state;
    const p = aircraft.object3d.position;
    _stern.copy(STERN).applyQuaternion(aircraft.object3d.quaternion).add(p);
    const level = world.waterLevelAt(p.x, p.z);
    const touchdowns: { x: number; z: number; sinkRate: number }[] = [];
    for (const e of aircraft.events) if (e.type === 'touchdown' && e.onWater) touchdowns.push(e);
    if (!paused) {
      this.trail.update(dt, {
        x: p.x, z: p.z, sternX: _stern.x, sternZ: _stern.z, vx: s.velocity.x, vz: s.velocity.z,
        onWater: s.onGround && !s.crashed && level !== null, level, touchdowns,
      });
    }
    this.build();
  }

  private build(): void {
    this.n = 0;
    this.drops(this.trail, MAX_DROPS, true);
    for (const t of this.others) {
      const last = t.drops[t.drops.length - 1];
      this.drops(t, Infinity, !last || Math.hypot(last.x - this.camera.x, last.z - this.camera.z) < STRIP_NEAR);
    }
    const { rings, time } = this.trail;
    for (const r of rings.slice(-MAX_RINGS)) {
      const { radius, alpha } = ringNow(r, time);
      if (alpha <= 0.004) continue;
      const y = r.y + LIFT;
      const x0 = r.x - radius, x1 = r.x + radius, z0 = r.z - radius, z1 = r.z + radius;
      this.vert(x0, y, z0, 0, 0, alpha, 1);
      this.vert(x0, y, z1, 0, 1, alpha, 1);
      this.vert(x1, y, z1, 1, 1, alpha, 1);
      this.vert(x0, y, z0, 0, 0, alpha, 1);
      this.vert(x1, y, z1, 1, 1, alpha, 1);
      this.vert(x1, y, z0, 1, 0, alpha, 1);
    }
    const g = this.geometry;
    g.setDrawRange(0, this.n);
    // Nothing on the water: nothing to send (an empty update range would re-send the whole buffer).
    if (this.n === 0) return;
    for (const name of ['position', 'uv', 'alpha', 'kind']) {
      const at = g.getAttribute(name) as BufferAttribute;
      at.clearUpdateRanges();
      at.addUpdateRange(0, this.n * at.itemSize);
      at.needsUpdate = true;
    }
  }

  /** One trail's V (and, near, its churned strip), newest drops first so a full buffer drops the oldest. */
  private drops(trail: WakeTrail, max: number, strip: boolean): void {
    const { drops, time } = trail;
    for (let i = drops.length - 1; i >= Math.max(1, drops.length - max); i--) {
      const a = drops[i - 1], b = drops[i];
      if (a.run !== b.run) continue;
      if (this.n + 18 > MAX_VERTS) return;
      // The two arms of the V, each a band of foam that widens as it spreads.
      for (const side of [-1, 1]) {
        this.ribbon(a, b, (d) => side * armSpread(d, time), (d) => 0.8 + 0.12 * (time - d.born), (d) => armAlpha(d, time));
      }
      // The churned water straight behind the floats.
      if (strip && time - b.born < STRIP_LIFE) {
        this.ribbon(a, b, () => 0, (d) => 2 * HALF_TRACK + 0.5 * (time - d.born), (d) => stripAlpha(d, time));
      }
    }
  }

  /**
   * A band between two drops: centred `offset(d)` m to the right of each drop's track, `width(d)`
   * wide, with opacity `alpha(d)`.
   */
  private ribbon(
    a: WakeDrop, b: WakeDrop,
    offset: (d: WakeDrop) => number, width: (d: WakeDrop) => number, alpha: (d: WakeDrop) => number,
  ): void {
    const aa = alpha(a), ab = alpha(b);
    if (aa <= 0.004 && ab <= 0.004) return;
    const edge = (d: WakeDrop, across: number) => {
      // Right of the track: (−dirZ, dirX).
      const o = offset(d) + (across - 0.5) * width(d);
      return [d.x - d.dirZ * o, d.y + LIFT, d.z + d.dirX * o] as const;
    };
    const [a0, a1, b0, b1] = [edge(a, 0), edge(a, 1), edge(b, 0), edge(b, 1)];
    this.vert(...a0, 0, 0, aa, 0);
    this.vert(...b0, 0, 1, ab, 0);
    this.vert(...b1, 1, 1, ab, 0);
    this.vert(...a0, 0, 0, aa, 0);
    this.vert(...b1, 1, 1, ab, 0);
    this.vert(...a1, 1, 0, aa, 0);
  }

  private vert(x: number, y: number, z: number, u: number, v: number, alpha: number, kind: number): void {
    const i = this.n++;
    if (i >= MAX_VERTS) {
      this.n = MAX_VERTS;
      return;
    }
    this.pos[3 * i] = x;
    this.pos[3 * i + 1] = y;
    this.pos[3 * i + 2] = z;
    this.uv[2 * i] = u;
    this.uv[2 * i + 1] = v;
    this.alpha[i] = alpha;
    this.kind[i] = kind;
  }
}
