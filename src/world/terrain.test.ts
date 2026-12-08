import { describe, expect, it } from 'vitest';
import { MeshBasicMaterial, PerspectiveCamera, type Mesh } from 'three';
import { BANK, LAKE_ID, TerrainGrid, decodeGrid, type TerrainMeta } from './terrainData';
import { bakedTerrain } from './bakedTerrain.testutil';
import { MANSFIELD_DAM } from './damGeometry';
import { TerrainChunks } from './terrainChunks';
import { geoToWorld } from '../core/geo';
import { FloatUltralight, START } from '../aircraft/floatUltralight';
import type { World } from '../core/contracts';
import { PHYSICS_DT } from '../core/loop';
import { CalmWeather } from '../weather/calmWeather';

/** Deterministic pseudo-random numbers in 0..1. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

describe('TerrainGrid.heightAt', () => {
  it('lies on the triangles of the finest terrain mesh', () => {
    const rand = rng(7);
    const nx = 17, nz = 13;
    const heights = Float32Array.from({ length: nx * nz }, () => 150 + rand() * 150);
    const grid = new TerrainGrid(-100, 40, 16, nx, nz, heights, new Uint8Array(nx * nz));
    const chunks = new TerrainChunks(grid, [], new MeshBasicMaterial(), { chunkCells: 8, lodDistances: [1e9] });
    const camera = new PerspectiveCamera();
    camera.position.set(0, 500, 0);
    chunks.update(camera);

    const triangles: number[][] = [];
    for (const child of chunks.group.children) {
      const mesh = child as Mesh;
      const p = mesh.geometry.getAttribute('position');
      const index = mesh.geometry.index!;
      for (let t = 0; t < index.count; t += 3) {
        const v = [0, 1, 2].map((k) => index.getX(t + k));
        triangles.push(v.flatMap((i) => [p.getX(i) + mesh.position.x, p.getY(i), p.getZ(i) + mesh.position.z]));
      }
    }
    let checked = 0;
    for (let n = 0; n < 2000; n++) {
      const x = grid.minX + rand() * (grid.maxX - grid.minX);
      const z = grid.minZ + rand() * (grid.maxZ - grid.minZ);
      for (const [ax, ay, az, bx, by, bz, cx, cy, cz] of triangles) {
        const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
        if (Math.abs(det) < 1e-9) continue; // skirts are vertical
        const l1 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
        const l2 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
        const l3 = 1 - l1 - l2;
        if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
        expect(grid.heightAt(x, z)).toBeCloseTo(l1 * ay + l2 * by + l3 * cy, 3);
        checked++;
        break;
      }
    }
    expect(checked).toBe(2000);
  });

  it('clamps to the edge outside the grid', () => {
    const grid = new TerrainGrid(0, 0, 10, 2, 2, Float32Array.from([1, 2, 3, 4]), new Uint8Array(4));
    expect(grid.heightAt(-50, -50)).toBe(1);
    expect(grid.heightAt(50, 50)).toBe(4);
  });
});

describe('decodeGrid', () => {
  it('undoes the bake encoding (centimeters, delta-coded along rows)', () => {
    const meta = { heightScale: 0.01, heightOffset: 0 } as TerrainMeta;
    const cm = [19623, 19700, 15000, 30000, 30001, 12345];
    const delta = new Uint16Array(6);
    for (let j = 0; j < 2; j++) for (let i = 0; i < 3; i++) delta[j * 3 + i] = (cm[j * 3 + i] - (i ? cm[j * 3 + i - 1] : 0)) & 0xffff;
    const g = decodeGrid(meta, { minX: 0, minZ: 0, cell: 1, nx: 3, nz: 2 } as TerrainMeta['grids']['core'], delta.buffer, new Uint8Array(6).buffer);
    expect(Array.from(g.heights, (h) => Math.round(h * 100))).toEqual(cm);
  });
});

describe('baked Lake Travis terrain', async () => {
  const terrain = await bakedTerrain();
  const travis = terrain.meta.lakes.find((l) => l.name === 'Lake Travis')!;
  const austin = terrain.meta.lakes.find((l) => l.name === 'Lake Austin')!;
  const at = (lat: number, lon: number) => geoToWorld(lat, lon);

  it('has Lake Travis full (681 ft) and Lake Austin at its usual 492.8 ft', () => {
    expect(travis.level).toBeCloseTo(681 * 0.3048, 2);
    expect(travis.fullPool).toBe(travis.level);
    // In the lidar's datum (~0.25 m under the lake gauges', as Lake Travis shows).
    expect(austin.level).toBeCloseTo(150, 1);
  });

  it('is the lidar at 8 m in the detailed area', () => {
    expect(terrain.core.cell).toBe(8);
    expect(terrain.meta.source).toMatch(/3DEP 1 m lidar/);
  });

  it('puts the aircraft start over open Lake Travis', () => {
    expect(terrain.waterLevelAt(START.x, START.z)).toBe(travis.level);
    expect(terrain.heightAt(START.x, START.z)).toBeLessThan(travis.level - 10);
  });

  it('finds the lakes and the land where they are', () => {
    const hudsonBend = at(30.42, -97.95);
    expect(terrain.waterLevelAt(hudsonBend.x, hudsonBend.z)).toBe(travis.level);
    // Lake Austin, in the gorge just below Mansfield Dam and downstream.
    const belowDam = at(30.3895, -97.9115);
    expect(terrain.waterLevelAt(belowDam.x, belowDam.z)).toBe(austin.level);
    const downstream = at(30.343, -97.885);
    expect(terrain.waterLevelAt(downstream.x, downstream.z)).toBe(austin.level);
    // Dry hills: the Pace Bend peninsula and the ridge south of Lakeway.
    for (const [lat, lon] of [[30.466, -98.02], [30.345, -97.98]]) {
      const p = at(lat, lon);
      expect(terrain.waterLevelAt(p.x, p.z)).toBeNull();
      expect(terrain.heightAt(p.x, p.z)).toBeGreaterThan(travis.level + 10);
    }
  });

  it('keeps every lake bottom under its surface and banks between the water and full pool', () => {
    const levels = new Map(terrain.meta.lakes.map((l) => [l.id, l]));
    for (const grid of [terrain.core, terrain.ring]) {
      for (let k = 0; k < grid.water.length; k++) {
        const w = grid.water[k];
        if (!w) continue;
        const lake = levels.get(w & LAKE_ID)!;
        if (w & BANK) {
          expect(grid.heights[k]).toBeLessThanOrEqual(lake.fullPool! + 0.01);
        } else if (grid.heights[k] >= lake.level - 0.5) {
          throw new Error(`lake cell ${k} at ${grid.heights[k]} m is not below ${lake.name} (${lake.level} m)`);
        }
      }
    }
  });

  describe('Mansfield Dam', () => {
    const { crest, crestWidth, downstreamSlope, base } = MANSFIELD_DAM;
    const toe = crestWidth + (crest - base) * downstreamSlope;
    const face = (offset: number) => crest - (offset - crestWidth) / downstreamSlope;
    const { line } = terrain.dam;
    /** World x/z `fraction` of the way along the dam line (by vertex) and `offset` m downstream of it. */
    const onDam = (fraction: number, offset: number) => {
      const s = fraction * (line.length - 1), i = Math.min(line.length - 2, Math.floor(s)), t = s - i;
      const a = line[i], b = line[i + 1], len = Math.hypot(b.x - a.x, b.z - a.z);
      const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len; // downstream
      return { x: a.x + (b.x - a.x) * t + nx * offset, z: a.z + (b.z - a.z) * t + nz * offset };
    };
    // Away from the abutments, whose hillsides the data keeps.
    const along = Array.from({ length: 81 }, (_, n) => 0.1 + n * 0.01);

    it('has a dry crest at 750 ft that heightAt treats as ground', () => {
      for (const f of along) {
        for (const o of [0.5, crestWidth / 2, crestWidth - 0.5]) {
          const p = onDam(f, o);
          expect(terrain.heightAt(p.x, p.z)).toBeCloseTo(crest, 3);
          expect(terrain.waterLevelAt(p.x, p.z)).toBeNull();
        }
      }
    });

    it('holds Lake Travis right up against its lake side', () => {
      for (const f of along) {
        for (const o of [-1, -4, -8, -30]) {
          const p = onDam(f, o);
          expect(terrain.waterLevelAt(p.x, p.z), `${f.toFixed(2)} ${o}`).toBe(travis.level);
        }
      }
    });

    it('shows its downstream face above the ground, most of it over the gorge', () => {
      for (const f of along.filter((f) => f >= 0.15 && f <= 0.85)) {
        // Over the gorge (the north half) the face shows down to ~175 m; south of it, the ground
        // below the dam is a high bench (the switchyard, ~205-211 m) and only the upper face shows.
        for (const o of f <= 0.45 ? [crestWidth + 5, 25, 40, 50] : [crestWidth + 5, 20]) {
          const p = onDam(f, o);
          expect(terrain.core.heightAt(p.x, p.z), `${f.toFixed(2)} ${o}`).toBeLessThan(face(o));
          expect(terrain.heightAt(p.x, p.z)).toBeCloseTo(face(o), 3);
          expect(terrain.waterLevelAt(p.x, p.z)).toBeNull();
        }
      }
    });

    it('has no trench along its foot', () => {
      for (const f of along.filter((f) => f < 0.4 || f > 0.5)) { // not the spillway channel
        const foot = onDam(f, toe - 4), past = onDam(f, toe + 20);
        expect(terrain.core.heightAt(foot.x, foot.z), f.toFixed(2)).toBeGreaterThan(terrain.core.heightAt(past.x, past.z) - 10);
      }
    });

    it('is named as a structure on its crest and face, and nowhere else', () => {
      for (const f of along.filter((f) => f >= 0.15 && f <= 0.85)) {
        for (const o of [0.5, crestWidth / 2, crestWidth + 5]) {
          const p = onDam(f, o);
          expect(terrain.structureAt(p.x, p.z), `${f.toFixed(2)} ${o}`).toBe('Mansfield Dam');
        }
        const lake = onDam(f, -30);
        expect(terrain.structureAt(lake.x, lake.z)).toBeNull();
      }
      expect(terrain.structureAt(START.x, START.z)).toBeNull();
      const hills = geoToWorld(30.42, -97.95);
      expect(terrain.structureAt(hills.x, hills.z)).toBeNull();
    });

    it('is what a crash into its lake face is blamed on', () => {
      const world: World = {
        bounds: terrain.bounds,
        heightAt: (x, z) => terrain.heightAt(x, z),
        waterLevelAt: (x, z) => terrain.waterLevelAt(x, z),
        isWater: (x, z) => terrain.waterLevelAt(x, z) !== null,
        structureAt: (x, z) => terrain.structureAt(x, z),
        update: () => {},
      };
      // 200 m up the lake from the middle of the dam, 15 m below the crest, flying straight at it.
      const p = onDam(0.3, -200), q = onDam(0.3, 0);
      const heading = Math.atan2(q.x - p.x, -(q.z - p.z));
      const a = new FloatUltralight(world);
      a.placeAt(world, p.x, p.z, heading, crest - 15);
      a.state.velocity.set(Math.sin(heading) * 22, 0, -Math.cos(heading) * 22);
      const calm = new CalmWeather();
      const controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0.7, brake: 0 };
      for (let i = 0; i < 20 / PHYSICS_DT && !a.state.crashed; i++) a.step(PHYSICS_DT, controls, world, calm);
      expect(a.state.crashed).toBe(true);
      expect(a.state.crashReason).toMatch(/hit Mansfield Dam$/);
    });

    it('lets Lake Austin start at the foot of the spillway', () => {
      const p = onDam(0.45, toe - 8);
      expect(terrain.waterLevelAt(p.x, p.z)).toBe(austin.level);
    });
  });

  it('meets the ring on the same heights along the edge of the detailed area', () => {
    const { core, ring } = terrain;
    for (let x = core.minX; x <= core.maxX; x += ring.cell) {
      for (const z of [core.minZ, core.maxZ]) expect(ring.heightAt(x, z)).toBeCloseTo(core.heightAt(x, z), 3);
    }
    for (let z = core.minZ; z <= core.maxZ; z += ring.cell) {
      for (const x of [core.minX, core.maxX]) expect(ring.heightAt(x, z)).toBeCloseTo(core.heightAt(x, z), 3);
    }
  });
});
