import { describe, expect, it } from 'vitest';
import { bakedTerrain } from '../world/bakedTerrain.testutil';
import { START } from '../aircraft/floatUltralight';
import { GATE_HEIGHT, TOURS, tourGates } from './tour';

describe('scenic tours', async () => {
  const terrain = await bakedTerrain();
  const level = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!.level;

  for (const def of TOURS) {
    it(`${def.id}: gates over the lake, every leg clear of the hills`, () => {
      const gates = tourGates(terrain, def, level);
      expect(gates).toHaveLength(def.route.length);
      let prev = { x: START.x, z: START.z };
      for (const g of gates) {
        expect(terrain.waterLevelAt(g.x, g.z), g.name).toBe(level);
        // Flying straight from gate to gate at gate height clears the ground by 50 m.
        const n = Math.ceil(Math.hypot(g.x - prev.x, g.z - prev.z) / 25);
        for (let i = 0; i <= n; i++) {
          const x = prev.x + ((g.x - prev.x) * i) / n;
          const z = prev.z + ((g.z - prev.z) * i) / n;
          expect(terrain.heightAt(x, z), `${g.name} leg`).toBeLessThan(level + GATE_HEIGHT - 50);
        }
        prev = g;
      }
    });
  }

  it('the up-lake tour runs about 18 km', () => {
    const gates = tourGates(terrain, TOURS.find((t) => t.id === 'tour-uplake')!, level);
    let d = 0;
    let prev = { x: START.x, z: START.z };
    for (const g of gates) {
      d += Math.hypot(g.x - prev.x, g.z - prev.z);
      prev = g;
    }
    expect(d).toBeGreaterThan(15_000);
    expect(d).toBeLessThan(21_000);
  });
});
