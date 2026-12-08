/**
 * The bridges' meshes, from their layout (bridgeLayout.ts): concrete (barriers, deck edges and
 * underside, piers with cap beams, abutments) in one mesh, and the decks' road surface in another,
 * with the same lines as the painted roads (roadShader.ts `roadMarkings`). Two draw calls for all of
 * them, built once at load.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshLambertMaterial } from 'three';
import { BARRIER_HEIGHT, BARRIER_WIDTH, type Deck, type Pier } from './bridgeLayout';
import { markingsOf } from './roads';
import { ROAD_LINES_GLSL } from './roadShader';

/**
 * Concrete's shades: barriers, the deck's edge, the underside, piers. The underside only gets the
 * sky's dim brown ground light (sky.ts), so its colour is lifted and made bluer to read as shaded
 * grey concrete, not black.
 */
const BARRIER = [0.74, 0.73, 0.7];
const FASCIA = [0.64, 0.63, 0.6];
const UNDER = [0.95, 1.2, 2.3];
const PIER = [0.6, 0.59, 0.56];

type V3 = [number, number, number];

class Builder {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly col: number[] = [];
  readonly extra: number[] = [];

  /** A flat quad a-b-c-d facing `n` (wound to face it), with a colour and four floats of extra data. */
  quad(a: V3, b: V3, c: V3, d: V3, n: V3, color: number[], extra?: [number[], number[], number[], number[]]): void {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
    const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
    const order = flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    const v = [a, b, c, d];
    for (const k of order) {
      this.pos.push(...v[k]);
      this.nrm.push(...n);
      this.col.push(...color);
      if (extra) this.extra.push(...extra[k]);
    }
  }

  /**
   * A box standing from y0 to y1, centred on (x, z), with half sizes `along` the unit direction
   * (tx, tz) and `across` it. No bottom face.
   */
  box(x: number, z: number, tx: number, tz: number, along: number, across: number, y0: number, y1: number, color: number[]): void {
    const nx = -tz, nz = tx;
    const corner = (a: number, b: number, y: number): V3 => [x + tx * a + nx * b, y, z + tz * a + nz * b];
    const A = along, C = across;
    this.quad(corner(A, -C, y0), corner(A, C, y0), corner(A, C, y1), corner(A, -C, y1), [tx, 0, tz], color);
    this.quad(corner(-A, -C, y0), corner(-A, C, y0), corner(-A, C, y1), corner(-A, -C, y1), [-tx, 0, -tz], color);
    this.quad(corner(-A, C, y0), corner(A, C, y0), corner(A, C, y1), corner(-A, C, y1), [nx, 0, nz], color);
    this.quad(corner(-A, -C, y0), corner(A, -C, y0), corner(A, -C, y1), corner(-A, -C, y1), [-nx, 0, -nz], color);
    this.quad(corner(-along, -across, y1), corner(along, -across, y1), corner(along, across, y1), corner(-along, across, y1), [0, 1, 0], color);
  }

  geometry(extraName?: string): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(Float32Array.from(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(Float32Array.from(this.nrm), 3));
    if (extraName) g.setAttribute(extraName, new BufferAttribute(Float32Array.from(this.extra), 4));
    else g.setAttribute('color', new BufferAttribute(Float32Array.from(this.col), 3));
    g.computeBoundingSphere();
    return g;
  }
}

export class BridgeMeshes {
  readonly group = new Group();
  readonly triangles: number;
  private readonly concrete: MeshLambertMaterial;
  private readonly surface: MeshLambertMaterial;

  constructor(decks: readonly Deck[]) {
    this.group.name = 'bridges';
    const concrete = new Builder(), top = new Builder();
    for (const d of decks) buildDeck(d, concrete, top);
    this.concrete = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
    this.concrete.name = 'bridge concrete';
    this.surface = deckSurfaceMaterial();
    const a = new Mesh(concrete.geometry(), this.concrete), b = new Mesh(top.geometry('deckRoad'), this.surface);
    a.name = 'bridges (concrete)';
    b.name = 'bridges (deck surface)';
    this.group.add(a, b);
    this.triangles = (concrete.pos.length + top.pos.length) / 9;
  }

  dispose(): void {
    for (const m of this.group.children as Mesh[]) m.geometry.dispose();
    this.concrete.dispose();
    this.surface.dispose();
  }
}

function buildDeck(d: Deck, concrete: Builder, top: Builder): void {
  const n = d.s.length;
  const { code, travelHalf } = markingsOf(d.road);
  // Cross-section points at sample i: side +1 or -1, at `off` m from the centre, height y.
  const at = (i: number, off: number, y: number): V3 => [d.x[i] - d.tz[i] * off, y, d.z[i] + d.tx[i] * off];
  const inner = d.halfWidth - BARRIER_WIDTH;
  for (let i = 0; i + 1 < n; i++) {
    const j = i + 1;
    const t0 = d.top[i], t1 = d.top[j], b0 = t0 - d.depth, b1 = t1 - d.depth;
    const up: V3 = [0, 1, 0];
    // The road surface between the barriers: along, across, travel half width, code.
    const e = (s: number, across: number) => [s, across, travelHalf, code];
    top.quad(at(i, inner, t0), at(i, -inner, t0), at(j, -inner, t1), at(j, inner, t1), up, BARRIER,
      [e(d.s[i], inner), e(d.s[i], -inner), e(d.s[j], -inner), e(d.s[j], inner)]);
    for (const side of [1, -1]) {
      const nx = -d.tz[i] * side, nz = d.tx[i] * side;
      const out: V3 = [nx, 0, nz], back: V3 = [-nx, 0, -nz];
      const ii = side * inner, oo = side * d.halfWidth;
      // Barrier: inner face, top, then the outer face down to the deck's underside.
      concrete.quad(at(i, ii, t0), at(j, ii, t1), at(j, ii, t1 + BARRIER_HEIGHT), at(i, ii, t0 + BARRIER_HEIGHT), back, BARRIER);
      concrete.quad(at(i, ii, t0 + BARRIER_HEIGHT), at(j, ii, t1 + BARRIER_HEIGHT), at(j, oo, t1 + BARRIER_HEIGHT), at(i, oo, t0 + BARRIER_HEIGHT), up, BARRIER);
      concrete.quad(at(i, oo, t0 + BARRIER_HEIGHT), at(j, oo, t1 + BARRIER_HEIGHT), at(j, oo, b1), at(i, oo, b0), out, FASCIA);
    }
    concrete.quad(at(i, d.halfWidth, b0), at(j, d.halfWidth, b1), at(j, -d.halfWidth, b1), at(i, -d.halfWidth, b0), [0, -1, 0], UNDER);
  }
  // The ends: closed up to the road (and the barriers' ends), with an abutment block under each.
  for (const [i, sign] of [[0, -1], [n - 1, 1]] as const) {
    const t = d.top[i], b = t - d.depth, end: V3 = [d.tx[i] * sign, 0, d.tz[i] * sign];
    concrete.quad(at(i, d.halfWidth, b), at(i, -d.halfWidth, b), at(i, -d.halfWidth, t), at(i, d.halfWidth, t), end, FASCIA);
    for (const side of [1, -1]) {
      const ii = side * inner, oo = side * d.halfWidth;
      concrete.quad(at(i, ii, t), at(i, oo, t), at(i, oo, t + BARRIER_HEIGHT), at(i, ii, t + BARRIER_HEIGHT), end, BARRIER);
    }
    const base = d.abutBase[i === 0 ? 0 : 1];
    if (b > base) {
      const back = -sign * d.abutLength / 2;
      concrete.box(d.x[i] + d.tx[i] * back, d.z[i] + d.tz[i] * back, d.tx[i], d.tz[i], d.abutLength / 2, d.halfWidth, base, b, PIER);
    }
  }
  for (const p of d.piers) buildPier(p, concrete);
}

function buildPier(p: Pier, b: Builder): void {
  b.box(p.x, p.z, p.tx, p.tz, p.capAlong, p.capAcross, p.top - p.capDepth, p.top, PIER);
  for (const c of p.columns) {
    b.box(p.x - p.tz * c, p.z + p.tx * c, p.tx, p.tz, p.colAlong, p.colAcross, p.base, p.top - p.capDepth, PIER);
  }
}

/** The decks' road surface: asphalt with the road's lines, from the `deckRoad` attribute. */
function deckSurfaceMaterial(): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ color: 0x77787b });
  material.name = 'bridge deck surface';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 deckRoad;\nvarying vec4 vDeckRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDeckRoad = deckRoad;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec4 vDeckRoad;\n${ROAD_LINES_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          // The pixel's size across and along the road (before any branch: derivatives need every pixel).
          float pxAcross = max(fwidth(vDeckRoad.y), 0.02), pxAlong = max(fwidth(vDeckRoad.x), 0.02);
          diffuseColor.rgb = roadMarkings(diffuseColor.rgb, vDeckRoad.w, vDeckRoad.z, vDeckRoad.y, vDeckRoad.x, pxAcross, pxAlong);
        }`,
      );
  };
  material.customProgramCacheKey = () => 'bridge-deck-v1';
  return material;
}
