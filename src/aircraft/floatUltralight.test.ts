import { describe, expect, it } from 'vitest';
import { Vector3, type PerspectiveCamera } from 'three';
import type { Controls, World } from '../core/contracts';
import { FloatUltralight, START } from './floatUltralight';
import { PHYSICS_DT } from '../core/loop';
import { liftCoefficient } from './aero';

const KT = 1.943844;
const FPM = 196.85;

/** A lake everywhere: water at 196 m, bottom at 150 m. Land rises east of x = 5 km. */
class TestWorld implements World {
  readonly bounds = { minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 };
  heightAt(x: number, _z: number): number {
    return x > 5_000 ? 250 : 150;
  }
  waterLevelAt(x: number, z: number): number | null {
    return this.heightAt(x, z) < 196 ? 196 : null;
  }
  isWater(x: number, z: number): boolean {
    return this.waterLevelAt(x, z) !== null;
  }
  update(_dt: number, _camera: PerspectiveCamera): void {}
}

function controls(c: Partial<Controls> = {}): Controls {
  return { pitch: 0, roll: 0, yaw: 0, throttle: 0.7, brake: 0, ...c };
}

function fly(a: FloatUltralight, w: World, seconds: number, c: Controls | ((t: number) => Controls), each?: (t: number) => void) {
  const n = Math.round(seconds / PHYSICS_DT);
  for (let i = 0; i < n; i++) {
    const t = i * PHYSICS_DT;
    a.step(PHYSICS_DT, typeof c === 'function' ? c(t) : c, w);
    each?.(t);
  }
}

function setup() {
  const w = new TestWorld();
  const a = new FloatUltralight(w);
  return { w, a };
}

describe('wing', () => {
  it('peaks at clMax near the stall angle and drops after it', () => {
    const peak = Math.max(...Array.from({ length: 60 }, (_, i) => liftCoefficient(i * 0.01)));
    expect(peak).toBeGreaterThan(1.35);
    expect(liftCoefficient(0.45)).toBeLessThan(peak - 0.3);
  });
});

describe('FloatUltralight in the air', () => {
  it('starts over the start point, level, at ~39 kn', () => {
    const { a } = setup();
    expect(a.state.position.x).toBe(START.x);
    expect(a.state.airspeed * KT).toBeCloseTo(38.9, 0);
    expect(Math.round((a.state.heading * 180) / Math.PI)).toBe(342);
    expect(a.state.throttle).toBe(START.throttle);
  });

  it('settles into steady flight hands-off at cruise power', () => {
    const { w, a } = setup();
    fly(a, w, 60, controls({ throttle: 0.7 }));
    const s = a.state;
    expect(s.crashed).toBe(false);
    expect(s.airspeed * KT).toBeGreaterThan(30);
    expect(s.airspeed * KT).toBeLessThan(48);
    expect(Math.abs(s.verticalSpeed * FPM)).toBeLessThan(300);
    expect(a.omega.length()).toBeLessThan(0.05);
  });

  it('climbs at full power', () => {
    const { w, a } = setup();
    fly(a, w, 20, controls({ throttle: 1, pitch: 0.15 }));
    const y0 = a.state.position.y;
    fly(a, w, 20, controls({ throttle: 1, pitch: 0.15 }));
    const fpm = ((a.state.position.y - y0) / 20) * FPM;
    expect(fpm).toBeGreaterThan(350);
    expect(fpm).toBeLessThan(1000);
  });

  it('glides at idle with a glide ratio of about 6-9', () => {
    const { w, a } = setup();
    a.state.position.y = 1_500;
    fly(a, w, 20, controls({ throttle: 0, pitch: 0.1 }));
    const p0 = a.state.position.clone();
    fly(a, w, 30, controls({ throttle: 0, pitch: 0.1 }));
    const d = a.state.position.clone().sub(p0);
    const ratio = Math.hypot(d.x, d.z) / -d.y;
    expect(ratio).toBeGreaterThan(5.5);
    expect(ratio).toBeLessThan(9.5);
  });

  it('stalls with full back stick at idle, warns, and recovers when released', () => {
    const { w, a } = setup();
    a.state.position.y = 1_000;
    let warned = false;
    let minKt = 99;
    fly(a, w, 12, controls({ throttle: 0, pitch: 1 }), () => {
      warned ||= a.state.stallWarning;
      minKt = Math.min(minKt, a.state.airspeed * KT);
    });
    expect(warned).toBe(true);
    expect(minKt).toBeLessThan(27);
    expect(minKt).toBeGreaterThan(15);
    fly(a, w, 15, controls({ throttle: 0.7 }));
    expect(a.state.crashed).toBe(false);
    expect(a.state.stallWarning).toBe(false);
    expect(a.state.airspeed * KT).toBeGreaterThan(28);
  });

  it('turns right with a short right stick input and stays in a gentle turn', () => {
    const { w, a } = setup();
    const h0 = a.state.heading;
    fly(a, w, 0.8, controls({ roll: 1 }));
    fly(a, w, 8, controls({ roll: 0 }));
    const turned = (a.state.heading - h0 + Math.PI * 2) % (Math.PI * 2);
    expect(turned).toBeGreaterThan(0.3);
    expect(turned).toBeLessThan(Math.PI);
    expect(a.state.crashed).toBe(false);
  });

  it('yaws right with right rudder', () => {
    const { w, a } = setup();
    const h0 = a.state.heading;
    fly(a, w, 3, controls({ yaw: 1 }));
    const turned = (a.state.heading - h0 + Math.PI * 2) % (Math.PI * 2);
    expect(turned).toBeGreaterThan(0.05);
    expect(turned).toBeLessThan(Math.PI);
  });

  it('runs the tank dry and the engine stops', () => {
    const { w, a } = setup();
    a.state.fuel = 0.0005;
    fly(a, w, 15, controls({ throttle: 1 }));
    expect(a.state.fuel).toBe(0);
    expect(a.state.rpm).toBeLessThan(2_500);
  });
});

describe('FloatUltralight on the water', () => {
  it('floats at rest without crashing or sinking', () => {
    const { w, a } = setup();
    a.placeAt(w, 0, 0, 0);
    fly(a, w, 10, controls({ throttle: 0 }));
    const s = a.state;
    expect(s.crashed).toBe(false);
    expect(s.onGround).toBe(true);
    expect(s.altitudeAGL).toBeGreaterThan(-0.3);
    expect(s.altitudeAGL).toBeLessThan(0.1);
    // The engine idles, so it creeps forward like a real floatplane (~4 kn).
    expect(s.velocity.length()).toBeLessThan(3);
  });

  it('takes off from the water at full power in under 40 s', () => {
    const { w, a } = setup();
    a.placeAt(w, 0, 0, 0);
    let liftoff = -1;
    fly(a, w, 40, (t) => controls({ throttle: 1, pitch: t > 6 ? 0.35 : 0.1 }), (t) => {
      if (liftoff < 0 && !a.state.onGround && a.state.altitudeAGL > 3) liftoff = t;
    });
    expect(a.state.crashed).toBe(false);
    expect(liftoff).toBeGreaterThan(5);
    expect(a.state.altitudeAGL).toBeGreaterThan(15);
  });

  it('turns on the water with the rudder', () => {
    const { w, a } = setup();
    a.placeAt(w, 0, 0, 0);
    fly(a, w, 8, controls({ throttle: 0.35, yaw: 1 }));
    expect(a.state.crashed).toBe(false);
    const turned = a.state.heading;
    expect(turned).toBeGreaterThan(0.3);
    expect(turned).toBeLessThan(Math.PI * 1.5);
  });

  it('lands from a gentle approach without crashing', () => {
    const { w, a } = setup();
    a.state.position.y = 196 + 40;
    fly(a, w, 90, (t) => controls({ throttle: t < 10 ? 0.45 : 0.3, pitch: a.state.altitudeAGL < 3 ? 0.35 : 0.05 }));
    expect(a.state.crashed).toBe(false);
    expect(a.state.onGround).toBe(true);
  });

  it('crashes when it hits the water hard', () => {
    const { w, a } = setup();
    a.state.position.y = 196 + 1.3 + 2;
    a.state.velocity.set(0, -8, -20);
    fly(a, w, 6, controls({ throttle: 0, pitch: 0 }));
    expect(a.state.crashed).toBe(true);
    expect(a.state.crashReason).not.toBe('');
  });

  it('crashes flying into a hill', () => {
    const { w, a } = setup();
    a.placeAt(w, 4_700, 0, Math.PI / 2, 230);
    a.state.velocity.copy(new Vector3(20, 0, 0));
    fly(a, w, 30, controls({ throttle: 0.7 }));
    expect(a.state.crashed).toBe(true);
  });
});
