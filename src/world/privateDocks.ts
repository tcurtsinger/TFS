/**
 * The lakes' private boat docks (dockData.ts, found on the 2019 state photos by tools/bake-docks):
 * boathouses with a gabled roof in the photo's colour on posts over a U-shaped deck, and open decks.
 * One instanced mesh per part per 2 km tile, drawn within the buildings' range of the camera.
 *
 * They're solid: `deckAt` gives a dock's top (its roof, or an open deck) for the world's `heightAt`,
 * and the water under a dock isn't open water (`waterLevelAt` is null there), so the landing picker
 * and the boats' chart keep off them.
 */
import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion,
  SRGBColorSpace, Vector3,
} from 'three';
import { GRAPHICS } from '../core/graphics';
import { decodeDocks, type PrivateDock } from './dockData';

/** Deck top over the lake, roof eaves and ridge over the lake, m. */
export const DOCK_DECK = 0.5;
export const DOCK_EAVE = 3.4;
export const DOCK_RIDGE = 4.4;
/** Lookup grid and drawing tiles, m. */
const CELL = 64;
const TILE = 2048;
/** Deck boards and posts. */
const WOOD = 0x8b8378;

/** A dock's footprint: centre, unit direction out from the shore, half length and half width. */
interface Footprint {
  dock: PrivateDock;
  x: number;
  z: number;
  ux: number;
  uz: number;
  half: number;
  halfWidth: number;
  top: number;
}

/** Where each dock is, for `deckAt` and the boats (no three.js). */
export class DockLayout {
  readonly footprints: readonly Footprint[];
  private readonly cells = new Map<number, Footprint[]>();

  /** `levels`: each lake's level by id (terrain.json `lakes`). */
  constructor(docks: readonly PrivateDock[], levels: ReadonlyMap<number, number>) {
    const fps: Footprint[] = [];
    for (const d of docks) {
      const level = levels.get(d.lake);
      if (level === undefined) continue;
      fps.push({
        dock: d, x: d.x, z: d.z, ux: Math.cos(d.heading), uz: Math.sin(d.heading), half: d.length / 2, halfWidth: d.width / 2,
        top: level + (d.covered ? DOCK_RIDGE : DOCK_DECK),
      });
    }
    this.footprints = fps;
    for (const f of fps) {
      const r = Math.hypot(f.half, f.halfWidth);
      for (let j = Math.floor((f.z - r) / CELL); j <= Math.floor((f.z + r) / CELL); j++) {
        for (let i = Math.floor((f.x - r) / CELL); i <= Math.floor((f.x + r) / CELL); i++) {
          const key = cellKey(i, j);
          const list = this.cells.get(key);
          if (list) list.push(f);
          else this.cells.set(key, [f]);
        }
      }
    }
  }

  /** The dock at (x, z), or null. */
  at(x: number, z: number): Footprint | null {
    const list = this.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!list) return null;
    for (const f of list) {
      const dx = x - f.x, dz = z - f.z;
      if (Math.abs(dx * f.ux + dz * f.uz) <= f.half && Math.abs(-dx * f.uz + dz * f.ux) <= f.halfWidth) return f;
    }
    return null;
  }

  /** A dock's top (roof ridge or deck, m MSL) at (x, z), or -Infinity. */
  deckAt(x: number, z: number): number {
    return this.at(x, z)?.top ?? -Infinity;
  }

  /** "a boathouse" or "a boat dock" at (x, z), or null. */
  nameAt(x: number, z: number): string | null {
    const f = this.at(x, z);
    return f ? (f.dock.covered ? 'a boathouse' : 'a boat dock') : null;
  }

  /** Each dock as a circle round it (x, z, radius), for the boats' chart. */
  circles(): { x: number; z: number; radius: number }[] {
    return this.footprints.map((f) => ({ x: f.x, z: f.z, radius: Math.hypot(f.half, f.halfWidth) }));
  }
}

function cellKey(i: number, j: number): number {
  return (i + 32768) * 65536 + (j + 32768);
}

/** The docks drawn: the layout plus instanced meshes per tile. */
export class PrivateDocks {
  readonly group = new Group();
  readonly layout: DockLayout;
  readonly triangles: number;
  private readonly tiles: { group: Group; minX: number; minZ: number }[] = [];
  private readonly wood: MeshLambertMaterial;
  private readonly roof: MeshLambertMaterial;
  private range: number;

  constructor(docks: readonly PrivateDock[], levels: ReadonlyMap<number, number>, range = GRAPHICS.high.buildingRadius) {
    this.group.name = 'private docks';
    this.layout = new DockLayout(docks, levels);
    this.range = range;
    this.wood = new MeshLambertMaterial({ color: WOOD });
    this.wood.name = 'dock wood';
    this.roof = new MeshLambertMaterial({ color: 0xffffff });
    this.roof.name = 'dock roofs';
    const frame = { covered: boathouseFrame(), open: openDeck() }, roof = gableRoof();
    const byTile = new Map<string, Footprint[]>();
    for (const f of this.layout.footprints) {
      const key = `${Math.floor(f.x / TILE)}_${Math.floor(f.z / TILE)}`;
      const list = byTile.get(key);
      if (list) list.push(f);
      else byTile.set(key, [f]);
    }
    const m = new Matrix4(), q = new Quaternion(), p = new Vector3(), s = new Vector3(), up = new Vector3(0, 1, 0), c = new Color();
    let triangles = 0;
    for (const [key, list] of byTile) {
      const [i, j] = key.split('_').map(Number);
      const tile = new Group();
      tile.name = `docks ${key}`;
      const covered = list.filter((f) => f.dock.covered), open = list.filter((f) => !f.dock.covered);
      const place = (f: Footprint) => {
        q.setFromAxisAngle(up, -Math.atan2(f.uz, f.ux));
        p.set(f.x, f.top - (f.dock.covered ? DOCK_RIDGE : DOCK_DECK), f.z);
        s.set(f.half * 2, 1, f.halfWidth * 2);
        return m.compose(p, q, s);
      };
      for (const [geometry, fs, material, colored] of [
        [frame.covered, covered, this.wood, false], [frame.open, open, this.wood, false], [roof, covered, this.roof, true],
      ] as const) {
        if (!fs.length) continue;
        const mesh = new InstancedMesh(geometry, material, fs.length);
        fs.forEach((f, n) => {
          mesh.setMatrixAt(n, place(f));
          if (colored) mesh.setColorAt(n, c.setRGB(f.dock.color[0] / 255, f.dock.color[1] / 255, f.dock.color[2] / 255, SRGBColorSpace));
        });
        mesh.computeBoundingSphere();
        tile.add(mesh);
        triangles += (geometry.getAttribute('position').count / 3) * fs.length;
      }
      this.group.add(tile);
      this.tiles.push({ group: tile, minX: i * TILE, minZ: j * TILE });
    }
    this.triangles = triangles;
  }

  /** Draw tiles within this many metres of the camera (the buildings' range for the graphics level). */
  setRange(radius: number): void {
    this.range = radius;
  }

  update(camera: { x: number; z: number }): void {
    for (const t of this.tiles) {
      const dx = Math.max(t.minX - camera.x, 0, camera.x - (t.minX + TILE)), dz = Math.max(t.minZ - camera.z, 0, camera.z - (t.minZ + TILE));
      t.group.visible = Math.hypot(dx, dz) <= this.range;
    }
  }

  dispose(): void {
    for (const t of this.tiles) for (const mesh of t.group.children as InstancedMesh[]) mesh.dispose();
    this.wood.dispose();
    this.roof.dispose();
  }
}

/** Load public/docks (from tools/bake-docks). */
export async function loadDocks(baseUrl: string): Promise<PrivateDock[]> {
  const res = await fetch(`${baseUrl}docks.bin`);
  if (!res.ok) throw new Error(`docks: HTTP ${res.status}`);
  return decodeDocks(new Uint8Array(await res.arrayBuffer()));
}

// Unit shapes: x out from the shore over [-0.5, 0.5], z across over [-0.5, 0.5], y in metres over the lake.

type Box = [x0: number, x1: number, z0: number, z1: number, y0: number, y1: number];

/** Boxes without bottoms, as one geometry. */
function boxes(list: readonly Box[]): BufferGeometry {
  const pos: number[] = [], nrm: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    for (const v of [a, b, c, a, c, d]) pos.push(...v), nrm.push(...n);
  };
  for (const [x0, x1, z0, z1, y0, y1] of list) {
    quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0]);
    quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], [1, 0, 0]);
    quad([x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0], [-1, 0, 0]);
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(nrm), 3));
  return g;
}

/** A boathouse's deck (a U round the slip, open to the lake) and four corner posts. */
function boathouseFrame(): BufferGeometry {
  const y0 = DOCK_DECK - 0.35, y1 = DOCK_DECK, side = 0.16, back = 0.14, post = 0.035;
  return boxes([
    [-0.5, -0.5 + back, -0.5, 0.5, y0, y1],
    [-0.5 + back, 0.5, -0.5, -0.5 + side, y0, y1],
    [-0.5 + back, 0.5, 0.5 - side, 0.5, y0, y1],
    ...[-0.47, 0.47 - post].flatMap((x): Box[] => [-0.47, 0.47 - post].map((z): Box => [x, x + post, z, z + post, y1, DOCK_EAVE])),
  ]);
}

/** An open deck: a plain platform. */
function openDeck(): BufferGeometry {
  return boxes([[-0.5, 0.5, -0.5, 0.5, DOCK_DECK - 0.35, DOCK_DECK]]);
}

/** A gabled roof along the dock, with a little overhang: two slopes and the gable ends. */
function gableRoof(): BufferGeometry {
  const e = 0.54, w = 0.56;
  const pos: number[] = [], nrm: number[] = [];
  const slope = Math.atan2(DOCK_RIDGE - DOCK_EAVE, w);
  const ny = Math.cos(slope), nz = Math.sin(slope);
  const tri = (a: number[], b: number[], c: number[], n: number[]) => {
    for (const v of [a, b, c]) pos.push(...v), nrm.push(...n);
  };
  // Slopes (the normals assume a square dock; they're close enough when stretched).
  for (const sgn of [1, -1]) {
    const n = [0, ny, sgn * nz];
    const a = [-e, DOCK_EAVE, sgn * w], b = [e, DOCK_EAVE, sgn * w], c = [e, DOCK_RIDGE, 0], d = [-e, DOCK_RIDGE, 0];
    if (sgn > 0) {
      tri(a, b, c, n);
      tri(a, c, d, n);
    } else {
      tri(a, c, b, n);
      tri(a, d, c, n);
    }
  }
  // Gable ends.
  tri([e, DOCK_EAVE, -w], [e, DOCK_RIDGE, 0], [e, DOCK_EAVE, w], [1, 0, 0]);
  tri([-e, DOCK_EAVE, w], [-e, DOCK_RIDGE, 0], [-e, DOCK_EAVE, -w], [-1, 0, 0]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(Float32Array.from(pos), 3));
  g.setAttribute('normal', new BufferAttribute(Float32Array.from(nrm), 3));
  return g;
}
