import { describe, expect, it } from 'vitest';
import type { PerspectiveCamera } from 'three';
import type { World } from '../core/contracts';
import { CLOUD_BASE_BELOW_TOP, CLOUD_MIN_PEAK, cumulusFrom } from './cumulus';
import { LakeWeather, type ThermalInfo } from './lakeWeather';

/** Flat sunny land at 200 m everywhere. */
class Plain implements World {
  readonly bounds = { minX: -1e5, maxX: 1e5, minZ: -1e5, maxZ: 1e5 };
  heightAt(): number {
    return 200;
  }
  waterLevelAt(): number | null {
    return null;
  }
  isWater(): boolean {
    return false;
  }
  update(_dt: number, _camera: PerspectiveCamera): void {}
}

const thermal = (o: Partial<ThermalInfo> = {}): ThermalInfo => ({
  id: 't', x: 1_000, z: 2_000, radius: 120, strength: 2.5, peak: 2.5, fade: 1,
  base: 200, top: 1_420, leanX: 0.5, leanZ: 0, ...o,
});

describe('cumulus over thermals', () => {
  it('builds clouds only over thermals strong enough at full life', () => {
    expect(cumulusFrom([thermal({ peak: CLOUD_MIN_PEAK - 0.1 })])).toHaveLength(0);
    expect(cumulusFrom([thermal({ fade: 0 })])).toHaveLength(0);
    const [c] = cumulusFrom([thermal()]);
    expect(c.id).toBe('t');
    // Over the leaned column at cloud-base height, not over the thermal's base on the ground.
    expect(c.base).toBe(200 + 1_420 - CLOUD_BASE_BELOW_TOP);
    expect(c.x).toBe(1_000 + 0.5 * (1_420 - CLOUD_BASE_BELOW_TOP));
    expect(c.z).toBe(2_000);
  });

  it('grows and thickens as its thermal fades in', () => {
    const young = cumulusFrom([thermal({ fade: 0.2 })])[0];
    const full = cumulusFrom([thermal({ fade: 1 })])[0];
    expect(full.radius).toBeGreaterThan(young.radius * 1.5);
    expect(full.opacity).toBe(1);
    expect(young.opacity).toBeGreaterThan(0);
    expect(young.opacity).toBeLessThan(0.5);
  });

  it('keeps the same shape for the same thermal, puffs within the cloud and on its base', () => {
    const a = cumulusFrom([thermal()])[0];
    const b = cumulusFrom([thermal()])[0];
    expect(b.puffs).toEqual(a.puffs);
    expect(a.puffs.length).toBeGreaterThan(8);
    for (const p of a.puffs) {
      expect(Math.hypot(p.dx, p.dz) + p.size).toBeLessThan(a.radius * 1.3);
      expect(p.dy).toBeGreaterThan(0);
    }
    const other = cumulusFrom([thermal({ x: 4_000, z: -3_000 })])[0];
    expect(other.puffs).not.toEqual(a.puffs);
  });

  /** Share of full-grown clouds with more than 0.8 m/s of lift at `below` m under the base, `upwind` along the lean. */
  function marked(windKt: number, below: number, alongLean: boolean): { n: number; share: number } {
    const w = new LakeWeather(new Plain(), { windFromDeg: 250, windSpeedKt: windKt, turbulence: 'off', thermals: true });
    w.step(600);
    const thermals = w.thermalsNear(0, 0, 15_000);
    const clouds = cumulusFrom(thermals).filter((c) => c.opacity === 1);
    let lifted = 0;
    for (const c of clouds) {
      const th = thermals.find((t) => t.id === c.id)!;
      const back = alongLean ? below : 0;
      if (w.thermalLift(c.x - th.leanX * back, c.base - below, c.z - th.leanZ * back, 200, false) > 0.8) lifted++;
    }
    return { n: clouds.length, share: lifted / clouds.length };
  }

  // Neighbouring sink rings can cancel a weak one now and then, but nearly all mark lift.
  it('marks lift: in calm air, straight under a full-grown cloud', () => {
    const m = marked(0, 500, false);
    expect(m.n).toBeGreaterThan(5);
    expect(m.share).toBeGreaterThan(0.85);
  });

  it('marks lift in wind: just under the base, and lower down upwind along the lean', () => {
    const under = marked(8, 40, false);
    expect(under.n).toBeGreaterThan(5);
    expect(under.share).toBeGreaterThan(0.85);
    expect(marked(8, 500, true).share).toBeGreaterThan(0.85);
  });
});
