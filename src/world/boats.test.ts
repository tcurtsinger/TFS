import { describe, expect, it } from 'vitest';
import { LANDMARKS } from '../core/landmarks';
import { START } from '../aircraft/floatUltralight';
import { landingClear } from '../activities/landingDirection';
import { bakedTerrain } from './bakedTerrain.testutil';
import { bakedDockLayout } from './bakedDocks.testutil';
import { Docks } from './docks';
import { MARINA_DOCKS } from './marinaDocks';
import { OTHER_MARINAS } from './otherMarinas';
import { Boats, RAFT_DOCK_CLEAR, laneOffset } from './boats';
import { AIRCRAFT_ROOM, BoatKind, RAFT_CLEAR, inLane, type Boat } from './boatPilot';
import { DRAFT } from './lakeChart';

const DEG = Math.PI / 180;
/** As the landing challenge flies it (activities/landingChallenge.ts). */
const APPROACH = { distance: 900, height: 100 };

describe('boats on the lakes', async () => {
  const terrain = await bakedTerrain();
  const travis = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!.level;
  const austin = terrain.meta.lakes.find((l) => l.name === 'Lake Austin')!.level;
  const docks = new Docks([...MARINA_DOCKS, ...OTHER_MARINAS], travis, terrain);
  const privateDocks = await bakedDockLayout(terrain);
  const deckAt = (x: number, z: number) => Math.max(docks.deckAt(x, z), privateDocks.deckAt(x, z));
  // The world's surface with the docks on it (the marinas' and the private ones), as LakeTravisWorld composes it.
  const surface = {
    heightAt: (x: number, z: number) => Math.max(terrain.heightAt(x, z), deckAt(x, z)),
    waterLevelAt: (x: number, z: number) => {
      const w = terrain.waterLevelAt(x, z);
      return w !== null && deckAt(x, z) > w ? null : w;
    },
    dockAt: (x: number, z: number) => deckAt(x, z) > -Infinity,
  };
  const dockCircles = privateDocks.circles();
  const { core } = terrain;
  const rect = { minX: core.minX, minZ: core.minZ, maxX: core.maxX, maxZ: core.maxZ };
  const make = (windFromDeg = 170, windSpeedKt = 8) =>
    new Boats(surface, rect, { lakes: terrain.meta.lakes, start: START, windFromDeg, windSpeedKt, docks: dockCircles });
  const moving = (bs: Boats) => bs.fleet.boats.filter((b) => b.mode !== 'raft');

  /** Every moving boat afloat with its draft under it, on its own lake, off the docks. */
  const afloat = (bs: Boats, lakeOf: Map<Boat, number>) => {
    for (const b of moving(bs)) {
      const level = terrain.waterLevelAt(b.x, b.z);
      expect(level, `boat ${b.kind} at ${Math.round(b.x)}, ${Math.round(b.z)}`).not.toBeNull();
      expect(level).toBeCloseTo(lakeOf.get(b)!, 1);
      expect(terrain.heightAt(b.x, b.z)).toBeLessThan(level! - DRAFT);
      expect(deckAt(b.x, b.z), `boat ${b.kind} at ${Math.round(b.x)}, ${Math.round(b.z)}`).toBe(-Infinity);
    }
  };

  it('launches every kind, a few ski boats on Lake Austin, and two rafts in the party coves', () => {
    const bs = make();
    const kinds = new Set(bs.fleet.boats.map((b) => b.kind));
    expect([...kinds].sort()).toEqual([BoatKind.Ski, BoatKind.Wake, BoatKind.Bass, BoatKind.Pontoon]);
    const onAustin = moving(bs).filter((b) => Math.abs((terrain.waterLevelAt(b.x, b.z) ?? 0) - austin) < 0.5);
    expect(onAustin.length).toBeGreaterThanOrEqual(2);
    expect(moving(bs).filter((b) => b.tow).length).toBeGreaterThanOrEqual(4);
    expect(bs.fleet.rafts.map((r) => r.name)).toEqual(["Devil's Cove", 'Hippie Hollow']);
    expect(bs.fleet.boats.length).toBeGreaterThan(45);
  });

  it('keeps every boat afloat, on its own lake and off the docks through ten minutes', () => {
    const bs = make();
    const lakeOf = new Map(moving(bs).map((b) => [b as Boat, terrain.waterLevelAt(b.x, b.z)!]));
    const start = new Map(moving(bs).map((b) => [b as Boat, [b.x, b.z]]));
    // The farthest each gets from where it started (a loop may end anywhere, even back near it).
    const far = new Map<Boat, number>();
    const traffic = { aircraft: null, lane: null };
    for (let k = 0; k < 6000; k++) {
      bs.update(0.1, { x: 0, y: 0, z: 0 } as never, traffic);
      if (k % 50 === 0) {
        afloat(bs, lakeOf);
        for (const b of moving(bs)) far.set(b, Math.max(far.get(b) ?? 0, Math.hypot(b.x - start.get(b)![0], b.z - start.get(b)![1])));
      }
    }
    afloat(bs, lakeOf);
    // They get about: every ski and wake boat, most of the rest.
    const went = (b: Boat) => far.get(b) ?? 0;
    for (const b of moving(bs).filter((b) => b.kind === BoatKind.Ski || b.kind === BoatKind.Wake)) expect(went(b)).toBeGreaterThan(500);
    expect(moving(bs).filter((b) => went(b) > 100).length / moving(bs).length).toBeGreaterThan(0.8);
  });

  it('keeps out of the landing lane in use and away from the aircraft on the water', () => {
    // A landing at each marina in turn, the aircraft sitting on its mark.
    for (const l of LANDMARKS.filter((m) => m.landingAt)) {
      const bs = make();
      const lane = l.landingAt!;
      const traffic = { aircraft: { x: lane.x, z: lane.z }, lane };
      const outside = moving(bs).filter((b) => !inLane(lane, b.x, b.z) && Math.hypot(b.x - lane.x, b.z - lane.z) > AIRCRAFT_ROOM);
      // Boats in the lane when the landing starts leave it (they'd be in the way by touchdown).
      for (let k = 0; k < 1500; k++) bs.update(0.1, { x: lane.x, y: 0, z: lane.z } as never, traffic);
      expect(moving(bs).filter((b) => inLane(lane, b.x, b.z)).map((b) => b.kind), `${l.id}: boats still in the lane`).toEqual([]);
      // Plain checks each step, the expect only on a miss: 180,000 expects per marina are slow.
      for (let k = 0; k < 1800; k++) {
        bs.update(0.1, { x: lane.x, y: 0, z: lane.z } as never, traffic);
        for (const b of outside) {
          const close = Math.hypot(b.x - lane.x, b.z - lane.z) <= AIRCRAFT_ROOM - 1;
          if (!inLane(lane, b.x, b.z) && !close) continue;
          expect(inLane(lane, b.x, b.z), `${l.id}: boat ${b.kind} in the lane`).toBe(false);
          expect(Math.hypot(b.x - lane.x, b.z - lane.z)).toBeGreaterThan(AIRCRAFT_ROOM - 1);
        }
      }
    }
    // Five marinas, 330 simulated seconds each: ~2 s here, several times that on GitHub's runners.
  }, 30_000);

  it('ties the rafts up in deep water, well clear of the start, every landing mark and the docks', () => {
    const bs = make();
    for (const r of bs.fleet.rafts) {
      for (const d of dockCircles) {
        for (const b of r.boats) expect(Math.hypot(b.x - d.x, b.z - d.z), r.name).toBeGreaterThan(RAFT_DOCK_CLEAR);
      }
      for (const p of [START, ...LANDMARKS.flatMap((l) => (l.landingAt ? [l.landingAt] : []))]) {
        expect(Math.hypot(r.x - p.x, r.z - p.z), r.name).toBeGreaterThan(RAFT_CLEAR);
      }
      for (const b of r.boats) {
        const level = terrain.waterLevelAt(b.x, b.z);
        expect(level, r.name).toBeCloseTo(travis, 1);
        expect(terrain.heightAt(b.x, b.z)).toBeLessThan(travis - 2);
      }
    }
  });

  it('keeps every landing lane the picker can choose 30 m off the rafts, in any wind', () => {
    for (const from of [0, 90, 170, 270, 340]) {
      const bs = make(from, 8);
      const pts = bs.fleet.rafts.flatMap((r) => r.boats).flatMap((b) => {
        // The boat's corners (a pontoon's size, the biggest).
        const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
        return [[-4, -1.3], [-4, 1.3], [4, -1.3], [4, 1.3]].map(([a, c]) => [b.x + fx * a - fz * c, b.z + fz * a + fx * c]);
      });
      for (const l of LANDMARKS.filter((m) => m.landingAt)) {
        const spot = l.landingAt!;
        for (const turn of [0, 180]) {
          for (let k = -30; k <= 30; k += 5) {
            const h = spot.heading + (turn + k) * DEG;
            if (!landingClear(surface, spot.x, spot.z, h, travis, APPROACH)) continue;
            for (const [x, z] of pts) expect(laneOffset(spot, h, x, z), `${l.id} wind ${from}`).toBeGreaterThanOrEqual(30);
          }
        }
      }
    }
  });

  it('makes the boats solid and names them, and hides them all with the boats off', () => {
    const bs = make();
    const b = bs.fleet.rafts[0].boats[0];
    expect(bs.deckAt(b.x, b.z)).toBeGreaterThan(travis + 0.5);
    expect(bs.nameAt(b.x, b.z)).toMatch(/^a (pontoon|ski|wake) boat$/);
    expect(bs.deckAt(b.x + 40, b.z + 40)).toBe(-Infinity);
    bs.group.visible = false;
    expect(bs.deckAt(b.x, b.z)).toBe(-Infinity);
    expect(bs.nameAt(b.x, b.z)).toBeNull();
  });

  it('sends boats home in a strong wind and swings the rafts bows into it', () => {
    const bs = make(170, 8);
    const out = () => bs.fleet.boats.filter((b) => bs.deckAt(b.x, b.z) > -Infinity).length;
    const all = out();
    bs.setWind(340, 18);
    expect(out() / all).toBeGreaterThan(0.25);
    expect(out() / all).toBeLessThan(0.55);
    for (const r of bs.fleet.rafts) for (const b of r.boats) expect(b.heading).toBeCloseTo(340 * DEG);
    bs.setWind(90, 5);
    expect(out()).toBe(all);
  });

  it('draws each kind as one mesh within a triangle budget, with its own colour on some parts', () => {
    const bs = make();
    for (const m of bs.group.children) {
      const g = (m as unknown as { geometry: import('three').BufferGeometry }).geometry;
      const tris = (g.index ? g.index.count : g.getAttribute('position').count) / 3;
      expect(tris, m.name).toBeLessThan(3000);
    }
    const tinted = bs.group.children.slice(0, 4).map((m) => {
      const t = (m as unknown as { geometry: import('three').BufferGeometry }).geometry.getAttribute('tint').array;
      return Array.prototype.some.call(t, (v: number) => v === 1);
    });
    expect(tinted).toEqual([true, true, true, true]);
  });
});
