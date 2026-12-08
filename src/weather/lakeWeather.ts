/**
 * Air movement over the Hill Country: a steady wind that strengthens with height, gusts carried
 * along with it, extra turbulence low over land, thermals over sun-facing ground that drift with the
 * wind, a little sink over the cool lake, and lift on slopes facing into the wind (sink behind them).
 *
 * Everything is a deterministic function of position and time (no Math.random), so a flight can be
 * replayed and tests are stable.
 */
import { Vector3 } from 'three';
import type { Weather, World } from '../core/contracts';
import { KNOTS_PER_MPS } from '../core/geo';
import { fbm3, hash3 } from './noise';

export type Turbulence = 'off' | 'light' | 'strong';

export interface WeatherOptions {
  /** Compass degrees the wind blows FROM. */
  windFromDeg: number;
  /** Wind speed 10 m above the surface, knots. */
  windSpeedKt: number;
  turbulence: Turbulence;
  thermals: boolean;
}

/** A light southerly breeze on a sunny afternoon (the same defaults as core/settings.ts). */
export const DEFAULT_WEATHER: WeatherOptions = {
  windFromDeg: 170,
  windSpeedKt: 8,
  turbulence: 'light',
  thermals: true,
};

const DEG = Math.PI / 180;
/** Afternoon sun, toward the south-south-west and fairly high (unit vector toward the sun). */
const SUN = new Vector3(Math.sin(200 * DEG) * Math.cos(55 * DEG), Math.sin(55 * DEG), -Math.cos(200 * DEG) * Math.cos(55 * DEG));

const GUST_INTENSITY: Record<Turbulence, number> = { off: 0, light: 0.15, strong: 0.32 };
/** Gust eddies over water and high over land are this big, m (low over land they are smaller). */
const GUST_SCALE_OPEN = 160;
const GUST_SCALE_LOW_LAND = 60;

/**
 * The wind the lake surface shows (water/waterWind.ts): the mean wind 10 m up, and the gust field
 * carried along with it, so the water can draw a gust where `windAt` blows one.
 */
export interface GustField {
  /** Unit vector the air moves toward (horizontal). */
  towardX: number;
  towardZ: number;
  /** Mean wind 10 m over the water, m/s. */
  speed10: number;
  /** Gust speed over open water per unit of gust noise, m/s (0 with turbulence off). */
  sigma: number;
  /** Weather time, s. */
  time: number;
}

/**
 * The along-wind gust noise (about −1.4..1.4) at a point, for a field carried at `mean` m/s with eddies
 * `scale` m across. `windAt` adds sigma times this along the wind; the water shader ports it exactly.
 */
export function gustAlong(x: number, y: number, z: number, towardX: number, towardZ: number, mean: number, time: number, scale: number): number {
  const ax = (x - towardX * mean * time) / scale;
  const az = (z - towardZ * mean * time) / scale;
  return fbm3(ax, y / scale, az + time * 0.05, 1);
}

const THERMAL = {
  /** Thermals are generated per square cell this big, at most one per cell. */
  cell: 1_500,
  /** Chance a cell has a thermal in a given lifetime slot (scaled by how well it is heated). */
  chance: 0.6,
  /** Seconds a thermal lives (it fades in and out). */
  life: 900,
  fadeIn: 90,
  fadeOut: 180,
  /** Core strength range, m/s. */
  strengthMin: 1.3,
  strengthMax: 3.2,
  radiusMin: 90,
  radiusMax: 170,
  /** Top of the lift, meters above the ground under it. */
  topMin: 1_100,
  topMax: 1_600,
  /** Climb rate used to work out how far a thermal leans downwind with height. */
  leanRate: 2,
  /** Over the lake the air sinks a little. */
  lakeSink: 0.15,
};

const RIDGE = {
  /** Height scale of ridge lift above the ground, m. */
  decay: 120,
  /** Half-width of the slope sample, m. */
  sample: 40,
  limit: 4,
};

/** A live thermal as reported by `thermalsNear`. */
export interface ThermalInfo {
  /** Stable while the thermal lives (cell and lifetime slot). */
  id: string;
  /** Core position at its base, on the ground. */
  x: number;
  z: number;
  radius: number;
  /** Core lift now, m/s (includes the fade). */
  strength: number;
  /** Core lift at full life, m/s. */
  peak: number;
  /** 0..1: fading in, full, fading out. */
  fade: number;
  /** Ground height under the core (meters MSL) and the top of the lift above it, m. */
  base: number;
  top: number;
  /** The column leans downwind: horizontal meters per meter of height above `base`. */
  leanX: number;
  leanZ: number;
}

/** Weather cells cached before the cache is cleared (a 15 km cloud view needs ~440 at once). */
const CELL_CACHE = 2_000;

interface Thermal {
  x: number;
  z: number;
  radius: number;
  strength: number;
  top: number;
  /** Ground height under the core. */
  base: number;
  born: number;
}

const _n = new Vector3();

export class LakeWeather implements Weather {
  readonly surfaceWind = { from: 0, speed: 0 };
  private options: WeatherOptions = { ...DEFAULT_WEATHER };
  private time = 0;
  /** Unit vector the air moves toward (horizontal). */
  private readonly toward = new Vector3();
  private speed10 = 0;
  private readonly cells = new Map<string, Thermal | null>();

  constructor(
    private readonly world: World,
    options: Partial<WeatherOptions> = {},
  ) {
    this.configure(options);
  }

  /** Change the wind, gusts or thermals (e.g. from the pause screen). */
  configure(options: Partial<WeatherOptions>): void {
    const o = this.options;
    this.options = {
      windFromDeg: options.windFromDeg ?? o.windFromDeg,
      windSpeedKt: options.windSpeedKt ?? o.windSpeedKt,
      turbulence: options.turbulence ?? o.turbulence,
      thermals: options.thermals ?? o.thermals,
    };
    const from = this.options.windFromDeg * DEG;
    this.speed10 = Math.max(0, this.options.windSpeedKt) / KNOTS_PER_MPS;
    // Air moves toward from + 180°; compass heading h -> (sin h, 0, -cos h).
    this.toward.set(-Math.sin(from), 0, Math.cos(from));
    this.surfaceWind.from = ((from % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    this.surfaceWind.speed = this.speed10;
  }

  get settings(): Readonly<WeatherOptions> {
    return this.options;
  }

  /** The mean wind and gusts the lake surface shows (see GustField). */
  gustField(out: GustField = { towardX: 0, towardZ: 0, speed10: 0, sigma: 0, time: 0 }): GustField {
    out.towardX = this.toward.x;
    out.towardZ = this.toward.z;
    out.speed10 = this.speed10;
    out.sigma = GUST_INTENSITY[this.options.turbulence] * Math.max(this.speed10, 1.5);
    out.time = this.time;
    return out;
  }

  /** Seconds of simulated weather time. */
  get elapsed(): number {
    return this.time;
  }

  step(dt: number): void {
    this.time += dt;
    if (this.cells.size > CELL_CACHE) this.cells.clear();
  }

  windAt(x: number, y: number, z: number, out: Vector3): Vector3 {
    const w = this.world;
    const water = w.waterLevelAt(x, z);
    const ground = w.heightAt(x, z);
    const surface = water ?? ground;
    const agl = Math.max(1, y - surface);

    // Mean wind: power-law profile, smoother air over water.
    const alpha = water !== null ? 0.11 : 0.2;
    const mean = this.speed10 * Math.min(1.6, Math.pow(agl / 10, alpha));
    out.copy(this.toward).multiplyScalar(mean);

    // Gusts: a frozen turbulent field carried along with the wind.
    const intensity = GUST_INTENSITY[this.options.turbulence];
    if (intensity > 0) {
      const low = water === null && agl < 100 ? 1 + 0.8 * (1 - agl / 100) : 1;
      const sigma = intensity * Math.max(mean, 1.5) * low;
      const scale = water === null && agl < 100 ? GUST_SCALE_LOW_LAND : GUST_SCALE_OPEN;
      const ax = (x - this.toward.x * mean * this.time) / scale;
      const az = (z - this.toward.z * mean * this.time) / scale;
      const ay = y / scale;
      const tt = this.time * 0.05;
      const along = gustAlong(x, y, z, this.toward.x, this.toward.z, mean, this.time, scale);
      const across = fbm3(ax + 31.7, ay, az - tt, 2);
      const up = fbm3(ax - 13.3, ay + 7.1, az + tt, 3) * Math.min(1, agl / 30);
      // along-wind, cross-wind (90° right of the flow) and vertical.
      out.x += sigma * (this.toward.x * along - this.toward.z * across * 0.7);
      out.z += sigma * (this.toward.z * along + this.toward.x * across * 0.7);
      out.y += sigma * 0.5 * up;
    }

    // Ridge lift: air pushed up slopes that face into the wind, down behind them.
    if (water === null && mean > 0.5) {
      const s = RIDGE.sample;
      const dhdx = (w.heightAt(x + s, z) - w.heightAt(x - s, z)) / (2 * s);
      const dhdz = (w.heightAt(x, z + s) - w.heightAt(x, z - s)) / (2 * s);
      const lift = (out.x * dhdx + out.z * dhdz) * Math.exp(-(y - ground) / RIDGE.decay);
      out.y += Math.max(-RIDGE.limit, Math.min(RIDGE.limit, lift));
    }

    if (this.options.thermals) out.y += this.thermalLift(x, y, z, ground, water !== null);
    return out;
  }

  /** Vertical air speed from thermals at a point (m/s). `ground` is the terrain height below it. */
  thermalLift(x: number, y: number, z: number, ground: number, overWater: boolean): number {
    const T = THERMAL;
    const mean = this.speed10;
    // Columns lean downwind with height: look for bases upwind of here, in the cells around that spot.
    const leanHere = (mean * Math.max(0, y - ground)) / T.leanRate;
    const cx = Math.floor((x - this.toward.x * leanHere) / T.cell);
    const cz = Math.floor((z - this.toward.z * leanHere) / T.cell);
    let lift = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const th = this.thermalIn(cx + i, cz + j);
        if (!th) continue;
        const h = y - th.base;
        if (h < 0 || h > th.top) continue;
        const lean = (mean * h) / T.leanRate;
        const dx = x - (th.x + this.toward.x * lean);
        const dz = z - (th.z + this.toward.z * lean);
        const r = Math.hypot(dx, dz);
        if (r > th.radius * 3) continue;
        const fade = this.fadeOf(th);
        if (fade <= 0) continue;
        const q = r / th.radius;
        // Core lift with a ring of sink around it.
        const profile = Math.exp(-q * q) - 0.3 * Math.exp(-((q - 1.8) * (q - 1.8)) / 0.25);
        const vertical = Math.min(1, h / 60) * Math.min(1, (th.top - h) / 200);
        lift += th.strength * fade * vertical * profile;
      }
    }
    return lift - (overWater ? T.lakeSink : 0);
  }

  /** 0..1: how far into its life a thermal is (fading in, full, fading out). */
  private fadeOf(th: Thermal): number {
    const age = this.time - th.born;
    return Math.max(0, Math.min(1, age / THERMAL.fadeIn, (THERMAL.life - age) / THERMAL.fadeOut));
  }

  /** Every thermal alive now within `range` meters of x/z (for the map, clouds and debugging). */
  thermalsNear(x: number, z: number, range: number): ThermalInfo[] {
    const T = THERMAL;
    const out: ThermalInfo[] = [];
    const n = Math.ceil(range / T.cell);
    const cx = Math.floor(x / T.cell);
    const cz = Math.floor(z / T.cell);
    for (let i = -n; i <= n; i++) {
      for (let j = -n; j <= n; j++) {
        const th = this.thermalIn(cx + i, cz + j);
        if (!th || Math.hypot(th.x - x, th.z - z) > range) continue;
        const fade = this.fadeOf(th);
        if (fade <= 0) continue;
        const lean = this.speed10 / T.leanRate;
        out.push({
          id: `${cx + i},${cz + j},${th.born}`,
          x: th.x, z: th.z, radius: th.radius, strength: th.strength * fade, peak: th.strength, fade,
          base: th.base, top: th.top, leanX: this.toward.x * lean, leanZ: this.toward.z * lean,
        });
      }
    }
    return out;
  }

  /** The thermal (if any) in cell (cx, cz) during the current lifetime slot. */
  private thermalIn(cx: number, cz: number): Thermal | null {
    const T = THERMAL;
    // Stagger lifetimes per cell so thermals don't all change at once.
    const phase = hash3(cx, cz, 91) * T.life;
    const slot = Math.floor((this.time + phase) / T.life);
    const key = `${cx},${cz},${slot}`;
    const cached = this.cells.get(key);
    if (cached !== undefined) return cached;

    let best: Thermal | null = null;
    let bestHeat = 0;
    // Try a few spots in the cell; the best-heated one gets the thermal.
    for (let k = 0; k < 6; k++) {
      const x = (cx + 0.1 + 0.8 * hash3(cx, cz, slot * 16 + k)) * T.cell;
      const z = (cz + 0.1 + 0.8 * hash3(cz, cx, slot * 16 + k + 7)) * T.cell;
      const heat = this.heating(x, z);
      if (heat > bestHeat) {
        bestHeat = heat;
        best = { x, z, radius: 0, strength: 0, top: 0, base: this.world.heightAt(x, z), born: 0 };
      }
    }
    if (best && hash3(cx, cz, slot * 16 + 11) < T.chance * bestHeat) {
      const r1 = hash3(cx, cz, slot * 16 + 12);
      const r2 = hash3(cx, cz, slot * 16 + 13);
      const r3 = hash3(cx, cz, slot * 16 + 14);
      best.radius = T.radiusMin + (T.radiusMax - T.radiusMin) * r1;
      best.strength = (T.strengthMin + (T.strengthMax - T.strengthMin) * r2) * (0.6 + 0.4 * bestHeat);
      best.top = T.topMin + (T.topMax - T.topMin) * r3;
      best.born = slot * T.life - phase;
    } else {
      best = null;
    }
    this.cells.set(key, best);
    return best;
  }

  /** 0..1: how strongly the sun heats the ground here (0 over water). */
  private heating(x: number, z: number): number {
    const w = this.world;
    if (w.isWater(x, z)) return 0;
    const s = 60;
    const hx = (w.heightAt(x + s, z) - w.heightAt(x - s, z)) / (2 * s);
    const hz = (w.heightAt(x, z + s) - w.heightAt(x, z - s)) / (2 * s);
    _n.set(-hx, 1, -hz).normalize();
    // Away from the shore heats better than a cool lakeside slope.
    const shore = w.isWater(x + 250, z) || w.isWater(x - 250, z) || w.isWater(x, z + 250) || w.isWater(x, z - 250);
    return Math.max(0, _n.dot(SUN)) * (shore ? 0.6 : 1);
  }
}
