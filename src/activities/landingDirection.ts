/**
 * Which way to land at a marina: the clear direction closest to into the wind. Each marina's spot
 * has a heading along its channel; the candidates are that heading and its reverse, each swung up
 * to ±30°. A candidate counts when there's open lake under the touchdown zone and the run ahead,
 * no dock within DOCK_MARGIN of them, and the final approach clears the hills.
 */
import type { World } from '../core/contracts';

/** Open water needed along the line: from before the mark to the end of the run, m. */
const BEFORE = 150;
const AFTER = 400;
/** And this wide each side, over the touchdown zone (to ZONE_END past the mark), m. */
const HALF_WIDTH = 15;
const ZONE_END = 100;
/** And no dock within this of that strip, m (checked on a DOCK_STEP grid, so a little past it). */
export const DOCK_MARGIN = 30;
const DOCK_STEP = 3;
/** The approach line (from the start, down to the lake at the mark) must clear the ground by this, m. */
const APPROACH_CLEARANCE = 15;
/** Candidate swing either side of the marina's heading and its reverse, and the step, degrees. */
const SWING_DEG = 30;
const STEP_DEG = 5;
/** Below this wind, m/s (~3 kn), keep the marina's own heading. */
export const CALM_WIND = 1.5;

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;
/** Size of the angle between two headings, 0..π. */
export const headingGap = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

type Surface = Pick<World, 'heightAt' | 'waterLevelAt' | 'dockAt'>;

export interface Approach {
  /** Start this far before the mark, m, and this high above the lake, m. */
  distance: number;
  height: number;
}

/** Can you land at (x, z) heading this way: open lake under the touchdown and run, docks clear, hills cleared? */
export function landingClear(world: Surface, x: number, z: number, heading: number, level: number, approach: Approach): boolean {
  const fx = Math.sin(heading);
  const fz = -Math.cos(heading);
  // Right of the heading: (cos h, sin h).
  const rx = Math.cos(heading);
  const rz = Math.sin(heading);
  for (let d = -BEFORE; d <= AFTER; d += 10) {
    for (const w of d <= ZONE_END ? [-HALF_WIDTH, 0, HALF_WIDTH] : [0]) {
      const lake = world.waterLevelAt(x + fx * d + rx * w, z + fz * d + rz * w);
      if (lake === null || Math.abs(lake - level) > 0.5) return false;
    }
  }
  if (world.dockAt) {
    // Past the ends too: the strip with DOCK_MARGIN round it is rounded, this is its box.
    for (let d = -BEFORE - HALF_WIDTH - DOCK_MARGIN; d <= AFTER + DOCK_MARGIN; d += DOCK_STEP) {
      const half = (d <= ZONE_END ? HALF_WIDTH : 0) + DOCK_MARGIN + DOCK_STEP;
      for (let w = -half; w <= half; w += DOCK_STEP) {
        if (world.dockAt(x + fx * d + rx * w, z + fz * d + rz * w)) return false;
      }
    }
  }
  for (let d = BEFORE; d <= approach.distance; d += 25) {
    const glide = level + (approach.height * d) / approach.distance;
    if (world.heightAt(x - fx * d, z - fz * d) > glide - APPROACH_CLEARANCE) return false;
  }
  return true;
}

/**
 * The landing heading (compass rad) for this wind: the clear candidate nearest to the direction the
 * wind comes from. In a calm, or if no candidate is clear, the marina's own heading.
 */
export function landingHeading(
  world: Surface,
  spot: { x: number; z: number; heading: number },
  level: number,
  wind: { from: number; speed: number },
  approach: Approach,
): number {
  if (wind.speed < CALM_WIND) return spot.heading;
  let best = spot.heading;
  let bestCost = Infinity;
  for (const turn of [0, Math.PI]) {
    for (let k = -SWING_DEG; k <= SWING_DEG; k += STEP_DEG) {
      const h = wrap(spot.heading + turn + k * DEG);
      // Ties go to the straighter line along the channel, then to the marina's own heading (a wind
      // square across open water is as near one way as the other).
      const cost = headingGap(h, wind.from) + Math.abs(k) * 1e-4 + (turn ? 1e-6 : 0);
      if (cost >= bestCost || !landingClear(world, spot.x, spot.z, h, level, approach)) continue;
      best = h;
      bestCost = cost;
    }
  }
  return best;
}
