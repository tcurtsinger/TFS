import { describe, expect, it } from 'vitest';
import { InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { GRAPHICS } from '../core/graphics';
import type { GroundPhotos } from './photos';
import { CEDAR, LIVE_OAK, TREE_STRIDE, Trees, type TreeSet } from './trees';
import { STRIKE_CELL, TreeGrid, insideTree } from './treeStrikes';

/** A set of trees: x, base y, z, width, height, kind. */
function set(trees: [number, number, number, number, number, number][]): TreeSet {
  const data = new Float32Array(trees.length * TREE_STRIDE);
  trees.forEach(([x, y, z, w, h, kind], k) => data.set([x, y, z, w, h, 0, 0.3, 0.4, 0.3, kind], k * TREE_STRIDE));
  return { count: trees.length, data };
}

describe('the shape of a tree you can hit', () => {
  it('is a live oak: a broad crown on a trunk, with air under the crown', () => {
    // A 10 m wide, 7 m tall oak standing at y = 100.
    const oak = new TreeGrid(set([[0, 100, 0, 10, 7, LIVE_OAK]]), false);
    expect(oak.hit(0, 100 + 0.56 * 7, 0, 1)).toBe(true); // the middle of the crown
    expect(oak.hit(3, 104, 0, 1)).toBe(true); // well inside it
    expect(oak.hit(3.7, 102, 0, 1)).toBe(false); // under the crown, beside the trunk: air
    expect(oak.hit(0.3, 101, 0, 1)).toBe(true); // the trunk
    expect(oak.hit(0, 107.2, 0, 1)).toBe(false); // over the top
    expect(oak.hit(5.5, 104, 0, 1)).toBe(false); // past its side
  });

  it('is a cedar: tapering to the top and skirted near the ground', () => {
    // 6.5 m wide, 7.5 m tall.
    expect(insideTree(0, 0.5, 0, false, false)).toBe(true);
    expect(insideTree(0.3, 0.5, 0, false, false)).toBe(true);
    // Low on its skirt: close in, yes; 2 m out, no.
    expect(insideTree(0.8 / 6.5, 0.5 / 7.5, 0, false, false)).toBe(true);
    expect(insideTree(2 / 6.5, 0.5 / 7.5, 0, false, false)).toBe(false);
    // Narrower near the top than in the middle.
    expect(insideTree(0.25, 0.5, 0, false, false)).toBe(true);
    expect(insideTree(0.25, 0.85, 0, false, false)).toBe(false);
  });

  it('is a double cone with no trunk for the far crowns', () => {
    expect(insideTree(0, 0.5, 0, false, true)).toBe(true);
    // An oak's octahedron: no trunk under it.
    expect(insideTree(0.01, 0.1, 0, true, true)).toBe(false);
    // Slimmer than the round crown between its points.
    expect(insideTree(0.2, 0.75, 0, false, false)).toBe(true);
    expect(insideTree(0.2, 0.75, 0, false, true)).toBe(false);
  });
});

describe('a grid of trees', () => {
  it('finds a crown reaching across into the next cells, and only the trees on screen', () => {
    // An oak 20 m wide, its trunk just inside the first cell: its crown reaches into the next one.
    const g = new TreeGrid(set([[STRIKE_CELL - 1, 0, 5, 20, 10, LIVE_OAK], [100, 0, 100, 6, 7, CEDAR]]), false);
    expect(g.hit(STRIKE_CELL + 6, 6, 5, 2)).toBe(true);
    expect(g.hit(100, 3.5, 100, 2)).toBe(true);
    // A set is in rank order and a tile draws its first trees: the cedar isn't drawn with only one.
    expect(g.hit(100, 3.5, 100, 1)).toBe(false);
    expect(g.hit(STRIKE_CELL + 6, 6, 5, 0)).toBe(false);
    // Off the grid altogether.
    expect(g.hit(-500, 3, -500, 2)).toBe(false);
  });
});

describe('trees in the world are solid', () => {
  // The detailed area: a row of four 1 km tiles of woods; the ring photo (32 m) round it, woods too.
  const px = 256;
  const woods = new Uint8Array(px * px * 4);
  for (let k = 0; k < px * px; k++) woods.set([52, 66, 46, 255], k * 4);
  const photos = {
    meta: {
      core: { minX: 0, minZ: 0, tiles: { size: 1024, px, nx: 4, nz: 1 } },
      ring: { minX: -8192, minZ: -8192, maxX: 12288, maxZ: 9216, width: 640, height: 544, file: 'ring.jpg' },
    },
    tilePixels: () => woods,
    overviewPixels: (_x: number, _z: number, size: number) => ({ pixels: woods, px: size / 8 }),
    ringPixels: (_x: number, _z: number, size: number) => ({ pixels: woods, px: size / 32 }),
  } as unknown as GroundPhotos;
  const land = { heightAt: () => 250, waterLevelAt: () => null, structureAt: () => null };

  /** The middle of the crown of the first tree drawn by a mesh of this name nearest (x, z). */
  const crownNear = (t: Trees, name: string, x: number, z: number) => {
    const m = new Matrix4(), p = new Vector3(), q = new Quaternion(), s = new Vector3();
    let best: Vector3 | null = null;
    for (const mesh of t.group.children as InstancedMesh[]) {
      if (mesh.name !== name) continue;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        m.decompose(p, q, s);
        const at = new Vector3(p.x, p.y + 0.55 * s.y, p.z);
        if (!best || Math.hypot(at.x - x, at.z - z) < Math.hypot(best.x - x, best.z - z)) best = at;
      }
    }
    return best!;
  };

  it('in the detailed area and on the hills past it, while shown', () => {
    const trees = new Trees(photos, land, GRAPHICS.high.trees);
    const camera = new Vector3(100, 400, 500);
    for (let k = 0; k < 80; k++) trees.update(camera);
    const near = crownNear(trees, 'trees (tile)', 120, 500);
    expect(trees.obstacleAt(near.x, near.y, near.z)).toBe('a tree');
    expect(trees.obstacleAt(near.x, near.y + 30, near.z)).toBeNull();
    // Past the detailed area's west edge, the ring's trees stand round the aircraft too.
    const ring = crownNear(trees, 'trees (ring block)', -150, 500);
    expect(ring.x).toBeLessThan(0);
    expect(trees.obstacleAt(ring.x, ring.y, ring.z)).toBe('a tree');
    // Hidden trees (Settings) aren't there to hit.
    trees.group.visible = false;
    expect(trees.obstacleAt(near.x, near.y, near.z)).toBeNull();
  });
});
