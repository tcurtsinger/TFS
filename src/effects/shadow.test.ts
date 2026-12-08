import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { AircraftShadow, LAYERS, coverage, rayToSurface } from './shadow';

// The game's afternoon sun: azimuth 218°, elevation 34° (world/sky.ts).
const az = (218 * Math.PI) / 180, el = (34 * Math.PI) / 180;
const toSun = new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
const LEVEL = 100;
/** A lake at 100 m west of x = 50, a bank rising east of it. */
const lake = {
  heightAt: (x: number) => (x < 50 ? 90 : 90 + (x - 50) * 0.4),
  waterLevelAt: (x: number) => (x < 50 ? LEVEL : null),
};

describe('aircraft shadow', () => {
  it('finds where the sun ray meets the water', () => {
    const p = new Vector3(0, LEVEL + 10, 0);
    const t = rayToSurface(p, toSun, lake);
    expect(p.y - toSun.y * t).toBeCloseTo(LEVEL, 2);
    // 10 m up, the shadow lies 10 / tan(34°) ≈ 14.8 m away, down-sun.
    expect(Math.hypot(toSun.x * t, toSun.z * t)).toBeCloseTo(10 / Math.tan(el), 2);
  });

  it('follows a slope, from a guess or from scratch', () => {
    const ground = { heightAt: (x: number, z: number) => 50 + 0.3 * x - 0.2 * z, waterLevelAt: () => null };
    const p = new Vector3(20, 90, -10);
    for (const guess of [undefined, 30, 120]) {
      const t = rayToSurface(p, toSun, ground, guess);
      const x = p.x - toSun.x * t, z = p.z - toSun.z * t;
      expect(p.y - toSun.y * t, String(guess)).toBeCloseTo(ground.heightAt(x, z), 2);
    }
  });

  it('draws the wing, tail and floats from above, with gaps between', () => {
    const [top, floats] = LAYERS;
    expect(coverage(top, 2, 0)).toBe(1); // wing
    expect(coverage(top, 0.8, 4.1)).toBe(1); // stabilizer
    expect(coverage(top, 3, 2.5)).toBe(0); // between wing and tail
    expect(coverage(top, 0, 2.5)).toBeGreaterThan(0.4); // the boom shows
    expect(coverage(floats, 1, 0)).toBe(1);
    expect(coverage(floats, 0, 0)).toBe(0); // between the floats
  });

  it('meets the floats as they sit on the water', () => {
    const shadow = new AircraftShadow(toSun);
    // At rest on the water heading north (as FloatUltralight.placeAt).
    const pose = { position: new Vector3(0, LEVEL + 1.3 - 0.15, 0), quaternion: new Quaternion() };
    shadow.update(pose, lake);
    expect(shadow.object.visible).toBe(true);
    const pos = shadow.object.geometry.getAttribute('position');
    const col = shadow.object.geometry.getAttribute('color');
    const per = pos.count / LAYERS.length;
    const floats = LAYERS[1];
    for (let k = per; k < pos.count; k++) {
      const j = Math.floor((k - per) / 6), i = (k - per) % 6;
      const bx = floats.minX + (i / 5) * (floats.maxX - floats.minX), bz = floats.minZ + (j / 5) * (floats.maxZ - floats.minZ);
      // Within ~0.3 m of the float layer straight above it, just over the water.
      expect(Math.hypot(pos.getX(k) - bx, pos.getZ(k) - bz)).toBeLessThan(0.3);
      expect(pos.getY(k)).toBeGreaterThan(LEVEL);
      expect(pos.getY(k)).toBeLessThan(LEVEL + 0.1);
      expect(col.getW(k)).toBeCloseTo(0.3, 5); // faint on water
    }
  });

  it('moves down-sun as the aircraft climbs, darker on land, gone high up', () => {
    const shadow = new AircraftShadow(toSun);
    const centre = (y: number, x = 0) => {
      shadow.update({ position: new Vector3(x, y, 0), quaternion: new Quaternion() }, lake);
      const pos = shadow.object.geometry.getAttribute('position');
      let sx = 0, sz = 0;
      for (let k = 0; k < pos.count; k++) {
        sx += pos.getX(k);
        sz += pos.getZ(k);
      }
      return { x: sx / pos.count, z: sz / pos.count, alpha: shadow.object.geometry.getAttribute('color').getW(0) };
    };
    const low = centre(LEVEL + 5), high = centre(LEVEL + 15);
    // 10 m higher: 10 / tan(34°) ≈ 14.8 m further from the sun.
    expect(Math.hypot(high.x - low.x, high.z - low.z)).toBeCloseTo(10 / Math.tan(el), 0);
    expect((high.x - low.x) * toSun.x + (high.z - low.z) * toSun.z).toBeLessThan(0);
    // Over the bank (well east of the shore) it is darker.
    expect(centre(115, 120).alpha).toBeCloseTo(0.5, 5);
    // 400 m up the ray to the water is ~715 m: past the fade.
    shadow.update({ position: new Vector3(0, LEVEL + 400, 0), quaternion: new Quaternion() }, lake);
    expect(shadow.object.visible).toBe(false);
  });
});
