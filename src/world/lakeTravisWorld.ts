/**
 * The real Lake Travis world: baked elevation (core ~20 x 18 km at 16 m around Mansfield Dam and
 * Pace Bend, ring of hills at 64 m out to ~53 x 49 km), aerial photos on the ground (or painted
 * colors), Lake Travis and Lake Austin at their own levels, Mansfield Dam, marina docks, houses and
 * buildings, sky, sun and haze.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshLambertMaterial, Vector3,
  type PerspectiveCamera, type Scene, type Texture, type WebGLRenderer,
} from 'three';
import type { Weather, World } from '../core/contracts';
import { loadTerrain, type LakeMeta, type Terrain, type TerrainGrid } from './terrainData';
import { TerrainChunks, type Rect } from './terrainChunks';
import { Water } from './water';
import type { GustField } from '../weather/lakeWeather';
import { Sky } from './sky';
import { terrainMaterial, type TerrainMaterial } from './terrainMaterial';
import { buildShoreMap, buildSlopeMap } from './shoreMap';
import { shoreUniforms } from './shoreShader';
import { GroundPhotos } from './photos';
import { Trees } from './trees';
import { buildDam } from './dam';
import { MANSFIELD_DAM } from './damGeometry';
import { Docks } from './docks';
import { MARINA_DOCKS } from './marinaDocks';
import { OTHER_MARINAS } from './otherMarinas';
import { Buildings, loadBuildingData, type BuildingData } from './buildings';
import { RoadNetwork, loadRoads, treesKeepOffRoads } from './roads';
import { roadUniforms } from './roadShader';
import { RoadFlag, type Road } from './roadData';
import { Bridges, layoutBridges } from './bridgeLayout';
import { BridgeMeshes } from './bridges';
import { PrivateDocks, loadDocks } from './privateDocks';
import type { PrivateDock } from './dockData';
import type { Boats } from './boats';
import { GRAPHICS, type GraphicsQuality } from '../core/graphics';
import { LakeMirror, waterInView } from './reflection';

/** How far past the ring the flat apron reaches (it fills the view out to the haze). */
const APRON_REACH = 60_000;
/** The mirror's lake: the one under the camera, else the nearest out to the last of these rings, m. */
const MIRROR_RINGS = [100, 250, 500, 1_000, 2_000, 4_000];
/** Look for it again once the camera has moved this far, m. */
const MIRROR_RECHECK = 25;
/** Frames the mirror stays on after its lake was last seen in the picture (none in view: no mirror drawn). */
const MIRROR_HOLD = 30;

export interface WorldLoadOptions {
  /** Where public/ is served (ending in '/'): the terrain and photos are under it. */
  baseUrl?: string;
  /** Load the detailed photos around this point before resolving (where the flight starts). */
  preloadAt?: { x: number; z: number };
  /** Loading progress, 0..1, with a line saying what is loading. */
  onProgress?: (fraction: number, label: string) => void;
  /** Graphics quality to start with (low loads fewer sharp photos); setGraphics changes it. */
  graphics?: GraphicsQuality;
}

export class LakeTravisWorld implements World {
  readonly bounds: Rect;
  /** The fine-detail flying area inside `bounds`. */
  readonly detailBounds: Rect;
  readonly lakes: readonly LakeMeta[];
  readonly root = new Group();
  /** The lake's mirror image of the shores, trees and aircraft (high graphics: renderMirror). */
  readonly mirror = new LakeMirror();
  private readonly sky: Sky;
  private readonly water: Water;
  private readonly coreChunks: TerrainChunks;
  private readonly ringChunks: TerrainChunks;
  private readonly ground: TerrainMaterial;
  /** Trees stand where the photos show woods (none without photos). */
  readonly trees: Trees | null;
  /** The marinas' docks, boats and windsocks; their decks are solid. */
  readonly docks: Docks;
  /** Private boat docks and boathouses along the shores, solid (null if they didn't load). */
  readonly privateDocks: PrivateDocks | null;
  /** Houses and buildings from OpenStreetMap, solid while shown (null if they didn't load). */
  readonly buildings: Buildings | null;
  /** Roads from OpenStreetMap, painted into the ground (null if they didn't load). */
  readonly roads: RoadNetwork | null;
  /** Bridge decks on piers where the roads cross water and valleys, solid (null without roads). */
  readonly bridges: Bridges | null;
  private readonly bridgeMeshes: BridgeMeshes | null;
  private weather: (Pick<Weather, 'windAt'> & { gustField?(out?: GustField): GustField }) | null = null;
  /** Boats on the lakes, solid (null until they're launched). */
  private boats: Boats | null = null;
  /** The level of the lake the mirror is on, and where the camera was when it was chosen. */
  private readonly mirrorAt: { x: number; z: number; level: number | null } = { x: Number.NaN, z: Number.NaN, level: null };
  /** Frames left before the mirror stops, its lake out of the picture. */
  private mirrorHold = 0;

  /**
   * Load the baked terrain and the aerial photos, and add the world to the scene. Without photos
   * (missing or failing) the ground is painted.
   */
  static async load(scene: Scene, renderer: WebGLRenderer, options: WorldLoadOptions = {}): Promise<LakeTravisWorld> {
    const base = options.baseUrl ?? import.meta.env.BASE_URL;
    const report = options.onProgress ?? (() => {});
    const level = GRAPHICS[options.graphics ?? 'high'];
    // Terrain ~3 MB, overview and ring photos ~2 MB, then the photos around the start.
    let terrainDone = 0, photosDone = 0;
    const show = () => report(0.5 * terrainDone + 0.35 * photosDone, terrainDone ? 'Loading aerial photos…' : 'Loading the lake…');
    report(0, 'Loading the lake…');
    const [terrain, photos, buildings, roads, privateDocks] = await Promise.all([
      loadTerrain(`${base}terrain/`).then((t) => ((terrainDone = 1), show(), t)),
      // The sharp photos when downloaded (npm run fetch:imagery), else the committed ones.
      GroundPhotos.load([`${base}imagery-hd/`, `${base}imagery/`], renderer, (f) => ((photosDone = f), show()), level.sharp).catch((err: unknown) => {
        console.warn('Aerial photos unavailable, painting the ground instead:', err);
        return null;
      }),
      // ~0.9 MB of footprints, while the rest loads.
      loadBuildingData(`${base}buildings/`).catch((err: unknown) => {
        console.warn('Buildings unavailable:', err);
        return null;
      }),
      // ~270 KB of road centrelines.
      loadRoads(`${base}roads/`).catch((err: unknown) => {
        console.warn('Roads unavailable:', err);
        return null;
      }),
      // ~34 KB of private docks.
      loadDocks(`${base}docks/`).catch((err: unknown) => {
        console.warn('Private docks unavailable:', err);
        return null;
      }),
    ]);
    if (photos && options.preloadAt) {
      const at = new Vector3(options.preloadAt.x, 0, options.preloadAt.z);
      await photos.preload(at, (f) => report(0.85 + 0.15 * f, 'Loading aerial photos…'));
    }
    report(1, 'Ready');
    return new LakeTravisWorld(scene, renderer, terrain, photos, buildings, roads, privateDocks, options.graphics ?? 'high');
  }

  private constructor(
    private readonly scene: Scene,
    renderer: WebGLRenderer,
    private readonly terrain: Terrain,
    private readonly photos: GroundPhotos | null,
    buildingData: BuildingData | null,
    roadData: readonly Road[] | null,
    dockData: readonly PrivateDock[] | null,
    graphics: GraphicsQuality,
  ) {
    const level = GRAPHICS[graphics];
    const { meta, core, ring } = terrain;
    this.root.name = 'world';
    this.lakes = meta.lakes;
    this.bounds = terrain.bounds;
    this.detailBounds = { minX: core.minX, maxX: core.maxX, minZ: core.minZ, maxZ: core.maxZ };

    this.sky = new Sky(scene, renderer);

    // How far each point of the detailed area is from the waterline: the wet band and the lapping.
    // And its slope (the steep banks' limestone): one texture, two bytes per 8 m vertex.
    const shore = shoreUniforms(buildShoreMap(core, meta.lakes), buildSlopeMap(core));
    // Bridges: decks where the roads cross water or a valley (culverts are painted as plain road),
    // with the ground under them shaded.
    const layout = roadData ? layoutBridges(roadData, terrain) : null;
    this.bridges = layout ? new Bridges(layout.decks) : null;
    this.bridgeMeshes = layout ? new BridgeMeshes(layout.decks) : null;
    // Roads from OpenStreetMap, painted into the ground of the detailed area.
    this.roads = roadData && layout
      ? new RoadNetwork(
        roadData.map((r) => (layout.culverts.has(r) ? { ...r, flags: r.flags & ~RoadFlag.Bridge } : r)),
        this.detailBounds,
        layout.decks.map((d) => ({ points: interleave(d.x, d.z), halfWidth: d.halfWidth })),
      )
      : null;
    this.ground = terrainMaterial(photos, shore, this.roads ? roadUniforms(this.roads) : undefined);
    const ground = this.ground.material;
    // 1 km chunks at 8, 16, 32, 64, 128, 256 m (the lidar's 8 m cells only near the camera).
    this.coreChunks = new TerrainChunks(core, meta.lakes, ground, {
      chunkCells: 1_024 / core.cell, lodDistances: [800, 1_500, 3_500, 7_000, 14_000],
    });
    // 4 km chunks at 64, 128, 256 m, with a hole where the core is.
    this.ringChunks = new TerrainChunks(ring, meta.lakes, ground, {
      chunkCells: 64, lodDistances: [5_000, 12_000], hole: this.detailBounds,
    });
    this.coreChunks.group.name = 'terrain (detail)';
    this.ringChunks.group.name = 'terrain (surroundings)';

    this.water = new Water(
      [{ grid: core }, { grid: ring, hole: this.detailBounds }], meta.lakes, this.sky.envMap, this.detailBounds, shore,
      this.mirror.uniforms,
    );
    this.mirror.hidden.push(...this.water.meshes);
    this.mirror.enabled = level.mirror;
    this.root.add(this.coreChunks.group, this.ringChunks.group, ...this.water.meshes, apron(ring), buildDam(terrain.dam, MANSFIELD_DAM));
    const travis = meta.lakes.find((l) => l.name === 'Lake Travis');
    if (!travis) throw new Error('terrain: no Lake Travis');
    this.docks = new Docks([...MARINA_DOCKS, ...OTHER_MARINAS], travis.level, terrain);
    this.docks.setEnvironment(this.sky.envMap);
    this.root.add(this.docks.group);
    this.privateDocks = dockData ? new PrivateDocks(dockData, new Map(meta.lakes.map((l) => [l.id, l.level])), level.buildingRadius) : null;
    if (this.privateDocks) this.root.add(this.privateDocks.group);
    // Before the trees: they keep off anything structureAt names, roofs included.
    this.buildings = buildingData ? new Buildings(buildingData, terrain, travis.level, photos, level.buildingRadius) : null;
    if (this.buildings) this.root.add(this.buildings.group);
    if (this.bridgeMeshes) this.root.add(this.bridgeMeshes.group);
    this.trees = photos ? new Trees(photos, this.roads ? treesKeepOffRoads(this, this.roads, this.bridges ?? undefined) : this, level.trees) : null;
    if (this.trees) this.root.add(this.trees.group);
    scene.add(this.root);
  }

  /** Ground, lake bottom, dam top, dock deck, roof or boat. */
  heightAt(x: number, z: number): number {
    const ground = this.terrain.heightAt(x, z);
    const deck = Math.max(this.docks.deckAt(x, z), this.privateDocks?.layout.deckAt(x, z) ?? -Infinity);
    const roof = this.buildings?.group.visible ? this.buildings.heightAt(x, z) : -Infinity;
    const boat = this.boats ? this.boats.deckAt(x, z) : -Infinity;
    return Math.max(ground, deck, roof, boat);
  }

  /** The lake's level, except under a dock deck (null there: the deck is the surface). */
  waterLevelAt(x: number, z: number): number | null {
    const level = this.terrain.waterLevelAt(x, z);
    if (level === null) return null;
    return this.docks.deckAt(x, z) > level || (this.privateDocks?.layout.deckAt(x, z) ?? -Infinity) > level ? null : level;
  }

  isWater(x: number, z: number): boolean {
    return this.waterLevelAt(x, z) !== null;
  }

  structureAt(x: number, z: number): string | null {
    return (
      this.terrain.structureAt(x, z) ?? this.docks.nameAt(x, z) ?? this.privateDocks?.layout.nameAt(x, z) ??
      (this.buildings?.group.visible ? this.buildings.nameAt(x, z) : null) ?? this.boats?.nameAt(x, z) ?? null
    );
  }

  /** Whether a marina's dock or a private one is at x/z (landing lanes keep clear of them). */
  dockAt(x: number, z: number): boolean {
    return this.docks.deckAt(x, z) > -Infinity || (this.privateDocks?.layout.at(x, z) ?? null) !== null;
  }

  /**
   * The bridge (deck, barriers, piers) or tree a point in the air is inside, or null: decks can be
   * flown under, and the trees count while shown.
   */
  obstacleAt(x: number, y: number, z: number): string | null {
    return this.bridges?.obstacleAt(x, y, z) ?? this.trees?.obstacleAt(x, y, z) ?? null;
  }

  /** Put boats on the lakes (built from this world's water: world/boats.ts), solid from now on. */
  addBoats(boats: Boats): void {
    this.boats = boats;
    this.root.add(boats.group);
  }

  /** The weather the windsocks follow and the lake shows. */
  setWeather(weather: Pick<Weather, 'windAt'> & { gustField?(out?: GustField): GustField }): void {
    this.weather = weather;
  }

  /** Unit vector toward the sun (world space), for shadows. */
  get sunDirection(): Vector3 {
    return this.sky.sunDirection;
  }

  /** The sky as an environment map, for reflections (the lake, the aircraft's metal). */
  get envMap(): Texture {
    return this.sky.envMap;
  }

  /** Aerial photos or painted colors on the ground (painted when the photos didn't load). */
  setGroundLook(look: 'photos' | 'painted'): void {
    this.ground.setPhotos(look === 'photos');
    this.buildings?.setPhotos(look === 'photos');
  }

  /**
   * Graphics quality (core/graphics.ts): the sharp photos, and the trees' and buildings' detail
   * and range. (The picture's pixel ratio is the renderer's: main.ts.)
   */
  setGraphics(quality: GraphicsQuality): void {
    const level = GRAPHICS[quality];
    this.photos?.setSharp(level.sharp);
    this.trees?.setLevel(level.trees);
    this.buildings?.setRange(level.buildingRadius);
    this.privateDocks?.setRange(level.buildingRadius);
    this.mirror.enabled = level.mirror;
  }

  /** Show or hide the trees (they stop updating while hidden). */
  setTrees(on: boolean): void {
    if (this.trees) this.trees.group.visible = on;
  }

  /** Show or hide the houses and buildings (hidden ones aren't solid either). */
  setBuildings(on: boolean): void {
    if (this.buildings) this.buildings.group.visible = on;
  }

  /** Paint the roads on the ground or not (trees keep off them either way: the photo shows them). */
  setRoads(on: boolean): void {
    this.ground.setRoads(on);
  }

  /** Whether the aerial photos loaded, and the credit line to show for them. */
  get photoCredit(): string | null {
    return this.photos?.meta.credit ?? null;
  }

  update(dt: number, camera: PerspectiveCamera): void {
    this.photos?.update(camera.position);
    if (this.trees?.group.visible) this.trees.update(camera.position);
    if (this.buildings?.group.visible) this.buildings.update(camera.position);
    this.sky.update(camera.position);
    this.water.update(dt, this.weather, this);
    this.docks.update(dt, this.weather, camera.position);
    this.privateDocks?.update(camera.position);
    this.coreChunks.update(camera);
    this.ringChunks.update(camera);
  }

  /**
   * Draw the lake's mirror image for this camera (on high graphics; else nothing): each frame, after
   * update and before the frame itself. The sky dome is moved to the mirror camera for it, and the
   * near trees and the slips' boats are drawn in their cheaper forms.
   */
  renderMirror(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    const p = camera.position;
    let level = this.mirror.enabled ? this.mirrorLevel(p.x, p.z) : null;
    // Over the hills with no lake in sight, no mirror (and its cost).
    if (level !== null && waterInView(camera, level, this.terrain)) this.mirrorHold = MIRROR_HOLD;
    else if (this.mirrorHold > 0) this.mirrorHold--;
    if (this.mirrorHold === 0) level = null;
    this.mirror.render(renderer, this.scene, camera, level, {
      before: (mirror) => {
        this.sky.update(mirror.position);
        if (this.trees?.group.visible) this.trees.mirrorDetail(true);
        this.docks.mirrorDetail(true);
      },
      after: () => {
        this.sky.update(p);
        this.trees?.mirrorDetail(false);
        this.docks.mirrorDetail(false);
      },
    });
  }

  /** The level of the lake under (x, z), else of the nearest one out to the last MIRROR_RINGS (null: none). */
  private mirrorLevel(x: number, z: number): number | null {
    const at = this.mirrorAt;
    if (Math.hypot(x - at.x, z - at.z) < MIRROR_RECHECK) return at.level;
    at.x = x;
    at.z = z;
    at.level = this.terrain.waterLevelAt(x, z);
    for (const r of MIRROR_RINGS) {
      for (let k = 0; k < 16 && at.level === null; k++) {
        const a = (k / 16) * Math.PI * 2;
        at.level = this.terrain.waterLevelAt(x + r * Math.cos(a), z + r * Math.sin(a));
      }
    }
    return at.level;
  }

  /** Terrain triangles drawn now (before frustum culling). */
  get triangles(): number {
    return this.coreChunks.triangles + this.ringChunks.triangles;
  }
}

/** A flat skirt of land from the ring's edge out to the haze, so the world never ends in sky. */
function apron(ring: TerrainGrid): Mesh {
  // At the ring edge's typical height: it is 14+ km from the flying area, deep in the haze.
  const edge: number[] = [];
  for (let i = 0; i < ring.nx; i++) edge.push(ring.vertex(i, 0), ring.vertex(i, ring.nz - 1));
  for (let j = 0; j < ring.nz; j++) edge.push(ring.vertex(0, j), ring.vertex(ring.nx - 1, j));
  edge.sort((p, q) => p - q);
  const y = edge[edge.length >> 1] - 10;
  const a = { minX: ring.minX, maxX: ring.maxX, minZ: ring.minZ, maxZ: ring.maxZ };
  const b = { minX: a.minX - APRON_REACH, maxX: a.maxX + APRON_REACH, minZ: a.minZ - APRON_REACH, maxZ: a.maxZ + APRON_REACH };
  // Four strips around the ring: north, south, west, east.
  const rects = [
    [b.minX, b.minZ, b.maxX, a.minZ], [b.minX, a.maxZ, b.maxX, b.maxZ],
    [b.minX, a.minZ, a.minX, a.maxZ], [a.maxX, a.minZ, b.maxX, a.maxZ],
  ];
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, z0, x1, z1] of rects) {
    const v = pos.length / 3;
    pos.push(x0, y, z0, x1, y, z0, x0, y, z1, x1, y, z1);
    idx.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geometry.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  geometry.setIndex(idx);
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ color: new Color(0x5d6340) }));
  mesh.name = 'apron';
  return mesh;
}

/** x and z arrays as one array of x, z pairs. */
function interleave(x: Float32Array, z: Float32Array): Float32Array {
  const out = new Float32Array(x.length * 2);
  for (let i = 0; i < x.length; i++) {
    out[2 * i] = x[i];
    out[2 * i + 1] = z[i];
  }
  return out;
}
