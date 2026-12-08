/**
 * The pilot's log: time aloft, distance flown and landings on the water, for this flight (since the
 * last start or reset) and for all flights, which are kept in localStorage between visits.
 *
 * A touchdown counts as a landing once CONFIRM seconds pass without a crash, whether the aircraft
 * stays on the water or flies off again; bounces in that time are part of the same landing. The
 * softest landing is the lowest sink rate at touchdown.
 */
import type { AircraftEvent, AircraftState } from '../core/contracts';
import { FEET_PER_METER } from '../core/geo';
import { formatTime } from './activity';

/** Seconds after a touchdown, without a crash, before it counts as a landing. */
export const CONFIRM = 3;
/** A move this far in one frame is a jump (reset, a new activity), not flying, m. */
const JUMP = 200;
/** While flying, save the totals at most this often, s. */
const SAVE_EVERY = 10;
const KEY = 'tfs.log.v1';

export interface LogEntry {
  /** Seconds in the air. */
  seconds: number;
  /** Meters flown over the ground. */
  meters: number;
  /** Landings on the water. */
  landings: number;
  /** Lowest sink rate at a landing, m/s; null before the first. */
  softest: number | null;
}

export type LogStore = Pick<Storage, 'getItem' | 'setItem'>;

const emptyEntry = (): LogEntry => ({ seconds: 0, meters: 0, landings: 0, softest: null });

function defaultStore(): LogStore | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked
  }
}

/** Read the stored totals, keeping only sensible numbers. */
function load(store: LogStore | null): LogEntry {
  const out = emptyEntry();
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return out;
    const o = JSON.parse(raw) as Partial<Record<keyof LogEntry, unknown>>;
    const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    out.seconds = n(o.seconds) ?? 0;
    out.meters = n(o.meters) ?? 0;
    out.landings = Math.floor(n(o.landings) ?? 0);
    out.softest = n(o.softest);
  } catch {
    // corrupt: start a fresh log
  }
  return out;
}

export class FlightLog {
  /** Since the last start or reset. */
  readonly flight: LogEntry = emptyEntry();
  /** Every flight, this one included. */
  readonly total: LogEntry;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  /** A touchdown waiting to count as a landing. */
  private pending: { sinkRate: number; age: number } | null = null;
  private dirty = false;
  private sinceSave = 0;

  constructor(private readonly store: LogStore | null = defaultStore()) {
    this.total = load(store);
  }

  /** A new flight (start, reset, another activity): this flight's numbers go back to zero. */
  newFlight(): void {
    this.save();
    Object.assign(this.flight, emptyEntry());
    this.pending = null;
    this.lastX = this.lastZ = Number.NaN;
  }

  /** Call once per rendered frame, after physics. Nothing counts while the flight is frozen. */
  update(dt: number, s: AircraftState, events: readonly AircraftEvent[], frozen: boolean): void {
    if (frozen) return;
    const { x, z } = s.position;
    const moved = Math.hypot(x - this.lastX, z - this.lastZ);
    this.lastX = x;
    this.lastZ = z;
    if (!s.onGround && !s.crashed) {
      this.flight.seconds += dt;
      this.total.seconds += dt;
      // NaN (the first frame) fails the test too.
      if (moved < JUMP) {
        this.flight.meters += moved;
        this.total.meters += moved;
      }
      this.dirty = true;
    }
    for (const e of events) {
      if (e.type === 'touchdown' && e.onWater && !this.pending) this.pending = { sinkRate: Math.max(0, e.sinkRate), age: 0 };
    }
    if (this.pending) {
      if (s.crashed) this.pending = null;
      else if ((this.pending.age += dt) >= CONFIRM) {
        this.land(this.pending.sinkRate);
        this.pending = null;
      }
    }
    this.sinceSave += dt;
    if (this.dirty && this.sinceSave >= SAVE_EVERY) this.save();
  }

  /** Store the totals now (also called on a landing, a new flight and when the page is left). */
  save(): void {
    this.sinceSave = 0;
    if (!this.dirty) return;
    this.dirty = false;
    try {
      this.store?.setItem(KEY, JSON.stringify(this.total));
    } catch {
      // storage blocked: the log lasts for this visit only
    }
  }

  private land(sinkRate: number): void {
    for (const e of [this.flight, this.total]) {
      e.landings++;
      e.softest = e.softest === null ? sinkRate : Math.min(e.softest, sinkRate);
    }
    this.dirty = true;
    this.save();
  }
}

/** Time aloft for the log: "4:12" under an hour, then "1 h 23 min". */
export function formatAloft(seconds: number): string {
  if (seconds < 3600) return formatTime(seconds);
  const min = Math.floor(seconds / 60);
  return `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** A sink rate for the log, to the nearest 10 fpm, or a dash before the first landing. */
export function formatSink(mps: number | null): string {
  return mps === null ? '–' : `${Math.round((mps * FEET_PER_METER * 60) / 10) * 10} fpm`;
}
