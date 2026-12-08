import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import type { AircraftState } from '../core/contracts';
import { engineSound, splashGain, varioSound, waterSound, windSound } from './soundParams';

function state(o: Partial<AircraftState> = {}): AircraftState {
  return {
    position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(), airspeed: 20, aoa: 0,
    sideslip: 0, altitudeMSL: 300, altitudeAGL: 100, verticalSpeed: 0, heading: 0, throttle: 0.7, rpm: 5150,
    fuel: 1, stallWarning: false, onGround: false, crashed: false, crashReason: '', buffet: 0, gLoad: 1, ...o,
  };
}

describe('sound parameters', () => {
  it('fires a two-stroke twin twice per revolution and turns the prop through the reduction drive', () => {
    const e = engineSound(state({ rpm: 6000, throttle: 1 }));
    expect(e.firing).toBeCloseTo(200, 5);
    expect(e.bladePass).toBeCloseTo((6000 / 60 / 2.58) * 2, 5);
    expect(e.gain).toBeGreaterThan(engineSound(state({ rpm: 2000, throttle: 0 })).gain);
    expect(e.cutoff).toBeGreaterThan(engineSound(state({ throttle: 0 })).cutoff);
  });

  it('is silent with a dead engine or after a crash', () => {
    expect(engineSound(state({ fuel: 0, rpm: 1500 })).gain).toBe(0);
    expect(engineSound(state({ crashed: true })).gain).toBe(0);
    expect(windSound(state({ crashed: true })).gain).toBe(0);
  });

  it('makes more wind noise, higher, as airspeed rises', () => {
    const slow = windSound(state({ airspeed: 12 }));
    const fast = windSound(state({ airspeed: 26 }));
    expect(fast.gain).toBeGreaterThan(slow.gain * 3);
    expect(fast.freq).toBeGreaterThan(slow.freq);
  });

  it('hisses on the water only, louder when faster', () => {
    expect(waterSound(state({ velocity: new Vector3(0, 0, -10) }))).toBe(0);
    const slow = waterSound(state({ onGround: true, velocity: new Vector3(0, 0, -2) }));
    const fast = waterSound(state({ onGround: true, velocity: new Vector3(0, 0, -10) }));
    expect(fast).toBeGreaterThan(slow);
    expect(fast).toBeLessThanOrEqual(0.5);
  });

  it('splashes harder at a higher sink rate, capped', () => {
    expect(splashGain(2)).toBeGreaterThan(splashGain(0.5));
    expect(splashGain(20)).toBe(1);
  });

  it('beeps the variometer only when climbing, faster and higher with more climb', () => {
    expect(varioSound(state({ verticalSpeed: -1 })).on).toBe(false);
    expect(varioSound(state({ verticalSpeed: 0.1 })).on).toBe(false);
    expect(varioSound(state({ verticalSpeed: 2, onGround: true })).on).toBe(false);
    const weak = varioSound(state({ verticalSpeed: 0.5 }));
    const strong = varioSound(state({ verticalSpeed: 3 }));
    expect(weak.on && strong.on).toBe(true);
    expect(strong.freq).toBeGreaterThan(weak.freq);
    expect(strong.rate).toBeGreaterThan(weak.rate);
  });
});
