/**
 * Fair-weather cumulus over the stronger thermals: where each cloud sits and how it looks now. A
 * cloud's flat base sits a little below the top of the lift, right over the column at that height
 * (the column leans downwind, so lower down the lift is upwind of the cloud). It builds while the
 * thermal fades in and dissolves as it dies, so a pilot can read the sky to find lift.
 *
 * Pure numbers (no three.js), so the placement can be tested; effects/clouds.ts draws them.
 */
import type { ThermalInfo } from './lakeWeather';
import { hash3 } from './noise';

/** Only thermals at least this strong at full life (m/s) build a cloud. */
export const CLOUD_MIN_PEAK = 1.8;
/** The cloud's flat base sits this far below the top of the lift, m (the lift weakens near the top). */
export const CLOUD_BASE_BELOW_TOP = 120;

/** One soft puff, relative to the cloud's centre on its base, meters. */
export interface Puff {
  dx: number;
  dy: number;
  dz: number;
  /** Radius, m. */
  size: number;
}

export interface Cumulus {
  /** The thermal's id: stable while it lives. */
  id: string;
  /** Centre of the cloud's base, meters (y is MSL). */
  x: number;
  base: number;
  z: number;
  /** Rough radius, m (grows as the cloud builds). */
  radius: number;
  /** 0..1. */
  opacity: number;
  puffs: Puff[];
}

const smooth = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};

/** The clouds for these thermals (from `LakeWeather.thermalsNear`). */
export function cumulusFrom(thermals: readonly ThermalInfo[]): Cumulus[] {
  const out: Cumulus[] = [];
  for (const th of thermals) {
    if (th.peak < CLOUD_MIN_PEAK || th.fade <= 0) continue;
    const grow = 0.35 + 0.65 * smooth(th.fade);
    const strong = Math.min(1, (th.peak - CLOUD_MIN_PEAK) / 1.4);
    const radius = (140 + 2 * th.radius) * (0.75 + 0.25 * strong) * grow;
    const h = th.top - CLOUD_BASE_BELOW_TOP;
    out.push({
      id: th.id,
      x: th.x + th.leanX * h,
      base: th.base + h,
      z: th.z + th.leanZ * h,
      radius,
      opacity: smooth(th.fade * 1.5),
      puffs: puffsFor(th.x, th.z, radius),
    });
  }
  return out;
}

/** A dome of puffs, the same shape every time for the same thermal: a ring, a middle and towers. */
function puffsFor(x: number, z: number, r: number): Puff[] {
  const i = Math.round(x), j = Math.round(z);
  const h = (k: number) => hash3(i, j, k);
  const puffs: Puff[] = [{ dx: 0, dy: 0.3 * r, dz: 0, size: 0.62 * r }];
  const ring = 7;
  for (let k = 0; k < ring; k++) {
    const a = (2 * Math.PI * (k + 0.5 * h(k))) / ring;
    const d = (0.45 + 0.3 * h(k + 10)) * r;
    puffs.push({ dx: Math.cos(a) * d, dy: (0.12 + 0.2 * h(k + 20)) * r, dz: Math.sin(a) * d, size: (0.38 + 0.18 * h(k + 30)) * r });
  }
  for (let k = 0; k < 3; k++) {
    const a = 2 * Math.PI * h(k + 40);
    const d = 0.25 * h(k + 50) * r;
    puffs.push({ dx: Math.cos(a) * d, dy: (0.55 + 0.3 * h(k + 60)) * r, dz: Math.sin(a) * d, size: (0.3 + 0.12 * h(k + 70)) * r });
  }
  return puffs;
}
