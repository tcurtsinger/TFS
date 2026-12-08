import { describe, expect, it } from 'vitest';
import { BANK } from './terrain.mjs';
import { distanceToWater, sharpTiles } from './sharp.mjs';

/** A 33 x 33 grid of 16 m cells (512 m): a lake in the west quarter, its dry bed beside it. */
function grid() {
  const nx = 33, nz = 33;
  const water = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      if (i < 8) water[j * nx + i] = 1;
      else if (i < 10) water[j * nx + i] = BANK | 1;
    }
  }
  return { nx, nz, cell: 16, minX: 0, minZ: 0, water };
}

describe('sharp photo squares', () => {
  it('measures distance from the water, not from the dry bed', () => {
    const d = distanceToWater(grid());
    expect(d[0]).toBe(0);
    expect(d[8]).toBe(16); // first dry-bed vertex
    expect(d[20]).toBe(13 * 16);
    expect(d[32 * 33 + 32]).toBe(25 * 16);
  });

  it('keeps squares with land near the water, drops the rest', () => {
    // 128 m squares, 4 x 4: land within 100 m of the water reaches into the second column only.
    const near = sharpTiles(grid(), 128, 100);
    expect(near.nx).toBe(4);
    expect(near.tiles.map((t) => t % 4)).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
    // The far column is 272-400 m out.
    expect(sharpTiles(grid(), 128, 300).tiles.length).toBe(16);
    expect(sharpTiles(grid(), 128, 250).tiles.length).toBe(12);
  });
});
