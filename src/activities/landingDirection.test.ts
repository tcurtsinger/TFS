import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../core/landmarks';
import { bakedTerrain } from '../world/bakedTerrain.testutil';
import { headingGap, landingClear, landingHeading } from './landingDirection';

const APPROACH = { distance: 900, height: 100 };
const DEG = Math.PI / 180;

describe('landing direction', async () => {
  const terrain = await bakedTerrain();
  const level = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!.level;
  const marinas = LANDMARKS.filter((l) => l.landingAt);

  it("finds each marina's own heading clear", () => {
    for (const m of marinas) {
      const s = m.landingAt!;
      expect(landingClear(terrain, s.x, s.z, s.heading, level, APPROACH), m.id).toBe(true);
    }
  });

  it("keeps the marina's own heading in a calm", () => {
    for (const m of marinas) {
      const s = m.landingAt!;
      expect(landingHeading(terrain, s, level, { from: s.heading + Math.PI, speed: 0.5 }, APPROACH)).toBe(s.heading);
    }
  });

  it('turns round to land into a wind from behind, where the lake allows', () => {
    let turned = 0;
    for (const m of marinas) {
      const s = m.landingAt!;
      const wind = { from: s.heading + Math.PI, speed: 5 };
      const h = landingHeading(terrain, s, level, wind, APPROACH);
      expect(landingClear(terrain, s.x, s.z, h, level, APPROACH), m.id).toBe(true);
      // Never worse than the marina's own heading.
      expect(headingGap(h, wind.from), m.id).toBeLessThanOrEqual(headingGap(s.heading, wind.from) + 1e-9);
      if (headingGap(h, wind.from) < 45 * DEG) turned++;
    }
    // Lakeway, Hurst Harbor, Rough Hollow and Crosswater can land either way; Austin Yacht Club can't.
    expect(turned).toBeGreaterThanOrEqual(4);
  });

  it('swings toward a crosswind within the clear fan', () => {
    const s = marinas.find((m) => m.id === 'crosswater')!.landingAt!;
    const h = landingHeading(terrain, s, level, { from: s.heading + 90 * DEG, speed: 5 }, APPROACH);
    expect(headingGap(h, s.heading)).toBeGreaterThan(5 * DEG);
    expect(headingGap(h, s.heading)).toBeLessThanOrEqual(30 * DEG + 1e-9);
  });
});
