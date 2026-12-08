import { describe, expect, it } from 'vitest';
import { GRAPHICS } from './graphics';

describe('graphics levels', () => {
  it('makes low lighter than high on every count', () => {
    const { high, low } = GRAPHICS;
    expect(low.maxPixelRatio).toBeLessThan(high.maxPixelRatio);
    expect(low.sharp.slots).toBeLessThan(high.sharp.slots);
    expect(low.sharp.radius).toBeLessThan(high.sharp.radius);
    expect(low.trees.radius).toBeLessThan(high.trees.radius);
    expect(low.trees.nearDetail).toBeLessThan(high.trees.nearDetail);
    expect([high.trees.leaves, low.trees.leaves]).toEqual([true, false]);
    expect(low.buildingRadius).toBeLessThan(high.buildingRadius);
  });
});
