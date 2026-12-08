import { describe, expect, it } from 'vitest';
import { LANDMARKS, landmark } from './landmarks';
import { Terrain, decodeGrid, gunzip, type TerrainMeta } from '../world/terrainData';

async function bakedTerrain(): Promise<Terrain> {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL, enc?: string): Uint8Array | string };
  const dir = new URL('../../public/terrain/', import.meta.url);
  const meta = JSON.parse(fs.readFileSync(new URL('terrain.json', dir), 'utf8') as string) as TerrainMeta;
  const read = (name: string) => gunzip((fs.readFileSync(new URL(name, dir)) as Uint8Array).slice().buffer);
  const { core, ring } = meta.grids;
  const [ch, cw, rh, rw] = await Promise.all([core.height, core.water, ring.height, ring.water].map(read));
  return new Terrain(meta, decodeGrid(meta, core, ch, cw), decodeGrid(meta, ring, rh, rw));
}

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

  it('puts the island and the parks and towns on land', () => {
    for (const l of LANDMARKS.filter((m) => m.kind !== 'marina' && m.kind !== 'dam')) {
      expect(terrain.waterLevelAt(l.x, l.z), l.id).toBeNull();
    }
  });

  it('looks landmarks up by id', () => {
    expect(landmark('hippie-hollow').name).toBe('Hippie Hollow');
    expect(() => landmark('nope')).toThrow();
  });
});
