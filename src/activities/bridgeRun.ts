/**
 * Under the RM 620 bridge: from low over Lake Travis, over Mansfield Dam's crest, down into the gorge
 * and through the gap between two of RM 620's piers under its deck, then down Lake Austin round the
 * bend. Against the clock.
 *
 * RM 620's deck runs parallel to the dam, 285 m downstream of its crest, so heading 240° crosses both
 * square on and follows the river out of the pool below the dam. The gap is the span over the main
 * channel (piers 600 and 664 m from the deck's north-west end): the deck's underside is 43 m over the
 * water there. From the crest to the gap is a dive of about 11° whatever the start, so gate 1 sits on
 * the straight line between them.
 *
 * A gate counts when you fly forward through its ring. The bridge's gate is the one you can miss:
 * crossing the bridge's line near the gap but outside the ring (over the deck, through the next span)
 * ends the run. So does hitting the deck or a pier (bridgeLayout.ts: decks and piers are solid).
 */
import type { Scene } from 'three';
import type { Aircraft, StartSpot, World } from '../core/contracts';
import type { MapOverlay } from '../hud/movingMap';
import {
  bearing, deg, formatDistance, formatTime, pad3,
  type Activity, type ActivityResult, type ActivityStatus,
} from './activity';
import { disposeGroup, gate, type Gate } from './markers';
import { recordTour, tourBest } from './records';

export interface CourseGate {
  name: string;
  x: number;
  y: number;
  z: number;
  /** The way through it, compass rad. */
  heading: number;
  radius: number;
  /** Crossing its plane this close to its centre but outside the ring is a miss, m (strict gates only). */
  missReach?: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** The gap's centre: midway between RM 620's piers at (-260, 83) and (-228, 139), m. */
const GAP = { x: -244, z: 111 };
/** Square across the deck (it runs 150°/330°), and down the river. */
const HEADING = rad(240);
/** Lake Austin's level here, m. */
const RIVER = 150;
/** The dam's crest is this far before the gap along the line, at this height (228.6 m and its 1.1 m parapet). */
const CREST = { before: 285, y: 229.7 };
/** The gap's ring: its centre and radius, m (the deck's underside is at 193 m, the piers 32 m either side). */
const GAP_Y = 174;
const GAP_RADIUS = 13;

/** A point on the line into the gap, `before` m short of it. */
function onLine(before: number): { x: number; z: number } {
  return { x: GAP.x - Math.sin(HEADING) * before, z: GAP.z + Math.cos(HEADING) * before };
}

/** Height on the straight dive from the crest to the gap's centre, `before` m short of the gap. */
function diveHeight(before: number): number {
  return GAP_Y + ((CREST.y - GAP_Y) * before) / CREST.before;
}

const START_BEFORE = 700;
const gate1 = onLine(150);
const bend = { x: -480, z: 300 };
const downstream = { x: -690, z: 720 };

export const BRIDGE_RUN = {
  id: 'bridge-rm620',
  title: 'Under the RM 620 bridge',
  about:
    "From low over Lake Travis, over Mansfield Dam's crest and down into the gorge, between two of RM 620's piers under the deck, then down Lake Austin. Against the clock; go over the deck or hit it and the run is over.",
  detail: '4 gates, over Mansfield Dam and under RM 620.',
  /** Over Lake Travis on the line into the gap, ~15 m over the dam's crest, at cruise. */
  start: { ...onLine(START_BEFORE), altitudeMSL: 245, heading: HEADING, airspeed: 20 } satisfies StartSpot,
  gates: [
    { name: 'Below the dam', ...gate1, y: diveHeight(150), heading: HEADING, radius: 20 },
    { name: 'Under the bridge', ...GAP, y: GAP_Y, heading: HEADING, radius: GAP_RADIUS, missReach: 300 },
    { name: 'The bend', ...bend, y: RIVER + 20, heading: bearing(GAP.x, GAP.z, bend.x, bend.z), radius: 15 },
    { name: 'Lake Austin', ...downstream, y: RIVER + 20, heading: bearing(bend.x, bend.z, downstream.x, downstream.z), radius: 15 },
  ] satisfies CourseGate[],
  /** For tests and the scripted pilot: where the line crosses the dam's crest. */
  crest: { ...onLine(CREST.before), y: CREST.y },
};

export type Crossing = { kind: 'pass' | 'miss'; x: number; y: number; z: number } | null;

/**
 * Whether going from `a` to `b` flies forward through gate `g`'s plane: a pass inside its ring, a miss
 * outside it within `missReach` (strict gates), else null.
 */
export function crossGate(g: CourseGate, a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): Crossing {
  const nx = Math.sin(g.heading), nz = -Math.cos(g.heading);
  const sa = (a.x - g.x) * nx + (a.z - g.z) * nz;
  const sb = (b.x - g.x) * nx + (b.z - g.z) * nz;
  if (!(sa < 0 && sb >= 0)) return null;
  const t = sa / (sa - sb);
  const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
  const off = Math.hypot(x - g.x, y - g.y, z - g.z);
  if (off <= g.radius) return { kind: 'pass', x, y, z };
  if (g.missReach !== undefined && off <= g.missReach) return { kind: 'miss', x, y, z };
  return null;
}

/** How far over (x, y, z) the bridge's underside is, m, scanning up to 60 m; or null. */
function roomAbove(world: Pick<World, 'obstacleAt'>, x: number, y: number, z: number): number | null {
  for (let up = 0; up <= 60; up += 0.25) if (world.obstacleAt?.(x, y + up, z)) return up;
  return null;
}

/** Whether the bridge is under (x, y, z), within `down` m. */
function bridgeBelow(world: Pick<World, 'obstacleAt'>, x: number, y: number, z: number, down: number): boolean {
  for (let d = 0; d <= down; d += 0.5) if (world.obstacleAt?.(x, y - d, z)) return true;
  return false;
}

/** Where a gate is up or down from you: "24 m below", "level". */
export function heightText(dy: number): string {
  const m = Math.round(Math.abs(dy));
  return m < 3 ? 'level' : `${m} m ${dy < 0 ? 'below' : 'above'}`;
}

interface Marked extends CourseGate {
  marker: Gate;
}

export class BridgeRun implements Activity {
  readonly id = BRIDGE_RUN.id;
  readonly title = BRIDGE_RUN.title;
  readonly start: StartSpot = BRIDGE_RUN.start;
  readonly overlay: MapOverlay;
  private readonly gates: Marked[] = [];
  private next = 0;
  private time = 0;
  /** Room under the deck at the gap, m, once through it. */
  private room: number | null = null;
  private result: ActivityResult | undefined;
  private readonly at = { x: 0, y: 0, z: 0 };
  private readonly prev = { x: 0, y: 0, z: 0 };
  private fresh = true;

  constructor(
    scene: Scene,
    private readonly world: World,
  ) {
    for (const g of BRIDGE_RUN.gates) {
      const surface = world.waterLevelAt(g.x, g.z) ?? world.heightAt(g.x, g.z);
      const marker = gate(g.x, g.y, g.z, g.heading, surface, g.radius);
      this.gates.push({ ...g, marker });
      scene.add(marker.group);
    }
    const s = this.start;
    this.overlay = { route: [{ x: s.x, z: s.z }, ...this.gates.map((g) => ({ x: g.x, z: g.z }))] };
    this.at.x = s.x;
    this.at.z = s.z;
    this.begin();
  }

  begin(): void {
    this.next = 0;
    this.time = 0;
    this.room = null;
    this.result = undefined;
    this.fresh = true;
    this.showGates();
  }

  update(dt: number, aircraft: Aircraft, paused: boolean): void {
    const p = aircraft.state.position;
    this.prev.x = this.at.x;
    this.prev.y = this.at.y;
    this.prev.z = this.at.z;
    this.at.x = p.x;
    this.at.y = p.y;
    this.at.z = p.z;
    // The first frame after a reset has no path to test.
    if (this.fresh) {
      this.fresh = false;
      return;
    }
    if (this.result || paused) return;
    if (aircraft.state.crashed) {
      this.result = { headline: 'Crashed', detail: [aircraft.state.crashReason, 'Fly again to restart the run.'], good: false };
      return;
    }
    this.time += dt;
    const g = this.gates[this.next];
    const c = crossGate(g, this.prev, this.at);
    if (!c) return;
    if (c.kind === 'miss') {
      const over = bridgeBelow(this.world, c.x, c.y, c.z, c.y - RIVER);
      this.result = {
        headline: 'Missed the gap',
        detail: [over ? 'You went over the deck: the gate is under it.' : 'You went outside the ring: the gate is between two piers, over the deepest water.', 'Fly again to restart the run.'],
        good: false,
      };
      return;
    }
    if (g.missReach !== undefined) this.room = roomAbove(this.world, c.x, c.y, c.z);
    this.next++;
    this.showGates();
    if (this.next < this.gates.length) return;
    const prev = recordTour(this.id, this.time);
    const best = prev === undefined ? this.time : Math.min(prev, this.time);
    this.result = {
      headline: prev !== undefined && this.time < prev ? 'Through the gap: new best!' : 'Through the gap',
      score: formatTime(this.time),
      best: `Best ${formatTime(best)}`,
      detail: [...(this.room !== null ? [`You passed ${Math.round(this.room)} m under the deck.`] : []), BRIDGE_RUN.detail],
      good: true,
    };
  }

  status(): ActivityStatus {
    if (this.result) return { title: this.title, lines: [], timer: this.time, result: this.result };
    const g = this.gates[this.next];
    const d = Math.hypot(g.x - this.at.x, g.z - this.at.z);
    return {
      title: this.title,
      lines: [
        `Gate ${this.next + 1} of ${this.gates.length}: ${g.name}`,
        `${formatDistance(d)} · bearing ${pad3(deg(bearing(this.at.x, this.at.z, g.x, g.z)))}° · ${heightText(g.y - this.at.y)}`,
      ],
      timer: this.time,
    };
  }

  dispose(): void {
    for (const g of this.gates) disposeGroup(g.marker.group);
  }

  private showGates(): void {
    this.gates.forEach((g, i) => g.marker.setState(i < this.next ? 'passed' : i === this.next ? 'next' : 'later'));
    const n = this.gates[this.next];
    this.overlay.next = n ? { x: n.x, z: n.z } : undefined;
  }
}

/** Best time so far, for the menu ("best 1:24"), or undefined. */
export function bestBridgeRunText(): string | undefined {
  const b = tourBest(BRIDGE_RUN.id);
  return b === undefined ? undefined : `best ${formatTime(b)}`;
}
