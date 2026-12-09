import { describe, expect, it } from 'vitest';
import type { InstancedMesh } from 'three';
import { bakedTerrain } from './bakedTerrain.testutil';
import { bakedDocks } from './bakedDocks.testutil';
import { decodeDocks, encodeDocks, type PrivateDock } from './dockData';
import { DOCK_DECK, DOCK_RIDGE, DockLayout, PrivateDocks } from './privateDocks';
import { LakeChart } from './lakeChart';
import { MARINA_DOCKS } from './marinaDocks';
import { OTHER_MARINAS } from './otherMarinas';

const dock = (o: Partial<PrivateDock> = {}): PrivateDock => ({
  x: 100, z: -200, heading: Math.PI / 6, length: 12, width: 6, covered: true, lake: 1, color: [120, 60, 40], ...o,
});
const LEVELS = new Map([[1, 207.5], [2, 150]]);

describe('private docks', async () => {
  const terrain = await bakedTerrain();
  const baked = await bakedDocks();

  it('round-trips the binary format, to its steps', () => {
    const docks = [dock(), dock({ x: -9000.5, z: 2500.25, heading: -2, length: 5.3, width: 13, covered: false, lake: 2, color: [1, 254, 128] })];
    const back = decodeDocks(encodeDocks(docks));
    expect(back.length).toBe(2);
    back.forEach((b, n) => {
      const d = docks[n];
      expect(b.x).toBeCloseTo(d.x, 2);
      expect(b.z).toBeCloseTo(d.z, 2);
      expect(Math.cos(b.heading - d.heading)).toBeCloseTo(1, 6);
      expect(Math.abs(b.length - d.length)).toBeLessThanOrEqual(0.125);
      expect(Math.abs(b.width - d.width)).toBeLessThanOrEqual(0.125);
      expect([b.covered, b.lake, [...b.color]]).toEqual([d.covered, d.lake, [...d.color]]);
    });
    expect(() => decodeDocks(new Uint8Array(16))).toThrow();
  });

  it('finds a dock by its turned footprint, with its top and its name', () => {
    const d = dock();
    const layout = new DockLayout([d, dock({ x: 300, covered: false, lake: 2 }), dock({ x: 500, lake: 3 })], LEVELS);
    // A dock on a lake we don't have is left out.
    expect(layout.footprints.length).toBe(2);
    const ux = Math.cos(d.heading), uz = Math.sin(d.heading);
    // Just inside its far end and its side; just outside them.
    const at = (along: number, across: number) => [d.x + ux * along - uz * across, d.z + uz * along + ux * across] as const;
    expect(layout.deckAt(...at(5.9, 0))).toBeCloseTo(207.5 + DOCK_RIDGE, 6);
    expect(layout.deckAt(...at(0, 2.9))).toBeCloseTo(207.5 + DOCK_RIDGE, 6);
    expect(layout.deckAt(...at(6.2, 0))).toBe(-Infinity);
    expect(layout.deckAt(...at(0, 3.2))).toBe(-Infinity);
    // Unturned, (106, -200) would be inside; turned 30°, it's off the side.
    expect(layout.at(d.x + 5.9, d.z - 3)).toBeNull();
    expect(layout.nameAt(d.x, d.z)).toBe('a boathouse');
    expect(layout.nameAt(300, -200)).toBe('a boat dock');
    expect(layout.deckAt(300, -200)).toBeCloseTo(150 + DOCK_DECK, 6);
    expect(layout.nameAt(d.x, d.z + 50)).toBeNull();
    // Circles reach every corner.
    expect(layout.circles()[0].radius).toBeCloseTo(Math.hypot(6, 3), 6);
  });

  it('bakes a couple of thousand docks, each on its own lake, dock-sized, off the traced marinas', () => {
    expect(baked.length).toBeGreaterThan(1500);
    expect(baked.length).toBeLessThan(3500);
    // Most are boathouses; some open decks.
    expect(baked.filter((d) => !d.covered).length).toBeGreaterThan(50);
    const levels = new Map(terrain.meta.lakes.map((l) => [l.id, l.level]));
    let wet = 0;
    for (const d of baked) {
      expect(levels.has(d.lake), `${d.x}, ${d.z}`).toBe(true);
      expect(d.width).toBeGreaterThanOrEqual(3.5);
      expect(d.length * d.width).toBeGreaterThanOrEqual(12);
      // Up to 400 m² of roof or deck, filling at least half its rectangle.
      expect(d.length * d.width).toBeLessThanOrEqual(820);
      if (terrain.waterLevelAt(d.x, d.z) === levels.get(d.lake)) wet++;
    }
    // Centres on our water (a few sit just over the photo's shore line where ours is a little off).
    expect(wet / baked.length).toBeGreaterThan(0.95);
    // The traced marinas (marinaDocks.ts, otherMarinas.ts) aren't found again: every dock is 25 m off their rows.
    // (Counted, then one expect: ~600,000 expects took over 5 s on the CI runners.)
    const close: string[] = [];
    for (const r of [...MARINA_DOCKS, ...OTHER_MARINAS].flatMap((m) => m.rows)) {
      const [ax, az] = r.from, ux = r.to[0] - ax, uz = r.to[1] - az, len2 = ux * ux + uz * uz;
      for (const d of baked) {
        const t = len2 ? Math.max(0, Math.min(1, ((d.x - ax) * ux + (d.z - az) * uz) / len2)) : 0;
        if (Math.hypot(d.x - ax - ux * t, d.z - az - uz * t) <= r.width / 2 + 25) close.push(`${d.x}, ${d.z}`);
      }
    }
    expect(close).toEqual([]);
  });

  it('draws them instanced, per tile, within a triangle budget, only near the camera', () => {
    const docks = new PrivateDocks(baked, new Map(terrain.meta.lakes.map((l) => [l.id, l.level])), 3000);
    const tiles = docks.group.children;
    expect(tiles.length).toBeGreaterThan(4);
    const meshes = tiles.flatMap((t) => t.children as InstancedMesh[]);
    expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(baked.length + baked.filter((d) => d.covered).length);
    expect(docks.triangles).toBeLessThan(200_000);
    docks.update({ x: -7600, z: 1700 });
    const shown = tiles.filter((t) => t.visible).length;
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(tiles.length);
    docks.setRange(1e6);
    docks.update({ x: -7600, z: 1700 });
    expect(tiles.every((t) => t.visible)).toBe(true);
    docks.dispose();
  });

  it('marks the water a dock reaches into as no place for a boat', () => {
    const rect = { minX: -1000, minZ: -1000, maxX: 1000, maxZ: 1000 };
    const lake = { heightAt: () => 180, waterLevelAt: () => 207.5 };
    const open = new LakeChart(lake, rect, 25);
    const blocked = new LakeChart(lake, rect, 25, [{ x: 10, z: 10, radius: 8 }]);
    expect(open.clearAt(10, 10)).toBeGreaterThan(500);
    expect(blocked.clearAt(10, 10)).toBe(0);
    expect(blocked.clearAt(10, 60)).toBeLessThan(60);
    expect(blocked.clearAt(10, 300)).toBeGreaterThan(250);
  });
});
