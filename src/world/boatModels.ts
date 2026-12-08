/**
 * Procedural boats for the lake (world/boats.ts places and moves them): a ski boat (with or without
 * a wake tower), a bass boat, a pontoon boat, and a water-skier with a tow rope. Each is one merged
 * geometry, so every boat of a kind is one instance of one mesh.
 *
 * Boat space: +x to starboard, +y up, −z toward the bow, origin on the waterline amidships. One part
 * of each boat takes the boat's own colour (the instance colour): the ski and bass boats' topsides,
 * the pontoon's fence. Those parts carry `tint` = 1 and a white vertex colour.
 */
import {
  BoxGeometry, BufferAttribute, CapsuleGeometry, ConeGeometry, CylinderGeometry, Matrix4, SphereGeometry,
  Vector3, type BufferGeometry,
} from 'three';
import { PartBin, at, cap, grid, tube } from '../aircraft/modelParts';

/** Pieces in this colour take the boat's own colour. */
const TINT = 0xff00ff;
const C = {
  white: 0xf4f4f0,
  bottom: 0xe9e7e0,
  glass: 0x5a6b78,
  seat: 0xd9cfb8,
  carpet: 0x6f6a63,
  black: 0x1d1e21,
  metal: 0xb8bec4,
  canvas: 0x2a3a52,
  deck: 0x8e8a82,
  skin: 0xc99a7a,
  shirt: [0x2f6fae, 0xd8d8d0, 0xb8452e, 0x3f8a5b] as const,
  shorts: 0x2d3340,
  hair: 0x3a2a1e,
  vest: 0xf0a020,
  ski: 0xe8e2d4,
  rope: 0xf2e6b0,
};

export interface BoatShape {
  geometry: BufferGeometry;
  /** Length and beam, m. */
  length: number;
  beam: number;
  /** Height of the deck or gunwale over the water, m (the solid top for an anchored boat). */
  deck: number;
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** A seated person facing the bow: hips at (x, y, z). */
function seated(bin: PartBin, x: number, y: number, z: number, shirt: number): void {
  bin.add(new CapsuleGeometry(0.17, 0.32, 3, 8), shirt, at(x, y + 0.33, z + 0.04));
  bin.add(new SphereGeometry(0.11, 10, 8), C.skin, at(x, y + 0.75, z));
  bin.add(new SphereGeometry(0.115, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), C.hair, at(x, y + 0.77, z + 0.01));
  // Thighs forward, shins down.
  for (const s of [-1, 1]) {
    bin.add(new CapsuleGeometry(0.07, 0.3, 3, 6), C.shorts, new Matrix4().makeRotationX(Math.PI / 2).setPosition(x + s * 0.1, y + 0.05, z - 0.2));
    bin.add(new CapsuleGeometry(0.06, 0.34, 3, 6), C.skin, at(x + s * 0.1, y - 0.18, z - 0.38));
  }
}

/** A standing person facing the bow, feet at (x, y, z). */
function standing(bin: PartBin, x: number, y: number, z: number, shirt: number): void {
  for (const s of [-1, 1]) bin.add(new CapsuleGeometry(0.075, 0.7, 3, 6), C.shorts, at(x + s * 0.1, y + 0.45, z));
  bin.add(new CapsuleGeometry(0.17, 0.42, 3, 8), shirt, at(x, y + 1.15, z));
  bin.add(new SphereGeometry(0.11, 10, 8), C.skin, at(x, y + 1.58, z));
  // A cap.
  bin.add(new CylinderGeometry(0.12, 0.12, 0.06, 10), C.white, at(x, y + 1.67, z));
  bin.add(new BoxGeometry(0.14, 0.015, 0.12), C.white, at(x, y + 1.65, z - 0.12));
}

/**
 * A planing hull: deep-V bottom up to a chine, topsides up to the sheer, pointed bow, flat transom.
 * `half(t)` is the half-beam at t (0 stern .. 1 bow), `sheer(t)` the gunwale height.
 */
function hull(
  bin: PartBin, length: number, half: (t: number) => number, sheer: (t: number) => number,
  keel: number, chine: number, band: number,
): void {
  const N = 14;
  const z = (t: number) => length / 2 - t * length;
  // Bow stations bunch up where the shape turns fastest.
  const ts = Array.from({ length: N + 1 }, (_, i) => 1 - (1 - i / N) ** 1.15);
  // Each section from the port gunwale round under the keel to the starboard gunwale.
  const section = (t: number) => {
    const b = half(t), g = sheer(t), k = keel * (1 - 0.6 * t ** 3) + 0.25 * t ** 4;
    const c = chine + 0.15 * t * t;
    return [
      [-b, g], [-b * 0.99, band], [-b * 0.97, band], [-b * 0.86, c], [0, k], [b * 0.86, c], [b * 0.97, band], [b * 0.99, band], [b, g],
    ] as const;
  };
  const top = (cols: number[]) => grid(ts.length, cols.length, (i, j) => {
    const p = section(ts[i])[cols[j]];
    return [p[0], p[1], z(ts[i]), 0, 0];
  });
  // Topsides in the boat's colour, white below the band down to the keel.
  bin.add(top([0, 1]), TINT).add(top([7, 8]), TINT);
  bin.add(top([2, 3, 4, 5, 6]), C.bottom);
  bin.add(top([1, 2]), C.white).add(top([6, 7]), C.white);
  // Transom.
  const s0 = section(0).map(([x, y]) => v(x, y, length / 2));
  bin.add(cap(s0, 0, 0, true), C.white);
}

/** Ski or wake boat: ~6.5 m, with a windshield, bench seats, a swim platform and maybe a tower. */
export function skiBoat(tower: boolean): BoatShape {
  const L = 6.5, B = 2.5;
  const half = (t: number) => (B / 2) * (t < 0.55 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.55) / 0.45) ** 2)));
  const sheer = (t: number) => 0.85 + 0.2 * t * t;
  const bin = new PartBin();
  hull(bin, L, half, sheer, -0.42, -0.12, 0.32);
  // Bow deck from the windshield forward; cockpit floor and seats behind it.
  const deckPts: Vector3[] = [];
  for (let k = 0; k <= 8; k++) {
    const t = 0.62 + (0.38 * k) / 8;
    deckPts.push(v(half(t) * 0.98, sheer(t) - 0.02, L / 2 - t * L));
  }
  const deckLine = [...deckPts, ...deckPts.slice(0, -1).reverse().map((p) => v(-p.x, p.y, p.z))];
  bin.add(cap(deckLine, 0, 0, true), C.white);
  bin.add(new BoxGeometry(B - 0.25, 0.06, L * 0.55), C.carpet, at(0, 0.42, L / 2 - L * 0.33));
  // Gunwale tops (a white rail round the cockpit).
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.16, 0.06, L * 0.6), C.white, at(s * (B / 2 - 0.08), 0.86, L / 2 - L * 0.3));
  // Rear bench and the driver's and passenger's seats.
  bin.add(new BoxGeometry(B - 0.3, 0.42, 0.55), C.seat, at(0, 0.62, L / 2 - 0.55));
  bin.add(new BoxGeometry(B - 0.3, 0.55, 0.12), C.seat, at(0, 0.98, L / 2 - 0.32));
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.55, 0.4, 0.5), C.seat, at(s * 0.55, 0.62, -0.25));
  // Engine box between the seats, dash and windshield.
  bin.add(new BoxGeometry(0.7, 0.3, 1.1), C.white, at(0, 0.58, 1.0));
  bin.add(new BoxGeometry(B - 0.35, 0.3, 0.35), C.black, at(0, 0.95, -0.78));
  // A low, raked windshield, in three panes round the dash.
  bin.add(new BoxGeometry(1.1, 0.3, 0.03), C.glass, new Matrix4().makeRotationX(-0.95).setPosition(0, 1.17, -0.98));
  for (const sx of [-1, 1]) {
    bin.add(new BoxGeometry(0.62, 0.28, 0.03), C.glass, new Matrix4().makeRotationY(sx * 0.75).multiply(new Matrix4().makeRotationX(-0.9)).setPosition(sx * 0.86, 1.15, -0.82));
  }
  // Swim platform.
  bin.add(new BoxGeometry(B - 0.2, 0.08, 0.65), C.ski, at(0, 0.18, L / 2 + 0.32));
  if (tower) {
    for (const s of [-1, 1]) {
      tube(bin, v(s * (B / 2 - 0.1), 0.88, 0.25), v(s * 0.55, 2.15, 0.05), 0.045, C.metal);
      tube(bin, v(s * (B / 2 - 0.1), 0.88, -0.35), v(s * 0.55, 2.15, 0.05), 0.045, C.metal);
    }
    bin.add(new BoxGeometry(1.25, 0.12, 0.45), C.black, at(0, 2.2, 0.05));
  }
  seated(bin, 0.55, 0.85, -0.2, C.shirt[0]);
  seated(bin, -0.4, 0.85, 1.7, C.shirt[1]);
  return { geometry: finish(bin), length: L + 0.65, beam: B, deck: 0.95 };
}

/** Bass boat: ~6 m, low, metal-flake topsides, casting decks, a big outboard and a trolling motor. */
export function bassBoat(): BoatShape {
  const L = 6, B = 2.3;
  const half = (t: number) => (B / 2) * (t < 0.5 ? 1 : Math.sqrt(Math.max(0, 1 - ((t - 0.5) / 0.5) ** 2)) * 0.98 + 0.02);
  const sheer = (t: number) => 0.55 + 0.08 * t;
  const bin = new PartBin();
  hull(bin, L, half, sheer, -0.3, -0.08, 0.2);
  // Casting decks fore and aft at the gunwale, the cockpit between them, a console.
  const ring = (t0: number, t1: number, y: number) => {
    const pts: Vector3[] = [];
    for (let k = 0; k <= 6; k++) {
      const t = t0 + ((t1 - t0) * k) / 6;
      pts.push(v(half(t) * 0.97, y, L / 2 - t * L));
    }
    return [...pts, ...pts.slice().reverse().map((p) => v(-p.x, p.y, p.z))];
  };
  bin.add(cap(ring(0.55, 1, 0.56), 0, 0, true), C.deck);
  bin.add(cap(ring(0, 0.2, 0.55), 0, 0, true), C.deck);
  bin.add(new BoxGeometry(B - 0.2, 0.05, L * 0.36), C.carpet, at(0, 0.3, L / 2 - L * 0.37));
  bin.add(new BoxGeometry(0.55, 0.55, 0.45), C.white, at(0.55, 0.55, -0.1));
  bin.add(new BoxGeometry(0.5, 0.22, 0.05), C.glass, new Matrix4().makeRotationX(-0.5).setPosition(0.55, 0.9, -0.3));
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.5, 0.35, 0.5), C.seat, at(s * 0.5, 0.48, 0.55));
  // The outboard, tilted down on the transom.
  bin.add(new BoxGeometry(0.42, 0.75, 0.62), C.black, at(0, 0.85, L / 2 + 0.3));
  bin.add(new CylinderGeometry(0.07, 0.09, 0.9, 8), C.black, at(0, 0.1, L / 2 + 0.38));
  // Trolling motor on the bow: shaft down to a pod in the water.
  tube(bin, v(0.2, 0.62, -L / 2 + 0.35), v(0.2, -0.45, -L / 2 + 0.3), 0.025, C.black);
  bin.add(new CapsuleGeometry(0.07, 0.25, 3, 8), C.black, new Matrix4().makeRotationX(Math.PI / 2).setPosition(0.2, -0.45, -L / 2 + 0.3));
  standing(bin, 0, 0.56, -L / 2 + 0.75, C.shirt[3]);
  seated(bin, -0.5, 0.5, 0.6, C.shirt[2]);
  return { geometry: finish(bin), length: L + 0.6, beam: B, deck: 0.6 };
}

/** Pontoon boat: ~7.5 m, two tubes under a fenced deck, a bimini top over the seats, an outboard. */
export function pontoonBoat(): BoatShape {
  const L = 7.5, B = 2.5;
  const bin = new PartBin();
  // Two tubes, half in the water, with nose cones.
  for (const s of [-1, 1]) {
    const x = s * 0.85;
    bin.add(new CylinderGeometry(0.32, 0.32, L - 0.8, 14, 1, true), C.metal, new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, 0.08, 0.35));
    bin.add(new ConeGeometry(0.32, 0.8, 14, 1, true), C.metal, new Matrix4().makeRotationX(-Math.PI / 2).setPosition(x, 0.08, -L / 2 + 0.35));
    bin.add(new CylinderGeometry(0.32, 0.32, 0.01, 14), C.metal, new Matrix4().makeRotationX(Math.PI / 2).setPosition(x, 0.08, L / 2 - 0.05));
  }
  // Deck and fence (the fence in the boat's colour, a gate at the bow).
  bin.add(new BoxGeometry(B, 0.14, L - 0.2), C.deck, at(0, 0.5, 0));
  const fence = 0.72, fy = 0.57 + fence / 2;
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.05, fence, L - 0.9), TINT, at(s * (B / 2 - 0.03), fy, 0.15));
  bin.add(new BoxGeometry(B, fence, 0.05), TINT, at(0, fy, L / 2 - 0.35));
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.7, fence, 0.05), TINT, at(s * (B / 2 - 0.35), fy, -L / 2 + 0.45));
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.06, 0.05, L - 0.9), C.metal, at(s * (B / 2 - 0.03), 0.57 + fence, 0.15));
  // Seats round the sides, a helm console.
  for (const s of [-1, 1]) bin.add(new BoxGeometry(0.55, 0.45, 3.2), C.seat, at(s * 0.9, 0.8, 0.6));
  bin.add(new BoxGeometry(B - 0.4, 0.45, 0.55), C.seat, at(0, 0.8, 2.6));
  bin.add(new BoxGeometry(0.55, 0.85, 0.5), C.white, at(0.75, 1.0, -1.4));
  // Bimini top on four posts.
  for (const sx of [-1, 1]) for (const z of [-0.6, 1.6]) tube(bin, v(sx * 1.15, 0.6, z), v(sx * 1.1, 2.2, z + 0.1), 0.02, C.metal);
  bin.add(new BoxGeometry(2.35, 0.05, 2.5), C.canvas, at(0, 2.22, 0.55));
  // Outboard.
  bin.add(new BoxGeometry(0.4, 0.7, 0.55), C.black, at(0, 0.9, L / 2 + 0.25));
  bin.add(new CylinderGeometry(0.06, 0.08, 0.8, 8), C.black, at(0, 0.25, L / 2 + 0.32));
  seated(bin, 0.9, 1.02, 0.2, C.shirt[0]);
  seated(bin, -0.9, 1.02, 1.3, C.shirt[2]);
  return { geometry: finish(bin), length: L + 0.5, beam: B, deck: 1.0 };
}

/** A slalom skier leaning back on the rope, facing −z; feet at the origin. */
export function skier(): BufferGeometry {
  const bin = new PartBin();
  bin.add(new BoxGeometry(0.17, 0.03, 1.7), C.ski, at(0, 0.02, -0.1));
  const lean = new Matrix4().makeRotationX(-0.35);
  const body = new PartBin();
  for (const s of [-1, 1]) body.add(new CapsuleGeometry(0.075, 0.7, 3, 6), C.shorts, at(s * 0.09, 0.45, 0));
  body.add(new CapsuleGeometry(0.17, 0.4, 3, 8), C.vest, at(0, 1.12, 0));
  body.add(new SphereGeometry(0.11, 10, 8), C.skin, at(0, 1.55, 0));
  for (const s of [-1, 1]) body.add(new CapsuleGeometry(0.05, 0.45, 3, 6), C.skin, new Matrix4().makeRotationX(Math.PI / 2 - 0.3).setPosition(s * 0.14, 1.2, -0.3));
  bin.add(body.merge(), C.vest, lean);
  return finish(bin);
}

/** A tow rope 1 m long along −z from the origin (scaled to length per instance). */
export function rope(): BufferGeometry {
  const bin = new PartBin();
  bin.add(new BoxGeometry(0.025, 0.025, 1), C.rope, at(0, 0, -0.5));
  return finish(bin);
}

/** Merge, and mark the boat-coloured pieces: `tint` 1 and white, everything else as built. */
function finish(bin: PartBin): BufferGeometry {
  const g = bin.merge();
  const col = g.getAttribute('color') as BufferAttribute;
  const tint = new Float32Array(col.count);
  for (let i = 0; i < col.count; i++) {
    if (col.getY(i) < 0.01 && col.getX(i) > 0.9 && col.getZ(i) > 0.9) {
      tint[i] = 1;
      col.setXYZ(i, 1, 1, 1);
    }
  }
  g.setAttribute('tint', new BufferAttribute(tint, 1));
  g.deleteAttribute('uv');
  return g;
}
