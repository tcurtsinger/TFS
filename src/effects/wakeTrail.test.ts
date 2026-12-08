import { describe, expect, it } from 'vitest';
import { HALF_TRACK, KELVIN, RING_LIFE, WAKE_LIFE, WakeTrail, armAlpha, armSpread, ringNow, stripAlpha, type WakeSample } from './wakeTrail';

const DT = 1 / 60;

/** Taxiing north at `speed` m/s from z = 0, `seconds` long; returns the trail and the final sample. */
function run(speed: number, seconds: number, o: Partial<WakeSample> = {}) {
  const w = new WakeTrail();
  let s: WakeSample = { x: 0, z: 0, sternX: 0, sternZ: 1.6, vx: 0, vz: -speed, onWater: true, level: 196, touchdowns: [] };
  for (let t = 0; t < seconds; t += DT) {
    const z = -speed * t;
    s = { ...s, z, sternZ: z + 1.6, ...o };
    w.update(DT, s);
  }
  return { w, s };
}

describe('wake on the water', () => {
  it('spreads behind a straight run in a V at the Kelvin angle', () => {
    const { w, s } = run(8, 10);
    expect(w.drops.length).toBeGreaterThan(80);
    // A drop five seconds old: its arm has spread out to the V's edge there.
    const d = w.drops.find((d) => Math.abs(w.time - d.born - 5) < 0.06)!;
    const behind = d.z - s.sternZ;
    const angle = Math.atan2(armSpread(d, w.time) - HALF_TRACK, behind);
    expect((angle * 180) / Math.PI).toBeCloseTo((KELVIN * 180) / Math.PI, 0);
    expect((KELVIN * 180) / Math.PI).toBeCloseTo(19.47, 2);
  });

  it('leaves no wake in the air, on land, or barely moving', () => {
    expect(run(8, 3, { onWater: false }).w.drops).toHaveLength(0);
    expect(run(8, 3, { level: null }).w.drops).toHaveLength(0);
    expect(run(0.5, 3).w.drops).toHaveLength(0);
  });

  it('fades: the strip right behind first, then the V, gone after its life', () => {
    const { w } = run(6, 2);
    const d = w.drops[w.drops.length - 1];
    const later = (s: number) => d.born + s;
    expect(armAlpha(d, later(1))).toBeGreaterThan(0.5 * d.strength);
    expect(stripAlpha(d, later(9))).toBe(0);
    expect(armAlpha(d, later(9))).toBeGreaterThan(0);
    expect(armAlpha(d, later(WAKE_LIFE + 0.1))).toBe(0);
    // And the trail lets old drops go.
    for (let t = 0; t < WAKE_LIFE + 1; t += DT) w.update(DT, { x: 0, z: -12, sternX: 0, sternZ: -10.4, vx: 0, vz: 0, onWater: false, level: null, touchdowns: [] });
    expect(w.drops).toHaveLength(0);
  });

  it('rings out from a touchdown and while sitting on the water', () => {
    const w = new WakeTrail();
    w.update(DT, { x: 5, z: 5, sternX: 5, sternZ: 6.6, vx: 0, vz: -15, onWater: true, level: 196, touchdowns: [{ x: 5, z: 5, sinkRate: 1.5 }] });
    expect(w.rings).toHaveLength(1);
    expect(w.rings[0].strength).toBeCloseTo(0.95, 5);
    const a = ringNow(w.rings[0], w.time + 1), b = ringNow(w.rings[0], w.time + 4);
    expect(b.radius).toBeGreaterThan(a.radius);
    expect(b.alpha).toBeLessThan(a.alpha);
    expect(ringNow(w.rings[0], w.time + RING_LIFE + 0.1).alpha).toBe(0);
    // Drifting: a gentle ring every so often.
    const sitting = run(0.2, 5).w;
    expect(sitting.rings.length).toBeGreaterThanOrEqual(3);
    expect(sitting.rings.every((r) => r.strength < 0.5)).toBe(true);
  });

  it('starts a new run after a stop, and clears on a jump across the lake', () => {
    const { w } = run(6, 2);
    const first = w.drops[0].run;
    for (let t = 0; t < 2; t += DT) w.update(DT, { x: 0, z: -12, sternX: 0, sternZ: -10.4, vx: 0, vz: 0, onWater: true, level: 196, touchdowns: [] });
    w.update(DT, { x: 0, z: -12, sternX: 0, sternZ: -10.4, vx: 0, vz: -5, onWater: true, level: 196, touchdowns: [] });
    expect(w.drops[w.drops.length - 1].run).toBeGreaterThan(first);
    w.update(DT, { x: 3_000, z: 0, sternX: 3_000, sternZ: 1.6, vx: 0, vz: -5, onWater: true, level: 196, touchdowns: [] });
    expect(w.drops.every((d) => d.x === 3_000)).toBe(true);
    expect(w.rings).toHaveLength(0);
  });
});
