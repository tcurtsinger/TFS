import { describe, expect, it } from 'vitest';
import { Vector3, type PerspectiveCamera } from 'three';
import type { AircraftEvent, Weather } from '../core/contracts';
import type { Controls, World } from '../core/contracts';
import { FloatUltralight, START } from './floatUltralight';
import { PHYSICS_DT } from '../core/loop';
import { liftCoefficient } from './aero';
import { CalmWeather } from '../weather/calmWeather';

const calm = new CalmWeather();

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

/** Steady air: `v` is the air's velocity (toward), world frame. */
class SteadyWeather implements Weather {
  readonly surfaceWind = { from: 0, speed: 0 };
  constructor(private readonly v: Vector3) {}
  windAt(_x: number, _y: number, _z: number, out: Vector3): Vector3 {
    return out.copy(this.v);
  }
  step(): void {}
}

/** Flies with fixed steps; collects every event (the game clears them each frame). */
function fly(
  a: FloatUltralight, w: World, seconds: number, c: Controls | ((t: number) => Controls),
  each?: (t: number) => void, weather: Weather = calm, events?: AircraftEvent[],
) {
  const n = Math.round(seconds / PHYSICS_DT);
  for (let i = 0; i < n; i++) {
    const t = i * PHYSICS_DT;
    a.clearEvents();
    a.step(PHYSICS_DT, typeof c === 'function' ? c(t) : c, w, weather);
    events?.push(...a.events);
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
    expect(a.state.crashReason).not.toMatch(/Dam/);
  });

  it('names a built structure it hits', () => {
    class DamWorld extends TestWorld {
      structureAt(x: number, z: number): string | null {
        return this.heightAt(x, z) > 196 ? 'Test Dam' : null;
      }
    }
    const w = new DamWorld();
    const a = new FloatUltralight(w);
    // Into the wall at structure height, then sliding fast along its top on the floats.
    a.placeAt(w, 4_700, 0, Math.PI / 2, 230);
    a.state.velocity.copy(new Vector3(20, 0, 0));
    fly(a, w, 30, controls({ throttle: 0.7 }));
    expect(a.state.crashReason).toMatch(/ hit Test Dam$/);
    a.placeAt(w, 5_100, 0, Math.PI / 2);
    a.state.velocity.copy(new Vector3(15, 0, 0));
    fly(a, w, 1, controls({ throttle: 0.7 }));
    expect(a.state.crashReason).toBe('The floats hit Test Dam');
  });
});

describe('FloatUltralight and a bridge (obstacleAt)', () => {
  /**
   * One deck on piers over the lake, running north-south at x = 300: 20 m wide, its underside at
   * 225 m and top at 227 m (29 m over the water), on piers 2 m square at z = -30 and 30.
   */
  class BridgeWorld extends TestWorld {
    obstacleAt(x: number, y: number, z: number): string | null {
      if (Math.abs(x - 300) > 10 || Math.abs(z) > 200) return null;
      const deck = y >= 225 && y <= 227;
      const pier = y < 225 && Math.abs(x - 300) < 1 && Math.abs(Math.abs(z) - 30) < 1;
      return deck || pier ? 'the Test bridge' : null;
    }
  }
  /** Flying east at 20 m/s toward the bridge from x. */
  const east = (w: World, a: FloatUltralight, x: number, z: number, altitude: number) => {
    a.placeAt(w, x, z, Math.PI / 2, altitude);
    a.state.velocity.set(20, 0, 0);
  };

  it('flies under the deck between the piers', () => {
    const w = new BridgeWorld();
    const a = new FloatUltralight(w);
    east(w, a, 100, 0, 210);
    fly(a, w, 15, controls({ throttle: 0.7 }));
    expect(a.state.crashed).toBe(false);
    expect(a.state.position.x).toBeGreaterThan(330);
  });

  it('taxis under it on the water', () => {
    const w = new BridgeWorld();
    const a = new FloatUltralight(w);
    a.placeAt(w, 270, 0, Math.PI / 2);
    fly(a, w, 30, controls({ throttle: 0.4 }));
    expect(a.state.crashed).toBe(false);
    expect(a.state.position.x).toBeGreaterThan(320);
  });

  it('crashes into the deck, naming the bridge', () => {
    const w = new BridgeWorld();
    const a = new FloatUltralight(w);
    east(w, a, 250, 0, 226);
    fly(a, w, 15, controls({ throttle: 0.7 }));
    expect(a.state.crashed).toBe(true);
    expect(a.state.crashReason).toMatch(/^The .+ hit the Test bridge$/);
    expect(a.state.position.x).toBeLessThan(300);
  });

  it('crashes into a pier, in the air and on the floats', () => {
    const w = new BridgeWorld();
    const a = new FloatUltralight(w);
    east(w, a, 100, 30, 210);
    fly(a, w, 15, controls({ throttle: 0.7 }));
    expect(a.state.crashed).toBe(true);
    expect(a.state.crashReason).toMatch(/^The .+ hit the Test bridge$/);
    a.placeAt(w, 270, 30, Math.PI / 2);
    fly(a, w, 30, controls({ throttle: 0.4 }));
    expect(a.state.crashed).toBe(true);
    expect(a.state.crashReason).toMatch(/^The .+ hit the Test bridge$/);
  });
});

describe('FloatUltralight events', () => {
  it('reports liftoff on the takeoff run', () => {
    const { w, a } = setup();
    a.placeAt(w, 0, 0, 0);
    const ev: AircraftEvent[] = [];
    fly(a, w, 25, (t) => controls({ throttle: 1, pitch: t > 6 ? 0.35 : 0.1 }), undefined, calm, ev);
    const lift = ev.filter((e) => e.type === 'liftoff');
    expect(lift.length).toBeGreaterThanOrEqual(1);
    expect(lift[0].airspeed * KT).toBeGreaterThan(22);
  });

  it('reports a touchdown on the water with the values at that moment', () => {
    const { w, a } = setup();
    a.state.position.y = 196 + 40;
    const ev: AircraftEvent[] = [];
    fly(a, w, 90, (t) => controls({ throttle: t < 10 ? 0.45 : 0.3, pitch: a.state.altitudeAGL < 3 ? 0.35 : 0.05 }), undefined, calm, ev);
    const td = ev.find((e) => e.type === 'touchdown');
    expect(td).toBeDefined();
    if (td?.type !== 'touchdown') return;
    expect(td.onWater).toBe(true);
    expect(td.sinkRate).toBeGreaterThan(0);
    expect(td.sinkRate).toBeLessThan(3.5);
    expect(Math.abs(td.bank)).toBeLessThan(0.2);
    expect(td.airspeed * KT).toBeGreaterThan(15);
    expect(ev.some((e) => e.type === 'crash')).toBe(false);
  });

  it('reports a crash with the impact values and shows the wreck at rest', () => {
    const { w, a } = setup();
    a.state.position.y = 196 + 1.3 + 2;
    a.state.velocity.set(0, -8, -20);
    const ev: AircraftEvent[] = [];
    fly(a, w, 2, controls({ throttle: 0 }), undefined, calm, ev);
    const crash = ev.find((e) => e.type === 'crash');
    expect(crash).toBeDefined();
    if (crash?.type !== 'crash') return;
    expect(crash.reason).toBe(a.state.crashReason);
    expect(crash.verticalSpeed).toBeLessThan(-3.5);
    expect(crash.airspeed).toBeGreaterThan(15);
    expect(a.state.airspeed).toBe(0);
    expect(a.state.verticalSpeed).toBe(0);
    expect(ev.filter((e) => e.type === 'crash')).toHaveLength(1);
  });

  it('starts with no events, and clearEvents empties them', () => {
    const { w, a } = setup();
    expect(a.events).toHaveLength(0);
    a.placeAt(w, 0, 0, 0, 196 + 1.3 + 0.5);
    fly(a, w, 3, controls({ throttle: 0 }));
    a.clearEvents();
    expect(a.events).toHaveLength(0);
  });
});

describe('FloatUltralight in wind', () => {
  it('flies on airspeed: a 10 kn headwind slows it over the ground, not through the air', () => {
    const { w, a } = setup();
    // START heading is 342°; the air moves toward 162° (a headwind).
    const h = START.heading + Math.PI;
    const wind = new Vector3(Math.sin(h), 0, -Math.cos(h)).multiplyScalar(10 / KT);
    fly(a, w, 60, controls({ throttle: 0.7 }), undefined, new SteadyWeather(wind));
    const s = a.state;
    const ground = Math.hypot(s.velocity.x, s.velocity.z);
    expect(s.crashed).toBe(false);
    expect(s.airspeed * KT).toBeGreaterThan(30);
    expect((s.airspeed - ground) * KT).toBeGreaterThan(7);
    expect((s.airspeed - ground) * KT).toBeLessThan(13);
  });

  it('starts at the start airspeed whatever the wind', () => {
    const { w, a } = setup();
    const tail = new Vector3(Math.sin(START.heading), 0, -Math.cos(START.heading)).multiplyScalar(6);
    fly(a, w, PHYSICS_DT, controls({ throttle: 0.7 }), undefined, new SteadyWeather(tail));
    expect(a.state.airspeed).toBeCloseTo(START.airspeed, 0);
    expect(Math.hypot(a.state.velocity.x, a.state.velocity.z)).toBeCloseTo(START.airspeed + 6, 0);
  });

  it('climbs in rising air', () => {
    const calmRun = setup();
    fly(calmRun.a, calmRun.w, 30, controls({ throttle: 0.5 }));
    const lift = setup();
    fly(lift.a, lift.w, 30, controls({ throttle: 0.5 }), undefined, new SteadyWeather(new Vector3(0, 1.5, 0)));
    const gained = lift.a.state.position.y - calmRun.a.state.position.y;
    expect(gained).toBeGreaterThan(30);
  });
});

describe('FloatUltralight in uneven lift', () => {
  it('rolls away from the wing in rising air', () => {
    const { w, a } = setup();
    // Rising air only west of the aircraft; flying north, that is under the left wing.
    a.placeAt(w, 0, 0, 0, 400);
    a.state.velocity.set(0, 0, -20);
    const leftLift: Weather = {
      surfaceWind: { from: 0, speed: 0 },
      windAt: (x, _y, _z, out) => out.set(0, x < 0 ? 2 : 0, 0),
      step: () => {},
    };
    fly(a, w, 0.8, controls({ throttle: 0.7 }), undefined, leftLift);
    const right = new Vector3(1, 0, 0).applyQuaternion(a.state.quaternion);
    // Right wing down = rolled right.
    expect(right.y).toBeLessThan(-0.02);
  });
});

describe('FloatUltralight feel signals', () => {
  it('feels about 1 g and no buffet in steady cruise', () => {
    const { w, a } = setup();
    fly(a, w, 30, controls({ throttle: 0.7 }));
    expect(a.state.gLoad).toBeGreaterThan(0.9);
    expect(a.state.gLoad).toBeLessThan(1.1);
    expect(a.state.buffet).toBeLessThan(0.05);
  });

  it('pulls more than 1.2 g in a pull-up', () => {
    const { w, a } = setup();
    let peak = 0;
    fly(a, w, 1.5, controls({ throttle: 0.7, pitch: 1 }), () => (peak = Math.max(peak, a.state.gLoad)));
    expect(peak).toBeGreaterThan(1.2);
  });

  it('buffets approaching the stall', () => {
    const { w, a } = setup();
    a.state.position.y = 1_000;
    let peak = 0;
    fly(a, w, 10, controls({ throttle: 0, pitch: 1 }), () => (peak = Math.max(peak, a.state.buffet)));
    expect(peak).toBeGreaterThan(0.5);
  });

  it('chops on the water at speed, not at rest', () => {
    const { w, a } = setup();
    a.placeAt(w, 0, 0, 0);
    fly(a, w, 2, controls({ throttle: 0 }));
    expect(a.state.buffet).toBeLessThan(0.1);
    fly(a, w, 5, controls({ throttle: 1, pitch: 0.1 }));
    expect(a.state.onGround).toBe(true);
    expect(a.state.buffet).toBeGreaterThan(0.15);
  });
});

