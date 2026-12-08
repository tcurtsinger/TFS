import { describe, expect, it } from 'vitest';
import { centroid, edgeDistance, inside, maxInset, offsetRing, selfIntersects, signedArea, simplify, wound } from './footprint';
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
