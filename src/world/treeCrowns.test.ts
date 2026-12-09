import { describe, expect, it } from 'vitest';
import { CROWN_MAX, crownSteps, findCrowns, type CrownInput } from './treeCrowns';
import { CLIFF_KEEP, TREE_STRIDE } from './trees';

/** Canopy limits and colours of the NAIP photos (as in trees.test.ts). */
const NAIP = { lum: 105, dark: 80 };
const WOODS = [86, 97, 84];
const LAWN = [118, 140, 82];
const ROAD = [170, 166, 158];

/**
 * A square of photo (512 m of 0.5 m pixels unless set), painted by `color(x, z)` (metres from its
 * corner).
 */
function square(color: (x: number, z: number) => number[], size = 512, px = 1024, x0 = 2000): CrownInput {
  const m = size / px;
  const pixels = new Uint8Array(px * px * 4);
  for (let j = 0; j < px; j++) {
    for (let i = 0; i < px; i++) pixels.set([...color((i + 0.5) * m, (j + 0.5) * m), 255], (j * px + i) * 4);
  }
  return { pixels, px, x0, z0: -3000, size, seed: 5, canopy: NAIP };
}

const land = {
  heightAt: () => 250,
  waterLevelAt: () => null,
  structureAt: () => null,
};

function trees(set: { count: number; data: Float32Array }) {
  return Array.from({ length: set.count }, (_, k) => {
    const d = set.data.subarray(k * TREE_STRIDE, (k + 1) * TREE_STRIDE);
    return { x: d[0] - 2000, z: d[2] + 3000, width: d[3] };
  });
}

describe('trees on the real crowns', () => {
  it('stands one tree on each lone crown in the photo, its own size, and none on lawn or road', () => {
    const crowns = [[60, 80, 3], [200, 150, 4], [300, 400, 2.5], [450, 60, 5]];
    const shrubs = [[100, 300, 1]];
    const set = findCrowns(square((x, z) => {
      for (const [cx, cz, r] of [...crowns, ...shrubs]) if (Math.hypot(x - cx, z - cz) < r) return WOODS;
      return z > 250 && z < 260 ? ROAD : LAWN;
    }), land);
    const found = trees(set);
    // One each (the shrub is too small to count).
    expect(found.length).toBe(crowns.length);
    for (const [cx, cz, r] of crowns) {
      const t = found.find((f) => Math.hypot(f.x - cx, f.z - cz) < 1.2);
      expect(t, `crown at ${cx}, ${cz}`).toBeDefined();
      expect(t!.width).toBeGreaterThan(2 * r * 0.75);
      expect(t!.width).toBeLessThan(2 * r * 1.3);
    }
  });

  it('stands fewer trees on a cliff face than on level ground', () => {
    const wood = square((x, z) => (x > 100 && x < 260 && z > 100 && z < 260 ? WOODS : LAWN));
    const level = findCrowns(wood, land).count;
    // The same wood on a 60° face rising east.
    const cliff = findCrowns(wood, { ...land, heightAt: (x: number) => 250 + x * Math.sqrt(3) }).count;
    expect(level).toBeGreaterThan(60);
    expect(cliff / level).toBeGreaterThan(CLIFF_KEEP * 0.5);
    expect(cliff / level).toBeLessThan(CLIFF_KEEP * 1.7);
  });

  it('packs a wood with crowns, none crowding another, and none past its edge', () => {
    const set = findCrowns(square((x, z) => (x > 100 && x < 180 && z > 100 && z < 160 ? WOODS : LAWN)), land);
    const found = trees(set);
    // 80 x 60 m of canopy: crowns of up to 2 x CROWN_MAX m, packed.
    expect(found.length).toBeGreaterThan(25);
    expect(found.length).toBeLessThan(200);
    for (const t of found) {
      expect(t.x).toBeGreaterThan(100);
      expect(t.x).toBeLessThan(180);
      expect(t.z).toBeGreaterThan(100);
      expect(t.z).toBeLessThan(160);
      expect(t.width).toBeLessThanOrEqual(2 * CROWN_MAX * 1.1 + 1e-6);
    }
    for (let a = 0; a < found.length; a++) {
      for (let b = a + 1; b < found.length; b++) {
        const d = Math.hypot(found[a].x - found[b].x, found[a].z - found[b].z);
        expect(d).toBeGreaterThan(0.33 * (found[a].width + found[b].width));
      }
    }
  });

  it('plants nothing on the water, a roof or off the photo', () => {
    const wet = { ...land, waterLevelAt: (_x: number, z: number) => (z > -2800 ? 196 : null) };
    const roofed = { ...land, structureAt: (x: number) => (x < 2100 ? 'a house' : null) };
    const allWoods = square(() => WOODS);
    expect(trees(findCrowns(allWoods, wet)).every((t) => t.z <= 200 + 1)).toBe(true);
    expect(trees(findCrowns(allWoods, roofed)).every((t) => t.x >= 100 - 1)).toBe(true);
    const off = square(() => WOODS);
    (off.pixels as Uint8Array).fill(0);
    expect(findCrowns(off, land).count).toBe(0);
  });

  it('works in steps, a frame each, needing the photo only for the first', () => {
    const input = square((x, z) => (Math.hypot(x - 200, z - 200) < 40 || Math.hypot(x - 400, z - 90) < 4 ? WOODS : LAWN));
    const whole = findCrowns(input, land);
    const steps = crownSteps(input, land);
    let calls = 1;
    let step = steps.next();
    // The photo's slot is reused for another square once the first step is done.
    (input.pixels as Uint8Array).fill(0);
    for (; !step.done; step = steps.next()) calls++;
    expect(calls).toBe(3);
    expect(whole.count).toBeGreaterThan(10);
    expect(Array.from(step.value.data)).toEqual(Array.from(whole.data));
  });

  it('reads the 33 cm state photos (256 m squares of 768 pixels) at the same 1 m', () => {
    const crowns = [[40, 50, 3], [130, 90, 4.5], [200, 200, 3]];
    const set = findCrowns(square((x, z) => (crowns.some(([cx, cz, r]) => Math.hypot(x - cx, z - cz) < r) ? WOODS : LAWN), 256, 768), land);
    const found = trees(set);
    expect(found.length).toBe(crowns.length);
    for (const [cx, cz, r] of crowns) {
      const t = found.find((f) => Math.hypot(f.x - cx, f.z - cz) < 1.2);
      expect(t, `crown at ${cx}, ${cz}`).toBeDefined();
      expect(t!.width).toBeGreaterThan(2 * r * 0.75);
      expect(t!.width).toBeLessThan(2 * r * 1.3);
    }
    // Its crowns, for the squares next to it: one each, at the middle, the canopy's radius.
    expect(set.crowns.length).toBe(3 * crowns.length);
  });

  it('packs crowns across the edge between two squares as inside one, given the first one\'s crowns', () => {
    // A wood 60 m wide astride the edge between a square and the one east of it.
    const woods = (x0: number) => (x: number, z: number) => (x0 + x > 2226 && x0 + x < 2286 && z > 100 && z < 160 ? WOODS : LAWN);
    const west = findCrowns(square(woods(2000), 256, 768, 2000), land);
    const crowding = (east: ReturnType<typeof findCrowns>) => {
      let n = 0;
      for (const a of trees(west)) {
        for (const b of trees(east)) if (Math.hypot(a.x - b.x, a.z - b.z) < 0.33 * (a.width + b.width)) n++;
      }
      return n;
    };
    const alone = findCrowns(square(woods(2256), 256, 768, 2256), land);
    const packed = findCrowns({ ...square(woods(2256), 256, 768, 2256), fixed: [west.crowns] }, land);
    // Each on its own, crowns crowd across the edge; packed against the west square's, none do.
    expect(crowding(alone)).toBeGreaterThan(0);
    expect(crowding(packed)).toBe(0);
    expect(packed.count).toBeGreaterThan(0);
  });
});
