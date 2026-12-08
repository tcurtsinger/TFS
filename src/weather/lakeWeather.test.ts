import { describe, expect, it } from 'vitest';
import { Vector3, type PerspectiveCamera } from 'three';
import type { World } from '../core/contracts';
import { LakeWeather, gustAlong, type WeatherOptions } from './lakeWeather';

const KT = 1.943844;

/** Lake west of x = 0 (surface 196 m). Flat land at 200 m east of it, with a north-south ridge at x = 2 km. */
class RidgeWorld implements World {
  readonly bounds = { minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 };
  heightAt(x: number, _z: number): number {
    if (x < 0) return 150;
    return 200 + 100 * Math.exp(-(((x - 2_000) / 400) ** 2));
  }
  waterLevelAt(x: number, _z: number): number | null {
    return x < 0 ? 196 : null;
  }
  isWater(x: number, z: number): boolean {
    return this.waterLevelAt(x, z) !== null;
  }
  update(_dt: number, _camera: PerspectiveCamera): void {}
}

const world = new RidgeWorld();
const still: WeatherOptions = { windFromDeg: 0, windSpeedKt: 0, turbulence: 'off', thermals: false };
const v = () => new Vector3();

describe('LakeWeather', () => {
  it('is still air with no wind, gusts or thermals', () => {
    const w = new LakeWeather(world, still);
    for (const [x, y, z] of [[-500, 200, 0], [1_700, 260, 300], [5_000, 600, -900]]) {
      expect(w.windAt(x, y, z, v()).length()).toBe(0);
    }
  });

  it('blows from the set direction at the set speed 10 m above the lake', () => {
    const w = new LakeWeather(world, { ...still, windFromDeg: 170, windSpeedKt: 10 });
    const out = w.windAt(-3_000, 196 + 10, 0, v());
    expect(out.length() * KT).toBeCloseTo(10, 5);
    // From 170° means toward 350°: compass h -> (sin h, -cos h).
    expect(out.x).toBeCloseTo(Math.sin((350 * Math.PI) / 180) * (10 / KT), 5);
    expect(out.z).toBeCloseTo(-Math.cos((350 * Math.PI) / 180) * (10 / KT), 5);
    expect(w.surfaceWind.speed * KT).toBeCloseTo(10, 5);
    expect((w.surfaceWind.from * 180) / Math.PI).toBeCloseTo(170, 5);
  });

  it('is stronger higher up, but not more than 1.6×', () => {
    const w = new LakeWeather(world, { ...still, windSpeedKt: 10 });
    const low = w.windAt(-3_000, 196 + 10, 0, v()).length();
    const high = w.windAt(-3_000, 196 + 400, 0, v()).length();
    expect(high / low).toBeGreaterThan(1.2);
    expect(high / low).toBeLessThanOrEqual(1.6);
  });

  it('gusts around the mean wind without changing it much', () => {
    const calm = new LakeWeather(world, { ...still, windSpeedKt: 12 });
    const mean = calm.windAt(-4_000, 500, 0, v()).length();
    const w = new LakeWeather(world, { ...still, windSpeedKt: 12, turbulence: 'light' });
    const speeds: number[] = [];
    for (let i = 0; i < 6_000; i++) {
      w.step(0.1);
      speeds.push(w.windAt(-4_000, 500, 0, v()).length());
    }
    const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
    const sd = Math.sqrt(speeds.reduce((a, b) => a + (b - avg) ** 2, 0) / speeds.length);
    expect(Math.abs(avg - mean) / mean).toBeLessThan(0.1);
    expect(sd / mean).toBeGreaterThan(0.04);
    expect(sd / mean).toBeLessThan(0.35);
  });

  it('lifts on the windward face of a ridge and sinks behind it', () => {
    const w = new LakeWeather(world, { ...still, windFromDeg: 270, windSpeedKt: 15 });
    const up = w.windAt(1_700, world.heightAt(1_700, 0) + 30, 0, v()).y;
    const down = w.windAt(2_300, world.heightAt(2_300, 0) + 30, 0, v()).y;
    const flat = w.windAt(6_000, 230, 0, v()).y;
    expect(up).toBeGreaterThan(0.5);
    expect(down).toBeLessThan(-0.3);
    expect(Math.abs(flat)).toBeLessThan(0.01);
    // Fades with height above the ridge.
    expect(w.windAt(1_700, world.heightAt(1_700, 0) + 400, 0, v()).y).toBeLessThan(up / 5);
  });

  it('has thermals over land that lift in the core, and slight sink over the lake', () => {
    const w = new LakeWeather(world, { ...still, thermals: true });
    w.step(400); // past the fade-in of most thermals
    const found = w.thermalsNear(8_000, 0, 6_000).filter((t) => t.x > 500);
    expect(found.length).toBeGreaterThan(3);
    const strongest = found.sort((a, b) => b.strength - a.strength)[0];
    const core = w.windAt(strongest.x, world.heightAt(strongest.x, strongest.z) + 300, strongest.z, v()).y;
    expect(core).toBeGreaterThan(0.8);
    expect(core).toBeLessThan(4);
    expect(w.windAt(-3_000, 300, 0, v()).y).toBeLessThan(0);
    expect(w.windAt(-3_000, 300, 0, v()).y).toBeGreaterThan(-0.5);
  });

  it('leans thermals downwind with height', () => {
    const w = new LakeWeather(world, { ...still, thermals: true, windFromDeg: 270, windSpeedKt: 8 });
    w.step(400);
    const th = w.thermalsNear(8_000, 0, 6_000).filter((t) => t.x > 500 && t.x < 15_000).sort((a, b) => b.strength - a.strength)[0];
    const base = world.heightAt(th.x, th.z);
    const h = 600;
    // Wind toward +x at 8 kn (~4.1 m/s at 10 m) leans the column ~ speed * h / 2 m/s downwind.
    const lean = ((8 / KT) * h) / 2;
    const atLean = w.windAt(th.x + lean, base + h, th.z, v()).y;
    const atBase = w.windAt(th.x, base + h, th.z, v()).y;
    expect(atLean).toBeGreaterThan(atBase);
  });

  it('is deterministic', () => {
    const a = new LakeWeather(world, { windFromDeg: 200, windSpeedKt: 9, turbulence: 'strong', thermals: true });
    const b = new LakeWeather(world, { windFromDeg: 200, windSpeedKt: 9, turbulence: 'strong', thermals: true });
    for (let i = 0; i < 50; i++) {
      a.step(0.5);
      b.step(0.5);
      expect(a.windAt(3_000 + i * 37, 450, -i * 53, v()).toArray()).toEqual(b.windAt(3_000 + i * 37, 450, -i * 53, v()).toArray());
    }
  });
});

describe('the gusts the lake shows', () => {
  it('gives the water the same gust windAt blows 10 m over it', () => {
    const w = new LakeWeather(world, { ...still, windFromDeg: 340, windSpeedKt: 18, turbulence: 'strong' });
    for (let k = 0; k < 600; k++) w.step(1 / 60);
    const f = w.gustField();
    expect(f.speed10 * KT).toBeCloseTo(18, 5);
    expect(f.time).toBeCloseTo(10, 5);
    expect(f.sigma).toBeCloseTo(0.32 * f.speed10, 5);
    for (const [x, z] of [[-500, 0], [-2_345, 1_234], [-9_000, -4_500]]) {
      const y = 196 + 10;
      const out = w.windAt(x, y, z, v());
      // The along-wind gust is the wind's excess along the flow over the mean.
      const along = out.x * f.towardX + out.z * f.towardZ - f.speed10;
      expect(along).toBeCloseTo(f.sigma * gustAlong(x, y, z, f.towardX, f.towardZ, f.speed10, f.time, 160), 6);
    }
  });

  it('has no gusts with turbulence off', () => {
    expect(new LakeWeather(world, { ...still, windSpeedKt: 8 }).gustField().sigma).toBe(0);
  });
});

