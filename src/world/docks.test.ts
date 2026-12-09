import { describe, expect, it } from 'vitest';
import type { InstancedMesh, Mesh } from 'three';
import { LANDMARKS, landmark } from '../core/landmarks';
import { landingClear } from '../activities/landingDirection';
import { bakedTerrain } from './bakedTerrain.testutil';
import { bakedDockLayout } from './bakedDocks.testutil';
import { DECK_TOP, Docks, NEAR } from './docks';
import { MARINA_DOCKS, type DockRow } from './marinaDocks';
import { OTHER_MARINAS } from './otherMarinas';

const DEG = Math.PI / 180;
/** As the landing challenge flies it (activities/landingChallenge.ts). */
const APPROACH = { distance: 900, height: 100 };
/** Every landing lane keeps this far from any dock, m. */
const LANE_MARGIN = 30;

/** Points over a row's deck, every ~2 m along and across. */
function rowPoints(r: DockRow): [number, number][] {
  const [x0, z0] = r.from, [x1, z1] = r.to;
  const len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
  const pts: [number, number][] = [];
  const across = Math.max(1, Math.ceil(r.width / 2));
  for (let a = 0; a <= len; a += Math.min(2, len)) {
    for (let k = 0; k <= across; k++) {
      const w = -r.width / 2 + (r.width * k) / across;
      pts.push([x0 + ux * a - uz * w, z0 + uz * a + ux * w]);
    }
  }
  return pts;
}

describe('marina docks', async () => {
  const terrain = await bakedTerrain();
  const level = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!.level;
  // The landmark marinas alone (their meshes and boats line up with MARINA_DOCKS), and every marina as the world has them.
  const docks = new Docks(MARINA_DOCKS, level, terrain);
  const all = new Docks([...MARINA_DOCKS, ...OTHER_MARINAS], level, terrain);
  const privateDocks = await bakedDockLayout(terrain);
  const deckAt = (x: number, z: number) => Math.max(all.deckAt(x, z), privateDocks.deckAt(x, z));
  // The world's surface with the docks on it (every marina's and the private ones), as LakeTravisWorld composes it.
  const surface = {
    heightAt: (x: number, z: number) => Math.max(terrain.heightAt(x, z), deckAt(x, z)),
    waterLevelAt: (x: number, z: number) => {
      const w = terrain.waterLevelAt(x, z);
      return w !== null && deckAt(x, z) > w ? null : w;
    },
    dockAt: (x: number, z: number) => deckAt(x, z) > -Infinity,
  };

  it('has docks at every marina', () => {
    const marinas = LANDMARKS.filter((l) => l.kind === 'marina').map((l) => l.id).sort();
    expect(MARINA_DOCKS.map((d) => d.id).sort()).toEqual(marinas);
  });

  it('floats every dock on Lake Travis, none buried in the bank', () => {
    for (const m of MARINA_DOCKS) {
      m.rows.forEach((r, n) => {
        if (r.kind === 'ramp') return;
        const pts = rowPoints(r);
        const wet = pts.filter(([x, z]) => terrain.waterLevelAt(x, z) === level).length;
        expect(wet / pts.length, `${m.id} row ${n}`).toBeGreaterThanOrEqual(0.9);
        // The deck top is 0.45 m over the lake: a shore end may rest on the bank, never under it.
        const high = Math.max(...pts.map(([x, z]) => terrain.heightAt(x, z)));
        expect(high - level, `${m.id} row ${n}`).toBeLessThanOrEqual(0.5);
      });
    }
  });

  it('runs each gangway from the docks up onto dry land', () => {
    for (const m of MARINA_DOCKS) {
      for (const r of m.rows.filter((q) => q.kind === 'ramp')) {
        expect(terrain.waterLevelAt(...r.to), m.id).toBeNull();
        expect(terrain.heightAt(...r.to), m.id).toBeGreaterThan(level);
        // It starts on the water, or where another gangway ends.
        const chained = m.rows.some((q) => q.kind === 'ramp' && q.to[0] === r.from[0] && q.to[1] === r.from[1]);
        expect(chained || terrain.waterLevelAt(...r.from) === level, m.id).toBe(true);
      }
    }
  });

  it('puts each windsock on the shore near its docks', () => {
    for (const m of MARINA_DOCKS) {
      const [x, z] = m.windsock!;
      expect(terrain.waterLevelAt(x, z), m.id).toBeNull();
      expect(terrain.heightAt(x, z), m.id).toBeGreaterThan(level + 1);
      const near = Math.min(...m.rows.flatMap(rowPoints).map(([px, pz]) => Math.hypot(px - x, pz - z)));
      expect(near, m.id).toBeLessThan(300);
    }
  });

  it('keeps every landing lane the picker can choose 30 m off the docks, every marina\'s and the private ones', () => {
    // A private dock's corners and centre, and points over every marina row.
    const privatePts = privateDocks.footprints.flatMap((f) => [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]].map(([a, b]): [number, number] =>
      [f.x + f.ux * f.half * a - f.uz * f.halfWidth * b, f.z + f.uz * f.half * a + f.ux * f.halfWidth * b]));
    const marinaPts = [...MARINA_DOCKS, ...OTHER_MARINAS].flatMap((m) => m.rows.flatMap(rowPoints));
    for (const m of MARINA_DOCKS) {
      const spot = landmark(m.id).landingAt!;
      // With the docks solid, the marina's own heading is still open, and so are most of the others it may pick.
      expect(landingClear(surface, spot.x, spot.z, spot.heading, level, APPROACH), m.id).toBe(true);
      const pts = [...marinaPts, ...privatePts].filter(([x, z]) => Math.hypot(x - spot.x, z - spot.z) < 600);
      for (const turn of [0, 180]) {
        for (let k = -30; k <= 30; k += 5) {
          const h = spot.heading + (turn + k) * DEG;
          if (!landingClear(surface, spot.x, spot.z, h, level, APPROACH)) continue;
          const fx = Math.sin(h), fz = -Math.cos(h);
          for (const [x, z] of pts) {
            // From 150 m before the mark to 400 m past it; 15 m each side over the touchdown zone.
            const along = Math.max(-150, Math.min(400, (x - spot.x) * fx + (z - spot.z) * fz));
            const off = Math.hypot(x - (spot.x + fx * along), z - (spot.z + fz * along)) - (along <= 100 ? 15 : 0);
            expect(off, `${m.id} heading ${Math.round((h / DEG + 360) % 360)}`).toBeGreaterThanOrEqual(LANE_MARGIN);
          }
        }
      }
    }
  });

  it('floats the other marinas on Lake Travis, their gangways running up onto dry land', () => {
    for (const m of OTHER_MARINAS) {
      m.rows.forEach((r, n) => {
        if (r.kind === 'ramp') {
          expect(terrain.waterLevelAt(...r.to), `${m.id} ramp ${n}`).toBeNull();
          expect(terrain.heightAt(...r.to), `${m.id} ramp ${n}`).toBeGreaterThan(level);
          return;
        }
        // Traced at the photos' shore, which can sit a few meters off ours: most of each row over our
        // water, and none of it buried in the bank.
        const pts = rowPoints(r);
        const wet = pts.filter(([x, z]) => terrain.waterLevelAt(x, z) === level).length;
        expect(wet / pts.length, `${m.id} row ${n}`).toBeGreaterThanOrEqual(0.75);
        const high = Math.max(...pts.map(([x, z]) => terrain.heightAt(x, z)));
        expect(high - level, `${m.id} row ${n}`).toBeLessThanOrEqual(1);
      });
    }
  });

  it('names the other marinas "a marina dock", gives them no windsock, and draws them merged by square', () => {
    const row = OTHER_MARINAS.find((m) => m.id === 'm09')!.rows[0];
    const x = (row.from[0] + row.to[0]) / 2, z = (row.from[1] + row.to[1]) / 2;
    expect(all.deckAt(x, z)).toBeCloseTo(level + DECK_TOP, 6);
    expect(all.nameAt(x, z)).toBe('a marina dock');
    expect(docks.deckAt(x, z)).toBe(-Infinity);
    // The landmark marinas keep their names.
    const cw = MARINA_DOCKS.find((d) => d.id === 'crosswater')!.rows[0];
    expect(all.nameAt((cw.from[0] + cw.to[0]) / 2, (cw.from[1] + cw.to[1]) / 2)).toBe('the Crosswater Yacht Club docks');
    const meshes = all.group.children.filter((c) => c.name.endsWith(' docks'));
    expect(meshes.length).toBeGreaterThan(MARINA_DOCKS.length);
    expect(meshes.length).toBeLessThanOrEqual(MARINA_DOCKS.length + 16);
    expect((all.group.children.at(-1) as InstancedMesh).count).toBe(MARINA_DOCKS.length);
    let triangles = 0;
    for (const mesh of meshes as Mesh[]) triangles += mesh.geometry.getAttribute('position').count / 3;
    expect(triangles).toBeLessThan(600_000);
  });

  it('fills the other marinas\' slips too, with sailboats on the sailing piers', () => {
    const extra = all.slipBoats.slice(MARINA_DOCKS.length).flat();
    expect(extra.length).toBeGreaterThan(1_500);
    // Hurst Creek's mouth: covered power rows and open sailboat piers, in one group.
    const hurst = all.slipBoats.find((f) => f.some((b) => Math.hypot(b.x + 5100, b.z - 1030) < 60))!;
    expect(hurst.some((b) => b.kind === 5)).toBe(true);
    expect(hurst.some((b) => b.kind !== 5)).toBe(true);
    for (const b of extra) expect(terrain.waterLevelAt(b.centre.x, b.centre.z), `${b.x}, ${b.z}`).not.toBeNull();
  });

  it('makes the decks solid and names them', () => {
    const row = MARINA_DOCKS.find((d) => d.id === 'crosswater')!.rows[0];
    const x = (row.from[0] + row.to[0]) / 2, z = (row.from[1] + row.to[1]) / 2;
    expect(docks.deckAt(x, z)).toBeCloseTo(level + DECK_TOP, 6);
    expect(docks.nameAt(x, z)).toBe('the Crosswater Yacht Club docks');
    expect(surface.waterLevelAt(x, z)).toBeNull();
    // Open water beside it.
    expect(docks.deckAt(x, z - 40)).toBe(-Infinity);
    expect(docks.nameAt(x, z - 40)).toBeNull();
    expect(surface.waterLevelAt(x, z - 40)).toBe(level);
    // A gangway follows the ground up the bank.
    const ramp = MARINA_DOCKS.find((d) => d.id === 'crosswater')!.rows.find((r) => r.kind === 'ramp')!;
    const [rx, rz] = [ramp.to[0] - 0.01 * (ramp.to[0] - ramp.from[0]), ramp.to[1] - 0.01 * (ramp.to[1] - ramp.from[1])];
    expect(docks.deckAt(rx, rz)).toBeGreaterThan(terrain.heightAt(rx, rz));
    expect(docks.deckAt(rx, rz)).toBeLessThan(terrain.heightAt(rx, rz) + 1);
  });

  it('builds one mesh per marina plus the windsocks, within a triangle budget', () => {
    const meshes = docks.group.children.filter((c) => c.name.endsWith(' docks')) as Mesh[];
    expect(meshes.length).toBe(MARINA_DOCKS.length);
    expect(docks.group.children.at(-1)!.name).toBe('windsocks');
    let triangles = 0;
    for (const mesh of meshes) {
      const pos = mesh.geometry.getAttribute('position');
      triangles += pos.count / 3;
      for (let i = 0; i < pos.count; i += 97) expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    }
    expect(triangles).toBeGreaterThan(5_000);
    expect(triangles).toBeLessThan(150_000);
  });

  it('fills about two slips in three, on the water, with sailboats only at the yacht club', () => {
    const all = docks.slipBoats.flat();
    expect(all.length).toBeGreaterThan(600);
    MARINA_DOCKS.forEach((m, i) => {
      const boats = docks.slipBoats[i];
      const sail = boats.filter((b) => b.kind === 5).length;
      if (m.boats === 'sail') expect(sail, m.id).toBe(boats.length);
      else {
        expect(sail, m.id).toBe(0);
        // A mix of kinds in every power marina.
        expect(new Set(boats.map((b) => b.kind)).size, m.id).toBeGreaterThanOrEqual(3);
      }
      for (const b of boats) {
        // Bow, middle and stern all over Lake Travis's water, not the bank.
        for (const f of [-0.45, 0, 0.45]) {
          const x = b.centre.x + b.bowDir.x * f * b.length, z = b.centre.z + b.bowDir.z * f * b.length;
          expect(terrain.waterLevelAt(x, z), `${m.id} ${f}`).not.toBeNull();
        }
        expect(b.scale).toBeGreaterThan(0.7);
        expect(b.scale).toBeLessThanOrEqual(1.15);
      }
    });
  });

  it('draws the slip boats as models near the camera and as boxes far off, within a triangle budget', () => {
    const at = (name: string) => docks.boats.children.filter((c) => c.name.startsWith(name));
    const lakeway = landmark('lakeway-marina');
    docks.update(0, null, { x: lakeway.x, y: level + 100, z: lakeway.z });
    const near = at('Lakeway Marina ') as InstancedMesh[];
    const models = near.filter((c) => !c.name.endsWith('(far)'));
    expect(models.length).toBeGreaterThanOrEqual(3);
    for (const m of models) expect(m.visible).toBe(true);
    expect(near.find((c) => c.name.endsWith('(far)'))!.visible).toBe(false);
    // Another marina, farther than NEAR, stays boxes.
    const yc = landmark('austin-yacht-club');
    expect(Math.hypot(yc.x - lakeway.x, yc.z - lakeway.z)).toBeGreaterThan(NEAR + 1_000);
    expect(at('Austin Yacht Club ').find((c) => c.name.endsWith('(far)'))!.visible).toBe(true);
    // The busiest marina's models, all drawn: under 150k triangles.
    for (const f of MARINA_DOCKS.map((m) => at(`${landmark(m.id).name} `).filter((c) => !c.name.endsWith('(far)')) as InstancedMesh[])) {
      const tris = f.reduce((sum, m) => sum + (m.geometry.getAttribute('position').count / 3) * m.count, 0);
      expect(tris).toBeLessThan(150_000);
    }
    docks.update(0, null, { x: 50_000, y: level + 100, z: 50_000 });
    for (const m of models) expect(m.visible).toBe(false);
  });

  it('turns the windsocks downwind and lifts them with the wind', () => {
    const sock = docks.group.children.at(-1) as import('three').InstancedMesh;
    const east = { windAt: (_x: number, _y: number, _z: number, out: import('three').Vector3) => out.set(8, 0, 0) };
    for (let i = 0; i < 200; i++) docks.update(1 / 30, east);
    const m = new (sock.instanceMatrix.array.constructor as Float32ArrayConstructor)(16);
    m.set(sock.instanceMatrix.array.subarray(0, 16));
    // The sock's own +x axis (its length) now points east and level.
    expect(m[0]).toBeGreaterThan(0.95);
    expect(Math.abs(m[1])).toBeLessThan(0.2);
    const calm = { windAt: (_x: number, _y: number, _z: number, out: import('three').Vector3) => out.set(0, 0, 0) };
    for (let i = 0; i < 200; i++) docks.update(1 / 30, calm);
    m.set(sock.instanceMatrix.array.subarray(0, 16));
    // Hanging down.
    expect(m[1]).toBeLessThan(-0.9);
  });
});
