import { describe, expect, it } from 'vitest';
import {
  FULL_FETCH, SHELTERED, buildFetchMap, fetchAt, fetchShare, roughness, whitecapCover,
} from './waterWind';

const KT = 1.943844;

describe('the wind on the water', () => {
  it('is glassy in a calm and fully rough by about 20 kn', () => {
    expect(roughness(0.3)).toBe(0);
    expect(roughness(2 / KT)).toBeLessThan(0.05);
    expect(roughness(8 / KT)).toBeGreaterThan(0.2);
    expect(roughness(8 / KT)).toBeLessThan(0.5);
    expect(roughness(20 / KT)).toBe(1);
  });

  it('breaks into whitecaps from about 11 kn', () => {
    expect(whitecapCover(10 / KT)).toBe(0);
    expect(whitecapCover(15 / KT)).toBeGreaterThan(0);
    expect(whitecapCover(18 / KT)).toBeGreaterThan(whitecapCover(15 / KT));
    expect(whitecapCover(40 / KT)).toBeCloseTo(0.06);
  });

  it('builds the waves over open water', () => {
    expect(fetchShare(0)).toBeCloseTo(SHELTERED);
    expect(fetchShare(FULL_FETCH / 2)).toBeGreaterThan(SHELTERED);
    expect(fetchShare(FULL_FETCH)).toBe(1);
  });
});

describe('shelter from the banks', () => {
  // A lake 3 km long north to south (z −1500..1500) and 600 m wide (x −300..300), level 196, flat land
  // at `bank` m above it all round.
  const lake = (bank: number) => ({
    levelAt: (x: number, z: number) => (Math.abs(x) < 300 && Math.abs(z) < 1_500 ? 196 : null),
    groundAt: (x: number, z: number) => (Math.abs(x) < 300 && Math.abs(z) < 1_500 ? 150 : 196 + bank),
  });
  const bounds = { minX: -1_000, maxX: 1_000, minZ: -2_000, maxZ: 2_000 };

  it('calms the water under the bank the wind comes over, and builds downwind', () => {
    const { levelAt, groundAt } = lake(2);
    // Wind from the north, blowing toward +z (south).
    const map = buildFetchMap(bounds, 0, 1, levelAt, groundAt);
    const near = fetchAt(map, 0, -1_450), mid = fetchAt(map, 0, -1_000), far = fetchAt(map, 0, 1_200);
    expect(near).toBeLessThan(0.3);
    expect(mid).toBeGreaterThan(near);
    expect(far).toBeCloseTo(1, 1);
    // Across the wind the banks are no shelter.
    const across = buildFetchMap(bounds, 1, 0, levelAt, groundAt);
    expect(fetchAt(across, 0, 0)).toBeLessThan(0.75);
    expect(fetchAt(across, 250, 0)).toBeGreaterThan(fetchAt(across, -250, 0));
  });

  it('shelters further behind a high bluff', () => {
    const low = buildFetchMap(bounds, 0, 1, lake(2).levelAt, lake(2).groundAt);
    const high = buildFetchMap(bounds, 0, 1, lake(60).levelAt, lake(60).groundAt);
    expect(fetchAt(high, 0, -1_000)).toBeLessThan(fetchAt(low, 0, -1_000) - 0.2);
  });

  it('is open water outside the map, and the shore does not bleed land into the water', () => {
    const { levelAt, groundAt } = lake(2);
    const map = buildFetchMap(bounds, 0, 1, levelAt, groundAt);
    expect(fetchAt(map, 5_000, 0)).toBe(1);
    // Right at the upwind shore, between a water cell and a land cell, it stays sheltered.
    expect(fetchAt(map, 0, -1_500)).toBeLessThan(0.3);
  });
});
