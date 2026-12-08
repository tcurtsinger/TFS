/**
 * Three cameras, cycled with C / gamepad Y:
 *  - chase:   behind the aircraft, swinging round smoothly as it turns; the horizon stays level.
 *  - cockpit: the pilot's eye (aircraft.eyeOffset), turning and rolling with the aircraft.
 *  - orbit:   a free camera circling the aircraft; it stays where you leave it. Works while paused.
 * Drag the mouse or use the right stick to look around; the wheel zooms the chase and orbit cameras.
 * Every camera follows aircraft.object3d (the smoothed render transform), never the physics state.
 * Photo mode swaps in a free camera (setPhoto): it starts where the view was and flies on the
 * keys or sticks (LookInput.move*), looks with drag or the right stick, and zooms with the wheel.
 * The chase and cockpit cameras shake with state.buffet (stall buffet, water chop) and bob with
 * state.gLoad, unless the Camera shake setting is off.
 */
import { Euler, MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import type { Aircraft, CameraRig, World } from '../core/contracts';
import { settings } from '../core/settings';
import type { LookInput } from '../input/gameInput';

export type CameraMode = 'chase' | 'cockpit' | 'orbit';
const MODES: CameraMode[] = ['chase', 'cockpit', 'orbit'];

/** Radians per pixel of mouse drag. */
const DRAG_RATE = 0.005;
/** Radians per second at full right-stick deflection (chase and orbit). */
const STICK_RATE = 2.2;
/** Cockpit: right stick maps straight to a view angle, up to these limits. */
const COCKPIT_MAX_YAW = MathUtils.degToRad(150);
const COCKPIT_MAX_PITCH = MathUtils.degToRad(60);
/** Seconds for the chase camera to swing round behind the aircraft. */
const CHASE_YAW_LAG = 0.45;
/** Seconds for a released look to ease back to centre. */
const LOOK_RETURN = 0.35;
/** Keep cameras this far above the ground or water, meters. */
const CLEARANCE = 1.5;
/** Photo camera: speed, m/s (×4 with Shift/RB), and how far the wheel zooms (field of view, degrees). */
const FREE_SPEED = 15;
const FREE_FOV_MIN = 15;
const FREE_FOV_MAX = 90;
/** Shake at full buffet, rad: the cockpit is bolted to the airframe; the chase camera only feels it. */
const SHAKE_COCKPIT = MathUtils.degToRad(0.9);
const SHAKE_CHASE = MathUtils.degToRad(0.4);
/** Bob per g above 1, m: the pilot's eye sinks into the seat; the chase camera lags below a pull-up. */
const BOB_COCKPIT = 0.035;
const BOB_CHASE = 0.3;
/** Seconds for shake and bob to follow buffet and g (and to die away on pause). */
const SHAKE_EASE = 0.08;
const BOB_EASE = 0.25;
const TWO_PI = Math.PI * 2;
/** Smooth jitter in −1..1 from three sines at unrelated frequencies (Hz): no per-frame randomness. */
const jitter = (t: number, f1: number, f2: number, f3: number) =>
  (Math.sin(TWO_PI * f1 * t) + 0.6 * Math.sin(TWO_PI * f2 * t + 1.3) + 0.4 * Math.sin(TWO_PI * f3 * t + 2.1)) / 2;

const FOV: Record<CameraMode, number> = { chase: 60, cockpit: 72, orbit: 60 };
const NEAR: Record<CameraMode, number> = { chase: 0.3, cockpit: 0.05, orbit: 0.3 };

/** 1 − e^(−dt/τ): the fraction to move toward a target this frame for time constant τ. */
const follow = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
/** Shortest signed angle from a to b. */
const angleTo = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

export class FlightCameras implements CameraRig {
  readonly camera = new PerspectiveCamera(FOV.chase, 1, NEAR.chase, 40_000);

  /** The camera mode, or 'photo' while the photo camera is on. */
  get mode(): CameraMode | 'photo' {
    return this.free ? 'photo' : MODES[this.modeIndex];
  }

  private modeIndex = 0;
  private initialized = false;

  // chase
  private chaseYaw = 0;
  private chasePitch = 0;
  private chaseDistance = 14;
  // orbit
  private orbitYaw = 0;
  private orbitElevation = 0.25;
  private orbitDistance = 22;
  // look offsets (chase and cockpit), eased back to zero when released
  private lookYaw = 0;
  private lookPitch = 0;
  // photo camera
  private free = false;
  private freeYaw = 0;
  private freePitch = 0;
  // shake and bob
  private shakeTime = 0;
  private shake = 0;
  private bob = 0;

  private readonly target = new Vector3();
  private readonly forward = new Vector3();
  private readonly offset = new Vector3();
  private readonly lookQuat = new Quaternion();
  private readonly lookEuler = new Euler(0, 0, 0, 'YXZ');

  constructor(
    private readonly look: LookInput,
    private readonly world: World,
  ) {}

  /** Photo mode on or off: the free camera starts where the view is, and hands back to the old mode. */
  setPhoto(on: boolean): void {
    if (on === this.free) return;
    this.free = on;
    if (on) {
      this.forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.freeYaw = Math.atan2(-this.forward.x, -this.forward.z);
      this.freePitch = Math.asin(MathUtils.clamp(this.forward.y, -1, 1));
    } else {
      this.camera.fov = FOV[MODES[this.modeIndex]];
      this.camera.updateProjectionMatrix();
    }
  }

  cycle(): void {
    if (this.free) return;
    this.modeIndex = (this.modeIndex + 1) % MODES.length;
    if (this.mode === 'orbit') {
      // start the orbit where the chase camera would be, so the switch doesn't jump
      this.orbitYaw = this.chaseYaw;
      this.orbitElevation = 0.25;
    }
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.camera.fov = FOV[MODES[this.modeIndex]];
    this.camera.near = NEAR[MODES[this.modeIndex]];
    this.camera.updateProjectionMatrix();
  }

  update(dt: number, aircraft: Aircraft, paused = false): void {
    const o = aircraft.object3d;
    this.updateFeel(dt, aircraft, paused);
    if (this.free) {
      this.updateFree(dt);
      return;
    }
    // Aircraft heading/pitch as camera angles: yaw θ puts "behind" at (sin θ, 0, cos θ).
    this.forward.set(0, 0, -1).applyQuaternion(o.quaternion);
    const yaw = Math.atan2(-this.forward.x, -this.forward.z);
    const pitch = Math.asin(MathUtils.clamp(this.forward.y, -1, 1));
    if (!this.initialized) {
      this.chaseYaw = yaw;
      this.chasePitch = pitch;
      this.initialized = true;
    }
    this.chaseYaw += angleTo(this.chaseYaw, yaw) * follow(dt, CHASE_YAW_LAG);
    this.chasePitch += (pitch - this.chasePitch) * follow(dt, CHASE_YAW_LAG);

    const l = this.look;
    if (l.recenter) {
      this.lookYaw = 0;
      this.lookPitch = 0;
    }

    switch (this.mode) {
      case 'chase':
        this.updateLookOffsets(dt, Math.PI, 1.2);
        this.chaseDistance = MathUtils.clamp(this.chaseDistance * Math.exp(l.zoom * 0.15), 6, 80);
        this.target.copy(o.position).y += 1;
        this.placeOnSphere(
          this.chaseYaw + this.lookYaw,
          0.18 - 0.35 * this.chasePitch + this.lookPitch,
          this.chaseDistance,
          this.bob * BOB_CHASE,
        );
        this.applyShake(SHAKE_CHASE);
        break;

      case 'orbit':
        this.orbitYaw += -l.dragX * DRAG_RATE - l.stickX * STICK_RATE * dt;
        this.orbitElevation = MathUtils.clamp(
          this.orbitElevation + l.dragY * DRAG_RATE + l.stickY * STICK_RATE * dt,
          -0.4,
          1.45,
        );
        this.orbitDistance = MathUtils.clamp(this.orbitDistance * Math.exp(l.zoom * 0.15), 5, 300);
        if (l.recenter) {
          this.orbitYaw = this.chaseYaw;
          this.orbitElevation = 0.25;
        }
        this.target.copy(o.position).y += 1;
        this.placeOnSphere(this.orbitYaw, this.orbitElevation, this.orbitDistance);
        break;

      case 'cockpit': {
        if (l.stickX !== 0 || l.stickY !== 0) {
          this.lookYaw = -l.stickX * COCKPIT_MAX_YAW;
          this.lookPitch = -l.stickY * COCKPIT_MAX_PITCH;
        } else {
          this.updateLookOffsets(dt, COCKPIT_MAX_YAW, COCKPIT_MAX_PITCH);
        }
        this.offset.copy(aircraft.eyeOffset);
        this.offset.y -= this.bob * BOB_COCKPIT;
        this.offset.applyQuaternion(o.quaternion);
        this.camera.position.copy(o.position).add(this.offset);
        this.lookEuler.set(this.lookPitch, this.lookYaw, 0);
        this.lookQuat.setFromEuler(this.lookEuler);
        this.camera.quaternion.copy(o.quaternion).multiply(this.lookQuat);
        this.applyShake(SHAKE_COCKPIT);
        break;
      }
    }
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / Math.max(1, height);
    this.camera.updateProjectionMatrix();
  }

  /**
   * Chase/cockpit look: mouse drag moves the view while held; the stick turns it at a rate (chase).
   * Once nothing is held, the view eases back to centre.
   */
  private updateLookOffsets(dt: number, maxYaw: number, maxPitch: number): void {
    const l = this.look;
    const sign = this.mode === 'cockpit' ? 1 : -1; // cockpit turns the head; chase swings the camera round
    this.lookYaw += sign * -l.dragX * DRAG_RATE + -l.stickX * STICK_RATE * dt;
    this.lookPitch += sign * -l.dragY * DRAG_RATE + -l.stickY * STICK_RATE * dt;
    this.lookYaw = MathUtils.clamp(this.lookYaw, -maxYaw, maxYaw);
    this.lookPitch = MathUtils.clamp(this.lookPitch, -maxPitch, maxPitch);
    if (!l.dragging && l.stickX === 0 && l.stickY === 0) {
      const k = follow(dt, LOOK_RETURN);
      this.lookYaw -= this.lookYaw * k;
      this.lookPitch -= this.lookPitch * k;
    }
  }

  /** The photo camera: look, zoom, and fly along the view (up/down along the world's up). */
  private updateFree(dt: number): void {
    const l = this.look;
    this.freeYaw -= l.dragX * DRAG_RATE + l.stickX * STICK_RATE * dt;
    this.freePitch = MathUtils.clamp(this.freePitch - l.dragY * DRAG_RATE - l.stickY * STICK_RATE * dt, -1.5, 1.5);
    if (l.zoom !== 0) {
      this.camera.fov = MathUtils.clamp(this.camera.fov * Math.exp(l.zoom * 0.1), FREE_FOV_MIN, FREE_FOV_MAX);
      this.camera.updateProjectionMatrix();
    }
    this.lookEuler.set(this.freePitch, this.freeYaw, 0);
    this.camera.quaternion.setFromEuler(this.lookEuler);
    const step = FREE_SPEED * (l.fast ? 4 : 1) * dt;
    const p = this.camera.position;
    this.forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.offset.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    p.addScaledVector(this.forward, l.moveForward * step).addScaledVector(this.offset, l.moveRight * step);
    p.y += l.moveUp * step;
    const floor = Math.max(this.world.heightAt(p.x, p.z), this.world.waterLevelAt(p.x, p.z) ?? -Infinity) + CLEARANCE;
    if (p.y < floor) p.y = floor;
  }

  /** Ease shake toward the buffet and bob toward the g-load; both die away while paused or turned off. */
  private updateFeel(dt: number, aircraft: Aircraft, paused: boolean): void {
    const s = aircraft.state;
    const live = !paused && settings.cameraShake && !s.crashed;
    if (!paused) this.shakeTime += dt;
    this.shake += ((live ? s.buffet : 0) - this.shake) * follow(dt, SHAKE_EASE);
    const g = live ? MathUtils.clamp(s.gLoad - 1, -1, 2) : 0;
    this.bob += (g - this.bob) * follow(dt, BOB_EASE);
  }

  /** Turn the camera by a small smooth jitter, scaled by the current shake. */
  private applyShake(amplitude: number): void {
    const a = amplitude * this.shake;
    if (a < 1e-5) return;
    const t = this.shakeTime;
    this.camera.rotateX(a * jitter(t, 7.1, 11.3, 17.9));
    this.camera.rotateY(0.5 * a * jitter(t, 6.3, 12.7, 15.1));
    this.camera.rotateZ(0.7 * a * jitter(t, 8.9, 10.1, 19.3));
  }

  /**
   * Put the camera on a sphere round `target` (yaw θ: behind = (sin θ, ·, cos θ)), `drop` meters
   * lower, above ground, looking at it.
   */
  private placeOnSphere(yaw: number, elevation: number, distance: number, drop = 0): void {
    const cosE = Math.cos(elevation);
    const p = this.camera.position;
    p.set(Math.sin(yaw) * cosE, Math.sin(elevation), Math.cos(yaw) * cosE).multiplyScalar(distance).add(this.target);
    p.y -= drop;
    const floor = Math.max(this.world.heightAt(p.x, p.z), this.world.waterLevelAt(p.x, p.z) ?? -Infinity) + CLEARANCE;
    if (p.y < floor) p.y = floor;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
  }
}
