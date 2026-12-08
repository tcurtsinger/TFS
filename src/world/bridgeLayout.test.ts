import { beforeAll, describe, expect, it } from 'vitest';
import { BARRIER_HEIGHT, Bridges, CULVERT_GAP, TREE_UNDER, layoutBridges, type BridgeGround, type Deck } from './bridgeLayout';
import { RoadClass, RoadFlag, decodeRoads, type Road } from './roadData';
import { BridgeMeshes } from './bridges';
import { bakedTerrain } from './bakedTerrain.testutil';

const bridge = (points: number[], over: Partial<Road> = {}): Road => ({
  cls: RoadClass.Secondary, flags: RoadFlag.Bridge, lanes: 2, width: 8, points: Float32Array.from(points), ...over,
});

/** Flat ground at 100 m with a valley down to 60 m along x = 0 (100 m each side), a creek at 70 m in it. */
const valley: BridgeGround = {
  heightAt: (x) => 100 - 40 * Math.max(0, 1 - Math.abs(x) / 100),
  waterLevelAt: (x) => (Math.abs(x) < 25 ? 70 : null),
};

/** Where a deck's surface is at x (decks here run along x at z = 0). */
const topAt = (d: Deck, x: number) => {
  const s = x - d.x[0];
  let i = 0;
  while (i < d.s.length - 2 && d.s[i + 1] < s) i++;
  return d.top[i] + ((d.top[i + 1] - d.top[i]) * (s - d.s[i])) / (d.s[i + 1] - d.s[i]);
};

describe('bridge layout (bridgeLayout.ts)', () => {
  const road = bridge([-150, 0, 150, 0], { name: 'Test Creek Rd' });
  const { decks, culverts } = layoutBridges([road], valley);
  const d = decks[0];

  it('meets the ground at both ends and clears the creek and the ground', () => {
    expect(decks).toHaveLength(1);
    expect(culverts.size).toBe(0);
    expect(d.top[0]).toBeCloseTo(100, 3);
    expect(d.top[d.top.length - 1]).toBeCloseTo(100, 3);
    for (let i = 0; i < d.s.length; i++) {
      const under = d.top[i] - d.depth;
      if (valley.waterLevelAt(d.x[i], d.z[i]) !== null) expect(under).toBeGreaterThan(72);
      // The road clears the ground away from the ends; the deck's underside, over the valley.
      const ground = valley.heightAt(d.x[i], d.z[i]);
      if (d.s[i] > 8 && d.s[i] < d.length - 8) expect(d.top[i]).toBeGreaterThan(ground + 0.99);
      if (Math.abs(d.x[i]) < 75) expect(under).toBeGreaterThan(ground + 5);
    }
    expect(d.name).toBe('the Test Creek Rd bridge');
  });

  it('stands piers on the ground under a tall deck, none at the ends', () => {
    expect(d.piers.length).toBeGreaterThan(3);
    for (const p of d.piers) {
      expect(p.base).toBeLessThan(valley.heightAt(p.x, p.z));
      expect(p.top).toBeCloseTo(topAt(d, p.x) - d.depth, 1);
      expect(Math.min(p.x + 150, 150 - p.x)).toBeGreaterThanOrEqual(15);
    }
  });

  it('paints a bridge over a dip as road (a culvert), and leaves out one at the water', () => {
    // A 1 m dip: less than CULVERT_GAP.
    const dip: BridgeGround = { heightAt: (x) => 100 - Math.max(0, 1 - Math.abs(x) / 10), waterLevelAt: () => null };
    const culvert = bridge([-20, 0, 20, 0]);
    expect(CULVERT_GAP).toBeGreaterThan(1);
    expect(layoutBridges([culvert], dip)).toMatchObject({ decks: [], culverts: new Set([culvert]) });
    // A low-water crossing: an end at the water's level.
    const low: BridgeGround = { heightAt: (x) => (x < 0 ? 70.2 : 100 - 30 * Math.max(0, 1 - Math.abs(x) / 20)), waterLevelAt: (x) => (x < 5 ? 70 : null) };
    expect(layoutBridges([bridge([-20, 0, 40, 0])], low)).toMatchObject({ decks: [], culverts: new Set() });
    // Not bridges: left alone.
    expect(layoutBridges([bridge([-150, 0, 150, 0], { flags: 0 })], valley).decks).toHaveLength(0);
  });

  it('names a bridge from its road, without a doubled "the"', () => {
    const named = (name?: string) => layoutBridges([bridge([-150, 0, 150, 0], { name })], valley).decks[0].name;
    expect(named('The Hills Drive')).toBe('the Hills Drive bridge');
    expect(named(undefined)).toBe('a bridge');
  });

  it('is solid at the deck, its barriers and piers, and clear under it and above it', () => {
    const bridges = new Bridges(decks);
    const pier = d.piers[Math.floor(d.piers.length / 2)];
    // Halfway between two piers, over the creek.
    const mid = (d.piers[0].x + d.piers[1].x) / 2;
    const top = topAt(d, mid);
    expect(bridges.obstacleAt(mid, 75, 0)).toBeNull();
    expect(bridges.obstacleAt(mid, top - d.depth - 0.3, 0)).toBeNull();
    expect(bridges.obstacleAt(mid, top - 0.5, 0)).toBe('the Test Creek Rd bridge');
    expect(bridges.obstacleAt(mid, top + 0.5, 0)).toBeNull(); // over the road
    expect(bridges.obstacleAt(mid, top + 0.5, d.halfWidth - 0.2)).toBe('the Test Creek Rd bridge'); // a barrier
    expect(bridges.obstacleAt(mid, top + BARRIER_HEIGHT + 0.3, d.halfWidth - 0.2)).toBeNull();
    expect(bridges.obstacleAt(mid, top - 0.5, d.halfWidth + 0.5)).toBeNull(); // beside it
    // A pier, low down, and beside it.
    expect(bridges.obstacleAt(pier.x, pier.base + 3, pier.z)).toBe('the Test Creek Rd bridge');
    expect(bridges.obstacleAt(pier.x + 3, pier.base + 3, pier.z)).toBeNull();
    // Far away.
    expect(bridges.obstacleAt(1000, 100, 0)).toBeNull();
  });

  it('keeps trees from under a low deck, not from under a tall one', () => {
    const creek: BridgeGround = { heightAt: (x) => 100 - 4 * Math.max(0, 1 - Math.abs(x) / 10), waterLevelAt: () => null };
    const low = new Bridges(layoutBridges([bridge([-20, 0, 20, 0])], creek).decks);
    expect(low.decks).toHaveLength(1);
    expect(low.decks[0].piers).toHaveLength(0);
    expect(low.lowDeckAt(0, 0, 96)).toBe(true);
    expect(low.lowDeckAt(0, low.decks[0].halfWidth + 2, 96)).toBe(true); // a crown would reach it
    expect(low.lowDeckAt(0, 20, 96)).toBe(false);
    const tall = new Bridges(decks);
    expect(tall.lowDeckAt(0, 0, 60)).toBe(false);
    expect(topAt(d, 0) - d.depth - 60).toBeGreaterThan(TREE_UNDER);
  });

  it('builds the decks into two meshes', () => {
    const meshes = new BridgeMeshes(decks);
    expect(meshes.group.children).toHaveLength(2);
    expect(meshes.triangles).toBeGreaterThan(100);
    meshes.dispose();
  });
});

describe('the baked bridges (public/roads, public/terrain)', () => {
  let decks: Deck[], culverts: Set<Road>, bridges: Bridges, roads: Road[];
  beforeAll(async () => {
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL): Uint8Array };
    roads = decodeRoads(fs.readFileSync(new URL('../../public/roads/roads.bin', import.meta.url)));
    ({ decks, culverts } = layoutBridges(roads, await bakedTerrain()));
    bridges = new Bridges(decks);
  });

  it('decks the bridges that cross water or a valley, and paints the culverts', () => {
    expect(decks.length).toBeGreaterThan(10);
    expect(culverts.size).toBeGreaterThan(3);
    expect(roads.filter((r) => r.flags & RoadFlag.Bridge && r.name).length).toBeGreaterThan(10);
  });

  it('carries RR 620 high over Lake Austin on piers, with room to fly under', () => {
    const rr620 = decks.find((d) => d.name === 'the RM 620 bridge' && d.length > 500);
    expect(rr620).toBeDefined();
    const d = rr620!;
    expect(d.piers.length).toBeGreaterThan(10);
    expect(d.halfWidth * 2).toBeGreaterThan(22);
    // Over the river, between two piers: clear from the water to the deck's underside.
    const i = Math.floor(d.piers.length / 2);
    const x = (d.piers[i].x + d.piers[i + 1].x) / 2, z = (d.piers[i].z + d.piers[i + 1].z) / 2;
    let k = 0;
    for (let j = 0; j < d.s.length; j++) if (Math.hypot(d.x[j] - x, d.z[j] - z) < Math.hypot(d.x[k] - x, d.z[k] - z)) k = j;
    const under = d.top[k] - d.depth;
    expect(under - 150).toBeGreaterThan(30);
    expect(bridges.obstacleAt(d.x[k], 160, d.z[k])).toBeNull();
    expect(bridges.obstacleAt(d.x[k], under - 2, d.z[k])).toBeNull();
    expect(bridges.obstacleAt(d.x[k], d.top[k] - 1, d.z[k])).toBe('the RM 620 bridge');
    const p = d.piers[i];
    expect(bridges.obstacleAt(p.x - p.tz * p.columns[0], 160, p.z + p.tx * p.columns[0])).toBe('the RM 620 bridge');
  });
});
