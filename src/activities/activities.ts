/**
 * The activity being flown: free flight (none), a scenic tour, or a landing challenge.
 * Picking one goes through the reset action, so the throttle and trim reset with the aircraft.
 */
import type { Scene } from 'three';
import type { Aircraft, Weather, World } from '../core/contracts';
import { LANDMARKS } from '../core/landmarks';
import type { Activity, ActivityStatus } from './activity';
import { bestLandingText, LandingChallenge } from './landingChallenge';
import { bestTourText, ScenicTour, TOURS } from './tour';

export interface ActivityChoice {
  /** 'free', a tour id ('tour', 'tour-uplake') or 'landing:<marina id>'. */
  id: string;
  label: string;
  /** Personal best, for the menu. */
  best?: string;
}

export class Activities {
  private current: Activity | null = null;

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
      { id: 'free', label: 'Free flight' },
      ...TOURS.map((t) => ({ id: t.id, label: t.title, best: bestTourText(t.id) })),
    ];
    for (const l of LANDMARKS) {
      if (l.landingAt) list.push({ id: `landing:${l.id}`, label: `Land at ${l.name}`, best: bestLandingText(l.id) });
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
  }

  update(dt: number, paused: boolean): void {
    this.current?.update(dt, this.aircraft, paused);
  }

  status(): ActivityStatus | null {
    return this.current?.status() ?? null;
  }
}
