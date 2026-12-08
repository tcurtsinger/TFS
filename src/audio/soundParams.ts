/**
 * What each sound should be doing for a given aircraft state: pure numbers, no Web Audio, so they
 * can be tested. flightAudio.ts turns them into audio.
 */
import type { AircraftState } from '../core/contracts';

/** Rotax 447-style two-stroke twin: both cylinders fire every revolution. */
const FIRINGS_PER_REV = 2;
/** Reduction drive between crank and propeller, and a two-blade prop. */
const GEAR_RATIO = 2.58;
const BLADES = 2;

export interface EngineSound {
  /** Firing frequency, Hz. */
  firing: number;
  /** Blade-pass frequency of the prop, Hz. */
  bladePass: number;
  /** 0..1 loudness. */
  gain: number;
  /** Low-pass cutoff, Hz: brighter and raspier with more throttle. */
  cutoff: number;
}

export function engineSound(s: AircraftState): EngineSound {
  const rps = Math.max(0, s.rpm) / 60;
  const running = s.rpm > 800 && s.fuel > 0 && !s.crashed;
  // A windmilling, dead engine makes no firing sound; the prop still whooshes (wind covers it).
  const load = Math.min(1, Math.max(0, s.throttle));
  return {
    firing: rps * FIRINGS_PER_REV,
    bladePass: (rps / GEAR_RATIO) * BLADES,
    gain: running ? 0.28 + 0.5 * load * Math.min(1, s.rpm / 6500) : 0,
    cutoff: 700 + 2_600 * load,
  };
}

export interface WindSound {
  gain: number;
  /** Band-pass centre, Hz. */
  freq: number;
}

/** Airflow over the open frame: grows with the square of airspeed. */
export function windSound(s: AircraftState): WindSound {
  const v = s.crashed ? 0 : Math.max(0, s.airspeed);
  const x = Math.min(1.5, v / 28);
  return { gain: 0.45 * x * x, freq: 350 + 28 * v };
}

/** Hull hiss on the water: louder with speed over the surface. */
export function waterSound(s: AircraftState): number {
  if (!s.onGround || s.crashed) return 0;
  const speed = Math.hypot(s.velocity.x, s.velocity.z);
  return Math.min(0.5, 0.04 * speed);
}

/** Splash loudness for a touchdown at this sink rate (m/s). */
export function splashGain(sinkRate: number): number {
  return Math.min(1, 0.25 + 0.25 * Math.max(0, sinkRate));
}

export interface VarioSound {
  /** Beeping at all. */
  on: boolean;
  /** Tone, Hz. */
  freq: number;
  /** Beeps per second. */
  rate: number;
}

/**
 * Glider-style variometer: beeps faster and higher the faster you climb, from 0.3 m/s up.
 * Silent when sinking or on the water.
 */
export function varioSound(s: AircraftState): VarioSound {
  const vs = s.verticalSpeed;
  if (s.onGround || s.crashed || vs < 0.3) return { on: false, freq: 0, rate: 0 };
  const c = Math.min(5, vs);
  return { on: true, freq: 600 + 120 * c, rate: 1.5 + 1.2 * c };
}

export interface BuffetSound {
  /** 0..1 loudness. */
  gain: number;
  /** Centre of the rumble's noise band, Hz. */
  freq: number;
  /** How fast it shakes (tremolo), Hz. */
  rate: number;
}

/**
 * Airframe rumble from `state.buffet`: the wing shaking near the stall, or chop on the floats at
 * speed. Grows faster than the buffet so light chop stays in the background.
 */
export function buffetSound(s: AircraftState): BuffetSound {
  const b = s.crashed ? 0 : Math.min(1, Math.max(0, s.buffet));
  return { gain: 0.45 * b * Math.sqrt(b), freq: 90 + 70 * b, rate: 8 + 8 * b };
}
