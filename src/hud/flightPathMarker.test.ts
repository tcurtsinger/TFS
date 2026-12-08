import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { pathHitsSurface } from './flightPathMarker';

/** A lake at 200 m with a 260 m hill east of x = 1,000. */
const world = {
  heightAt: (x: number) => (x > 1_000 ? 260 : 150),
  waterLevelAt: (x: number) => (x > 1_000 ? null : 200),
};

describe('pathHitsSurface', () => {
  it('finds where a descending path meets the water', () => {
    // 30 m up, gliding 1 in 10 toward +x: the water is 300 m ahead.
    const dir = new Vector3(10, -1, 0).normalize();
    const hit = pathHitsSurface(world, new Vector3(0, 230, 0), dir, new Vector3())!;
    expect(hit.x).toBeCloseTo(300, 0);
    expect(hit.y).toBeCloseTo(200, 1);
  });

  it('finds a hill before the water', () => {
    const dir = new Vector3(10, -0.5, 0).normalize();
    const hit = pathHitsSurface(world, new Vector3(0, 300, 0), dir, new Vector3())!;
    expect(hit.x).toBeGreaterThan(1_000);
    expect(hit.x).toBeLessThan(1_020);
  });

  it('gives nothing when climbing, level, or reaching past 3 km', () => {
    expect(pathHitsSurface(world, new Vector3(0, 230, 0), new Vector3(1, 0, 0), new Vector3())).toBeNull();
    expect(pathHitsSurface(world, new Vector3(0, 230, 0), new Vector3(1, 0.1, 0).normalize(), new Vector3())).toBeNull();
    const shallow = new Vector3(-1, -0.001, 0).normalize();
    expect(pathHitsSurface(world, new Vector3(0, 230, 0), shallow, new Vector3())).toBeNull();
  });
});
