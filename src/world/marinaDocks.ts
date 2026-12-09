/**
 * The docks at each marina, traced from the USGS aerial photos (zoom 16, 2 m per pixel) in world
 * meters (+x east, -z north, from Mansfield Dam), with the lake at ~667 ft. The game's lake is full
 * (681 ft), so the gangways run on up to its shore and the windsocks stand on it. Every landing
 * lane the game can pick stays clear of them (docks.test.ts).
 */

export type DockKind =
  /** Slips both sides of a walkway, under a metal roof. */
  | 'covered'
  /** Slips both sides of a walkway, open to the sky. */
  | 'open'
  /** A plain floating walkway. */
  | 'walk'
  /** A gangway from the docks to the shore: it follows the ground up out of the water. */
  | 'ramp';

export interface DockRow {
  kind: DockKind;
  /** The ends of its centre line, world meters (x, z); a ramp runs from the water to the shore. */
  from: readonly [number, number];
  to: readonly [number, number];
  /** Across, meters (slips included). */
  width: number;
  /** This row's roof colour, or its boats, where they differ from the marina's. */
  roof?: number;
  boats?: 'power' | 'sail';
}

export interface MarinaDocks {
  /** The marina's landmark id (core/landmarks.ts); for one that isn't a landmark, a label. */
  id: string;
  /** Not a landmark (otherMarinas.ts): no name in a crash, no windsock, no landing mark. */
  unnamed?: true;
  /** Roof color of its covered slips. */
  roof?: number;
  /** Motorboats, or sailboats with masts. */
  boats: 'power' | 'sail';
  /** A windsock on the shore, world meters (x, z); the landmark marinas have one. */
  windsock?: readonly [number, number];
  rows: readonly DockRow[];
}

export const MARINA_DOCKS: readonly MarinaDocks[] = [
  {
    id: 'lakeway-marina',
    roof: 0xdcdedb, boats: 'power',
    windsock: [-7510, 1910],
    rows: [
      { kind: 'covered', from: [-7408.2, 1714.2], to: [-7357, 1724], width: 18 },
      { kind: 'covered', from: [-7419, 1742], to: [-7362, 1762], width: 18 },
      { kind: 'covered', from: [-7430, 1775], to: [-7366, 1795], width: 20 },
      { kind: 'covered', from: [-7440, 1805], to: [-7394, 1823], width: 18 },
      { kind: 'covered', from: [-7452, 1832], to: [-7400, 1850], width: 20 },
      { kind: 'covered', from: [-7466, 1860], to: [-7414, 1880], width: 18 },
      { kind: 'covered', from: [-7482.4, 1943.9], to: [-7442, 1960], width: 18 },
      { kind: 'covered', from: [-7490, 1968], to: [-7507, 2018], width: 12 },
      { kind: 'covered', from: [-7465, 1972], to: [-7485, 2023], width: 14 },
      { kind: 'covered', from: [-7522, 2038], to: [-7475, 2053], width: 18 },
      { kind: 'walk', from: [-7406, 1712], to: [-7464, 1858], width: 3 },
      { kind: 'walk', from: [-7464, 1858], to: [-7480, 1942], width: 3 },
      { kind: 'walk', from: [-7480, 1942], to: [-7490, 1968], width: 3 },
      { kind: 'ramp', from: [-7470, 1900], to: [-7510.9, 1906.8], width: 3 },
    ],
  },
  {
    id: 'hurst-harbor',
    roof: 0x9fb0c4, boats: 'power',
    windsock: [-5355, 1607],
    rows: [
      { kind: 'covered', from: [-5404, 1425], to: [-5451, 1420], width: 28 },
      { kind: 'covered', from: [-5415, 1464], to: [-5497, 1451], width: 22 },
      { kind: 'covered', from: [-5421, 1500], to: [-5496, 1488], width: 20 },
      { kind: 'covered', from: [-5427, 1537], to: [-5507, 1521], width: 18 },
      { kind: 'walk', from: [-5408, 1408], to: [-5422, 1545], width: 4 },
      { kind: 'walk', from: [-5422, 1548], to: [-5382, 1552], width: 4 },
      { kind: 'ramp', from: [-5382, 1552], to: [-5373.1, 1625.7], width: 3 },
      { kind: 'covered', from: [-5458, 1598], to: [-5506, 1588], width: 30 },
      { kind: 'covered', from: [-5473, 1645], to: [-5515, 1638], width: 25 },
      { kind: 'covered', from: [-5485, 1685], to: [-5541, 1677], width: 22 },
      { kind: 'covered', from: [-5506.8, 1715.8], to: [-5548.1, 1709.1], width: 22 },
      { kind: 'walk', from: [-5425, 1548], to: [-5458, 1592], width: 4 },
      { kind: 'walk', from: [-5458, 1592], to: [-5506.8, 1715.8], width: 4 },
    ],
  },
  {
    id: 'rough-hollow',
    roof: 0xa9bcae, boats: 'power',
    windsock: [-10094, 2984],
    rows: [
      { kind: 'covered', from: [-10242, 2850], to: [-10235, 2932], width: 24 },
      { kind: 'covered', from: [-10205, 2840], to: [-10200, 2925], width: 26 },
      { kind: 'covered', from: [-10169, 2827], to: [-10164, 2917], width: 28 },
      { kind: 'covered', from: [-10120, 2822], to: [-10116, 2912], width: 30 },
      { kind: 'walk', from: [-10245, 2934], to: [-10107.9, 2915.1], width: 4 },
      { kind: 'ramp', from: [-10107.9, 2915.1], to: [-10108, 2968], width: 3 },
      { kind: 'covered', from: [-10034.2, 2863.1], to: [-9994.2, 2935.1], width: 16 },
      { kind: 'covered', from: [-10042.1, 2988.8], to: [-10102.1, 3074.8], width: 16 },
      { kind: 'covered', from: [-10008, 2987], to: [-9962, 2985], width: 22 },
      { kind: 'covered', from: [-9994, 3022], to: [-9965, 3022], width: 20 },
      { kind: 'covered', from: [-9989, 3060], to: [-9952, 3058], width: 22 },
    ],
  },
  {
    id: 'austin-yacht-club',
    boats: 'sail',
    windsock: [-1310, -3420],
    rows: [
      { kind: 'open', from: [-1340.2, -3531.3], to: [-1322.2, -3561.3], width: 10 },
      { kind: 'ramp', from: [-1340.2, -3531.3], to: [-1371.1, -3479.9], width: 2.5 },
      { kind: 'open', from: [-1316.4, -3502.2], to: [-1284.4, -3526.2], width: 10 },
      { kind: 'ramp', from: [-1316.4, -3502.2], to: [-1360.4, -3469.2], width: 2.5 },
      { kind: 'open', from: [-1289.3, -3482.1], to: [-1256.3, -3506.1], width: 10 },
      { kind: 'ramp', from: [-1289.3, -3482.1], to: [-1333.8, -3449.8], width: 2.5 },
      { kind: 'open', from: [-1268, -3460], to: [-1234, -3484], width: 10 },
      { kind: 'ramp', from: [-1268, -3460], to: [-1312, -3428.7], width: 2.5 },
      { kind: 'open', from: [-1244.1, -3436.5], to: [-1204.1, -3460.5], width: 10 },
      { kind: 'ramp', from: [-1244.1, -3436.5], to: [-1291.3, -3408.2], width: 2.5 },
    ],
  },
  {
    id: 'crosswater',
    roof: 0x4a68b0, boats: 'power',
    windsock: [-5608, 138],
    rows: [
      { kind: 'covered', from: [-5865, -135], to: [-5620, -175], width: 16 },
      { kind: 'covered', from: [-5855, -125], to: [-5830, 35], width: 22 },
      { kind: 'covered', from: [-5815, -105], to: [-5795, 30], width: 20 },
      { kind: 'covered', from: [-5772, -105], to: [-5748, 23], width: 22 },
      { kind: 'covered', from: [-5718, -115], to: [-5688, 8], width: 26 },
      { kind: 'covered', from: [-5648, -130], to: [-5630, 5], width: 20 },
      { kind: 'walk', from: [-5835, 35], to: [-5630, 5], width: 4 },
      { kind: 'ramp', from: [-5645, 8], to: [-5638.7, 137], width: 3 },
    ],
  },
];
