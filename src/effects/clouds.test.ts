import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { ThermalInfo } from '../weather/lakeWeather';
import { ThermalClouds, type CloudSource } from './clouds';

const thermal = (id: string, x: number, z: number): ThermalInfo => ({
  id, x, z, radius: 120, strength: 2.6, peak: 2.6, fade: 1, base: 200, top: 1_300, leanX: 0, leanZ: 0,
});

function source(): CloudSource & { settings: { thermals: boolean } } {
  return {
    settings: { thermals: true },
    thermalsNear: () => [thermal('a', 0, -3_000), thermal('b', 4_000, 0), thermal('c', -9_000, 2_000)],
  };
}

const frames = (c: ThermalClouds, seconds: number, cam: Vector3) => {
  for (let t = 0; t < seconds; t += 1 / 60) c.update(1 / 60, cam);
};

describe('ThermalClouds', () => {
  it('shows the sky at once on the first frame, farthest puffs drawn first', () => {
    const c = new ThermalClouds(source());
    const cam = new Vector3(0, 400, 0);
    c.update(1 / 60, cam);
    expect(c.count).toBe(3);
    const g = c.object.geometry as unknown as { instanceCount: number; getAttribute(n: string): { array: Float32Array } };
    const n = g.instanceCount;
    expect(n).toBeGreaterThan(30);
    const p = g.getAttribute('iCenter').array;
    const d = (k: number) => Math.hypot(p[3 * k] - cam.x, p[3 * k + 1] - cam.y, p[3 * k + 2] - cam.z);
    for (let k = 1; k < n; k++) expect(d(k)).toBeLessThanOrEqual(d(k - 1) + 1e-3);
  });

  it('clears the sky over a few seconds when thermals are turned off', () => {
    const s = source();
    const c = new ThermalClouds(s);
    const cam = new Vector3(0, 400, 0);
    frames(c, 1, cam);
    s.settings.thermals = false;
    frames(c, 1.5, cam);
    expect(c.count).toBe(3); // still fading
    frames(c, 15, cam);
    expect(c.count).toBe(0);
    expect((c.object.geometry as unknown as { instanceCount: number }).instanceCount).toBe(0);
  });

  it('eases a new cloud in instead of popping it, unless the camera jumped', () => {
    const s = source();
    let list = [thermal('a', 0, -3_000)];
    s.thermalsNear = () => list;
    const c = new ThermalClouds(s);
    const cam = new Vector3(0, 400, 0);
    frames(c, 1.2, cam);
    list = [...list, thermal('new', 2_000, 2_000)];
    frames(c, 1.2, cam);
    const fresh = (c as unknown as { shown: Map<string, { alpha: number }> }).shown.get('new')!;
    expect(fresh.alpha).toBeGreaterThan(0);
    expect(fresh.alpha).toBeLessThan(0.6);
    // A reset across the lake: the sky there is shown straight away.
    list = [thermal('far', 30_000, 0)];
    c.update(1 / 60, new Vector3(30_000, 400, 0));
    expect((c as unknown as { shown: Map<string, { alpha: number }> }).shown.get('far')!.alpha).toBe(1);
  });
});
