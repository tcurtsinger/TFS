/**
 * The wake on the water, as numbers (effects/wake.ts draws it): foam dropped behind the float
 * sterns while moving on the lake, spreading into a V at the Kelvin angle, and ripple rings where
 * the floats touch down or the aircraft sits drifting. Pure (no three.js), so it can be tested.
 */

/** Half-angle of a ship's wake in deep water: asin(1/3) ≈ 19.47°. */
export const KELVIN = Math.asin(1 / 3);
const TAN_KELVIN = Math.tan(KELVIN);
/** The floats' sterns are this far either side of the centreline, m. */
export const HALF_TRACK = 1;
/** Seconds the V of foam lasts, and the turbulent strip right behind the floats. */
export const WAKE_LIFE = 20;
export const STRIP_LIFE = 8;
/** Seconds a ripple ring lasts, and how fast it grows, m/s. */
export const RING_LIFE = 8;
const RING_SPEED = 1.2;
/** No wake below this speed over the water, m/s. */
const MIN_SPEED = 1;
/** A new foam drop at most this often, s. */
const EMIT_EVERY = 0.1;
/** Idling or slower (idle thrust taxis at ~3.2 m/s), a gentle ring every RING_EVERY seconds. */
const DRIFT_SPEED = 3.5;
const RING_EVERY = 1.6;
/** A jump this far in one update (reset, a new activity) clears the water, m. */
const JUMP = 100;

export interface WakeDrop {
  /** Where it was dropped (stern centre) and the lake surface there. */
  x: number;
  z: number;
  y: number;
  /** Unit direction of travel then (horizontal). */
  dirX: number;
  dirZ: number;
  /** Speed over the water then, m/s. */
  speed: number;
  born: number;
  /** 0..1: how much foam. */
  strength: number;
  /** Drops in the same run join up; a new run starts after a gap. */
  run: number;
}

export interface WakeRing {
  x: number;
  z: number;
  y: number;
  born: number;
  strength: number;
}

/** What the wake needs from the aircraft each update. */
export interface WakeSample {
  /** Aircraft position, and the point midway between the float sterns. */
  x: number;
  z: number;
  sternX: number;
  sternZ: number;
  /** Velocity over the ground, m/s. */
  vx: number;
  vz: number;
  /** Floats on the lake, and its surface level (null off the lake). */
  onWater: boolean;
  level: number | null;
  /** Touchdowns on the water this update, with their sink rate (m/s). */
  touchdowns: readonly { x: number; z: number; sinkRate: number }[];
}

export interface WakeOptions {
  /** A new foam drop at most this often, s. */
  every?: number;
  /** Gentle rings while drifting (the aircraft's floats); off for boats. */
  driftRings?: boolean;
}

export class WakeTrail {
  /** Oldest first. */
  readonly drops: WakeDrop[] = [];
  readonly rings: WakeRing[] = [];
  /** Seconds of wake time (it stops while the game is paused). */
  time = 0;
  private lastDrop = -Infinity;
  private lastRing = -Infinity;
  private run = 0;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private readonly every: number;
  private readonly driftRings: boolean;

  constructor(options: WakeOptions = {}) {
    this.every = options.every ?? EMIT_EVERY;
    this.driftRings = options.driftRings ?? true;
  }

  update(dt: number, s: WakeSample): void {
    if (Math.hypot(s.x - this.lastX, s.z - this.lastZ) > JUMP) this.clear();
    this.lastX = s.x;
    this.lastZ = s.z;
    this.time += dt;
    const t = this.time;

    const speed = Math.hypot(s.vx, s.vz);
    if (s.onWater && s.level !== null && speed > MIN_SPEED) {
      if (t - this.lastDrop >= this.every) {
        if (t - this.lastDrop > this.every + 0.4) this.run++;
        this.drops.push({
          x: s.sternX, z: s.sternZ, y: s.level, dirX: s.vx / speed, dirZ: s.vz / speed, speed, born: t,
          strength: Math.min(1, (speed - MIN_SPEED) / 5), run: this.run,
        });
        this.lastDrop = t;
      }
    }
    if (this.driftRings && s.onWater && s.level !== null && speed < DRIFT_SPEED && t - this.lastRing >= RING_EVERY) {
      this.rings.push({ x: s.x, z: s.z, y: s.level, born: t, strength: 0.35 });
      this.lastRing = t;
    }
    if (s.level !== null) {
      for (const d of s.touchdowns) {
        this.rings.push({ x: d.x, z: d.z, y: s.level, born: t, strength: Math.min(1, 0.5 + 0.3 * d.sinkRate) });
        this.lastRing = t;
      }
    }

    while (this.drops.length && t - this.drops[0].born > WAKE_LIFE) this.drops.shift();
    while (this.rings.length && t - this.rings[0].born > RING_LIFE) this.rings.shift();
  }

  clear(): void {
    this.drops.length = 0;
    this.rings.length = 0;
    this.lastDrop = this.lastRing = -Infinity;
  }
}

/** How far out from the track a drop's foam arm has spread now, m (the V's half-width there). */
export function armSpread(d: WakeDrop, now: number): number {
  return HALF_TRACK + d.speed * Math.max(0, now - d.born) * TAN_KELVIN;
}

/** 0..1 opacity of a drop's V arms now: in quickly, out slowly over WAKE_LIFE. */
export function armAlpha(d: WakeDrop, now: number): number {
  const age = now - d.born;
  if (age < 0 || age > WAKE_LIFE) return 0;
  return d.strength * Math.min(1, age / 0.4) * (1 - age / WAKE_LIFE) ** 1.5;
}

/** 0..1 opacity of the churned strip straight behind the floats. */
export function stripAlpha(d: WakeDrop, now: number): number {
  const age = now - d.born;
  if (age < 0 || age > STRIP_LIFE) return 0;
  return Math.min(1, 0.3 + d.strength) * (1 - age / STRIP_LIFE) ** 2;
}

/** A ring's radius (m) and opacity now. */
export function ringNow(r: WakeRing, now: number): { radius: number; alpha: number } {
  const age = now - r.born;
  if (age < 0 || age > RING_LIFE) return { radius: 0, alpha: 0 };
  return { radius: 0.6 + RING_SPEED * age, alpha: r.strength * (1 - age / RING_LIFE) ** 2 };
}
