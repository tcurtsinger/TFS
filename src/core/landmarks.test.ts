import { describe, expect, it } from 'vitest';
import { LANDMARKS, landmark } from './landmarks';
import { bakedTerrain } from '../world/bakedTerrain.testutil';

describe('landmarks', async () => {
  const terrain = await bakedTerrain();
  const travis = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!.level;
  const core = terrain.meta.grids.core;
  const onTravis = (x: number, z: number) => terrain.waterLevelAt(x, z) === travis;

  it('have unique ids and sit inside the detailed area', () => {
    expect(new Set(LANDMARKS.map((l) => l.id)).size).toBe(LANDMARKS.length);
    for (const l of LANDMARKS) {
      expect(l.x).toBeGreaterThan(core.minX);
      expect(l.x).toBeLessThan(core.minX + (core.nx - 1) * core.cell);
      expect(l.z).toBeGreaterThan(core.minZ);
      expect(l.z).toBeLessThan(core.minZ + (core.nz - 1) * core.cell);
    }
  });

  it('gives every marina a landing spot on open Lake Travis with 500 m clear ahead', () => {
    const marinas = LANDMARKS.filter((l) => l.kind === 'marina');
    expect(marinas.length).toBeGreaterThanOrEqual(4);
    for (const m of marinas) {
      const spot = m.landingAt!;
      expect(spot, m.id).toBeDefined();
      expect(onTravis(spot.x, spot.z), m.id).toBe(true);
      expect(Math.hypot(spot.x - m.x, spot.z - m.z), m.id).toBeLessThan(800);
      for (let d = 0; d <= 500; d += 10) {
        const x = spot.x + Math.sin(spot.heading) * d;
        const z = spot.z - Math.cos(spot.heading) * d;
        expect(onTravis(x, z), `${m.id} at ${d} m`).toBe(true);
      }
    }
  });

  it('puts the parks and towns on land', () => {
    for (const l of LANDMARKS.filter((m) => m.kind === 'park' || m.kind === 'town')) {
      expect(terrain.waterLevelAt(l.x, l.z), l.id).toBeNull();
    }
  });

  it('has Starnes Island under the full lake, as it is: it shows when the lake drops below ~670 ft', () => {
    // The 2017 lidar, flown with the lake at 681.5 ft, has only water there.
    const island = landmark('starnes-island');
    expect(terrain.waterLevelAt(island.x, island.z)).not.toBeNull();
  });

  it('looks landmarks up by id', () => {
    expect(landmark('hippie-hollow').name).toBe('Hippie Hollow');
    expect(() => landmark('nope')).toThrow();
  });
});
