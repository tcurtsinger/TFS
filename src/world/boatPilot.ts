/**
 * How the lake's boats behave (world/boats.ts draws them), from the real lake's habits:
 *  - ski and wake boats run long legs at speed across the open reaches near their home, some towing
 *    a skier;
 *  - bass boats work the shorelines slowly, stop to fish, and now and then run fast to a new spot;
 *  - pontoon boats cruise slowly and anchor for a while in a cove;
 *  - rafts of pontoons and ski boats tie up in the party coves, bows into the wind.
 *
 * Every boat steers by the chart (world/lakeChart.ts: open water with the bed under its draft),
 * looking about 10 s ahead at its speed, and keeps out of the landing lane in use and away from the
 * aircraft when it's on the water. Pure (no three.js), so it can be tested.
 */
import { LakeChart } from './lakeChart';

export const BoatKind = { Ski: 0, Wake: 1, Bass: 2, Pontoon: 3 } as const;
export type BoatKind = (typeof BoatKind)[keyof typeof BoatKind];

type Mode = 'cruise' | 'troll' | 'run' | 'stop' | 'anchor' | 'raft';

interface KindSpec {
  /** Cruising speed range, m/s. */
  cruise: readonly [number, number];
  /** Fastest turn, rad/s. */
  turn: number;
  /** Speeding up and slowing down, m/s². */
  accel: number;
  /** Open water a boat keeps round itself, m. */
  margin: number;
}

const SPEC: Record<BoatKind, KindSpec> = {
  // Slalom and cruising, 20–33 kn.
  [BoatKind.Ski]: { cruise: [10, 17], turn: 0.32, accel: 2.5, margin: 40 },
  // Surfing their own wake at ~10 kn, or cruising.
  [BoatKind.Wake]: { cruise: [5, 13], turn: 0.3, accel: 2, margin: 40 },
  // Trolling at 2–3 kn (runs are faster, below).
  [BoatKind.Bass]: { cruise: [0.9, 1.5], turn: 0.5, accel: 3, margin: 14 },
  // 5–11 kn.
  [BoatKind.Pontoon]: { cruise: [2.5, 5.5], turn: 0.22, accel: 0.8, margin: 28 },
};
/** A bass boat's run to a new spot, m/s (~40 kn), and the room it keeps then. */
const BASS_RUN = 20;
const BASS_RUN_MARGIN = 35;
/** A slalom skier's boat holds this speed, m/s (~30 kn), and the skier rides this far behind. */
const TOW_SPEED = 14;
export const TOW_LENGTH = 21;

/** Looking this many seconds ahead at the boat's speed, and never less than LOOK_MIN, m. */
const LOOK_SECONDS = 10;
const LOOK_MIN = 35;
/** Steering is re-planned this often, s. */
const PLAN_EVERY = 0.3;
/** Headings tried either side of the goal's, in order, degrees. */
const TRIES = [0, 15, -15, 30, -30, 50, -50, 75, -75, 105, -105, 140, -140, 180];
/** Room given to the aircraft on the water, m. */
export const AIRCRAFT_ROOM = 50;
/** The landing lane in use, kept clear: from this far before the mark to this far past it, this wide each side, m. */
export const LANE_BEFORE = 250;
export const LANE_AFTER = 450;
export const LANE_HALF = 45;
/** Rafts tie up at least this far from every landing mark and the start, m, */
export const RAFT_CLEAR = 300;
/** and this far off every lane a landing could use. */
export const RAFT_LANE_CLEAR = 30;

const DEG = Math.PI / 180;
const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** A small seeded random number generator (mulberry32), 0..1. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Boat {
  kind: BoatKind;
  x: number;
  z: number;
  /** Compass heading, rad (0 north, clockwise): the bow points (sin h, −cos h). */
  heading: number;
  speed: number;
  /** How fast the heading is turning now, rad/s (for banking). */
  turning: number;
  /** Below this rank (0..1) the boat is out: fewer boats in strong wind. */
  rank: number;
  /** Towing a skier, and where the skier is. */
  tow: boolean;
  skierX: number;
  skierZ: number;
  readonly mode: Mode;
}

interface BoatState extends Boat {
  mode: Mode;
  target: number;
  goalX: number;
  goalZ: number;
  until: number;
  nextPlan: number;
  steer: number;
  homeX: number;
  homeZ: number;
  range: number;
  level: number;
  margin: number;
  rand: () => number;
  /** Seconds without getting nearer the goal. */
  stuck: number;
  best: number;
}

/** Water cells a boat can head for, bucketed by square kilometre for picking near a point. */
export class GoalPool {
  private readonly buckets = new Map<number, number[]>();
  readonly size: number;

  constructor(readonly cells: Float32Array) {
    for (let k = 0; k < cells.length; k += 2) {
      const key = this.key(cells[k], cells[k + 1]);
      let b = this.buckets.get(key);
      if (!b) this.buckets.set(key, (b = []));
      b.push(k);
    }
    this.size = cells.length / 2;
  }

  private key(x: number, z: number): number {
    return Math.floor(x / 1000) * 100_000 + Math.floor(z / 1000);
  }

  /** A random cell between rMin and rMax m from (x, z) that `ok` accepts, or null. */
  near(x: number, z: number, rMin: number, rMax: number, rand: () => number, ok: (gx: number, gz: number) => boolean = () => true): [number, number] | null {
    const lists: number[][] = [];
    for (let bx = Math.floor((x - rMax) / 1000); bx <= Math.floor((x + rMax) / 1000); bx++) {
      for (let bz = Math.floor((z - rMax) / 1000); bz <= Math.floor((z + rMax) / 1000); bz++) {
        const b = this.buckets.get(bx * 100_000 + bz);
        if (b) lists.push(b);
      }
    }
    if (!lists.length) return null;
    for (let tries = 0; tries < 24; tries++) {
      const b = lists[Math.floor(rand() * lists.length)];
      const k = b[Math.floor(rand() * b.length)];
      const gx = this.cells[k], gz = this.cells[k + 1];
      const d = Math.hypot(gx - x, gz - z);
      if (d >= rMin && d <= rMax && ok(gx, gz)) return [gx, gz];
    }
    return null;
  }
}

/** What the boats steer round this step. */
export interface Traffic {
  time: number;
  /** The aircraft while it's on the water (null when flying). */
  aircraft: { x: number; z: number } | null;
  /** The landing lane in use: its mark and heading (compass rad). */
  lane: { x: number; z: number; heading: number } | null;
}

export interface Pools {
  /** Open reaches for ski and wake boats (well away from shore). */
  open: GoalPool;
  /** Wide water for pontoons to cruise. */
  cruise: GoalPool;
  /** The band along the shores, for bass boats and anchoring pontoons. */
  shore: GoalPool;
}

/** A place on the lake where some boats live (their reach), and how far they roam from it. */
export interface Home {
  x: number;
  z: number;
  range: number;
  /** Its lake's level: boats stay on that lake. */
  level: number;
}

/** An anchored raft: boats tied side by side, bows into the wind. */
export interface Raft {
  name: string;
  x: number;
  z: number;
  boats: BoatState[];
}

export class Fleet {
  readonly boats: BoatState[] = [];
  readonly rafts: Raft[] = [];
  private readonly keepOff: { x: number; z: number; r: number }[] = [];

  constructor(readonly chart: LakeChart, readonly pools: Pools) {}

  /** Put a moving boat on the lake near `home`; false if there was no room. */
  launch(kind: BoatKind, home: Home, seed: number, tow = false): boolean {
    const rand = seeded(seed);
    const pool = kind === BoatKind.Bass ? this.pools.shore : kind === BoatKind.Pontoon ? this.pools.cruise : this.pools.open;
    const at = pool.near(home.x, home.z, 0, home.range, rand, (x, z) => this.sameLake(home.level, x, z));
    if (!at) return false;
    const spec = SPEC[kind];
    const heading = rand() * Math.PI * 2;
    const b: BoatState = {
      kind, x: at[0], z: at[1], heading, speed: 0, turning: 0, rank: rand(), tow,
      skierX: at[0], skierZ: at[1],
      mode: kind === BoatKind.Bass ? 'troll' : 'cruise',
      target: 0, goalX: at[0], goalZ: at[1], until: 0, nextPlan: rand() * PLAN_EVERY, steer: heading,
      homeX: home.x, homeZ: home.z, range: home.range, level: home.level, margin: spec.margin, rand, stuck: 0, best: Infinity,
    };
    b.target = this.cruiseSpeed(b);
    b.speed = b.target;
    this.newGoal(b);
    this.boats.push(b);
    return true;
  }

  /**
   * Tie up a raft of `count` boats near (x, z): in the nearest water with room for it where `ok`
   * (given the spot and the raft's radius) allows one. Null if there's no such water within 1.2 km.
   */
  moor(name: string, x: number, z: number, count: number, windFrom: number, ok: (x: number, z: number, radius: number) => boolean, seed: number): Raft | null {
    const rand = seeded(seed);
    const room = (count * RAFT_SPACING) / 2 + 25;
    let best: [number, number] | null = null, bestD = Infinity;
    const cells = this.pools.cruise.cells;
    for (let k = 0; k < cells.length; k += 2) {
      const cx = cells[k], cz = cells[k + 1];
      const d = Math.hypot(cx - x, cz - z);
      if (d > 1200 || d >= bestD) continue;
      if (this.chart.clearAt(cx, cz) < room) continue;
      if (!ok(cx, cz, room)) continue;
      best = [cx, cz];
      bestD = d;
    }
    if (!best) return null;
    const raft: Raft = { name, x: best[0], z: best[1], boats: [] };
    for (let i = 0; i < count; i++) {
      const kind = rand() < 0.55 ? BoatKind.Pontoon : rand() < 0.5 ? BoatKind.Wake : BoatKind.Ski;
      const b: BoatState = {
        kind, x: raft.x, z: raft.z, heading: windFrom, speed: 0, turning: 0,
        // The middle of the raft stays longest when the wind thins the boats out.
        rank: 0.9 * (Math.abs(i - (count - 1) / 2) / Math.max(1, (count - 1) / 2)) + 0.1 * rand(), tow: false, skierX: 0, skierZ: 0,
        mode: 'raft', target: 0, goalX: raft.x, goalZ: raft.z, until: Infinity, nextPlan: Infinity, steer: windFrom,
        homeX: raft.x, homeZ: raft.z, range: 0, level: this.chart.levelAt(raft.x, raft.z) ?? 0, margin: 0, rand, stuck: 0, best: 0,
      };
      raft.boats.push(b);
      this.boats.push(b);
    }
    this.rafts.push(raft);
    this.keepOff.push({ x: raft.x, z: raft.z, r: room + 15 });
    this.swing(raft, windFrom);
    return raft;
  }

  /** Lay a raft's boats side by side across the wind, bows into it. */
  swing(raft: Raft, windFrom: number): void {
    const n = raft.boats.length;
    // Across the wind: the right of a boat heading into it.
    const rx = Math.cos(windFrom), rz = Math.sin(windFrom);
    raft.boats.forEach((b, i) => {
      const off = (i - (n - 1) / 2) * RAFT_SPACING;
      b.x = raft.x + rx * off;
      b.z = raft.z + rz * off;
      b.heading = b.steer = windFrom;
    });
  }

  /** Move every boat on by dt seconds. `active` says which are out (the rest are skipped). */
  step(dt: number, t: Traffic, active: (b: Boat) => boolean = () => true): void {
    for (const b of this.boats) {
      if (b.mode === 'raft' || !active(b)) continue;
      this.modes(b, t, dt);
      if (t.time >= b.nextPlan) {
        b.nextPlan = t.time + PLAN_EVERY;
        this.plan(b, t);
      }
      this.move(b, dt, t);
    }
  }

  private sameLake(level: number, x: number, z: number): boolean {
    const l = this.chart.levelAt(x, z);
    return l !== null && Math.abs(l - level) < 0.5;
  }

  private cruiseSpeed(b: BoatState): number {
    if (b.tow) return TOW_SPEED;
    const [lo, hi] = SPEC[b.kind].cruise;
    return lo + (hi - lo) * b.rand();
  }

  /** Goal reached, stops ended, runs begun. */
  private modes(b: BoatState, t: Traffic, dt: number): void {
    const d = Math.hypot(b.goalX - b.x, b.goalZ - b.z);
    if (b.mode === 'stop' || b.mode === 'anchor') {
      // Fishing or anchored in the landing lane, or right by the aircraft: move on.
      const inTheWay = (t.lane && inLane(t.lane, b.x, b.z)) || (t.aircraft && Math.hypot(b.x - t.aircraft.x, b.z - t.aircraft.z) < AIRCRAFT_ROOM);
      if (t.time < b.until && !inTheWay) return;
      b.mode = b.kind === BoatKind.Bass ? 'troll' : 'cruise';
      b.target = this.cruiseSpeed(b);
      b.margin = SPEC[b.kind].margin;
      this.newGoal(b);
      return;
    }
    // Not getting nearer for a while: pick somewhere else.
    if (d < b.best - 5) {
      b.best = d;
      b.stuck = 0;
    } else {
      b.stuck += dt;
    }
    const arrive = Math.max(30, b.speed * 4);
    if (d > arrive && b.stuck < 40) return;
    const r = b.rand();
    if (d <= arrive && b.kind === BoatKind.Bass && b.mode !== 'run' && r < 0.35) {
      b.mode = 'stop';
      b.until = t.time + 20 + 70 * b.rand();
      b.target = 0;
      return;
    }
    if (d <= arrive && b.kind === BoatKind.Pontoon && r < 0.3 && this.chart.clearAt(b.x, b.z) < 120) {
      b.mode = 'anchor';
      b.until = t.time + 90 + 210 * b.rand();
      b.target = 0;
      return;
    }
    if (b.kind === BoatKind.Bass) {
      const run = b.mode !== 'run' && b.rand() < 0.15;
      b.mode = run ? 'run' : 'troll';
      b.target = run ? BASS_RUN : this.cruiseSpeed(b);
      b.margin = run ? BASS_RUN_MARGIN : SPEC[b.kind].margin;
    } else {
      b.target = this.cruiseSpeed(b);
    }
    this.newGoal(b);
  }

  private newGoal(b: BoatState): void {
    b.stuck = 0;
    b.best = Infinity;
    const seen = (gx: number, gz: number) => this.chart.lineClear(b.x, b.z, gx, gz, Math.min(b.margin, 25));
    const home = (gx: number, gz: number) => Math.hypot(gx - b.homeX, gz - b.homeZ) <= b.range && this.sameLake(b.level, gx, gz);
    let g: [number, number] | null = null;
    if (b.kind === BoatKind.Bass) {
      g = b.mode === 'run'
        ? this.pools.shore.near(b.x, b.z, 800, 3000, b.rand, (x, z) => home(x, z) && seen(x, z))
        : this.pools.shore.near(b.x, b.z, 120, 450, b.rand, seen);
    } else if (b.kind === BoatKind.Pontoon) {
      // Now and then into a cove to anchor; otherwise across open water.
      g = b.rand() < 0.35
        ? this.pools.shore.near(b.x, b.z, 300, 1500, b.rand, (x, z) => home(x, z) && seen(x, z) && this.chart.clearAt(x, z) >= 40)
        : this.pools.cruise.near(b.x, b.z, 400, 2500, b.rand, (x, z) => home(x, z) && seen(x, z));
    } else {
      g = this.pools.open.near(b.x, b.z, 600, 3500, b.rand, (x, z) => home(x, z) && seen(x, z));
    }
    // Nothing in sight near home: first anywhere in sight (out of a dead end, such as the pocket
    // between a marina's rows and its gangway), else any reachable spot nearer home, and the
    // steering finds the way.
    const pool = b.kind === BoatKind.Bass ? this.pools.shore : this.pools.cruise;
    g ??= pool.near(b.x, b.z, 150, 1500, b.rand, seen);
    g ??= pool.near(b.homeX, b.homeZ, 0, b.range, b.rand, home);
    if (g) [b.goalX, b.goalZ] = g;
  }

  /** Choose a heading: toward the goal, or the nearest one either side that's clear far enough ahead. */
  private plan(b: BoatState, t: Traffic): void {
    let want = Math.atan2(b.goalX - b.x, -(b.goalZ - b.z));
    // In the landing lane: out of it the shortest way. By the aircraft: away from it.
    if (t.lane && inLane(t.lane, b.x, b.z)) {
      const h = t.lane.heading, rx = Math.cos(h), rz = Math.sin(h);
      const side = (b.x - t.lane.x) * rx + (b.z - t.lane.z) * rz >= 0 ? 1 : -1;
      want = h + (side * Math.PI) / 2;
    } else if (t.aircraft && Math.hypot(b.x - t.aircraft.x, b.z - t.aircraft.z) < AIRCRAFT_ROOM) {
      want = Math.atan2(b.x - t.aircraft.x, -(b.z - t.aircraft.z));
    }
    const look = Math.max(LOOK_MIN, Math.max(b.speed, b.target * 0.5) * LOOK_SECONDS);
    for (const off of TRIES) {
      const h = want + off * DEG;
      if (this.rayClear(b, h, look, t)) {
        b.steer = h;
        if (b.mode !== 'stop' && b.mode !== 'anchor') b.target = Math.max(b.target, 0.5);
        return;
      }
    }
    // Boxed in: stop and turn toward the most open water.
    let best = b.heading, bestClear = -1;
    for (let k = 0; k < 12; k++) {
      const h = (k * Math.PI) / 6;
      const x = b.x + Math.sin(h) * 30, z = b.z - Math.cos(h) * 30;
      const c = this.hazard(b, x, z, t) ? 0 : this.chart.clearAt(x, z);
      if (c > bestClear) (bestClear = c), (best = h);
    }
    b.steer = best;
    b.target = Math.min(b.target, 1);
  }

  private rayClear(b: BoatState, h: number, look: number, t: Traffic): boolean {
    const fx = Math.sin(h), fz = -Math.cos(h);
    const step = this.chart.cell * 0.5;
    for (let d = step; d <= look; d += step) {
      const x = b.x + fx * d, z = b.z + fz * d;
      if (this.chart.clearAt(x, z) < (d < 60 ? Math.min(b.margin, 20) : b.margin)) return false;
      if (this.hazard(b, x, z, t)) return false;
    }
    return true;
  }

  /** Is (x, z) somewhere b must keep out of (and isn't in already)? */
  private hazard(b: BoatState, x: number, z: number, t: Traffic): boolean {
    if (t.aircraft) {
      const r = AIRCRAFT_ROOM;
      if (Math.hypot(x - t.aircraft.x, z - t.aircraft.z) < r && Math.hypot(b.x - t.aircraft.x, b.z - t.aircraft.z) >= r) return true;
    }
    if (t.lane && inLane(t.lane, x, z) && !inLane(t.lane, b.x, b.z)) return true;
    for (const k of this.keepOff) {
      if (Math.hypot(x - k.x, z - k.z) < k.r && Math.hypot(b.x - k.x, b.z - k.z) >= k.r) return true;
    }
    return false;
  }

  private move(b: BoatState, dt: number, t: Traffic): void {
    const spec = SPEC[b.kind];
    const turn = b.mode === 'run' ? spec.turn * 0.7 : spec.turn;
    const gap = wrapPi(b.steer - b.heading);
    const rate = Math.max(-turn, Math.min(turn, gap * 1.5));
    b.heading = wrapPi(b.heading + rate * dt);
    b.turning = rate;
    // Ease off in a hard turn.
    const want = b.target * (1 - 0.5 * Math.min(1, Math.abs(gap) / (Math.PI / 2)));
    const dv = Math.max(-spec.accel * dt, Math.min(spec.accel * dt, want - b.speed));
    b.speed = Math.max(0, b.speed + dv);
    const nx = b.x + Math.sin(b.heading) * b.speed * dt;
    const nz = b.z - Math.cos(b.heading) * b.speed * dt;
    // Never onto the bank or the shallows, into the lane or up to the aircraft: stop short and let
    // the steering turn away.
    if (this.chart.clearAt(nx, nz) < 6 || this.hazard(b, nx, nz, t)) {
      b.speed = 0;
      b.nextPlan = 0;
    } else {
      b.x = nx;
      b.z = nz;
    }
    if (b.tow) {
      // The skier follows the boat's track, swinging wide in the turns.
      const tx = b.x - Math.sin(b.heading) * TOW_LENGTH, tz = b.z + Math.cos(b.heading) * TOW_LENGTH;
      const k = 1 - Math.exp(-dt / 0.9);
      b.skierX += (tx - b.skierX) * k;
      b.skierZ += (tz - b.skierZ) * k;
      const d = Math.hypot(b.skierX - b.x, b.skierZ - b.z);
      if (d > TOW_LENGTH) {
        b.skierX = b.x + ((b.skierX - b.x) * TOW_LENGTH) / d;
        b.skierZ = b.z + ((b.skierZ - b.z) * TOW_LENGTH) / d;
      }
    }
  }
}

/** Boats in a raft sit this far apart, centre to centre, m. */
export const RAFT_SPACING = 2.9;

/** Is (x, z) in the landing lane: LANE_BEFORE before the mark to LANE_AFTER past it, LANE_HALF each side? */
export function inLane(lane: { x: number; z: number; heading: number }, x: number, z: number): boolean {
  const fx = Math.sin(lane.heading), fz = -Math.cos(lane.heading);
  const dx = x - lane.x, dz = z - lane.z;
  const along = dx * fx + dz * fz;
  const across = Math.abs(dx * fz - dz * fx);
  return along >= -LANE_BEFORE && along <= LANE_AFTER && across <= LANE_HALF;
}
