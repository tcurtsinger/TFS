import { beforeAll, describe, expect, it } from 'vitest';
import {
  RoadClass, RoadFlag, classOf, decodeRoads, encodeRoads, painted, pavedOf, shapeOf, widthOf, type Road,
} from './roadData';
import { Markings, ROAD_CELL, RoadNetwork, SEG_STRIDE, TREE_ROAD_GAP, treesKeepOffRoads } from './roads';
import { TREE_STRIDE, placeTrees } from './trees';

const road = (points: number[], over: Partial<Road> = {}): Road => ({
  cls: RoadClass.Street, flags: 0, lanes: 2, width: 6, points: Float32Array.from(points), ...over,
});
const RECT = { minX: -512, minZ: -512, maxX: 512, maxZ: 512 };

describe('road classes and widths (roadData)', () => {
  it('keeps main roads down to streets and service roads, not driveways or paths', () => {
    expect(classOf({ highway: 'primary' })).toBe(RoadClass.Primary);
    expect(classOf({ highway: 'trunk' })).toBe(RoadClass.Primary);
    expect(classOf({ highway: 'residential' })).toBe(RoadClass.Street);
    expect(classOf({ highway: 'unclassified' })).toBe(RoadClass.Street);
    expect(classOf({ highway: 'service' })).toBe(RoadClass.Service);
    expect(classOf({ highway: 'service', service: 'parking_aisle' })).toBe(RoadClass.Service);
    expect(classOf({ highway: 'primary_link' })).toBe(RoadClass.Link);
    const others: Record<string, string>[] = [{ highway: 'service', service: 'driveway' }, { highway: 'footway' }, { highway: 'track' }, { highway: 'path' }, { building: 'yes' }];
    for (const tags of others) {
      expect(classOf(tags)).toBeNull();
    }
  });

  it('gives the widths measured on the 2019 photos', () => {
    // Streets ~6 m, two-lane tertiaries 7-8 m, RR 620's four and five lanes with shoulders 19-23 m.
    expect(shapeOf(RoadClass.Street, {}).width).toBeCloseTo(6, 5);
    expect(shapeOf(RoadClass.Tertiary, {}).width).toBeCloseTo(8, 5);
    const rr620 = shapeOf(RoadClass.Primary, { lanes: '4' }), five = shapeOf(RoadClass.Primary, { lanes: '5' });
    expect(rr620.width).toBeGreaterThan(18);
    expect(five.width).toBeLessThan(24);
    expect(five).toMatchObject({ lanes: 5 });
    // One-way roads default to fewer lanes; a tagged width wins.
    expect(shapeOf(RoadClass.Link, { oneway: 'yes' }).lanes).toBe(1);
    expect(shapeOf(RoadClass.Street, { width: '7.5' }).width).toBe(7.5);
    expect(shapeOf(RoadClass.Service, { service: 'parking_aisle' }).width).toBe(6);
  });

  it('reads OSM widths in metres or feet, and surfaces', () => {
    expect(widthOf('29\'8"')).toBeCloseTo(9.04, 2);
    expect(widthOf('7 m')).toBe(7);
    expect(widthOf('0.5')).toBeNull();
    expect(widthOf(undefined)).toBeNull();
    expect(pavedOf('asphalt')).toBe(true);
    expect(pavedOf('concrete:plates')).toBe(true);
    expect(pavedOf('gravel')).toBe(false);
    expect(pavedOf(undefined)).toBeNull();
  });

  it('paints every road but bridges, tunnels and unpaved streets nobody has checked', () => {
    expect(painted({ flags: 0 })).toBe(true);
    expect(painted({ flags: RoadFlag.Unpaved })).toBe(true);
    expect(painted({ flags: RoadFlag.Unchecked })).toBe(true);
    expect(painted({ flags: RoadFlag.Unpaved | RoadFlag.Unchecked })).toBe(false);
    expect(painted({ flags: RoadFlag.Bridge })).toBe(false);
    expect(painted({ flags: RoadFlag.Tunnel })).toBe(false);
  });

  it('round-trips through the binary to the 0.1 m step', () => {
    const roads = [
      road([-15360.04, -12288, -15000, -12000, 5120, 6144]),
      road([0, 0, 0.25, 3000.7], { cls: RoadClass.Primary, flags: RoadFlag.Oneway | RoadFlag.Unchecked, lanes: 5, width: 22.8 }),
      // Bridges keep their road's name, for crash messages.
      road([10, 10, 50, 10], { flags: RoadFlag.Bridge, name: 'RM 620' }),
      road([10, 20, 50, 20], { flags: RoadFlag.Bridge }),
    ];
    const back = decodeRoads(encodeRoads(roads, -15360, -12288));
    expect(back).toHaveLength(4);
    expect(back[2].name).toBe('RM 620');
    expect(back[3].name).toBeUndefined();
    back.forEach((r, n) => {
      expect(r).toMatchObject({ cls: roads[n].cls, flags: roads[n].flags, lanes: roads[n].lanes });
      expect(r.width).toBeCloseTo(roads[n].width, 1);
      r.points.forEach((v, k) => expect(Math.abs(v - roads[n].points[k])).toBeLessThan(0.051));
    });
  });
});

describe('the road network (roads.ts)', () => {
  it('knows how far a point is from the nearest painted road', () => {
    const net = new RoadNetwork([road([-200, 0, 200, 0])], RECT);
    expect(net.clearance(0, 0)).toBeCloseTo(-3, 5); // on the centreline of a 6 m street
    expect(net.clearance(50, 2.5)).toBeCloseTo(-0.5, 5); // on it, near the edge
    expect(net.clearance(-120, -4)).toBeCloseTo(1, 5); // beside it
    expect(net.clearance(0, 40)).toBe(Infinity); // off it
    expect(net.clearance(900, 0)).toBe(Infinity); // off the grid
  });

  it('leaves out the roads it does not paint, and lists each piece in the cells it reaches', () => {
    const net = new RoadNetwork([
      road([-200, 0, 0, 0, 200, 0]),
      road([0, -200, 0, 200], { flags: RoadFlag.Unpaved | RoadFlag.Unchecked }),
      road([0, 100, 100, 100], { flags: RoadFlag.Bridge }),
    ], RECT);
    expect(net.count).toBe(2);
    expect(net.clearance(0, -150)).toBe(Infinity);
    expect(net.clearance(50, 100)).toBe(Infinity);
    // The street runs along a cell edge (z = 0): both rows of cells along it list it, no others.
    const rows = new Set<number>();
    for (let k = 0; k < net.nx * net.nz; k++) if (net.cellCount[k] > 0) rows.add(Math.floor(k / net.nx));
    expect([...rows].sort((a, b) => a - b)).toEqual([512 / ROAD_CELL - 1, 512 / ROAD_CELL]);
    // Distance along carries on from piece to piece, so dashes run on through the joins.
    expect(net.segments[SEG_STRIDE + 6]).toBeCloseTo(200, 3);
  });

  it('codes markings: lines on main roads, none on streets or unpaved roads', () => {
    const kinds = (r: Road) => Math.floor(new RoadNetwork([r], RECT).segments[7] / 16) % 4;
    expect(kinds(road([0, 0, 100, 0]))).toBe(Markings.None);
    expect(kinds(road([0, 0, 100, 0], { cls: RoadClass.Secondary, width: 8.4 }))).toBe(Markings.TwoWay);
    expect(kinds(road([0, 0, 100, 0], { cls: RoadClass.Link, flags: RoadFlag.Oneway, lanes: 1, width: 6 }))).toBe(Markings.OneWay);
    expect(kinds(road([0, 0, 100, 0], { cls: RoadClass.Tertiary, flags: RoadFlag.Unpaved, width: 8 }))).toBe(Markings.None);
  });
});

describe('trees keep off the roads', () => {
  it('stands no tree within a metre of a painted road, and keeps the woods elsewhere', () => {
    // A 256 m square of woods, with a 6 m street across its middle (z = -1872).
    const px = 64, pixels = new Uint8Array(px * px * 4);
    for (let k = 0; k < px * px; k++) pixels.set([52, 66, 46, 255], k * 4);
    const tile = { pixels, px, x0: 1000, z0: -2000, size: 256, seed: 7 };
    const land = { heightAt: () => 250, waterLevelAt: () => null, structureAt: () => null };
    const net = new RoadNetwork([road([900, -1872, 1400, -1872])], { minX: 800, minZ: -2100, maxX: 1400, maxZ: -1600 });
    const without = placeTrees(tile, land), withRoads = placeTrees(tile, treesKeepOffRoads(land, net));
    let near = 0;
    for (let n = 0; n < withRoads.count; n++) {
      const z = withRoads.data[n * TREE_STRIDE + 2];
      if (Math.abs(z + 1872) < 3 + TREE_ROAD_GAP) near++;
    }
    expect(near).toBe(0);
    expect(withRoads.count).toBeLessThan(without.count);
    expect(withRoads.count).toBeGreaterThan(without.count * 0.85);
  });
});

describe('the baked roads (public/roads)', () => {
  let bytes: Uint8Array, roads: Road[], net: RoadNetwork;
  beforeAll(async () => {
    // Node's fs, hidden from the browser build.
    const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL, enc?: string): Uint8Array | string };
    const dir = new URL('../../public/', import.meta.url);
    bytes = fs.readFileSync(new URL('roads/roads.bin', dir)) as Uint8Array;
    roads = decodeRoads(bytes);
    const core = JSON.parse(fs.readFileSync(new URL('imagery/imagery.json', dir), 'utf8') as string).core;
    net = new RoadNetwork(roads, core);
  });

  it('has the lake area\'s roads, small enough to download', () => {
    expect(bytes.length).toBeLessThan(400 * 1024);
    const of = (cls: RoadClass) => roads.filter((r) => r.cls === cls).length;
    expect(of(RoadClass.Primary)).toBeGreaterThan(20);
    expect(of(RoadClass.Street)).toBeGreaterThan(2000);
    expect(net.maxPerCell).toBeLessThan(32); // the shader looks at no more than 32 a pixel
  });

  it('paints the places checked on the 2019 photos as found there', () => {
    // RR 620 at Hudson Bend, ~20 m of pavement; Lakeway's streets, paved.
    expect(net.clearance(-3360, 470)).toBeLessThan(-6);
    expect(net.clearance(-6955, 3990)).toBeLessThan(-2); // Retama Court
    expect(net.clearance(-6616, 3453)).toBeLessThan(-2); // White Sands Drive (unchecked, paved)
    // Hudson Bend's caliche streets, 3-9 m off in OSM: not painted.
    expect(net.clearance(-3205, 660)).toBe(Infinity); // Pyramid Drive
    expect(net.clearance(-2880, 496)).toBe(Infinity); // Sutton Drive
  });
});
