import { describe, expect, it } from 'vitest';
import type { PerspectiveCamera } from 'three';
import type { Controls, World } from '../core/contracts';
import { FloatUltralight } from '../aircraft/floatUltralight';
import { CalmWeather } from '../weather/calmWeather';
import { PHYSICS_DT } from '../core/loop';
import { Spray } from './spray';

const lake: World = {
  bounds: { minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 },
  heightAt: () => 150,
  waterLevelAt: () => 196,
  isWater: () => true,
  update: (_dt: number, _c: PerspectiveCamera) => {},
};
const calm = new CalmWeather();
const c = (o: Partial<Controls> = {}): Controls => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, ...o });

/** Run physics and the spray like the game loop: one frame = 2 physics steps (60 fps). */
function run(a: FloatUltralight, spray: Spray, seconds: number, ctl: Controls) {
  const frames = Math.round(seconds * 60);
  for (let f = 0; f < frames; f++) {
    a.clearEvents();
    a.step(PHYSICS_DT, ctl, lake, calm);
    a.step(PHYSICS_DT, ctl, lake, calm);
    a.interpolate(1);
    spray.update(1 / 60, a, lake, false);
  }
}

describe('Spray', () => {
  it('makes nothing in flight or at rest on the water', () => {
    const a = new FloatUltralight(lake);
    const spray = new Spray();
    run(a, spray, 2, c({ throttle: 0.7 }));
    expect(spray.count).toBe(0);
    a.placeAt(lake, 0, 0, 0);
    run(a, spray, 2, c());
    expect(spray.count).toBe(0);
  });

  it('throws bow spray on the takeoff run', () => {
    const a = new FloatUltralight(lake);
    a.placeAt(lake, 0, 0, 0);
    const spray = new Spray();
    run(a, spray, 5, c({ throttle: 1, pitch: 0.1 }));
    expect(a.state.onGround).toBe(true);
    expect(spray.count).toBeGreaterThan(50);
  });

  it('splashes on a water touchdown, and clear() empties it', () => {
    const a = new FloatUltralight(lake);
    a.placeAt(lake, 0, 0, 0, 196 + 1.3 + 0.3);
    a.state.velocity.set(0, -1.5, -14);
    const spray = new Spray();
    run(a, spray, 0.5, c());
    expect(spray.count).toBeGreaterThan(40);
    spray.clear();
    expect(spray.count).toBe(0);
  });

  it('lets the spray fall back and die', () => {
    const a = new FloatUltralight(lake);
    a.placeAt(lake, 0, 0, 0);
    const spray = new Spray();
    run(a, spray, 4, c({ throttle: 1, pitch: 0.1 }));
    a.placeAt(lake, 0, 0, 0);
    run(a, spray, 3, c());
    expect(spray.count).toBe(0);
  });

  it('drops the spray when the aircraft jumps (reset or a new activity)', () => {
    const a = new FloatUltralight(lake);
    a.placeAt(lake, 0, 0, 0);
    const spray = new Spray();
    run(a, spray, 4, c({ throttle: 1, pitch: 0.1 }));
    expect(spray.count).toBeGreaterThan(0);
    a.placeAt(lake, 5_000, 5_000, 0, 400);
    a.clearEvents();
    a.step(PHYSICS_DT, c({ throttle: 1 }), lake, calm);
    a.interpolate(1);
    spray.update(1 / 60, a, lake, false);
    expect(spray.count).toBe(0);
  });
});
