import { describe, expect, it } from 'vitest';
import {
  centroid, edgeDistance, hipRoof, inside, maxInset, offsetRing, roofPieces, selfIntersects, signedArea, simplify, wound, type HipRoof,
} from './footprint';
import { decodeTile, encodeTile, heightOf, Kind, kindOf, Roof, roofOf, type Footprint } from './buildingData';

/** A 10 x 6 m rectangle, wound as footprint.ts wants. */
const rect = (x = 0, z = 0, w = 10, d = 6) => wound([x, z, x + w, z, x + w, z + d, x, z + d]);
/** An L: 10 x 10 with the 5 x 5 corner at +x +z cut out. */
const ell = () => wound([0, 0, 10, 0, 10, 5, 5, 5, 5, 10, 0, 10]);

describe('footprint geometry', () => {
  it('winds rings one way and measures them', () => {
    const cw = [0, 0, 0, 6, 10, 6, 10, 0];
    expect(signedArea(cw)).toBeLessThan(0);
    expect(signedArea(wound(cw))).toBeCloseTo(60);
    expect(centroid(rect())).toEqual({ x: 5, z: 3 });
  });

  it('knows inside from outside, and the distance to the nearest wall', () => {
    expect(inside(ell(), 2, 2)).toBe(true);
    expect(inside(ell(), 8, 8)).toBe(false);
    expect(edgeDistance(rect(), 5, 3)).toBeCloseTo(3);
    expect(edgeDistance(rect(), 1, 3)).toBeCloseTo(1);
  });

  it('simplifies away extra points on straight walls and tiny jogs, keeping the corners', () => {
    const noisy = wound([0, 0, 5, 0.05, 10, 0, 10, 3, 10.1, 3.02, 10, 6, 0, 6]);
    expect(simplify(noisy, 0.3)).toHaveLength(8);
    expect(signedArea(simplify(noisy, 0.3))).toBeCloseTo(60, 0);
  });

  it('insets to a ridge: half the short side for a rectangle, and the L to its arms', () => {
    expect(maxInset(rect())).toBeCloseTo(3);
    expect(maxInset(ell())).toBeCloseTo(2.5);
    const ridge = offsetRing(rect(), 2.9);
    expect(signedArea(ridge)).toBeGreaterThan(0);
    expect(signedArea(ridge)).toBeCloseTo((10 - 5.8) * (6 - 5.8));
    expect(selfIntersects(offsetRing(ell(), 2.4))).toBe(false);
    // Outward for the eaves.
    expect(signedArea(offsetRing(rect(), -0.5))).toBeCloseTo(11 * 7);
  });

  it('finds crossing edges', () => {
    expect(selfIntersects([0, 0, 10, 0, 0, 10, 10, 10])).toBe(true);
    expect(selfIntersects(rect())).toBe(false);
  });
});

describe('hip roofs', () => {
  /**
   * Every stage: the same points in and out, and each inner one inside the footprint at least its
   * height's worth in from every wall (more past a reflex corner, where it's that far from the
   * walls' lines but not from the corner).
   */
  const sound = (roof: HipRoof, ring: number[]) => {
    for (const s of roof.stages) {
      expect(s.inner.length).toBe(s.outer.length);
      expect(s.to).toBeGreaterThan(s.from);
      for (let k = 0; k < s.inner.length; k += 2) {
        const x = s.inner[k], z = s.inner[k + 1];
        expect(inside(ring, x, z) || edgeDistance(ring, x, z) < 0.01).toBe(true);
        expect(edgeDistance(ring, x, z)).toBeGreaterThan(s.to - 0.05);
      }
    }
  };

  it('rises to a ridge over a rectangle', () => {
    const roof = hipRoof(rect(), 10)!;
    expect(roof.inset).toBeCloseTo(3);
    expect(roof.tops).toEqual([]);
    sound(roof, rect());
  });

  it('rises to its ridges over an L and a T, past the corners', () => {
    const tee = wound([0, 0, 20, 0, 20, 6, 13, 6, 13, 16, 7, 16, 7, 6, 0, 6]);
    for (const [ring, ridge] of [[ell(), 2.5], [tee, 3]] as const) {
      const roof = hipRoof(ring, 10)!;
      expect(roof.inset).toBeCloseTo(ridge);
      expect(roof.tops).toEqual([]);
      sound(roof, [...ring]);
    }
  });

  it('carries on past a bay window, where one inset stops', () => {
    // A 20 x 12 m house with a 3 m wide bay standing 1 m out of the front.
    const jog = wound([0, 0, 20, 0, 20, 12, 11.5, 12, 11.5, 13, 8.5, 13, 8.5, 12, 0, 12]);
    expect(maxInset(jog)).toBeLessThan(2.5);
    const roof = hipRoof(jog, 10)!;
    expect(roof.inset).toBeCloseTo(6, 1);
    expect(roof.tops).toEqual([]);
    sound(roof, jog);
  });

  it('splits where two wings meet over a narrow neck, each to its own peak', () => {
    // Two 10 m rooms joined by a 2 m wide passage.
    const bell = wound([0, 0, 10, 0, 10, 4, 14, 4, 14, 0, 24, 0, 24, 10, 14, 10, 14, 6, 10, 6, 10, 10, 0, 10]);
    const roof = hipRoof(bell, 10)!;
    expect(roof.inset).toBeCloseTo(5, 1);
    expect(roof.tops).toEqual([]);
    sound(roof, bell);
  });

  it('draws each slope in as few pieces as it goes, covering the footprint once', () => {
    const shapes = [
      rect(), ell(),
      wound([0, 0, 20, 0, 20, 12, 11.5, 12, 11.5, 13, 8.5, 13, 8.5, 12, 0, 12]),
      wound([0, 0, 10, 0, 10, 4, 14, 4, 14, 0, 24, 0, 24, 10, 14, 10, 14, 6, 10, 6, 10, 10, 0, 10]),
    ];
    for (const ring of shapes) {
      const roof = hipRoof(ring, 10)!;
      const pieces = roofPieces(roof);
      const staged = roof.stages.reduce((n, s) => n + s.outer.length / 2, 0);
      expect(pieces.length).toBeLessThanOrEqual(staged);
      // Plan areas of the pieces add up to the footprint's (no flat top here).
      const area = pieces.reduce((a, { p }) => a + signedArea([p[0], p[1], p[2], p[3], p[4], p[5], p[6], p[7]]), 0);
      expect(area).toBeCloseTo(signedArea(ring), 3);
    }
    // The bay-window house: its long slopes run on through the stage where the bay closes up.
    const bay = hipRoof(shapes[2], 10)!;
    expect(roofPieces(bay).length).toBeLessThan(bay.stages.reduce((n, s) => n + s.outer.length / 2, 0));
  });

  it('stops at the limit with a flat top', () => {
    const big = rect(0, 0, 30, 20);
    const roof = hipRoof(big, 4)!;
    expect(roof.inset).toBeCloseTo(4);
    expect(roof.tops).toHaveLength(1);
    expect(roof.tops[0].at).toBeCloseTo(4);
    expect(signedArea(roof.tops[0].ring)).toBeCloseTo(22 * 12);
  });
});

describe('building data', () => {
  it('round-trips footprints within the 0.2 m step', () => {
    const fps: Footprint[] = [
      { ring: Float32Array.from(rect(512.3, 77.7)), kind: Kind.House, roof: Roof.Auto, height: 8.2 },
      { ring: Float32Array.from(ell().map((v) => v + 900)), kind: Kind.Other, roof: Roof.Flat, height: 0 },
    ];
    const x0 = -1024, z0 = 2048;
    const moved = fps.map((f) => ({ ...f, ring: f.ring.map((v, k) => v + (k % 2 ? z0 : x0)) }));
    const bytes = encodeTile(moved, x0, z0);
    const back = decodeTile(bytes, 0, 2, x0, z0);
    expect(back).toHaveLength(2);
    expect(back[0].kind).toBe(Kind.House);
    expect(back[1].roof).toBe(Roof.Flat);
    expect(back[0].height).toBe(8.25);
    for (let k = 0; k < moved[1].ring.length; k++) expect(Math.abs(back[1].ring[k] - moved[1].ring[k])).toBeLessThanOrEqual(0.1 + 1e-3);
    // Two to three bytes a point for house-sized footprints.
    expect(bytes.length).toBeLessThan(3 + 4 * 2 * 3 + 3 + 6 * 2 * 2 + 8);
  });

  it('reads the OSM tags', () => {
    expect(kindOf({ building: 'house' })).toBe(Kind.House);
    expect(kindOf({ building: 'yes' })).toBe(Kind.Unknown);
    expect(kindOf({ building: 'carport' })).toBe(Kind.Small);
    expect(kindOf({ building: 'retail' })).toBe(Kind.Other);
    expect(roofOf({ 'roof:shape': 'gabled' })).toBe(Roof.Gabled);
    expect(roofOf({})).toBe(Roof.Auto);
    expect(heightOf({ height: '8.2' })).toBeCloseTo(8.2);
    expect(heightOf({ height: '26 ft' })).toBeCloseTo(7.92, 2);
    expect(heightOf({ 'building:levels': '2' })).toBeCloseTo(7.5);
    expect(heightOf({ height: 'tall' })).toBe(0);
  });
});
