/**
 * Landing challenge at a marina: start on a long final approach 900 m out and 100 m up, and put
 * the floats down on the water at the mark (the ring between the buoys). The first touchdown is
 * scored out of 100: sink rate (40), distance from the mark (40), pitch and bank (20).
 * Each start lands the clear way closest to into the wind (landingDirection.ts).
 */
import type { Group, Scene } from 'three';
import type { Aircraft, AircraftEvent, StartSpot, Weather, World } from '../core/contracts';
import { FEET_PER_METER } from '../core/geo';
import { landmark, type PlacedLandmark } from '../core/landmarks';
import type { MapOverlay } from '../hud/movingMap';
import { bearing, deg, formatDistance, lakeLevel, pad3, type Activity, type ActivityResult, type ActivityStatus } from './activity';
import { CALM_WIND, headingGap, landingHeading } from './landingDirection';
import { disposeGroup, landingMarkers } from './markers';
import { landingBest, recordLanding } from './records';

/** Approach start: this far before the mark, this high above the lake, at this airspeed. */
const APPROACH_DISTANCE = 900;
const APPROACH_HEIGHT = 100;
const APPROACH_SPEED = 20;

type Touchdown = Extract<AircraftEvent, { type: 'touchdown' }>;

export interface LandingScore {
  total: number;
  sink: number;
  distance: number;
  attitude: number;
  sinkFpm: number;
  meters: number;
}

/** Score a touchdown at a mark: 40 for sink rate, 40 for distance, 20 for pitch and bank. */
export function scoreLanding(t: Touchdown, markX: number, markZ: number): LandingScore {
  const sinkFpm = Math.max(0, t.sinkRate * FEET_PER_METER * 60);
  const meters = Math.hypot(t.x - markX, t.z - markZ);
  const lerp = (v: number, best: number, worst: number) => Math.max(0, Math.min(1, (worst - v) / (worst - best)));
  const sink = 40 * lerp(sinkFpm, 120, 600);
  const distance = 40 * lerp(meters, 30, 300);
  const pitchDeg = (t.pitch * 180) / Math.PI;
  const bankDeg = Math.abs((t.bank * 180) / Math.PI);
  // Floats like a slightly nose-up touchdown (0–10°); wings level.
  const pitchOff = pitchDeg < 0 ? -pitchDeg : Math.max(0, pitchDeg - 10);
  const attitude = 10 * Math.max(0, 1 - pitchOff / 5) + 10 * lerp(bankDeg, 2, 12);
  return { total: Math.round(sink + distance + attitude), sink, distance, attitude, sinkFpm, meters };
}

function verdict(total: number): string {
  if (total >= 90) return 'Greaser!';
  if (total >= 75) return 'Nice landing';
  if (total >= 50) return 'Firm, but fine';
  return 'You made it';
}

export class LandingChallenge implements Activity {
  readonly id: string;
  readonly title: string;
  start: StartSpot;
  readonly overlay: MapOverlay;
  private readonly marina: PlacedLandmark;
  /** The mark, and the way to land over it this time (compass rad). */
  private readonly mark: { x: number; z: number; heading: number };
  private markers: Group | undefined;
  private readonly level: number;
  private result: ActivityResult | undefined;
  private readonly at = { x: 0, z: 0 };

  constructor(
    private readonly scene: Scene,
    private readonly world: World,
    private readonly weather: Weather,
    marinaId: string,
  ) {
    this.marina = landmark(marinaId);
    if (!this.marina.landingAt) throw new Error(`${marinaId} has no landing spot`);
    this.mark = { ...this.marina.landingAt };
    this.id = `landing:${marinaId}`;
    this.title = `Land at ${this.marina.name}`;
    this.level = lakeLevel(world);
    const { x, z } = this.mark;
    this.start = { x, z, altitudeMSL: this.level + APPROACH_HEIGHT, heading: 0, airspeed: APPROACH_SPEED };
    this.overlay = { landing: { x, z, heading: this.mark.heading, length: 300 }, next: { x, z } };
    this.begin();
  }

  /** Pick this start's landing direction from the wind now, and set the approach and markers to it. */
  begin(): void {
    this.result = undefined;
    const heading = landingHeading(this.world, this.marina.landingAt!, this.level, this.weather.surfaceWind, {
      distance: APPROACH_DISTANCE,
      height: APPROACH_HEIGHT,
    });
    if (!this.markers || heading !== this.mark.heading) {
      if (this.markers) disposeGroup(this.markers);
      this.mark.heading = heading;
      this.markers = landingMarkers(this.mark.x, this.mark.z, heading, this.level);
      this.scene.add(this.markers);
    }
    this.start.x = this.mark.x - Math.sin(heading) * APPROACH_DISTANCE;
    this.start.z = this.mark.z + Math.cos(heading) * APPROACH_DISTANCE;
    this.start.heading = heading;
    this.overlay.landing!.heading = heading;
    this.at.x = this.start.x;
    this.at.z = this.start.z;
  }

  update(_dt: number, aircraft: Aircraft, paused: boolean): void {
    const s = aircraft.state;
    this.at.x = s.position.x;
    this.at.z = s.position.z;
    if (this.result || paused) return;
    for (const e of aircraft.events) {
      if (e.type === 'touchdown' && e.onWater) {
        this.score(e);
        return;
      }
    }
    if (s.crashed) {
      this.result = { headline: 'Crashed', detail: [s.crashReason, 'Fly again for another approach.'], good: false };
    }
  }

  status(): ActivityStatus {
    if (this.result) return { title: this.title, lines: [], result: this.result };
    const d = Math.hypot(this.mark.x - this.at.x, this.mark.z - this.at.z);
    return {
      title: this.title,
      lines: [
        `Mark ${formatDistance(d)} · bearing ${pad3(deg(bearing(this.at.x, this.at.z, this.mark.x, this.mark.z)))}°`,
        `Land heading ${pad3(deg(this.mark.heading))}° · ${this.windNote()}`,
      ],
    };
  }

  dispose(): void {
    if (this.markers) disposeGroup(this.markers);
  }

  /** How the wind sits for this landing, for the card. */
  private windNote(): string {
    const w = this.weather.surfaceWind;
    if (w.speed < CALM_WIND) return 'gently, on the ring';
    const gap = headingGap(this.mark.heading, w.from);
    return gap <= Math.PI / 4 ? 'into the wind' : gap <= (Math.PI * 2) / 3 ? 'crosswind' : 'downwind';
  }

  private score(t: Touchdown): void {
    const sc = scoreLanding(t, this.mark.x, this.mark.z);
    const prev = recordLanding(this.marina.id, sc.total);
    const best = prev === undefined ? sc.total : Math.max(prev, sc.total);
    this.result = {
      headline: prev !== undefined && sc.total > prev ? `${verdict(sc.total)} New best!` : verdict(sc.total),
      score: `${sc.total} / 100`,
      best: `Best ${best}`,
      detail: [
        `Sink ${Math.round(sc.sinkFpm / 10) * 10} fpm: ${Math.round(sc.sink)}/40`,
        `${Math.round(sc.meters)} m from the mark: ${Math.round(sc.distance)}/40`,
        `Pitch ${deg(t.pitch)}°, bank ${Math.abs(deg(t.bank))}°: ${Math.round(sc.attitude)}/20`,
      ],
      good: true,
    };
  }
}

/** Best score at a marina so far, for the menu ("best 86"), or undefined. */
export function bestLandingText(marinaId: string): string | undefined {
  const b = landingBest(marinaId);
  return b === undefined ? undefined : `best ${b}`;
}
