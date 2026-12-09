/**
 * The activity being flown: free flight (none), a scenic tour, the run under RM 620, or a landing challenge.
 * Picking one goes through the reset action, so the throttle and trim reset with the aircraft.
 */
import type { Scene } from 'three';
import type { Aircraft, Weather, World } from '../core/contracts';
import { LANDMARKS } from '../core/landmarks';
import type { Activity, ActivityStatus } from './activity';
import { FlightLog } from './flightLog';
import { BRIDGE_RUN, BridgeRun, bestBridgeRunText } from './bridgeRun';
import { bestLandingText, LandingChallenge } from './landingChallenge';
import { bestTourText, ScenicTour, TOURS } from './tour';

export interface ActivityChoice {
  /** 'free', a tour id ('tour', 'tour-uplake'), 'bridge-rm620' or 'landing:<marina id>'. */
  id: string;
  label: string;
  /** One line on what it is, for the menu. */
  about: string;
  /** Personal best, for the menu. */
  best?: string;
}

export class Activities {
  private current: Activity | null = null;
  /** Time aloft, distance and landings: this flight and all flights. */
  readonly log = new FlightLog();

  constructor(
    private readonly scene: Scene,
    private readonly world: World,
    private readonly aircraft: Aircraft,
    private readonly weather: Weather,
  ) {}

  get id(): string {
    return this.current?.id ?? 'free';
  }

  get active(): Activity | null {
    return this.current;
  }

  /** What can be picked on the start and pause screens. */
  choices(): ActivityChoice[] {
    const list: ActivityChoice[] = [
      { id: 'free', label: 'Free flight', about: 'Fly anywhere over the lake, from the main basin above Mansfield Dam. Land on the water any time.' },
      ...TOURS.map((t) => ({ id: t.id, label: t.title, about: `Fly through the gates in order, against the clock: ${t.detail}`, best: bestTourText(t.id) })),
      { id: BRIDGE_RUN.id, label: BRIDGE_RUN.title, about: BRIDGE_RUN.about, best: bestBridgeRunText() },
    ];
    for (const l of LANDMARKS) {
      if (!l.landingAt) continue;
      list.push({
        id: `landing:${l.id}`,
        label: `Land at ${l.name}`,
        about: `A long final to the ring off ${l.name}, into the wind where the lake allows. Scored out of 100 on sink rate, distance from the mark and attitude.`,
        best: bestLandingText(l.id),
      });
    }
    return list;
  }

  /** Switch activity (its markers appear now; the aircraft moves on the next restart()). */
  select(id: string): void {
    if (id === this.id) return;
    this.current?.dispose();
    this.current = null;
    const tour = TOURS.find((t) => t.id === id);
    if (tour) this.current = new ScenicTour(this.scene, this.world, tour);
    else if (id === BRIDGE_RUN.id) this.current = new BridgeRun(this.scene, this.world);
    else if (id.startsWith('landing:')) this.current = new LandingChallenge(this.scene, this.world, this.weather, id.slice('landing:'.length));
  }

  /** The next marina's challenge after the current one (wraps), for "Next marina". */
  nextLandingId(): string {
    const ids = this.choices().filter((c) => c.id.startsWith('landing:')).map((c) => c.id);
    const i = ids.indexOf(this.id);
    return ids[(i + 1) % ids.length];
  }

  /** Back to the start of the activity (or the default start in free flight). */
  restart(): void {
    // begin() first: a landing picks its direction from the wind now, which moves the start.
    this.current?.begin();
    this.aircraft.reset(this.world, this.current?.start);
    this.log.newFlight();
  }

  /** Call once per rendered frame, after physics. */
  update(dt: number, paused: boolean): void {
    this.current?.update(dt, this.aircraft, paused);
    this.log.update(dt, this.aircraft.state, this.aircraft.events, paused);
  }

  status(): ActivityStatus | null {
    return this.current?.status() ?? null;
  }
}
