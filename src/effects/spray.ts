/**
 * Water spray around the floats: bow spray on the takeoff run, a splash on each water touchdown
 * (and a big one on a crash), and prop-blown mist behind the aircraft at high power and low speed.
 * One fixed pool of particles drawn as soft points; nothing is allocated per frame.
 */
import {
  BufferAttribute, BufferGeometry, NormalBlending, Points, ShaderMaterial, Vector3,
  type Object3D,
} from 'three';
import type { Aircraft, World } from '../core/contracts';
import { ULTRALIGHT } from '../aircraft/ultralightConfig';

const MAX = 1_500;
const GRAVITY = 9.81;

/** Float points in aircraft space (bow sides, step) used as emitters. */
const HALF = ULTRALIGHT.floats.halfTrack;
const BOW_Z = -1.5;
const STEP_Z = 0.3;
const FLOAT_Y = -1.25;

const _p = new Vector3();
const _side = new Vector3();
const _fwd = new Vector3();

export class Spray {
  readonly object: Object3D;
  /** Live particles (for tests and debugging). */
  get count(): number {
    return this.live;
  }

  private readonly pos = new Float32Array(MAX * 3);
  private readonly vel = new Float32Array(MAX * 3);
  private readonly age = new Float32Array(MAX);
  private readonly life = new Float32Array(MAX);
  private readonly floor = new Float32Array(MAX);
  /** Start opacity and size per particle. */
  private readonly alpha0 = new Float32Array(MAX);
  private readonly size0 = new Float32Array(MAX);
  /** What is drawn this frame (faded and grown with age). */
  private readonly alpha = new Float32Array(MAX);
  private readonly size = new Float32Array(MAX);
  private readonly geo = new BufferGeometry();
  private readonly material: ShaderMaterial;
  private live = 0;
  private carry = 0;
  private readonly last = new Vector3();
  /** Deterministic pseudo-random sequence. */
  private seed = 12345;

  constructor() {
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geo.setAttribute('alpha', new BufferAttribute(this.alpha, 1));
    this.geo.setAttribute('size', new BufferAttribute(this.size, 1));
    this.geo.setDrawRange(0, 0);
    const material = (this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      // Pixels per meter at 1 m from the camera; set from the real view by setView().
      uniforms: { scale: { value: 600 }, maxSize: { value: 48 } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <logdepthbuf_pars_vertex>
        attribute float alpha;
        attribute float size;
        uniform float scale;
        uniform float maxSize;
        varying float vAlpha;
        void main() {
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(size * scale / -mv.z, 1.0, maxSize);
          gl_Position = projectionMatrix * mv;
          #include <logdepthbuf_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <logdepthbuf_pars_fragment>
        varying float vAlpha;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 d = gl_PointCoord - 0.5;
          float r = dot(d, d) * 4.0;
          if (r > 1.0) discard;
          gl_FragColor = vec4(0.93, 0.96, 1.0, vAlpha * (1.0 - r));
        }`,
    }));
    const points = new Points(this.geo, material);
    points.frustumCulled = false;
    points.renderOrder = 2;
    this.object = points;
  }

  /** Call once per rendered frame after physics. */
  update(dt: number, aircraft: Aircraft, world: World, paused: boolean): void {
    // A jump of more than 100 m in a frame is a reset or a new activity: drop the old spray.
    const p = aircraft.state.position;
    if (this.last.distanceToSquared(p) > 100 * 100) this.live = 0;
    this.last.copy(p);
    if (!paused && dt > 0) {
      this.emit(dt, aircraft, world);
      this.simulate(Math.min(dt, 0.05));
    }
    this.writeAttributes();
  }

  /**
   * Match the view so `size` is the droplet's real size in meters, whatever the pixel ratio or
   * camera field of view. bufferHeight: drawing-buffer pixels; fovDeg: the camera's vertical FOV.
   */
  setView(bufferHeight: number, fovDeg: number): void {
    this.material.uniforms.scale.value = bufferHeight / (2 * Math.tan((fovDeg * Math.PI) / 360));
    // Droplets right at the lens would fill the screen: cap them at ~5% of its height.
    this.material.uniforms.maxSize.value = Math.max(8, bufferHeight * 0.05);
  }

  /** Remove every particle (reset). */
  clear(): void {
    this.live = 0;
    this.writeAttributes();
  }

  // ------------------------------------------------------------------------------------------

  private emit(dt: number, aircraft: Aircraft, world: World): void {
    const s = aircraft.state;
    const o = aircraft.object3d;
    o.updateMatrixWorld();
    const water = world.waterLevelAt(o.position.x, o.position.z);

    for (const e of aircraft.events) {
      if (e.type === 'touchdown' && e.onWater) {
        const n = Math.round(40 + 60 * Math.min(2, e.sinkRate) + 3 * Math.min(20, e.airspeed));
        for (const side of [-1, 1]) this.burst(o, world, side * HALF, STEP_Z, n / 2, 2 + e.sinkRate, s.velocity);
      }
      if (e.type === 'crash' && water !== null) {
        for (const side of [-1, 1]) this.burst(o, world, side * HALF, 0, 160, 6, s.velocity);
      }
    }

    if (!s.onGround || s.crashed || water === null) return;
    const speed = Math.hypot(s.velocity.x, s.velocity.z);
    _fwd.set(0, 0, -1).applyQuaternion(o.quaternion).setY(0).normalize();
    _side.set(-_fwd.z, 0, _fwd.x);

    // Bow spray: strongest ploughing through the hump, lighter once on the step.
    const hump = speed < 3 ? 0 : speed < 11 ? (speed - 3) / 8 : Math.max(0.35, 1 - (speed - 11) / 10);
    let rate = 260 * hump;
    // Prop mist: high power at low speed blows a fan of spray behind the floats.
    const mist = s.throttle > 0.55 && speed < 9 ? (s.throttle - 0.55) * (1 - speed / 9) * 2.2 : 0;
    rate += 160 * mist;
    this.carry += rate * dt;
    while (this.carry >= 1) {
      this.carry -= 1;
      const isMist = this.rand() < (160 * mist) / Math.max(1, rate);
      const side = this.rand() < 0.5 ? -1 : 1;
      if (isMist) {
        _p.set(side * HALF * this.rand(), FLOAT_Y + 0.2, 1.8 + this.rand()).applyMatrix4(o.matrixWorld);
        const back = 6 + 4 * this.rand();
        this.spawn(
          _p, water,
          s.velocity.x * 0.5 - _fwd.x * back + _side.x * side * this.rand() * 2,
          0.8 + this.rand() * 1.5,
          s.velocity.z * 0.5 - _fwd.z * back + _side.z * side * this.rand() * 2,
          1.2 + this.rand(), 0.6 + this.rand() * 0.5, 0.25,
        );
      } else {
        _p.set(side * (HALF + 0.2), FLOAT_Y, BOW_Z + this.rand() * 0.6).applyMatrix4(o.matrixWorld);
        const out = (1.2 + 2.5 * this.rand()) * (0.5 + 0.5 * hump);
        const up = (1.5 + 2.5 * this.rand()) * (0.4 + 0.6 * hump);
        // Spray leaves the hull at a fraction of the hull's speed: it falls behind.
        this.spawn(
          _p, water,
          s.velocity.x * 0.35 + _side.x * side * out,
          up,
          s.velocity.z * 0.35 + _side.z * side * out,
          0.9 + this.rand() * 0.6, 0.25 + this.rand() * 0.25, 0.55,
        );
      }
    }
  }

  private burst(o: Object3D, world: World, x: number, z: number, n: number, power: number, v: Vector3): void {
    _p.set(x, FLOAT_Y, z).applyMatrix4(o.matrixWorld);
    const water = world.waterLevelAt(_p.x, _p.z);
    if (water === null) return;
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const out = power * (0.4 + this.rand());
      this.spawn(
        _p, water,
        v.x * 0.3 + Math.cos(a) * out,
        power * (0.6 + this.rand()),
        v.z * 0.3 + Math.sin(a) * out,
        1 + this.rand() * 0.8, 0.3 + this.rand() * 0.4, 0.7,
      );
    }
  }

  private spawn(p: Vector3, water: number, vx: number, vy: number, vz: number, life: number, size: number, alpha: number): void {
    if (this.live >= MAX) return;
    const i = this.live++;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = Math.max(p.y, water + 0.05);
    this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.age[i] = 0;
    this.life[i] = life;
    this.floor[i] = water;
    this.size0[i] = size;
    this.alpha0[i] = alpha;
  }

  private simulate(dt: number): void {
    const { pos, vel, age, life, floor } = this;
    const drag = Math.exp(-1.6 * dt);
    let i = 0;
    while (i < this.live) {
      age[i] += dt;
      vel[i * 3] *= drag;
      vel[i * 3 + 2] *= drag;
      vel[i * 3 + 1] = vel[i * 3 + 1] * drag - GRAVITY * 0.6 * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (age[i] >= life[i] || pos[i * 3 + 1] < floor[i] - 0.1) {
        this.kill(i);
        continue;
      }
      i++;
    }
  }

  /** Swap the last live particle into slot i. */
  private kill(i: number): void {
    const j = --this.live;
    if (i === j) return;
    for (let k = 0; k < 3; k++) {
      this.pos[i * 3 + k] = this.pos[j * 3 + k];
      this.vel[i * 3 + k] = this.vel[j * 3 + k];
    }
    this.age[i] = this.age[j];
    this.life[i] = this.life[j];
    this.floor[i] = this.floor[j];
    this.size0[i] = this.size0[j];
    this.alpha0[i] = this.alpha0[j];
  }

  private writeAttributes(): void {
    // Fade in quickly, fade out over the life, and grow as the droplets spread.
    const a = this.geo.getAttribute('alpha') as BufferAttribute;
    const sz = this.geo.getAttribute('size') as BufferAttribute;
    for (let i = 0; i < this.live; i++) {
      const t = this.age[i] / this.life[i];
      this.alpha[i] = this.alpha0[i] * (1 - t) * Math.min(1, t * 8);
      this.size[i] = this.size0[i] * (1 + 2.5 * t);
    }
    this.geo.setDrawRange(0, this.live);
    (this.geo.getAttribute('position') as BufferAttribute).needsUpdate = true;
    a.needsUpdate = true;
    sz.needsUpdate = true;
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }
}
