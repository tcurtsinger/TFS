/**
 * Scenic tours: from the start over the main basin through a line of gates, against the clock.
 * Gates sit over open water near each landmark, 150 m above the lake (the hills along each leg stay
 * at least 50 m below that). Fly through them in order; the clock runs until the last one.
 *  - Lower lake: Hippie Hollow, the Austin Yacht Club, Starnes Island and back to Mansfield Dam.
 *  - Up the lake: Starnes Island, Arkansas Bend, Lago Vista and on to Pace Bend (about 18 km).
 */
import type { Scene } from 'three';
import type { Aircraft, StartSpot, World } from '../core/contracts';
import { landmark } from '../core/landmarks';
import { START } from '../aircraft/floatUltralight';
import type { MapOverlay } from '../hud/movingMap';
import {
  bearing, deg, formatDistance, formatTime, lakeLevel, nearestWater, pad3,
  type Activity, type ActivityResult, type ActivityStatus,
} from './activity';
import { disposeGroup, gate, GATE_RADIUS, type Gate } from './markers';
import { recordTour, tourBest } from './records';

export interface TourDef {
  /** Activity id; also the key for the best time. */
  id: string;
  title: string;
  /** Landmark ids, in order. */
  route: string[];
  /** For the results card. */
  detail: string;
}

export const TOURS: readonly TourDef[] = [
  {
    id: 'tour',
    title: 'Lower lake tour',
    route: ['hippie-hollow', 'austin-yacht-club', 'starnes-island', 'mansfield-dam'],
    detail: '4 gates from the main basin to Mansfield Dam.',
  },
  {
    id: 'tour-uplake',
    title: 'Up-lake tour',
    route: ['starnes-island', 'arkansas-bend', 'lago-vista', 'pace-bend'],
    detail: '4 gates and about 18 km up the lake to Pace Bend.',
  },
];
/** Gate height above the lake, m (~490 ft). */
export const GATE_HEIGHT = 150;
/** Passing within this distance of a gate's centre counts. */
const PASS_DISTANCE = GATE_RADIUS + 10;

interface TourGate {
  name: string;
  x: number;
  y: number;
  z: number;
  marker: Gate;
}

/** Where a tour's gates go: over open water near each landmark, facing the way you arrive. */
export function tourGates(
  world: Pick<World, 'waterLevelAt'>,
  def: TourDef,
  level: number,
): { name: string; x: number; y: number; z: number; heading: number }[] {
  const out = [];
  let px = START.x, pz = START.z;
  for (const id of def.route) {
    const l = landmark(id);
    const p = nearestWater(world, l.x, l.z, level);
    out.push({ name: l.name, x: p.x, y: level + GATE_HEIGHT, z: p.z, heading: bearing(px, pz, p.x, p.z) });
    px = p.x;
    pz = p.z;
  }
  return out;
}

export class ScenicTour implements Activity {
  readonly id: string;
  readonly title: string;
  readonly start: StartSpot;
  readonly overlay: MapOverlay;
  private readonly gates: TourGate[] = [];
  private next = 0;
  private time = 0;
  private result: ActivityResult | undefined;
  private readonly at = { x: START.x, z: START.z };

  constructor(
    scene: Scene,
    world: World,
    private readonly def: TourDef,
  ) {
    this.id = def.id;
    this.title = def.title;
    const level = lakeLevel(world);
    for (const g of tourGates(world, def, level)) {
      const marker = gate(g.x, g.y, g.z, g.heading, level);
      this.gates.push({ name: g.name, x: g.x, y: g.y, z: g.z, marker });
      scene.add(marker.group);
    }
    const first = this.gates[0];
    this.start = { ...START, heading: bearing(START.x, START.z, first.x, first.z) };
    this.overlay = { route: [{ x: START.x, z: START.z }, ...this.gates.map((g) => ({ x: g.x, z: g.z }))] };
    this.begin();
  }

  begin(): void {
    this.next = 0;
    this.time = 0;
    this.result = undefined;
    this.showGates();
  }

  update(dt: number, aircraft: Aircraft, paused: boolean): void {
    const s = aircraft.state;
    this.at.x = s.position.x;
    this.at.z = s.position.z;
    if (this.result || paused) return;
    if (s.crashed) {
      this.result = { headline: 'Crashed', detail: [s.crashReason, 'Fly again to restart the tour.'], good: false };
      return;
    }
    this.time += dt;
    const g = this.gates[this.next];
    if (Math.hypot(s.position.x - g.x, s.position.y - g.y, s.position.z - g.z) >= PASS_DISTANCE) return;
    this.next++;
    this.showGates();
    if (this.next < this.gates.length) return;
    const prev = recordTour(this.def.id, this.time);
    const best = prev === undefined ? this.time : Math.min(prev, this.time);
    this.result = {
      headline: prev !== undefined && this.time < prev ? 'Tour complete: new best!' : 'Tour complete',
      score: formatTime(this.time),
      best: `Best ${formatTime(best)}`,
      detail: [this.def.detail],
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
        `${formatDistance(d)} · bearing ${pad3(deg(bearing(this.at.x, this.at.z, g.x, g.z)))}°`,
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

/** Best time on a tour so far, for the menu ("best 7:58"), or undefined. */
export function bestTourText(id: string): string | undefined {
  const b = tourBest(id);
  return b === undefined ? undefined : `best ${formatTime(b)}`;
}
