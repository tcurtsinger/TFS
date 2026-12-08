/**
 * Boats on the lakes: ski and wake boats, bass boats and pontoons going about their day (behaviour
 * in boatPilot.ts, shapes in boatModels.ts), and rafts of boats tied up in the party coves. One
 * instanced mesh per kind, plus the skiers and their ropes. Moving boats near the camera leave a
 * wake (effects/wake.ts draws their trails with the aircraft's). Every boat is solid: the floats or
 * a wingtip meeting one crash, named ("The floats hit a pontoon boat").
 *
 * The boats steer by a chart of the water built when the game loads (lakeChart.ts), so a higher
 * lake moves them with it.
 */
import {
  Color, DoubleSide, Group, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Euler, ShaderChunk, Vector3,
  type BufferGeometry, type Texture,
} from 'three';
import { geoToWorld } from '../core/geo';
import { LANDMARKS, landmark } from '../core/landmarks';
import { WakeTrail } from '../effects/wakeTrail';
import { bassBoat, pontoonBoat, rope, skiBoat, skier, type BoatShape } from './boatModels';
import { BoatKind, Fleet, GoalPool, RAFT_CLEAR, RAFT_LANE_CLEAR, type Boat, type Home, type Traffic } from './boatPilot';
import { LakeChart, type ChartRect, type Surface } from './lakeChart';

/** Wakes only for boats this near the camera, m. */
const WAKE_RANGE = 1_500;
/** Boats' foam drops this often, s (sparser than the aircraft's). */
const WAKE_EVERY = 0.3;
/** Above this wind, kt, boats start going home; at WINDY_KT only WINDY_SHARE are still out. */
const BREEZY_KT = 10;
const WINDY_KT = 18;
const WINDY_SHARE = 0.4;

/** Where boats live: lat/lon, and how many of each kind. */
interface HomeSpec {
  at: { lat: number; lon: number } | string;
  range: number;
  ski?: number;
  tow?: number;
  wake?: number;
  bass?: number;
  pontoon?: number;
}

const HOMES: readonly HomeSpec[] = [
  // The main basin above the dam.
  { at: { lat: 30.402, lon: -97.912 }, range: 3500, ski: 2, tow: 1, wake: 2, bass: 1, pontoon: 3 },
  { at: 'starnes-island', range: 3500, ski: 2, tow: 1, wake: 1, pontoon: 2 },
  // The reach off the Hurst Creek arm (Lakeway).
  { at: { lat: 30.382, lon: -97.962 }, range: 3000, ski: 1, tow: 1, wake: 1, bass: 2, pontoon: 2 },
  { at: 'arkansas-bend', range: 3000, ski: 2, bass: 1, pontoon: 1 },
  { at: 'pace-bend', range: 3500, ski: 1, tow: 1, bass: 1 },
  { at: 'lago-vista', range: 3000, wake: 1, pontoon: 2 },
  // Coves round Lakeway and Rough Hollow, the Cypress Creek and Sandy Creek arms: fishing water.
  { at: { lat: 30.372, lon: -98.0 }, range: 2500, bass: 2, pontoon: 2 },
  { at: { lat: 30.426, lon: -97.889 }, range: 2500, bass: 2 },
  { at: { lat: 30.497, lon: -97.913 }, range: 2500, bass: 2 },
];
/** Lake Austin below the dam: a few ski boats up and down the river. */
const AUSTIN = { ski: 2, tow: 1 };

/**
 * The party coves, from OpenStreetMap (© OpenStreetMap contributors, ODbL): Devil's Cove at the
 * mouth of Devils Hollow, and the water off Hippie Hollow's beach.
 */
const RAFTS = [
  { name: "Devil's Cove", lat: 30.43909, lon: -97.93882, boats: 10 },
  { name: 'Hippie Hollow', lat: 30.41227, lon: -97.88364, boats: 8 },
] as const;

const TINTS: Record<BoatKind, readonly number[]> = {
  [BoatKind.Ski]: [0xc0392b, 0x1f3a68, 0x222326, 0x1f8a8a, 0xe07a1f, 0x9aa3ab],
  [BoatKind.Wake]: [0x222326, 0x1f3a68, 0x6c1f2a, 0x2c6f4f, 0xd9d9d4],
  [BoatKind.Bass]: [0xa3171d, 0x1d3f9a, 0x1f6b3a, 0x3a3d44, 0x7a2fa0],
  [BoatKind.Pontoon]: [0xc7ccd1, 0xcdbb94, 0x2a3d63, 0x6e1f2b, 0xe8e8e4],
};
const NAMES: Record<BoatKind, string> = {
  [BoatKind.Ski]: 'a ski boat',
  [BoatKind.Wake]: 'a wake boat',
  [BoatKind.Bass]: 'a bass boat',
  [BoatKind.Pontoon]: 'a pontoon boat',
};

export interface BoatsOptions {
  /** The lakes and their levels. */
  lakes: readonly { name: string; level: number }[];
  /** Where the flight starts: the rafts keep clear of it and of every landing mark. */
  start: { x: number; z: number };
  /** Wind now: rafts lie bows into it, and fewer boats are out in a strong one. */
  windFromDeg: number;
  windSpeedKt: number;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _e = new Euler(0, 0, 0, 'YXZ');
const _p = new Vector3();
const _s = new Vector3(1, 1, 1);
const _a = new Vector3();
const _b = new Vector3();
const _up = new Vector3(0, 1, 0);

export class Boats {
  readonly group = new Group();
  readonly fleet: Fleet;
  readonly chart: LakeChart;
  /** The wakes of the moving boats near the camera, for effects/wake.ts. */
  readonly trails: WakeTrail[] = [];
  private readonly shapes: BoatShape[];
  private readonly meshes: InstancedMesh[];
  private readonly skiers: InstancedMesh;
  private readonly ropes: InstancedMesh;
  private readonly material: MeshStandardMaterial;
  private readonly wakes = new Map<Boat, WakeTrail>();
  private readonly phase: number[];
  private share = 1;
  private windFrom: number;
  private time = 0;

  constructor(surface: Surface, rect: ChartRect, options: BoatsOptions) {
    this.group.name = 'boats';
    const chart = (this.chart = new LakeChart(surface, rect));
    const travis = options.lakes.find((l) => l.name === 'Lake Travis')?.level ?? 0;
    const isTravis = (x: number, z: number) => Math.abs((chart.levelAt(x, z) ?? -1e9) - travis) < 0.5;
    const pools = {
      open: new GoalPool(chart.cells((c, x, z) => c >= (isTravis(x, z) ? 120 : 45))),
      cruise: new GoalPool(chart.cells((c, x, z) => c >= (isTravis(x, z) ? 60 : 40))),
      shore: new GoalPool(chart.cells((c) => c >= 25 && c <= 70)),
    };
    const fleet = (this.fleet = new Fleet(chart, pools));
    let seed = 1;
    for (const h of HOMES) {
      const p = typeof h.at === 'string' ? landmark(h.at) : geoToWorld(h.at.lat, h.at.lon);
      const home: Home = { x: p.x, z: p.z, range: h.range, level: travis };
      for (let i = 0; i < (h.ski ?? 0); i++) fleet.launch(BoatKind.Ski, home, seed++, i < (h.tow ?? 0));
      for (let i = 0; i < (h.wake ?? 0); i++) fleet.launch(BoatKind.Wake, home, seed++);
      for (let i = 0; i < (h.bass ?? 0); i++) fleet.launch(BoatKind.Bass, home, seed++);
      for (let i = 0; i < (h.pontoon ?? 0); i++) fleet.launch(BoatKind.Pontoon, home, seed++);
    }
    const austin = options.lakes.find((l) => l.name === 'Lake Austin');
    if (austin) {
      // Lake Austin's widest water, as its boats' home.
      const cells = chart.cells((c, x, z) => Math.abs((chart.levelAt(x, z) ?? -1e9) - austin.level) < 0.5 && c >= 40);
      let best = -1, bestClear = 0;
      for (let k = 0; k < cells.length; k += 2) {
        const c = chart.clearAt(cells[k], cells[k + 1]);
        if (c > bestClear) (bestClear = c), (best = k);
      }
      if (best >= 0) {
        const home: Home = { x: cells[best], z: cells[best + 1], range: 8000, level: austin.level };
        for (let i = 0; i < AUSTIN.ski; i++) fleet.launch(BoatKind.Ski, home, seed++, i < AUSTIN.tow);
      }
    }
    this.windFrom = (options.windFromDeg * Math.PI) / 180;
    for (const r of RAFTS) {
      const p = geoToWorld(r.lat, r.lon);
      fleet.moor(r.name, p.x, p.z, r.boats, this.windFrom, (x, z, radius) => raftSpotClear(x, z, radius, options.start), seed++);
    }
    this.setWind(options.windFromDeg, options.windSpeedKt);

    // Drawing: one instanced mesh per kind.
    this.shapes = [skiBoat(false), skiBoat(true), bassBoat(), pontoonBoat()];
    this.material = boatMaterial();
    const color = new Color();
    this.meshes = this.shapes.map((shape, kind) => {
      const mine = fleet.boats.filter((b) => b.kind === kind);
      const mesh = new InstancedMesh(shape.geometry, this.material, Math.max(1, mine.length));
      mesh.name = `boats (${NAMES[kind as BoatKind].slice(2)})`;
      mine.forEach((_, i) => mesh.setColorAt(i, color.set(TINTS[kind as BoatKind][i % TINTS[kind as BoatKind].length])));
      mesh.count = mine.length;
      mesh.frustumCulled = false;
      return mesh;
    });
    const towing = Math.max(1, fleet.boats.filter((b) => b.tow).length);
    this.skiers = new InstancedMesh(skier(), this.material, towing);
    this.ropes = new InstancedMesh(rope(), this.material, towing);
    for (const m of [this.skiers, this.ropes]) {
      m.frustumCulled = false;
      for (let i = 0; i < towing; i++) m.setColorAt(i, color.set(0xffffff));
    }
    this.skiers.name = 'water-skiers';
    this.ropes.name = 'tow ropes';
    this.group.add(...this.meshes, this.skiers, this.ropes);
    this.phase = fleet.boats.map((_, i) => i * 2.399);
    this.place();
  }

  /** Wind now: rafts swing bows into it, and in a strong one fewer boats are out. */
  setWind(fromDeg: number, speedKt: number): void {
    const from = (fromDeg * Math.PI) / 180;
    if (from !== this.windFrom) {
      this.windFrom = from;
      for (const r of this.fleet.rafts) this.fleet.swing(r, from);
    }
    const k = Math.max(0, Math.min(1, (speedKt - BREEZY_KT) / (WINDY_KT - BREEZY_KT)));
    this.share = 1 - (1 - WINDY_SHARE) * k;
  }

  /** Reflections for the hulls and metal (the sky's environment map). */
  setEnvironment(envMap: Texture): void {
    this.material.envMap = envMap;
    this.material.envMapIntensity = 0.7;
    this.material.needsUpdate = true;
  }

  private out(b: Boat): boolean {
    return b.rank < this.share;
  }

  /** Move the boats on, place them, and keep the wakes of those near the camera. */
  update(dt: number, camera: Vector3, traffic: Omit<Traffic, 'time'>): void {
    if (!this.group.visible) return;
    this.time += dt;
    if (dt > 0) this.fleet.step(Math.min(dt, 0.1), { ...traffic, time: this.time }, (b) => this.out(b));
    this.place();
    this.updateWakes(dt, camera);
  }

  /** The top of a boat at (x, z), or −Infinity (no boat there, or boats hidden). */
  deckAt(x: number, z: number): number {
    const b = this.boatAt(x, z);
    return b ? (this.chart.levelAt(b.x, b.z) ?? 0) + this.shapes[b.kind].deck : -Infinity;
  }

  /** What's at (x, z), for crash messages ("a pontoon boat"), or null. */
  nameAt(x: number, z: number): string | null {
    const b = this.boatAt(x, z);
    return b ? NAMES[b.kind] : null;
  }

  private boatAt(x: number, z: number): Boat | null {
    if (!this.group.visible) return null;
    for (const b of this.fleet.boats) {
      const dx = x - b.x, dz = z - b.z;
      if (dx * dx + dz * dz > 30 || !this.out(b)) continue;
      const shape = this.shapes[b.kind];
      // Into the boat's frame: along the bow, and to starboard.
      const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
      const along = dx * fx + dz * fz, across = dx * -fz + dz * fx;
      if (Math.abs(along) <= shape.length / 2 && Math.abs(across) <= shape.beam / 2) return b;
    }
    return null;
  }

  private place(): void {
    const counts = [0, 0, 0, 0];
    let tows = 0;
    const t = this.time;
    this.fleet.boats.forEach((b, i) => {
      const mesh = this.meshes[b.kind];
      const slot = counts[b.kind]++;
      const level = this.chart.levelAt(b.x, b.z);
      if (!this.out(b) || level === null) {
        mesh.setMatrixAt(slot, _m.makeScale(0, 0, 0));
        return;
      }
      // Bow up as a planing hull climbs onto the plane, leaning into turns; afloat, a gentle bob.
      const v = b.speed, ph = this.phase[i];
      const planes = b.kind !== BoatKind.Pontoon;
      const still = Math.max(0, 1 - v / 3);
      const pitch = planes
        ? 0.11 * Math.exp(-(((v - 6) / 3) ** 2)) + 0.035 * smooth(3, 10, v)
        : 0.025 * smooth(2, 6, v);
      _e.set(
        pitch + still * 0.018 * Math.sin(1.1 * t + ph),
        -b.heading,
        -(planes ? 0.5 : 0.15) * b.turning * Math.min(1, v / 8) + still * 0.025 * Math.sin(0.9 * t + 1.7 * ph),
      );
      _p.set(b.x, level + still * 0.04 * Math.sin(1.3 * t + 0.6 * ph), b.z);
      mesh.setMatrixAt(slot, _m.compose(_p, _q.setFromEuler(_e), _s.set(1, 1, 1)));
      if (b.tow) {
        // The skier, facing along the rope to the boat, and the rope from the pylon.
        const toward = Math.atan2(b.x - b.skierX, -(b.z - b.skierZ));
        _e.set(0, -toward, 0);
        _p.set(b.skierX, level, b.skierZ);
        this.skiers.setMatrixAt(tows, _m.compose(_p, _q.setFromEuler(_e), _s.set(1, 1, 1)));
        const back = this.shapes[b.kind].length / 2 - 1.2;
        _a.set(b.x - Math.sin(b.heading) * back, level + 1.05, b.z + Math.cos(b.heading) * back);
        _b.set(b.skierX + Math.sin(toward) * 0.45, level + 1.15, b.skierZ - Math.cos(toward) * 0.45);
        const len = _a.distanceTo(_b);
        _m.lookAt(_a, _b, _up);
        _m.scale(_s.set(1, 1, len));
        _m.setPosition(_a);
        this.ropes.setMatrixAt(tows, _m);
        tows++;
      }
    });
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
    this.skiers.count = this.ropes.count = tows;
    this.skiers.instanceMatrix.needsUpdate = this.ropes.instanceMatrix.needsUpdate = true;
  }

  private updateWakes(dt: number, camera: Vector3): void {
    this.trails.length = 0;
    for (const b of this.fleet.boats) {
      const near = this.out(b) && b.mode !== 'raft' && Math.hypot(b.x - camera.x, b.z - camera.z) < WAKE_RANGE;
      let trail = this.wakes.get(b);
      if (!near) {
        if (trail) this.wakes.delete(b);
        continue;
      }
      if (!trail) this.wakes.set(b, (trail = new WakeTrail({ every: WAKE_EVERY, driftRings: false })));
      const level = this.chart.levelAt(b.x, b.z);
      const fx = Math.sin(b.heading), fz = -Math.cos(b.heading);
      const half = this.shapes[b.kind].length / 2;
      trail.update(dt, {
        x: b.x, z: b.z, sternX: b.x - fx * half, sternZ: b.z - fz * half, vx: fx * b.speed, vz: fz * b.speed,
        onWater: level !== null, level, touchdowns: [],
      });
      this.trails.push(trail);
    }
  }

}

/**
 * May a raft of this radius tie up at (x, z)? At least RAFT_CLEAR from the start and every landing
 * mark, and RAFT_LANE_CLEAR off every lane the landing picker can choose there (the mark's heading
 * and its reverse, each swung ±30°, from 150 m before the mark to 400 m past it; 15 m wider over
 * the touchdown zone, as activities/landingDirection.ts checks it).
 */
export function raftSpotClear(x: number, z: number, radius: number, start: { x: number; z: number }): boolean {
  if (Math.hypot(x - start.x, z - start.z) < RAFT_CLEAR + radius) return false;
  for (const l of LANDMARKS) {
    const spot = l.landingAt;
    if (!spot) continue;
    if (Math.hypot(x - spot.x, z - spot.z) < RAFT_CLEAR + radius) return false;
    for (const turn of [0, 180]) {
      for (let k = -30; k <= 30; k += 5) {
        if (laneOffset(spot, spot.heading + ((turn + k) * Math.PI) / 180, x, z) < RAFT_LANE_CLEAR + radius) return false;
      }
    }
  }
  return true;
}

/** How far (x, z) is outside a landing lane at `spot` heading `h`, m (negative inside). */
export function laneOffset(spot: { x: number; z: number }, h: number, x: number, z: number): number {
  const fx = Math.sin(h), fz = -Math.cos(h);
  const along = Math.max(-150, Math.min(400, (x - spot.x) * fx + (z - spot.z) * fz));
  return Math.hypot(x - (spot.x + fx * along), z - (spot.z + fz * along)) - (along <= 100 ? 15 : 0);
}

const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Standard (PBR), vertex-coloured; the parts marked `tint` take the boat's own colour. */
function boatMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05, side: DoubleSide });
  material.name = 'boats';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tint;')
      .replace(
        '#include <color_vertex>',
        ShaderChunk.color_vertex.replace('vColor.rgb *= instanceColor.rgb;', 'vColor.rgb *= mix(vec3(1.0), instanceColor.rgb, tint);'),
      );
  };
  material.customProgramCacheKey = () => 'boats-v1';
  return material;
}

/** For tests: the shapes, without a renderer. */
export function boatShapes(): BufferGeometry[] {
  return [skiBoat(false), skiBoat(true), bassBoat(), pontoonBoat()].map((s) => s.geometry);
}
