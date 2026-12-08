/**
 * 6-DOF flight model for a 3-axis float ultralight.
 *
 * Aerodynamics use stability derivatives about the CG (good enough for a light, slow aircraft and
 * cheap to run at 120 Hz). Floats are a set of contact points that get buoyancy, heave damping,
 * hydrodynamic drag, keel resistance and planing lift wherever they are below a lake's surface.
 *
 * Sign conventions inside this file:
 *  - three.js body axes: +x right, +y up, -z forward. Angular velocity `omega` is in body axes.
 *  - Aero rates/moments: p = roll right, q = nose up, r = nose right (and L, M, N the same way).
 *    omega = (q, -r, -p); torque = (M, -N, -L).
 */
import { Quaternion, Vector3, Euler } from 'three';
import type { Aircraft, AircraftEvent, AircraftState, Controls, StartSpot, Weather, World } from '../core/contracts';
import { ULTRALIGHT as U, AIR_DENSITY, GRAVITY } from './ultralightConfig';
import { dragCoefficient, groundEffectFactor, liftCoefficient, stallFactor } from './aero';
import { buildUltralightModel, type UltralightModel } from './ultralightModel';

/** Start: over Lake Travis's main basin ~1.2 km north of Mansfield Dam, heading up the channel. */
export const START = {
  x: 600,
  z: -1200,
  altitudeMSL: 350,
  heading: (342 * Math.PI) / 180,
  airspeed: 20,
  /** Cruise power for the start airspeed; matches the input's START_THROTTLE. */
  throttle: 0.7,
};

export interface FloatUltralightOptions {
  /** Forgiving yaw damper (keeps the slip ball centered). On by default. */
  assists?: boolean;
}

interface ContactPoint {
  body: Vector3;
  bow: boolean;
  stern: boolean;
  /** Submerged on the previous step (for touchdown detection). */
  wet: boolean;
}

const RIGHT = new Vector3(1, 0, 0);
const IXX = U.inertia.pitch; // body x
const IYY = U.inertia.yaw; // body y
const IZZ = U.inertia.roll; // body z
const DISC_AREA = Math.PI * (U.engine.propDiameter / 2) ** 2;
/** Seconds for the water rudders to swing up or down. */
const RUDDER_SWING = 1.2;

// Scratch objects (no allocation in the physics step).
const _qInv = new Quaternion();
const _vb = new Vector3();
const _vhat = new Vector3();
const _liftDir = new Vector3();
const _force = new Vector3();
const _forceBody = new Vector3();
const _torqueWorld = new Vector3();
const _tmp = new Vector3();
const _tmp2 = new Vector3();
const _rWorld = new Vector3();
const _pWorld = new Vector3();
const _vPoint = new Vector3();
const _omegaWorld = new Vector3();
const _fwdFlat = new Vector3();
const _rightFlat = new Vector3();
const _dq = new Quaternion();
const _iw = new Vector3();
const _hydro = new Vector3();
const _up = new Vector3();
const _tip = new Vector3();
const _tipWind = new Vector3();

export class FloatUltralight implements Aircraft {
  readonly state: AircraftState = {
    position: new Vector3(),
    quaternion: new Quaternion(),
    velocity: new Vector3(),
    airspeed: 0,
    aoa: 0,
    sideslip: 0,
    altitudeMSL: 0,
    altitudeAGL: 0,
    verticalSpeed: 0,
    heading: 0,
    throttle: 0,
    rpm: 0,
    fuel: 1,
    stallWarning: false,
    onGround: false,
    crashed: false,
    crashReason: '',
    buffet: 0,
    gLoad: 1,
  };
  readonly eyeOffset = new Vector3(U.eye.x, U.eye.y, U.eye.z);
  /** Body-frame angular velocity, rad/s (three.js axes). */
  readonly omega = new Vector3();
  readonly model: UltralightModel;

  get object3d() {
    return this.model.root;
  }

  get events(): readonly AircraftEvent[] {
    return this._events;
  }

  clearEvents(): void {
    this._events.length = 0;
  }

  private readonly assists: boolean;
  /** Air velocity at the CG this step (from the weather). */
  private readonly wind = new Vector3();
  private readonly _events: AircraftEvent[] = [];
  /** Seconds since any float touched; liftoff is declared after a short time clear. */
  private sinceContact = 0;
  private airborne = true;
  /** After reset(): add the local wind on the first step so the start airspeed is right. */
  private matchWindOnNextStep = false;
  private readonly contacts: ContactPoint[] = [];
  private readonly prevPos = new Vector3();
  private readonly prevQuat = new Quaternion();
  private propAngle = 0;
  private prevPropAngle = 0;
  /** The last step's inputs, which the model's control surfaces show. */
  private readonly inputs = { pitch: 0, roll: 0, yaw: 0 };
  /** The water rudders, 0 down to 1 up: they flip up once airborne and down again on the water. */
  private ruddersUp = 1;

  constructor(world: World, options: FloatUltralightOptions = {}) {
    this.assists = options.assists ?? true;
    for (const side of [-1, 1]) {
      for (const p of U.floats.points) {
        this.contacts.push({
          body: new Vector3(side * U.floats.halfTrack, p.y, p.z),
          bow: p.bow,
          stern: 'stern' in p && p.stern === true,
          wet: false,
        });
      }
    }
    this.model = buildUltralightModel();
    this.reset(world);
  }

  /** Put the aircraft in trimmed flight at the start point. */
  reset(world: World, start: StartSpot = START): void {
    const s = this.state;
    const alpha = this.trimAlpha(start.airspeed);
    s.position.set(start.x, start.altitudeMSL, start.z);
    s.quaternion.setFromEuler(new Euler(alpha, -start.heading, 0, 'YXZ'));
    s.velocity.set(0, 0, -start.airspeed).applyAxisAngle(new Vector3(0, 1, 0), -start.heading);
    this.omega.set(0, 0, 0);
    s.throttle = START.throttle;
    s.rpm = U.engine.idleRpm + (U.engine.maxRpm - U.engine.idleRpm) * START.throttle;
    s.fuel = 1;
    s.crashed = false;
    s.crashReason = '';
    s.buffet = 0;
    s.gLoad = 1;
    // Contact is worked out on the next step; until then nothing touches.
    s.onGround = false;
    for (const c of this.contacts) c.wet = false;
    this.airborne = true;
    this.ruddersUp = 1;
    this.sinceContact = 0;
    this.wind.set(0, 0, 0);
    this.matchWindOnNextStep = true;
    this.prevPos.copy(s.position);
    this.prevQuat.copy(s.quaternion);
    this.updateDerived(world, 0);
    this.interpolate(1);
  }

  /** Put the aircraft at rest on the water (or wherever), level, facing `heading`. For tests and spawns. */
  placeAt(world: World, x: number, z: number, heading: number, airborneAltitude?: number): void {
    const s = this.state;
    const surface = world.waterLevelAt(x, z) ?? world.heightAt(x, z);
    s.position.set(x, airborneAltitude ?? surface + U.floatBottom - 0.15, z);
    s.quaternion.setFromEuler(new Euler(0, -heading, 0, 'YXZ'));
    s.velocity.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    s.crashed = false;
    s.crashReason = '';
    s.buffet = 0;
    s.gLoad = 1;
    // Contact is worked out on the next step; until then nothing touches.
    s.onGround = false;
    for (const c of this.contacts) c.wet = false;
    this.airborne = airborneAltitude !== undefined;
    this.ruddersUp = this.airborne ? 1 : 0;
    this.sinceContact = 0;
    this.wind.set(0, 0, 0);
    this.prevPos.copy(s.position);
    this.prevQuat.copy(s.quaternion);
    this.updateDerived(world, 0);
    this.interpolate(1);
  }

  step(dt: number, controls: Controls, world: World, weather: Weather): void {
    const s = this.state;
    if (s.crashed) return;
    this.prevPos.copy(s.position);
    this.prevQuat.copy(s.quaternion);
    this.prevPropAngle = this.propAngle;

    const pitchIn = clamp(controls.pitch, -1, 1);
    const rollIn = clamp(controls.roll, -1, 1);
    const yawIn = clamp(controls.yaw, -1, 1);
    s.throttle = clamp(controls.throttle, 0, 1);
    this.inputs.pitch = pitchIn;
    this.inputs.roll = rollIn;
    this.inputs.yaw = yawIn;
    // The pilot pulls the water rudders up after take-off and lets them down on the water (~1.2 s).
    const up = this.airborne ? 1 : 0;
    this.ruddersUp += Math.max(-dt / RUDDER_SWING, Math.min(dt / RUDDER_SWING, up - this.ruddersUp));

    // --- Air-relative velocity in body axes -------------------------------------------------
    _qInv.copy(s.quaternion).invert();
    weather.windAt(s.position.x, s.position.y, s.position.z, this.wind);
    if (this.matchWindOnNextStep) {
      // reset() set the start speed through still air; fly it through the air that's actually here.
      this.matchWindOnNextStep = false;
      s.velocity.x += this.wind.x;
      s.velocity.z += this.wind.z;
    }
    // Air rising more under one wing than the other (the edge of a thermal) rolls the aircraft.
    const tipUpwash = this.tipUpwashDifference(weather);
    _vb.copy(s.velocity).sub(this.wind).applyQuaternion(_qInv);
    const V = _vb.length();
    const fwdSpeed = -_vb.z;
    // Wing angle of attack (body angle + incidence); this is what the stall and the HUD use.
    const alpha = V > 1 ? Math.atan2(-_vb.y, fwdSpeed) + U.wing.incidence : 0;
    const beta = V > 1 ? Math.asin(clamp(_vb.x / V, -1, 1)) : 0;

    // --- Engine ---------------------------------------------------------------------------
    const E = U.engine;
    const running = s.fuel > 0;
    const targetRpm = running ? E.idleRpm + (E.maxRpm - E.idleRpm) * s.throttle : Math.max(0, fwdSpeed) * 90;
    s.rpm += (targetRpm - s.rpm) * Math.min(1, dt / E.spool);
    const r = s.rpm / E.maxRpm;
    let thrust: number;
    if (running) {
      const vPitch = Math.max(1, E.pitchSpeed * r);
      thrust = E.staticThrust * r * r * (1 - fwdSpeed / vPitch);
      thrust = Math.max(thrust, -150);
    } else {
      thrust = -8 * Math.max(0, fwdSpeed);
    }
    if (running) {
      const burnLph = E.burnIdle + E.burnFull * r * r * r;
      s.fuel = Math.max(0, s.fuel - (burnLph / 3600 / E.tankLiters) * dt);
    }

    // --- Aerodynamic forces (body axes) -----------------------------------------------------
    const Wg = U.wing;
    const A = U.aero;
    const qbar = 0.5 * AIR_DENSITY * V * V;
    const surface = this.surfaceAt(world, s.position.x, s.position.z);
    const ge = groundEffectFactor(s.position.y + 1.3 - surface);
    const cl = liftCoefficient(alpha);
    const cd = dragCoefficient(alpha, beta, cl, ge);
    const cy = A.cyBeta * beta;
    _forceBody.set(0, 0, -thrust);
    if (V > 0.5) {
      _vhat.copy(_vb).divideScalar(V);
      _liftDir.crossVectors(RIGHT, _vhat);
      if (_liftDir.lengthSq() > 1e-6) _liftDir.normalize();
      _forceBody.addScaledVector(_liftDir, qbar * Wg.area * cl);
      _forceBody.addScaledVector(_vhat, -qbar * Wg.area * cd);
      _forceBody.x += qbar * Wg.area * cy;
    }

    // --- Aerodynamic moments (aero convention) ----------------------------------------------
    const p = -this.omega.z;
    const q = this.omega.x;
    const rr = -this.omega.y;
    const Vd = Math.max(V, 5);
    const ph = (p * Wg.span) / (2 * Vd);
    const qh = (q * Wg.chord) / (2 * Vd);
    const rh = (rr * Wg.span) / (2 * Vd);
    const stall = stallFactor(alpha);
    // Control surfaces see propwash too, so the rudder and elevator work while taxiing.
    const washV2 = Math.max(0, (2 * thrust) / (AIR_DENSITY * DISC_AREA));
    const qTail = 0.5 * AIR_DENSITY * (V * V + E.propwashOnTail * washV2);
    const qWing = qbar;
    const cnBeta = A.cnBeta + (this.assists ? U.assists.yawDamperCnBeta : 0);

    const L =
      qWing * Wg.area * Wg.span * (A.clBeta * beta + A.clBetaStall * stall * beta + A.clP * ph + A.clR * rh) +
      qWing * Wg.area * Wg.span * A.clAileron * rollIn +
      // Each half-wing's angle of attack changes by its upwash / V; the lift acts ~b/4 out.
      (V > 5 ? qWing * (Wg.area / 2) * A.clAlpha * (tipUpwash / V) * (Wg.span / 4) * (1 - stall) : 0);
    // Pitch stability and the fin's yaw stability come mostly from the tail, which sits in the
    // propwash, so they scale with qTail like the elevator and rudder do. That keeps the trimmed
    // angle of attack the same at any power: stick sets the speed, throttle sets climb or descent.
    // At walking speeds the airflow angles are noise (floats bobbing), so fade them in.
    const flow = clamp((V - 1) / 4, 0, 1);
    const alphaT = alpha * flow;
    const betaT = beta * flow;
    const M =
      qTail * Wg.area * Wg.chord * (A.cm0 * flow + A.cmAlpha * Math.sin(alphaT) + A.cmQ * qh + A.cmElevator * pitchIn) -
      thrust * E.thrustLineHeight;
    const N =
      qTail * Wg.area * Wg.span * (cnBeta * betaT + A.cnR * rh + A.cnRudder * yawIn) +
      qWing * Wg.area * Wg.span * (A.cnP * ph + A.cnAileron * rollIn);

    // --- Sum forces (world) and torques (body) ----------------------------------------------
    _force.copy(_forceBody).applyQuaternion(s.quaternion);
    _force.y -= U.mass * GRAVITY;
    _torqueWorld.set(0, 0, 0);

    const wasCrashed = this.applyContacts(world, yawIn, _force, _torqueWorld, dt);
    if (wasCrashed) return;

    // Torque in body axes: aero (converted) + contacts (world -> body) + a little rate damping.
    _tmp.copy(_torqueWorld).applyQuaternion(_qInv);
    _tmp.x += M - 40 * this.omega.x;
    _tmp.y += -N - 40 * this.omega.y;
    _tmp.z += -L - 40 * this.omega.z;

    // What the pilot feels: everything but gravity, along the aircraft's up axis.
    _tmp2.copy(_force);
    _tmp2.y += U.mass * GRAVITY;
    const g = _tmp2.dot(_up.set(0, 1, 0).applyQuaternion(s.quaternion)) / (U.mass * GRAVITY);
    s.gLoad += (g - s.gLoad) * Math.min(1, dt / 0.05);

    // --- Integrate (semi-implicit Euler) -----------------------------------------------------
    s.velocity.addScaledVector(_force, dt / U.mass);
    s.position.addScaledVector(s.velocity, dt);

    // Euler's equations: I·dω/dt = τ − ω × (I·ω)
    _iw.set(IXX * this.omega.x, IYY * this.omega.y, IZZ * this.omega.z);
    _tmp2.crossVectors(this.omega, _iw);
    _tmp.sub(_tmp2);
    this.omega.x += (_tmp.x / IXX) * dt;
    this.omega.y += (_tmp.y / IYY) * dt;
    this.omega.z += (_tmp.z / IZZ) * dt;
    const w = this.omega.length();
    if (w > 1e-9) {
      _dq.setFromAxisAngle(_tmp.copy(this.omega).divideScalar(w), w * dt);
      s.quaternion.multiply(_dq).normalize();
    }

    this.propAngle = (this.propAngle + (s.rpm / 60) * 2 * Math.PI * dt) % (Math.PI * 2);

    s.aoa = alpha;
    s.sideslip = beta;
    this.updateDerived(world, alpha);
    // Buffet: builds from a few degrees before the stall; chop on the water grows with speed.
    const nearStall = clamp((alpha - (U.aero.alphaStall - 0.06)) / 0.12, 0, 1);
    const stallBuffet = s.onGround ? 0 : nearStall * nearStall * (3 - 2 * nearStall) * Math.min(1, V / 12);
    const chop = s.onGround ? 0.3 * clamp(Math.hypot(s.velocity.x, s.velocity.z) / 14, 0, 1) : 0;
    s.buffet = Math.max(stallBuffet, chop);
  }

  interpolate(alpha: number): void {
    const root = this.model.root;
    root.position.lerpVectors(this.prevPos, this.state.position, alpha);
    root.quaternion.slerpQuaternions(this.prevQuat, this.state.quaternion, alpha);
    let d = this.propAngle - this.prevPropAngle;
    if (d < 0) d += Math.PI * 2;
    this.model.setPropeller(this.prevPropAngle + d * alpha, this.state.rpm / U.engine.maxRpm);
    this.model.setControls(this.inputs.pitch, this.inputs.roll, this.inputs.yaw, this.state.throttle);
    this.model.setWaterRudders(this.ruddersUp);
  }

  /** Upwash at the left wingtip minus the right (body-up component of the wind), m/s. */
  private tipUpwashDifference(weather: Weather): number {
    const s = this.state;
    const half = U.wing.span * 0.45;
    _up.set(0, 1, 0).applyQuaternion(s.quaternion);
    _tip.set(-half, 1.3, 0).applyQuaternion(s.quaternion).add(s.position);
    const left = weather.windAt(_tip.x, _tip.y, _tip.z, _tipWind).dot(_up);
    _tip.set(half, 1.3, 0).applyQuaternion(s.quaternion).add(s.position);
    const right = weather.windAt(_tip.x, _tip.y, _tip.z, _tipWind).dot(_up);
    return left - right;
  }

  /** Body pitch above the flight path that gives level flight at an airspeed (attached flow). */
  trimAlpha(airspeed: number): number {
    const cl = (U.mass * GRAVITY) / (0.5 * AIR_DENSITY * airspeed * airspeed * U.wing.area);
    return (Math.min(cl, U.aero.clMax) - U.aero.cl0) / U.aero.clAlpha - U.wing.incidence;
  }

  // ------------------------------------------------------------------------------------------

  private surfaceAt(world: World, x: number, z: number): number {
    return world.waterLevelAt(x, z) ?? world.heightAt(x, z);
  }

  /**
   * Float contacts with water and land, plus structural strike checks.
   * Adds to `force` (world) and `torque` (world, about the CG). Returns true if this step crashed.
   */
  private applyContacts(world: World, yawIn: number, force: Vector3, torque: Vector3, dt: number): boolean {
    const s = this.state;
    const F = U.floats;
    const lim = U.limits;
    _omegaWorld.copy(this.omega).applyQuaternion(s.quaternion);

    // Horizontal float axes.
    _fwdFlat.set(0, 0, -1).applyQuaternion(s.quaternion).setY(0);
    if (_fwdFlat.lengthSq() < 1e-6) _fwdFlat.set(0, 0, -1);
    _fwdFlat.normalize();
    _rightFlat.set(-_fwdFlat.z, 0, _fwdFlat.x);

    // Structure: wingtips, tail, prop, nose.
    for (const sp of U.structure) {
      _pWorld.set(sp.x, sp.y, sp.z).applyQuaternion(s.quaternion).add(s.position);
      const water = world.waterLevelAt(_pWorld.x, _pWorld.z);
      const ground = world.heightAt(_pWorld.x, _pWorld.z);
      if (_pWorld.y < ground) {
        const built = world.structureAt?.(_pWorld.x, _pWorld.z);
        return this.crash(world, `The ${sp.name} hit ${built ?? 'the ground'}`);
      }
      if (water !== null && _pWorld.y < water) return this.crash(world, `The ${sp.name} hit the water`);
      const obstacle = world.obstacleAt?.(_pWorld.x, _pWorld.y, _pWorld.z);
      if (obstacle) return this.crash(world, `The ${sp.name} hit ${obstacle}`);
    }

    let anyContact = false;
    let onWater = false;
    for (const c of this.contacts) {
      _rWorld.copy(c.body).applyQuaternion(s.quaternion);
      _pWorld.copy(_rWorld).add(s.position);
      _vPoint.crossVectors(_omegaWorld, _rWorld).add(s.velocity);
      const obstacle = world.obstacleAt?.(_pWorld.x, _pWorld.y, _pWorld.z);
      if (obstacle) return this.crash(world, `The floats hit ${obstacle}`);
      const water = world.waterLevelAt(_pWorld.x, _pWorld.z);
      const ground = world.heightAt(_pWorld.x, _pWorld.z);
      _tmp.set(0, 0, 0);
      _hydro.set(0, 0, 0);

      if (water !== null && _pWorld.y < water && _pWorld.y >= ground) {
        // --- On the water ---
        const depth = water - _pWorld.y;
        if (!c.wet && _vPoint.y < -lim.touchdownSink) {
          return this.crash(world, 'Touched down too hard');
        }
        c.wet = true;
        anyContact = true;
        onWater = true;
        const wet = Math.min(1, depth / F.wetDepth);
        const vFwd = _vPoint.dot(_fwdFlat);
        const vLat = _vPoint.dot(_rightFlat);
        // Buoyancy + heave damping + planing lift.
        let up = F.buoyancy * Math.min(depth, F.maxDepth) - F.heaveDamping * _vPoint.y;
        if (c.body.z < 0 && vFwd > 0) up += F.planingLift * vFwd * vFwd * wet;
        _tmp.y += Math.max(0, up);
        // Hull drag along the float and keel resistance across it.
        _hydro.addScaledVector(_fwdFlat, -wet * (F.dragLinear * vFwd + F.dragQuadratic * vFwd * Math.abs(vFwd)));
        _hydro.addScaledVector(_rightFlat, -wet * (F.lateralLinear * vLat + F.lateralQuadratic * vLat * Math.abs(vLat)));
        // Water rudders (linked to the rudder pedals) push the sterns sideways.
        if (c.stern) _hydro.addScaledVector(_rightFlat, -F.waterRudder * yawIn * clamp(vFwd, -2, 8) * wet);
        if (c.bow && depth > 0.45 && vFwd > lim.waterFastSpeed) {
          return this.crash(world, 'The floats dug in and flipped');
        }
      } else if (_pWorld.y < ground) {
        // --- On dry land: floats only survive a slow slide ---
        const depth = ground - _pWorld.y;
        if (s.velocity.length() > lim.landSpeed) {
          const built = world.structureAt?.(_pWorld.x, _pWorld.z);
          return this.crash(world, built ? `The floats hit ${built}` : 'Floats hit dry land');
        }
        c.wet = true;
        anyContact = true;
        _tmp.y += 20_000 * depth - 2_000 * Math.min(0, _vPoint.y);
        _tmp.x -= 1_500 * _vPoint.x;
        _tmp.z -= 1_500 * _vPoint.z;
      } else {
        c.wet = false;
      }

      if (_tmp.lengthSq() > 0) {
        force.add(_tmp);
        torque.add(_tmp2.crossVectors(_rWorld, _tmp));
      }
      if (_hydro.lengthSq() > 0) {
        force.add(_hydro);
        _rWorld.copy(c.body).setY(c.body.y * F.dragArmScale).applyQuaternion(s.quaternion);
        torque.add(_tmp2.crossVectors(_rWorld, _hydro));
      }
    }

    const pitch = this.pitchAngle();
    const bank = this.bankAngle();
    if (onWater && s.velocity.length() > lim.waterFastSpeed) {
      if (Math.abs(bank) > lim.waterBank) return this.crash(world, 'A wing float caught the water');
      if (pitch < lim.waterNoseDown) return this.crash(world, 'The bows dug in');
    }

    // Touchdown / liftoff events (a short time clear of the surface counts as airborne).
    if (anyContact) {
      if (this.airborne) {
        this._events.push({
          type: 'touchdown',
          sinkRate: -s.velocity.y,
          airspeed: _vb.copy(s.velocity).sub(this.wind).length(),
          pitch,
          bank,
          x: s.position.x,
          z: s.position.z,
          onWater,
        });
      }
      this.airborne = false;
      this.sinceContact = 0;
    } else {
      this.sinceContact += dt;
      if (!this.airborne && this.sinceContact > 0.3) {
        this.airborne = true;
        this._events.push({
          type: 'liftoff',
          airspeed: _vb.copy(s.velocity).sub(this.wind).length(),
          x: s.position.x,
          z: s.position.z,
        });
      }
    }
    s.onGround = anyContact;
    return false;
  }

  /** Nose above the horizon, rad. */
  private pitchAngle(): number {
    _tmp.set(0, 0, -1).applyQuaternion(this.state.quaternion);
    return Math.asin(clamp(_tmp.y, -1, 1));
  }

  /** Right wing down positive, rad. */
  private bankAngle(): number {
    _tmp.set(1, 0, 0).applyQuaternion(this.state.quaternion);
    return -Math.asin(clamp(_tmp.y, -1, 1));
  }

  private crash(world: World, reason: string): true {
    const s = this.state;
    this._events.push({
      type: 'crash',
      reason,
      airspeed: _vb.copy(s.velocity).sub(this.wind).length(),
      verticalSpeed: s.velocity.y,
      x: s.position.x,
      z: s.position.z,
    });
    s.crashed = true;
    s.crashReason = reason;
    s.velocity.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    s.rpm = 0;
    s.buffet = 0;
    s.gLoad = 1;
    this.wind.set(0, 0, 0);
    // Readouts show the wreck at rest; the crash event keeps the impact values.
    this.updateDerived(world, 0);
    s.stallWarning = false;
    return true;
  }

  private updateDerived(world: World, alpha: number): void {
    const s = this.state;
    _vb.copy(s.velocity).sub(this.wind);
    s.airspeed = _vb.length();
    s.altitudeMSL = s.position.y;
    s.altitudeAGL = s.position.y - U.floatBottom - this.surfaceAt(world, s.position.x, s.position.z);
    s.verticalSpeed = s.velocity.y;
    _tmp.set(0, 0, -1).applyQuaternion(s.quaternion);
    s.heading = (Math.atan2(_tmp.x, -_tmp.z) + Math.PI * 2) % (Math.PI * 2);
    s.stallWarning = !s.onGround && s.airspeed > 3 && alpha > U.aero.alphaStall - 0.035;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
