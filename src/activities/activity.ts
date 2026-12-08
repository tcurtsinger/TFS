/** Things to do besides free flight: the scenic tour and the marina landing challenges. */
import type { Aircraft, StartSpot, World } from '../core/contracts';
import { START } from '../aircraft/floatUltralight';
import type { MapOverlay } from '../hud/movingMap';

export interface ActivityResult {
  /** "Tour complete", "Nice landing", "Crashed". */
  headline: string;
  /** The score in one line: "8:42", "86 / 100". */
  score?: string;
  /** Personal best, when there is one: "Best 7:58". */
  best?: string;
  /** What the score is made of. */
  detail: string[];
  good: boolean;
}

export interface ActivityStatus {
  title: string;
  /** One or two short lines: where to go next. */
  lines: string[];
  /** Seconds since the start, when timed. */
  timer?: number;
  /** Set once the activity is over. */
  result?: ActivityResult;
}

export interface Activity {
  readonly id: string;
  readonly title: string;
  readonly start: StartSpot;
  /** Route, next point and landing spot for the map. */
  readonly overlay: MapOverlay;
  /** Called right after the aircraft has been reset to `start`. */
  begin(): void;
  /** Once per frame, after physics (reads this frame's aircraft events). */
  update(dt: number, aircraft: Aircraft, paused: boolean): void;
  status(): ActivityStatus;
  /** Remove its 3D markers. */
  dispose(): void;
}

/** Lake Travis's level here (the start point is over it). */
export function lakeLevel(world: World): number {
  return world.waterLevelAt(START.x, START.z) ?? 196;
}

/**
 * The nearest point to (x, z), within `reach` meters, over open water of the lake at `level`
 * (searched on a 50 m grid, at least `margin` m from shore). Falls back to (x, z).
 */
export function nearestWater(world: Pick<World, 'waterLevelAt'>, x: number, z: number, level: number, reach = 1_500, margin = 60): { x: number; z: number } {
  const open = (px: number, pz: number) => {
    const w = world.waterLevelAt(px, pz);
    if (w === null || Math.abs(w - level) > 0.5) return false;
    for (const [dx, dz] of [[margin, 0], [-margin, 0], [0, margin], [0, -margin]]) {
      if (world.waterLevelAt(px + dx, pz + dz) === null) return false;
    }
    return true;
  };
  let best: { x: number; z: number } | null = null;
  let bestD = Infinity;
  const step = 50;
  for (let dz = -reach; dz <= reach; dz += step) {
    for (let dx = -reach; dx <= reach; dx += step) {
      const d = dx * dx + dz * dz;
      if (d >= bestD || d > reach * reach) continue;
      if (open(x + dx, z + dz)) {
        bestD = d;
        best = { x: x + dx, z: z + dz };
      }
    }
  }
  return best ?? { x, z };
}

/** Compass bearing (rad) from a to b. */
export function bearing(ax: number, az: number, bx: number, bz: number): number {
  const b = Math.atan2(bx - ax, -(bz - az));
  return (b + Math.PI * 2) % (Math.PI * 2);
}

export const deg = (rad: number) => Math.round((rad * 180) / Math.PI);
export const pad3 = (d: number) => String(((d % 360) + 360) % 360).padStart(3, '0');

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDistance(m: number): string {
  return m >= 1_000 ? `${(m / 1_000).toFixed(1)} km` : `${Math.round(m / 10) * 10} m`;
}
