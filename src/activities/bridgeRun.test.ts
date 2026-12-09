import { describe, expect, it } from 'vitest';
import { Scene, Vector3, type PerspectiveCamera } from 'three';
import type { Aircraft, Controls, World } from '../core/contracts';
import { FloatUltralight } from '../aircraft/floatUltralight';
import { PHYSICS_DT } from '../core/loop';
import { CalmWeather } from '../weather/calmWeather';
import { Bridges, layoutBridges } from '../world/bridgeLayout';
import { decodeRoads } from '../world/roadData';
import { bakedTerrain } from '../world/bakedTerrain.testutil';
import { BRIDGE_RUN, BridgeRun, crossGate, heightText, type CourseGate } from './bridgeRun';

const KT = 1.943844;
const [gate1, gap, bend, downstream] = BRIDGE_RUN.gates;

/** The baked terrain and RM 620 from the baked roads: ground, both lakes, the dam and the bridges. */
async function realWorld(): Promise<World> {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL): Uint8Array };
  const t = await bakedTerrain();
  const bridges = new Bridges(layoutBridges(decodeRoads(fs.readFileSync(new URL('../../public/roads/roads.bin', import.meta.url))), t).decks);
  return {
    bounds: t.bounds,
    heightAt: (x, z) => t.heightAt(x, z),
    waterLevelAt: (x, z) => t.waterLevelAt(x, z),
    isWater: (x, z) => t.waterLevelAt(x, z) !== null,
    structureAt: (x, z) => t.structureAt(x, z),
    obstacleAt: (x, y, z) => bridges.obstacleAt(x, y, z),
    update: (_dt: number, _camera: PerspectiveCamera) => {},
  };
}

/** A point `ahead` m past gate `g`'s centre along its heading, `right` m to its right, `up` m up. */
function by(g: CourseGate, ahead: number, right = 0, up = 0): Vector3 {
  const fx = Math.sin(g.heading), fz = -Math.cos(g.heading);
  return new Vector3(g.x + fx * ahead - fz * right, g.y + up, g.z + fz * ahead + fx * right);
}

/** Just enough aircraft for an activity: where it is and whether it crashed. */
function fakeAircraft(): Aircraft {
  return { state: { position: new Vector3(), crashed: false, crashReason: '' } } as unknown as Aircraft;
}

/** Moves the aircraft along `points` in 2 m steps, a frame each, updating the run. */
function flyPath(run: BridgeRun, a: Aircraft, points: Vector3[]): void {
  a.state.position.copy(points[0]);
  run.update(1 / 60, a, false);
  for (let i = 1; i < points.length; i++) {
    const n = Math.max(1, Math.ceil(points[i].distanceTo(points[i - 1]) / 2));
    for (let k = 1; k <= n; k++) {
      a.state.position.lerpVectors(points[i - 1], points[i], k / n);
      run.update(1 / 60, a, false);
    }
  }
}

describe('gates (crossGate)', () => {
  it('passes forward through the ring; outside it, misses only a strict gate', () => {
    expect(crossGate(gap, by(gap, -5), by(gap, 5))?.kind).toBe('pass');
    expect(crossGate(gap, by(gap, -5, 12), by(gap, 5, 12))?.kind).toBe('pass');
    expect(crossGate(gap, by(gap, -5, 0, 20), by(gap, 5, 0, 20))?.kind).toBe('miss');
    expect(crossGate(gap, by(gap, -5, 64), by(gap, 5, 64))?.kind).toBe('miss');
    expect(crossGate(gap, by(gap, -5, 400), by(gap, 5, 400))).toBeNull();
    // Backwards, or not reaching the plane: nothing.
    expect(crossGate(gap, by(gap, 5), by(gap, -5))).toBeNull();
    expect(crossGate(gap, by(gap, -9), by(gap, -1))).toBeNull();
    expect(crossGate(bend, by(bend, -5, 30), by(bend, 5, 30))).toBeNull();
  });

  it('says where the next gate is up or down', () => {
    expect(heightText(-24.4)).toBe('24 m below');
    expect(heightText(10)).toBe('10 m above');
    expect(heightText(1.9)).toBe('level');
  });
});

describe('under the RM 620 bridge, on the real terrain and bridge', async () => {
  const world = await realWorld();

  it('starts over Lake Travis and puts every gate over Lake Austin', () => {
    const s = BRIDGE_RUN.start;
    expect(world.waterLevelAt(s.x, s.z)).toBeCloseTo(207.57, 1);
    for (const g of BRIDGE_RUN.gates) {
      expect(world.waterLevelAt(g.x, g.z), g.name).toBe(150);
      expect(g.y - g.radius - 150, g.name).toBeGreaterThan(4);
    }
  });

  it('has the gap clear of the deck and piers by a wingtip all round, and the deck right over it', () => {
    const fx = Math.sin(gap.heading), fz = -Math.cos(gap.heading);
    // The ring and 5 m round it (a wingtip's reach), and a wing's chord either side of its plane.
    const reach = gap.radius + 5;
    const hits: string[] = [];
    for (const ahead of [-1, 0, 1]) {
      for (let r = 0; r <= reach; r += 1) {
        for (let a = 0; a < 360; a += 5) {
          const right = r * Math.cos((a * Math.PI) / 180), up = r * Math.sin((a * Math.PI) / 180);
          const x = gap.x + fx * ahead - fz * right, z = gap.z + fz * ahead + fx * right;
          if (world.obstacleAt!(x, gap.y + up, z)) hits.push(`${ahead} ahead, ${right.toFixed(1)} right, ${up.toFixed(1)} up`);
        }
      }
    }
    expect(hits).toEqual([]);
    // The deck's underside, ~19 m over the ring's centre.
    let above = 0;
    while (!world.obstacleAt!(gap.x, gap.y + above, gap.z) && above < 60) above += 0.25;
    expect(above).toBeGreaterThan(gap.radius + 4);
    expect(above).toBeLessThan(25);
    // A pier's columns (9 m either side of the deck's centreline) ~32 m to each side of the ring.
    const pier = (side: number) => {
      for (let right = 31; right <= 34; right += 0.25) {
        for (const ahead of [-9, 9]) {
          const p = by(gap, ahead, side * right, -10);
          if (world.obstacleAt!(p.x, p.y, p.z)) return true;
        }
      }
      return false;
    };
    expect(pier(1)).toBe(true);
    expect(pier(-1)).toBe(true);
  });

  it('keeps the straight line over the dam and through the gates clear of the ground', () => {
    const s = BRIDGE_RUN.start, crest = BRIDGE_RUN.crest;
    // 3 m over the parapet at the crest, the one close pass; 10 m clear everywhere else.
    const points = [{ x: s.x, z: s.z, y: s.altitudeMSL }, { ...crest, y: crest.y + 3 }, ...BRIDGE_RUN.gates];
    const low: string[] = [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 5);
      for (let k = 0; k <= n; k++) {
        const x = a.x + ((b.x - a.x) * k) / n, z = a.z + ((b.z - a.z) * k) / n, y = a.y + ((b.y - a.y) * k) / n;
        const room = y - Math.max(world.heightAt(x, z), world.waterLevelAt(x, z) ?? -Infinity);
        if (room < (Math.hypot(x - crest.x, z - crest.z) < 25 ? 2 : 10)) low.push(`${x.toFixed(0)}, ${z.toFixed(0)}: ${room.toFixed(1)} m`);
      }
    }
    expect(low).toEqual([]);
    expect(world.structureAt!(crest.x, crest.z)).toBe('Mansfield Dam');
    // The dive from the crest to the gap: 11° or so, with gate 1 on it.
    const dive = Math.atan2(crest.y - gap.y, Math.hypot(crest.x - gap.x, crest.z - gap.z)) * (180 / Math.PI);
    expect(dive).toBeGreaterThan(9);
    expect(dive).toBeLessThan(12);
    const onDive = gap.y + ((crest.y - gap.y) * Math.hypot(gate1.x - gap.x, gate1.z - gap.z)) / Math.hypot(crest.x - gap.x, crest.z - gap.z);
    expect(gate1.y).toBeCloseTo(onDive, 1);
  });

  it('can be flown: a steady pilot gets through every gate with the real flight model, under 50 kn', () => {
    const a = new FloatUltralight(world);
    const weather = new CalmWeather();
    a.reset(world, BRIDGE_RUN.start);
    const s = BRIDGE_RUN.start;
    // Hold height to just over the crest, then the straight lines through the gates.
    const way = [{ x: s.x, z: s.z, y: s.altitudeMSL }, { ...BRIDGE_RUN.crest, y: BRIDGE_RUN.crest.y + 4 }, ...BRIDGE_RUN.gates];
    const c: Controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0.7, brake: 0 };
    const t = new Vector3(), prev = new Vector3();
    let leg = 1, next = 0, top = 0, lastBank = 0, lastPitch = 0, iv = 0;
    for (let i = 0; i < 150 / PHYSICS_DT && next < BRIDGE_RUN.gates.length; i++) {
      const st = a.state, p = st.position;
      const A = way[leg - 1], B = way[leg];
      const L = Math.hypot(B.x - A.x, B.z - A.z), ux = (B.x - A.x) / L, uz = (B.z - A.z) / L;
      const along = (p.x - A.x) * ux + (p.z - A.z) * uz;
      const cross = (p.x - A.x) * -uz + (p.z - A.z) * ux;
      const height = A.y + ((B.y - A.y) * Math.min(1, Math.max(0, along / L)));
      const slope = (B.y - A.y) / L;
      // Steer back onto the line, banking up to ~25°.
      let off = Math.atan2(ux, -uz) - Math.max(-0.6, Math.min(0.6, cross * 0.02)) - st.heading;
      off = Math.atan2(Math.sin(off), Math.cos(off));
      t.set(1, 0, 0).applyQuaternion(st.quaternion);
      const bank = -Math.asin(Math.max(-1, Math.min(1, t.y)));
      t.set(0, 0, -1).applyQuaternion(st.quaternion);
      const pitch = Math.asin(Math.max(-1, Math.min(1, t.y)));
      const bankTo = Math.max(-0.45, Math.min(0.45, off * 2));
      c.roll = Math.max(-1, Math.min(1, 2 * (bankTo - bank) - (0.3 * (bank - lastBank)) / PHYSICS_DT));
      // Climb or sink along the line, with the stick on pitch; idle down the dive.
      const climb = slope * Math.hypot(st.velocity.x, st.velocity.z) + 0.4 * (height - p.y);
      iv = Math.max(-0.5, Math.min(0.5, iv + 0.05 * (climb - st.verticalSpeed) * PHYSICS_DT));
      const pitchTo = 0.08 * (climb - st.verticalSpeed) + iv + 0.05;
      c.pitch = Math.max(-1, Math.min(1, 3 * (pitchTo - pitch) - (0.15 * (pitch - lastPitch)) / PHYSICS_DT));
      c.throttle = slope < -0.05 ? 0 : Math.max(0, Math.min(1, 0.6 + 0.15 * (20 - st.airspeed)));
      lastBank = bank;
      lastPitch = pitch;
      prev.copy(p);
      a.clearEvents();
      a.step(PHYSICS_DT, c, world, weather);
      top = Math.max(top, st.airspeed);
      if (st.crashed) break;
      const x = crossGate(BRIDGE_RUN.gates[next], prev, p);
      if (x?.kind === 'miss') break;
      if (x) next++;
      if (along >= L && leg < way.length - 1) leg++;
    }
    expect(a.state.crashReason).toBe('');
    expect(next).toBe(BRIDGE_RUN.gates.length);
    // Down the dive at idle it picks up only a few knots over cruise (39 kn); its top level speed is ~50.
    expect(top * KT).toBeLessThan(50);
  });

  it('times a run through the gap, and says how far under the deck it went', () => {
    const run = new BridgeRun(new Scene(), world);
    const a = fakeAircraft();
    const s = BRIDGE_RUN.start;
    flyPath(run, a, [new Vector3(s.x, s.altitudeMSL, s.z), new Vector3(BRIDGE_RUN.crest.x, BRIDGE_RUN.crest.y + 4, BRIDGE_RUN.crest.z), ...BRIDGE_RUN.gates.map((g) => new Vector3(g.x, g.y, g.z)), by(downstream, 20)]);
    const st = run.status();
    expect(st.result?.headline).toMatch(/^Through the gap/);
    expect(st.result?.score).toMatch(/^\d+:\d\d$/);
    const room = Number(/You passed (\d+) m under the deck/.exec(st.result!.detail[0])?.[1]);
    expect(room).toBeGreaterThan(15);
    expect(room).toBeLessThan(22);
    run.dispose();
  });

  it('ends the run over the deck or through the next span, and on a crash', () => {
    const a = fakeAircraft();
    const through = (right: number, up: number) => {
      const run = new BridgeRun(new Scene(), world);
      flyPath(run, a, [by(gate1, -50), by(gate1, 50), by(gap, -40, right, up), by(gap, 40, right, up)]);
      const r = run.status().result;
      run.dispose();
      return r;
    };
    expect(through(0, 0)).toBeUndefined();
    const over = through(0, 30);
    expect(over?.headline).toBe('Missed the gap');
    expect(over?.detail[0]).toMatch(/over the deck/);
    expect(through(64, 0)?.detail[0]).toMatch(/outside the ring/);

    const run = new BridgeRun(new Scene(), world);
    flyPath(run, a, [by(gate1, -50), by(gate1, 50)]);
    a.state.crashed = true;
    a.state.crashReason = 'The left wingtip hit the RM 620 bridge';
    run.update(1 / 60, a, false);
    expect(run.status().result).toMatchObject({ headline: 'Crashed', detail: ['The left wingtip hit the RM 620 bridge', 'Fly again to restart the run.'] });
    run.dispose();
  });
});
