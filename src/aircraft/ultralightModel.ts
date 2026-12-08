/**
 * Procedural float ultralight: an open aluminium tube frame under a strut-braced, double-surface
 * Dacron wing with ribs, a free-air two-stroke twin pushing a two-blade wooden prop, stepped floats
 * with spray rails and water rudders, and a helmeted pilot on a sling seat with a small instrument
 * pod and windscreen ahead. Ailerons, elevator, rudder, water rudders and the stick move with the
 * controls; the pod's gauges are live.
 *
 * Built around the CG at the origin (+x right, +y up, −z forward), to the flight model's numbers in
 * ultralightConfig.ts: wing at 1.3 m, 10 m span, 1.5 m chord; floats 1 m either side with their
 * bottoms at −1.3 m; tail at 4.2 m. Pieces sharing a material are merged, so the whole aircraft is
 * about 20 draw calls.
 */
import {
  CanvasTexture, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, CylinderGeometry, DoubleSide,
  ExtrudeGeometry, FrontSide, Group, LatheGeometry, Matrix4, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, Object3D, PlaneGeometry, SRGBColorSpace, Shape, SphereGeometry,
  BoxGeometry, TubeGeometry, Vector2, Vector3, type BufferGeometry, type Texture,
} from 'three';
import type { AircraftState } from '../core/contracts';
import { CockpitGauges, GAUGES_ASPECT, type SpeedUnits } from './cockpitGauges';
import { surfaceAngles } from './controlSurfaces';
import { PartBin, alongMatrix, at, cap, grid, paint, tube } from './modelParts';
import { COLOR_SCHEMES, type ColorScheme } from './colorSchemes';
import { PilotRig } from './pilotRig';

export interface UltralightModel {
  root: Group;
  /** The moving parts (for checks). */
  readonly parts: {
    aileronLeft: Object3D;
    aileronRight: Object3D;
    elevator: Object3D;
    rudder: Object3D;
    waterRudders: Object3D[];
    stick: Object3D;
    prop: Object3D;
    /** The pilot's arms and lower legs, the pedals and the throttle lever. */
    pilot: PilotRig;
  };
  /** angle: blade rotation, rad. speed: 0..1 of max rpm (blurs the blades into a disc). */
  setPropeller(angle: number, speed: number): void;
  /**
   * The pilot's inputs (each −1..1, as Controls; throttle 0..1) move the surfaces, the stick and the
   * pilot's hands on it, the pedals and the throttle lever.
   */
  setControls(pitch: number, roll: number, yaw: number, throttle?: number): void;
  /** The water rudders, 0 down in the water to 1 flipped up out of it. */
  setWaterRudders(up: number): void;
  /** Repaint the sail, its trim, the floats and the pilot's jacket (Settings → Aircraft). */
  setScheme(scheme: ColorScheme): void;
  /** Redraw the pod's gauges (often when `live`, i.e. seen from the cockpit; rarely otherwise). */
  updateInstruments(dt: number, state: AircraftState, units: SpeedUnits, live: boolean): void;
  /** Reflections for the metal, gelcoat and windscreen (the sky's environment map). */
  setEnvironment(envMap: Texture): void;
}

// ---- Dimensions, body metres ---------------------------------------------------------------
const WING_Y = 1.3;
const HALF_SPAN = 5;
const CHORD = 1.5;
const LE_Z = -0.75;
const DIHEDRAL = 0.04;
const TAN_DIH = Math.tan(DIHEDRAL);
/** Ribs every RIB m from the centre; the ailerons run between two of them. */
const RIB = 0.52;
const AIL_FROM = 5 * RIB;
const AIL_TO = 9 * RIB;
/** Chord fractions: the fixed wing stops at CUT where the ailerons are, which hinge at HINGE. */
const CUT = 0.75;
const HINGE = 0.765;
/** The fabric dips this much between ribs, m. */
const SAG = 0.007;
/** Spar lines (chord fractions) where struts and down tubes meet the wing. */
const FRONT_SPAR = 0.25;
const REAR_SPAR = 0.7;
const PROP_AT = new Vector3(0, 0.75, 0.84);
const PROP_R = 0.75;
const STICK_BASE = new Vector3(0, -0.43, -1.1);
/** The glove on the stick's grip, in the stick's frame (it pivots at STICK_BASE). */
const GRIP = new Vector3(0.02, 0.36, -0.02);
/** Water rudders flipped up swing back this far about their hinge, rad. */
const WATER_RUDDER_UP = -2.0;
/** The pod sits 22° below the pilot's line of sight (above the HUD's engine strip), facing the eyes. */
const POD_AT = new Vector3(0, 0.118, -1.475);
const POD_TILT = -0.38;

// ---- Colours (sRGB) ----------------------------------------------------------------------------
/** Wing pieces are white: the sail texture carries their colours. */
const WHITE = 0xffffff;
/** Colours; the sail, trim, floats and jacket are the classic scheme's until setScheme repaints them. */
const C = {
  sail: COLOR_SCHEMES.classic.sail,
  trim: COLOR_SCHEMES.classic.trim,
  /** The air filter and the fuel cap stay red whatever the scheme. */
  red: 0xc8372d,
  alu: 0xc9ced4,
  fitting: 0x5b6067,
  cable: 0x2e3135,
  cast: 0x8f949a,
  fins: 0xa7adb4,
  head: 0x6d7278,
  black: 0x1d1e21,
  ceramic: 0xe8e8e2,
  exhaust: 0x806f62,
  float: COLOR_SCHEMES.classic.floats,
  wood: 0x8b5a2b,
  propTip: 0xf2c230,
  jacket: COLOR_SCHEMES.classic.jacket,
  pants: 0x3a3f47,
  glove: 0x26282b,
  boot: 0x3b2a1f,
  helmet: 0xf2f2ee,
  visor: 0x1a2230,
  seat: 0x2b2d31,
  tank: 0xe6e0cf,
  pod: 0x2a2c30,
  strap: 0x1f2226,
} as const;

// ---- Airfoil: a flat-bottomed double-surface section, ~9% thick, closed trailing edge ----------
function thickness(t: number): number {
  const s = Math.max(0, Math.min(1, t));
  return 5 * (0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s ** 3 - 0.1036 * s ** 4);
}
const upper = (t: number) => CHORD * 0.18 * thickness(t);
const lower = (t: number) => -CHORD * 0.05 * thickness(t) * (1 - t);
const smooth = (a: number, b: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
/** How far the fabric sags between ribs at chord fraction t (none at the stiff leading edge). */
const sag = (t: number) => SAG * smooth(0.08, 0.3, t) * Math.sin(Math.PI * t);
/** Body height of the wing's chord line s m out from the centre. */
const wingBase = (s: number) => WING_Y + s * TAN_DIH;

const FULL_T = Array.from({ length: 17 }, (_, k) => (1 - Math.cos((Math.PI * k) / 16)) / 2);
const CUT_T = [...FULL_T.filter((t) => t < CUT - 0.02), CUT];
const AIL_T = [HINGE, 0.8, 0.85, 0.9, 0.95, 1];

/** Span stations from s0 to s1: every rib, a station midway between ribs (where the fabric sags). */
function spanStations(s0: number, s1: number): { s: number; mid: boolean }[] {
  const ribs: number[] = [];
  for (let s = 0; s <= HALF_SPAN + 1e-6; s += RIB) ribs.push(Math.round(s * 1000) / 1000);
  if (ribs[ribs.length - 1] < HALF_SPAN) ribs.push(HALF_SPAN);
  const out: { s: number; mid: boolean }[] = [];
  const inRange = (s: number) => s >= s0 - 1e-6 && s <= s1 + 1e-6;
  for (let k = 0; k < ribs.length; k++) {
    if (inRange(ribs[k])) out.push({ s: Math.max(s0, Math.min(s1, ribs[k])), mid: false });
    const m = k + 1 < ribs.length ? (ribs[k] + ribs[k + 1]) / 2 : NaN;
    if (inRange(m) && m > s0 + 1e-6 && m < s1 - 1e-6) out.push({ s: m, mid: true });
  }
  if (out[0].s > s0 + 1e-6) out.unshift({ s: s0, mid: false });
  if (out[out.length - 1].s < s1 - 1e-6) out.push({ s: s1, mid: false });
  return out;
}

// ---- Textures (none where there is no DOM, e.g. tests) --------------------------------------
function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void): CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

/** The sail: u along the span (root to tip), v down the chord (leading edge at the top). */
function sailTexture(scheme: ColorScheme): CanvasTexture | null {
  return canvasTexture(1024, 256, (c) => drawSail(c, scheme));
}

function drawSail(c: CanvasRenderingContext2D, scheme: ColorScheme): void {
  const W = c.canvas.width, H = c.canvas.height;
  c.fillStyle = hex(scheme.sail);
  c.fillRect(0, 0, W, H);
  // A faint weave so the cloth doesn't look like plastic.
  for (let y = 0; y < H; y += 2) {
    c.fillStyle = `rgba(0,0,0,${0.012 + 0.012 * ((y * 7) % 3)})`;
    c.fillRect(0, y, W, 1);
  }
  // Leading-edge panel and a pinstripe, a tip in the trim colour.
  c.fillStyle = hex(scheme.trim);
  c.fillRect(0, 0, W, 0.16 * H);
  c.fillStyle = hex(scheme.stripe);
  c.fillRect(0, 0.19 * H, W, 0.025 * H);
  c.fillStyle = hex(scheme.trim);
  c.fillRect(0.936 * W, 0, 0.064 * W, H);
  // Spanwise seams.
  c.fillStyle = 'rgba(60,50,40,0.08)';
  for (const t of [0.16, 0.55]) c.fillRect(0, t * H, W, 1);
  // Rib tapes over each rib, with stitching either side.
  for (let s = 0; s <= HALF_SPAN; s += RIB) {
    const x = (s / HALF_SPAN) * W;
    c.fillStyle = 'rgba(70,60,45,0.1)';
    c.fillRect(x - 3, 0, 6, H);
    c.fillStyle = 'rgba(40,35,30,0.2)';
    for (let y = 2; y < H; y += 6) {
      c.fillRect(x - 4, y, 1, 3);
      c.fillRect(x + 3, y, 1, 3);
    }
  }
}

/** The spinning prop: a faint wooden disc with a bright ring where the painted tips run. */
function discTexture(): CanvasTexture | null {
  return canvasTexture(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(60,40,22,0)');
    g.addColorStop(0.12, 'rgba(60,40,22,0)');
    g.addColorStop(0.16, 'rgba(70,46,24,0.26)');
    g.addColorStop(0.5, 'rgba(80,54,30,0.16)');
    g.addColorStop(0.88, 'rgba(80,54,30,0.1)');
    g.addColorStop(0.9, 'rgba(242,194,48,0.26)');
    g.addColorStop(0.985, 'rgba(242,194,48,0.2)');
    g.addColorStop(1, 'rgba(242,194,48,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
}

// ---- Wing ------------------------------------------------------------------------------------
type Vtx = readonly [number, number, number, number, number];

/** A point on the wing skin: side ±1, s m from the centre, chord fraction t. */
function wingPoint(side: number, s: number, t: number, top: boolean, mid: boolean): Vtx {
  const y = wingBase(s) + (top ? upper(t) - (mid ? sag(t) : 0) : lower(t) + (mid ? 0.5 * sag(t) : 0));
  return [side * s, y, LE_Z + t * CHORD, s / HALF_SPAN, 1 - t];
}

/** Upper and lower skins between span stations, over the chord fractions ts. */
function skins(bin: PartBin, side: number, stations: { s: number; mid: boolean }[], ts: number[]): void {
  for (const top of [true, false]) {
    bin.add(
      grid(stations.length, ts.length, (i, j) => wingPoint(side, stations[i].s, ts[j], top, stations[i].mid), top === side > 0),
      WHITE,
    );
  }
}

/** The outline of the wing section between chord fractions t0..t1 at s, for a cap. */
function section(side: number, s: number, ts: number[]): Vector3[] {
  const up = ts.map((t) => new Vector3(...wingPoint(side, s, t, true, false).slice(0, 3) as [number, number, number]));
  const lo = ts.map((t) => new Vector3(...wingPoint(side, s, t, false, false).slice(0, 3) as [number, number, number]));
  return [...up, ...lo.reverse()];
}

function wingPanel(bin: PartBin, side: number): void {
  skins(bin, side, spanStations(0, AIL_FROM), FULL_T);
  skins(bin, side, spanStations(AIL_FROM, AIL_TO), CUT_T);
  skins(bin, side, spanStations(AIL_TO, HALF_SPAN), FULL_T);
  // The false spar behind the fixed wing where the aileron hangs.
  const mid = spanStations(AIL_FROM, AIL_TO);
  bin.add(grid(mid.length, 2, (i, j) => wingPoint(side, mid[i].s, CUT, j === 0, false), side < 0), WHITE);
  // The ends of the aileron bay, and the tip.
  const bay = FULL_T.filter((t) => t > CUT);
  bin.add(cap(section(side, AIL_FROM, [CUT, ...bay]), AIL_FROM / HALF_SPAN, 0.1), WHITE);
  bin.add(cap(section(side, AIL_TO, [CUT, ...bay]), AIL_TO / HALF_SPAN, 0.1), WHITE);
  bin.add(cap(section(side, HALF_SPAN, FULL_T), 0.99, 0.5, side < 0), WHITE);
}

/** One aileron in its hinge frame: x along the span (outward for `side`), z aft of the hinge. */
function aileronGeometry(side: number): BufferGeometry {
  const bin = new PartBin();
  const s0 = AIL_FROM + 0.01, s1 = AIL_TO - 0.01;
  const hingeY = (upper(HINGE) + lower(HINGE)) / 2;
  const st = spanStations(s0, s1);
  const pt = (s: number, t: number, top: boolean, mid: boolean): Vtx => {
    const y = (top ? upper(t) - (mid ? sag(t) : 0) : lower(t) + (mid ? 0.5 * sag(t) : 0)) - hingeY;
    return [side * (s - s0), y, (t - HINGE) * CHORD, s / HALF_SPAN, 1 - t];
  };
  for (const top of [true, false]) {
    bin.add(grid(st.length, AIL_T.length, (i, j) => pt(st[i].s, AIL_T[j], top, st[i].mid), top === side > 0), WHITE);
  }
  bin.add(grid(st.length, 2, (i, j) => pt(st[i].s, HINGE, j === 0, false), side > 0), WHITE);
  for (const s of [s0, s1]) {
    const up = AIL_T.map((t) => new Vector3(...(pt(s, t, true, false).slice(0, 3) as [number, number, number])));
    const lo = AIL_T.map((t) => new Vector3(...(pt(s, t, false, false).slice(0, 3) as [number, number, number])));
    bin.add(cap([...up, ...lo.reverse()], s / HALF_SPAN, 0.1), WHITE);
  }
  return bin.merge();
}

// ---- Tail ------------------------------------------------------------------------------------
const TAIL_Y = 0.45;
const STAB_LE = 3.675;
const ELEV_HINGE = 4.225;
const ELEV_CHORD = 0.35;
const STAB_HALF = 1.4;
const FIN_LE = 3.55;
const RUD_HINGE = 4.2;
const RUD_BOTTOM = 0.64;
const RUD_TOP = 1.42;
const PLATE = 0.032;

/** A flat surface lying level: shape drawn in (x, z), PLATE thick, centred on y = 0. */
function levelPlate(shape: Shape): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: PLATE, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 6 });
  g.rotateX(Math.PI / 2); // shape (x, s) → body (x, −e, s)
  g.translate(0, PLATE / 2, 0);
  return g;
}

/** A flat surface standing upright: shape drawn in (z, y), PLATE thick, centred on x = 0. */
function uprightPlate(shape: Shape): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: PLATE, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 6 });
  g.rotateY(-Math.PI / 2); // shape (s, y) → body (−e, y, s)
  g.translate(PLATE / 2, 0, 0);
  return g;
}

function stabGeometry(): BufferGeometry {
  const s = new Shape();
  const r = 0.14;
  s.moveTo(-STAB_HALF + r, STAB_LE);
  s.lineTo(STAB_HALF - r, STAB_LE);
  s.quadraticCurveTo(STAB_HALF, STAB_LE, STAB_HALF, STAB_LE + r);
  s.lineTo(STAB_HALF, ELEV_HINGE - 0.012);
  s.lineTo(-STAB_HALF, ELEV_HINGE - 0.012);
  s.lineTo(-STAB_HALF, STAB_LE + r);
  s.quadraticCurveTo(-STAB_HALF, STAB_LE, -STAB_HALF + r, STAB_LE);
  const g = levelPlate(s);
  g.translate(0, TAIL_Y, 0);
  return g;
}

function finGeometry(): BufferGeometry {
  const s = new Shape();
  s.moveTo(FIN_LE, TAIL_Y + 0.02);
  s.lineTo(RUD_HINGE - 0.012, TAIL_Y + 0.02);
  s.lineTo(RUD_HINGE - 0.012, RUD_TOP);
  s.lineTo(4.05, RUD_TOP);
  s.quadraticCurveTo(3.95, RUD_TOP - 0.02, 3.9, RUD_TOP - 0.12);
  s.lineTo(FIN_LE, TAIL_Y + 0.02);
  return uprightPlate(s);
}

/** The elevator in its hinge frame (z aft of the hinge). */
function elevatorGeometry(): BufferGeometry {
  const s = new Shape();
  const r = 0.13;
  s.moveTo(-STAB_HALF, 0.012);
  s.lineTo(STAB_HALF, 0.012);
  s.lineTo(STAB_HALF, ELEV_CHORD - r);
  s.quadraticCurveTo(STAB_HALF, ELEV_CHORD, STAB_HALF - r, ELEV_CHORD);
  s.lineTo(-STAB_HALF + r, ELEV_CHORD);
  s.quadraticCurveTo(-STAB_HALF, ELEV_CHORD, -STAB_HALF, ELEV_CHORD - r);
  s.lineTo(-STAB_HALF, 0.012);
  return levelPlate(s);
}

/** The rudder in its hinge frame (z aft of the hinge; y as the body). Clear of the elevator below. */
function rudderGeometry(): BufferGeometry {
  const s = new Shape();
  s.moveTo(0.012, RUD_BOTTOM);
  s.lineTo(0.012, RUD_TOP);
  s.lineTo(0.2, RUD_TOP);
  s.quadraticCurveTo(0.43, RUD_TOP - 0.04, 0.45, RUD_TOP - 0.3);
  s.lineTo(0.45, RUD_BOTTOM);
  s.lineTo(0.012, RUD_BOTTOM);
  return uprightPlate(s);
}

// ---- Floats ----------------------------------------------------------------------------------
const FLOAT_X = 1.0;
const BOW = -1.95;
const STERN = 1.75;
const STEP = 0.35;
const FLOAT_HALF = 0.22;

const floatHalfWidth = (z: number) => {
  if (z < -1.25) return FLOAT_HALF * Math.sqrt(Math.max(0, 1 - ((z + 1.25) / (BOW + 1.25)) ** 2));
  if (z > 0.9) return FLOAT_HALF - 0.08 * ((z - 0.9) / (STERN - 0.9)) ** 2;
  return FLOAT_HALF;
};
const floatDeck = (z: number) => {
  if (z < -1.25) return -0.86 - 0.1 * ((-1.25 - z) / 0.7) ** 2;
  if (z > 1.2) return -0.86 - 0.04 * ((z - 1.2) / (STERN - 1.2));
  return -0.86;
};
/** Keel line: a rockered bow, flat to the step, then the afterbody rising to the stern. */
const keelFore = (z: number) => (z < -0.7 ? -1.29 + 0.31 * ((-0.7 - z) / 1.25) ** 1.8 : -1.29 - 0.01 * smooth(-0.7, -0.4, z));
const keelAft = (z: number) => -1.235 + 0.085 * ((z - STEP) / (STERN - STEP));
const chineOf = (keel: number, deck: number, w: number) => keel + Math.min(0.075 * (w / FLOAT_HALF), 0.5 * (deck - keel));

function floatGeometry(bin: PartBin, side: number): void {
  const cx = side * FLOAT_X;
  const n = 30;
  const zs = (z0: number, z1: number, k: number) => Array.from({ length: k + 1 }, (_, i) => z0 + ((z1 - z0) * (1 - Math.cos((Math.PI * i) / k))) / 2);
  const fore = zs(BOW, STEP, n);
  const aft = zs(STEP, STERN, 10);
  const all = [...fore, ...aft.slice(1)];
  const keelAt = (z: number, isAft: boolean) => (isAft ? keelAft(z) : keelFore(z));
  // Deck: crowned across, rounded over the gunwales.
  const deckX = [-1, -0.85, -0.5, 0, 0.5, 0.85, 1];
  const deckY = [-0.03, 0.004, 0.018, 0.025, 0.018, 0.004, -0.03];
  bin.add(grid(all.length, deckX.length, (i, j) => {
    const z = all[i], w = floatHalfWidth(z);
    return [cx + deckX[j] * w, floatDeck(z) + deckY[j] * Math.min(1, w / 0.1), z, 0, 0];
  }), C.float);
  for (const [zsPart, isAft] of [[fore, false], [aft, true]] as const) {
    for (const s of [-1, 1]) {
      // Sides: from the gunwale down to the chine.
      bin.add(grid(zsPart.length, 2, (i, j) => {
        const z = zsPart[i], w = floatHalfWidth(z), deck = floatDeck(z) - 0.03 * Math.min(1, w / 0.1);
        const chine = chineOf(keelAt(z, isAft), deck, w);
        return [cx + s * w, j === 0 ? deck : chine, z, 0, 0];
      }, s > 0), C.float);
      // Bottom: a shallow V from the chine to the keel.
      bin.add(grid(zsPart.length, 3, (i, j) => {
        const z = zsPart[i], w = floatHalfWidth(z), keel = keelAt(z, isAft);
        const chine = chineOf(keel, floatDeck(z), w);
        const x = [1, 0.5, 0][j], y = [chine, keel + 0.42 * (chine - keel), keel][j];
        return [cx + s * x * w, y, z, 0, 0];
      }, s < 0), C.float);
    }
  }
  // The step: a small vertical face where the forebody's bottom drops below the afterbody's.
  for (const s of [-1, 1]) {
    const w = floatHalfWidth(STEP);
    const pts = (keel: number) => {
      const chine = chineOf(keel, floatDeck(STEP), w);
      return [[w, chine], [0.5 * w, keel + 0.42 * (chine - keel)], [0, keel]] as const;
    };
    const f = pts(keelFore(STEP)), a = pts(keelAft(STEP));
    bin.add(grid(2, 3, (i, j) => {
      const p = i === 0 ? f[j] : a[j];
      return [cx + s * p[0], p[1], STEP, 0, 0];
    }, s > 0), C.float);
  }
  // Spray rails along the forebody chines.
  for (const s of [-1, 1]) {
    const rail = fore.filter((z) => z > -1.6 && z < -0.2);
    bin.add(grid(rail.length, 3, (i, j) => {
      const z = rail[i], w = floatHalfWidth(z), chine = chineOf(keelFore(z), floatDeck(z), w);
      const k = smooth(-1.6, -1.3, z) * (1 - smooth(-0.5, -0.2, z));
      const p = [[w, chine + 0.03 * k], [w + 0.024 * k, chine], [w, chine]][j];
      return [cx + s * p[0], p[1], z, 0, 0];
    }, s < 0), C.float);
  }
  // Transom.
  const w = floatHalfWidth(STERN), deck = floatDeck(STERN), keel = keelAft(STERN), chine = chineOf(keel, deck, w);
  const outline: Vector3[] = [];
  for (let j = 0; j < deckX.length; j++) outline.push(new Vector3(cx + deckX[j] * w, deck + deckY[j], STERN));
  outline.push(new Vector3(cx + w, chine, STERN), new Vector3(cx + 0.5 * w, keel + 0.42 * (chine - keel), STERN));
  outline.push(new Vector3(cx, keel, STERN), new Vector3(cx - 0.5 * w, keel + 0.42 * (chine - keel), STERN), new Vector3(cx - w, chine, STERN));
  bin.add(cap(outline), C.float);
}

// ---- Propeller -------------------------------------------------------------------------------
/** Two twisted, tapered wooden blades with painted tips, a hub and a spinner, in the prop's frame. */
function propGeometry(): BufferGeometry {
  const bin = new PartBin();
  const R = PROP_R, r0 = 0.06, pitch = 0.85;
  const radii: number[] = [];
  for (let k = 0; k <= 12; k++) radii.push(r0 + ((0.684 - r0) * k) / 12);
  radii.push(0.686, 0.72, 0.745, R);
  const around = 12;
  for (const blade of [0, 1]) {
    for (const painted of [false, true]) {
      const rs = radii.filter((r) => (painted ? r >= 0.685 : r <= 0.685));
      const g = grid(rs.length, around + 1, (i, j) => {
        const r = rs[i];
        const s = (r - r0) / (R - r0);
        let chord = 0.06 + 0.08 * Math.sin(Math.PI * (0.15 + 0.75 * s));
        let thick = 0.034 * (1 - s) + 0.008;
        if (r > 0.72) {
          const k = (r - 0.72) / (R - 0.72);
          chord *= Math.sqrt(Math.max(0.05, 1 - k * k));
          thick *= 1 - 0.5 * k;
        }
        const beta = Math.atan(pitch / (2 * Math.PI * r));
        const a = (2 * Math.PI * j) / around;
        const cc = 0.5 * chord * Math.cos(a), tt = 0.5 * thick * Math.sin(a) + 0.15 * thick * (1 - Math.cos(2 * a)) * 0.5;
        // Chord in the disc's plane tilted by the blade angle; thickness across it.
        const y = cc * Math.cos(beta) - tt * Math.sin(beta);
        const z = cc * Math.sin(beta) + tt * Math.cos(beta);
        return blade === 0 ? [r, y, z, 0, 0] : [-r, -y, z, 0, 0];
      });
      bin.add(g, painted ? C.propTip : C.wood);
    }
  }
  const hub = new CylinderGeometry(0.075, 0.075, 0.1, 18);
  hub.rotateX(Math.PI / 2);
  bin.add(hub, C.fitting);
  const spinner = new LatheGeometry(
    [new Vector2(0.0, 0.17), new Vector2(0.03, 0.155), new Vector2(0.06, 0.11), new Vector2(0.08, 0.05), new Vector2(0.085, 0)].reverse(),
    20,
  );
  spinner.rotateX(Math.PI / 2); // axis y → aft (+z)
  spinner.translate(0, 0, 0.045);
  bin.add(spinner, C.trim, undefined, 'trim');
  return bin.merge();
}

// ---- Build -----------------------------------------------------------------------------------
const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

export function buildUltralightModel(): UltralightModel {
  const root = new Group();
  root.name = 'ultralight';

  const sailMap = sailTexture(COLOR_SCHEMES.classic);
  const discMap = discTexture();
  const gauges = CockpitGauges.create();

  const sailMat = new MeshStandardMaterial({ map: sailMap, color: sailMap ? WHITE : C.sail, vertexColors: true, roughness: 0.78, metalness: 0, side: DoubleSide });
  const tailMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0, side: DoubleSide });
  const metalMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85, side: DoubleSide });
  const engineMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5, side: DoubleSide });
  const floatMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0, side: DoubleSide });
  const propMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0, side: DoubleSide });
  // Front faces only: the cockpit camera sits inside the pilot's helmet.
  const softMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, side: FrontSide });
  const screenMat = new MeshStandardMaterial({
    color: 0xd8e8f0, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0, side: DoubleSide, depthWrite: false,
  });
  const gaugeMat = new MeshStandardMaterial({
    map: gauges?.texture ?? null, emissiveMap: gauges?.texture ?? null, emissive: gauges ? 0xffffff : 0x000000,
    emissiveIntensity: 0.45, roughness: 0.35, metalness: 0, color: gauges ? 0xffffff : 0x202226,
  });
  const discMat = new MeshBasicMaterial({
    map: discMap, color: discMap ? 0xffffff : 0x3a2a1a, transparent: true, opacity: discMap ? 1 : 0.18,
    side: DoubleSide, depthWrite: false,
  });
  const reflective = [metalMat, engineMat, floatMat, propMat, screenMat, sailMat, tailMat];

  const mesh = (g: BufferGeometry, m: MeshStandardMaterial | MeshBasicMaterial, name: string) => {
    const o = new Mesh(g, m);
    o.name = name;
    return o;
  };

  // --- Wing (fixed part) and ailerons.
  const wing = new PartBin();
  for (const side of [-1, 1]) wingPanel(wing, side);
  root.add(mesh(wing.merge(), sailMat, 'wing'));
  const ailerons: Object3D[] = [];
  for (const side of [-1, 1]) {
    const pivot = new Group();
    const hingeY = (upper(HINGE) + lower(HINGE)) / 2;
    pivot.position.set(side * (AIL_FROM + 0.01), wingBase(AIL_FROM + 0.01) + hingeY, LE_Z + HINGE * CHORD);
    pivot.rotation.z = side * DIHEDRAL;
    const a = mesh(aileronGeometry(side), sailMat, side < 0 ? 'left aileron' : 'right aileron');
    pivot.add(a);
    root.add(pivot);
    ailerons.push(a);
  }

  // --- Tail.
  const tail = new PartBin();
  tail.add(stabGeometry(), C.sail).add(finGeometry(), C.sail);
  const tailMesh = mesh(tail.merge(), tailMat, 'tail');
  root.add(tailMesh);
  const elevator = mesh(new PartBin().add(elevatorGeometry(), C.trim).merge(), tailMat, 'elevator');
  elevator.position.set(0, TAIL_Y, ELEV_HINGE);
  const rudder = mesh(new PartBin().add(rudderGeometry(), C.trim).merge(), tailMat, 'rudder');
  rudder.position.set(0, 0, RUD_HINGE);
  root.add(elevator, rudder);

  // --- Frame: keel and boom, down tubes, struts, seat frame, float struts; fittings and cables.
  const metal = new PartBin();
  const T = (a: Vector3, b: Vector3, r = 0.022, color: number = C.alu, streamline = 1) => tube(metal, a, b, r, color, streamline);
  const fitting = (p: Vector3, size = 0.05) => metal.add(new BoxGeometry(size, size, size), C.fitting, at(p.x, p.y, p.z));
  const cable = (a: Vector3, b: Vector3) => tube(metal, a, b, 0.005, C.cable, 1, 5);
  const spar = (side: number, s: number, t: number) => v(side * s, wingBase(s) + lower(t) - 0.01, LE_Z + t * CHORD);
  const frontZ = LE_Z + FRONT_SPAR * CHORD;
  const rearZ = LE_Z + REAR_SPAR * CHORD;
  const nose = v(0, -0.42, -1.9), seatBase = v(0, -0.44, -0.45), engineBase = v(0, -0.44, 0.4);
  const tailEnd = v(0, TAIL_Y - 0.03, 4.15);
  T(nose, engineBase, 0.03);
  T(engineBase, tailEnd, 0.03);
  // Root fittings and down tubes: a pair from the front spar to the seat back, one from the rear spar
  // to the keel that carries the engine.
  const rootFront = [-1, 1].map((s) => v(s * 0.1, WING_Y + lower(FRONT_SPAR) - 0.02, frontZ));
  const rootRear = v(0, WING_Y + lower(REAR_SPAR) - 0.02, rearZ);
  for (const [k, s] of [-1, 1].entries()) {
    T(rootFront[k], v(s * 0.12, seatBase.y, seatBase.z), 0.025);
    fitting(rootFront[k], 0.06);
  }
  T(rootFront[0], rootFront[1], 0.02);
  T(rootRear, engineBase, 0.025);
  T(v(0, rootFront[0].y, frontZ), rootRear, 0.02);
  fitting(rootRear, 0.06);
  // Lift struts: a V each side from a lower fitting to both spars, with a jury strut.
  for (const s of [-1, 1]) {
    const low = v(s * 0.42, -0.42, -0.05);
    const front = spar(s, 2.75, FRONT_SPAR), rear = spar(s, 2.75, REAR_SPAR);
    T(low, front, 0.022, C.alu, 2.2);
    T(low, rear, 0.022, C.alu, 2.2);
    for (const top of [front, rear]) {
      const mid = low.clone().lerp(top, 0.55);
      T(mid, v(mid.x, wingBase(Math.abs(mid.x)) + lower(top === front ? FRONT_SPAR : REAR_SPAR) - 0.01, mid.z), 0.012);
      fitting(top, 0.045);
    }
    fitting(low, 0.06);
    T(low, v(0, -0.43, -0.05), 0.022);
  }
  // Seat frame.
  for (const s of [-1, 1]) {
    T(v(s * 0.2, -0.42, -1.0), v(s * 0.2, -0.42, -0.5), 0.016);
    T(v(s * 0.2, -0.42, -0.5), v(s * 0.2, 0.22, -0.56), 0.016);
    T(v(s * 0.2, -0.42, -1.0), v(0, -0.43, -1.05), 0.016);
  }
  T(v(-0.2, 0.22, -0.56), v(0.2, 0.22, -0.56), 0.016);
  T(v(-0.2, -0.42, -0.5), v(0.2, -0.42, -0.5), 0.016);
  // Nose: pedal bar, the pod's post, a hand-hold for the throttle quadrant.
  T(v(-0.22, -0.4, -1.72), v(0.22, -0.4, -1.72), 0.014);
  T(v(0, -0.42, -1.55), v(0, POD_AT.y - 0.07, POD_AT.z + 0.02), 0.016);
  T(v(-0.32, -0.42, -0.95), v(-0.32, -0.2, -0.98), 0.012);
  T(v(-0.32, -0.42, -0.95), v(-0.2, -0.42, -0.95), 0.012);
  // Floats: spreader bars, a V up to the keel in front, struts to the lower fittings behind.
  for (const z of [-1.0, 0.45]) T(v(-FLOAT_X, -0.875, z), v(FLOAT_X, -0.875, z), 0.024);
  for (const s of [-1, 1]) {
    T(v(s * FLOAT_X, -0.875, -1.0), v(0, -0.43, -1.0), 0.02, C.alu, 1.8);
    T(v(s * FLOAT_X, -0.875, 0.45), v(s * 0.42, -0.42, -0.05), 0.02, C.alu, 1.8);
    T(v(s * FLOAT_X, -0.875, -1.0), v(s * 0.42, -0.42, -0.05), 0.016);
    for (const z of [-1.0, 0.45]) fitting(v(s * FLOAT_X, -0.87, z), 0.06);
    // Cleats at bow and stern.
    metal.add(new BoxGeometry(0.03, 0.03, 0.1), C.black, at(s * FLOAT_X, -0.86, -1.55));
    metal.add(new BoxGeometry(0.03, 0.03, 0.1), C.black, at(s * FLOAT_X, -0.88, 1.5));
  }
  T(v(0, -0.43, 0.45), v(0, -0.875, 0.45), 0.02);
  // Tail: braces under the stabilizer, cables from the wing to the fin and the stabilizer tips.
  for (const s of [-1, 1]) {
    T(v(s * 0.75, TAIL_Y - 0.02, 3.95), v(0, 0.1, 3.3), 0.012);
    cable(spar(s, 1.0, REAR_SPAR), v(0, RUD_TOP - 0.12, 3.95));
    cable(v(s * 1.1, TAIL_Y + 0.02, 3.95), v(0, RUD_TOP - 0.2, 4.05));
    cable(v(s * 1.1, TAIL_Y - 0.02, 3.95), v(0, -0.05, 2.75));
  }
  fitting(tailEnd, 0.06);
  // Exhaust: header off the cylinders, a tuned expansion chamber forward under the wing, a stinger.
  const header = new TubeGeometry(
    new CatmullRomCurve3([v(-0.05, 0.98, 0.53), v(-0.15, 0.97, 0.53), v(-0.23, 0.84, 0.5), v(-0.24, 0.62, 0.47), v(-0.24, 0.53, 0.43)]),
    24, 0.022, 8,
  );
  metal.add(header, C.exhaust);
  const chamber = new LatheGeometry(
    [[0.022, 0], [0.03, 0.08], [0.062, 0.24], [0.068, 0.38], [0.045, 0.58], [0.016, 0.68]].map(([r, y]) => new Vector2(r, y)),
    16,
  );
  chamber.rotateX(-Math.PI / 2); // axis y → forward (−z)
  metal.add(chamber, C.exhaust, at(-0.24, 0.53, 0.43));
  T(v(-0.24, 0.53, -0.25), v(-0.3, 0.42, -0.33), 0.015, C.exhaust);
  // Fuel line from the tank to the carburettor.
  tube(metal, v(0.1, -0.05, -0.12), v(0.14, 0.74, 0.5), 0.006, C.cable, 1, 5);
  root.add(mesh(metal.merge(), metalMat, 'frame'));

  // --- Engine: a free-air two-stroke twin with a recoil starter, carb and filter, reduction drive.
  const engine = new PartBin();
  const crank = new CylinderGeometry(0.11, 0.11, 0.28, 16);
  crank.rotateX(Math.PI / 2);
  engine.add(crank, C.cast, at(0, 0.74, 0.53));
  engine.add(new BoxGeometry(0.2, 0.12, 0.26), C.cast, at(0, 0.8, 0.53));
  engine.add(new BoxGeometry(0.2, 0.2, 0.012), C.fitting, at(0, 0.74, 0.37));
  for (const z of [0.46, 0.6]) {
    engine.add(new CylinderGeometry(0.052, 0.052, 0.22, 12), C.cast, at(0, 0.96, z));
    for (let k = 0; k < 8; k++) engine.add(new CylinderGeometry(0.085, 0.085, 0.007, 16), C.fins, at(0, 0.875 + 0.022 * k, z));
    engine.add(new CylinderGeometry(0.075, 0.075, 0.035, 16), C.head, at(0, 1.08, z));
    engine.add(new CylinderGeometry(0.012, 0.012, 0.04, 8), C.ceramic, at(0, 1.115, z));
    engine.add(new CylinderGeometry(0.017, 0.017, 0.04, 8), C.black, at(0, 1.145, z));
  }
  const starter = new CylinderGeometry(0.09, 0.09, 0.05, 18);
  starter.rotateX(Math.PI / 2);
  engine.add(starter, C.black, at(0, 0.74, 0.395));
  const carb = new CylinderGeometry(0.028, 0.028, 0.09, 10);
  carb.rotateZ(Math.PI / 2);
  engine.add(carb, C.cast, at(0.145, 0.78, 0.53));
  const filter = new CylinderGeometry(0.06, 0.06, 0.11, 16);
  filter.rotateZ(Math.PI / 2);
  engine.add(filter, C.red, at(0.245, 0.78, 0.53));
  const filterCap = new CylinderGeometry(0.045, 0.045, 0.115, 12);
  filterCap.rotateZ(Math.PI / 2);
  engine.add(filterCap, C.alu, at(0.245, 0.78, 0.53));
  const gearbox = new CylinderGeometry(0.085, 0.085, 0.12, 16);
  gearbox.rotateX(Math.PI / 2);
  engine.add(gearbox, C.fitting, at(0, 0.75, 0.73));
  engine.add(new BoxGeometry(0.15, 0.06, 0.1), C.fitting, at(0, 0.63, 0.7));
  root.add(mesh(engine.merge(), engineMat, 'engine'));

  // --- Propeller and its blur disc.
  const prop = new Group();
  prop.name = 'propeller';
  prop.position.copy(PROP_AT);
  const blades = mesh(propGeometry(), propMat, 'blades');
  const disc = mesh(new CircleGeometry(PROP_R, 48), discMat, 'prop disc');
  disc.position.z = 0.005;
  prop.add(blades, disc);
  root.add(prop);

  // --- Floats.
  const floats = new PartBin();
  for (const side of [-1, 1]) floatGeometry(floats, side);
  const floatsMesh = mesh(floats.merge(), floatMat, 'floats');
  root.add(floatsMesh);
  // Water rudders: each steers on its post, and the post's hinge flips it up out of the water.
  const waterRudders: Object3D[] = [];
  const rudderHinges: Object3D[] = [];
  for (const side of [-1, 1]) {
    const bin = new PartBin();
    bin.add(new BoxGeometry(0.012, 0.3, 0.13), C.alu, at(0, -0.16, 0.07));
    bin.add(new CylinderGeometry(0.012, 0.012, 0.12, 8), C.fitting, at(0, 0, 0));
    const r = mesh(bin.merge(), metalMat, 'water rudder');
    const hinge = new Group();
    hinge.name = 'water rudder hinge';
    hinge.position.set(side * FLOAT_X, floatDeck(STERN) - 0.08, STERN + 0.02);
    hinge.add(r);
    root.add(hinge);
    waterRudders.push(r);
    rudderHinges.push(hinge);
  }

  // --- Pilot, seat, tank and pod (non-metal; front faces only).
  const soft = new PartBin();
  const limb = (a: Vector3, b: Vector3, r: number, color: number, sx = 1, sz = 1, tag?: string) => {
    const g = new CapsuleGeometry(r, Math.max(0.01, a.distanceTo(b)), 4, 10);
    g.scale(sx, 1, sz);
    soft.add(g, color, alongMatrix(a, b), tag);
  };
  const hips = v(0, -0.27, -0.76), shoulders = v(0, 0.15, -0.72);
  limb(hips, shoulders, 0.14, C.jacket, 1.25, 0.78, 'jacket');
  limb(shoulders, v(0, 0.3, -0.8), 0.05, C.jacket, 1, 1, 'jacket');
  soft.add(new SphereGeometry(0.14, 20, 14), C.helmet, at(0, 0.4, -0.82));
  soft.add(new SphereGeometry(0.145, 20, 6, (3 * Math.PI) / 2 - 0.95, 1.9, 1.2, 0.55), C.visor, at(0, 0.4, -0.82));
  // (The legs, the arms, the pedals and the throttle lever move: pilotRig.ts.)
  // Harness: shoulder straps from the seat back over the shoulders down the chest, and a lap belt.
  for (const s of [-1, 1]) {
    const back = v(s * 0.1, 0.2, -0.6), over = v(s * 0.1, 0.24, -0.7), chest = v(s * 0.1, 0.12, -0.85), lap = v(s * 0.09, -0.2, -0.9);
    limb(back, over, 0.016, C.strap);
    limb(over, chest, 0.016, C.strap);
    limb(chest, lap, 0.016, C.strap);
    limb(v(s * 0.2, -0.24, -0.78), v(s * 0.05, -0.21, -0.9), 0.018, C.strap);
  }
  soft.add(new BoxGeometry(0.08, 0.06, 0.02), C.alu, at(0, -0.21, -0.905));
  // Seat sling, fuel tank behind it, the instrument pod.
  soft.add(new BoxGeometry(0.44, 0.04, 0.46), C.seat, at(0, -0.39, -0.78));
  soft.add(new BoxGeometry(0.44, 0.62, 0.04), C.seat, at(0, -0.1, -0.57).multiply(new Matrix4().makeRotationX(0.1)));
  soft.add(new BoxGeometry(0.36, 0.28, 0.34), C.tank, at(0, -0.26, -0.12));
  soft.add(new CylinderGeometry(0.03, 0.03, 0.03, 10), C.red, at(0.1, -0.105, -0.12));
  const podMatrix = at(POD_AT.x, POD_AT.y, POD_AT.z).multiply(new Matrix4().makeRotationX(POD_TILT));
  soft.add(new BoxGeometry(0.33, 0.13, 0.07), C.pod, podMatrix);
  const softMesh = mesh(soft.merge(), softMat, 'pilot and seat');
  root.add(softMesh);

  // The stick (and the right glove on it), pivoting at its base.
  const stick = new Group();
  stick.name = 'stick';
  stick.position.copy(STICK_BASE);
  const stickBin = new PartBin();
  tube(stickBin, v(0, 0, 0), v(0, 0.34, -0.02), 0.012, C.alu);
  stickBin.add(new CapsuleGeometry(0.02, 0.07, 4, 8), C.black, at(0, 0.37, -0.02));
  stickBin.add(new SphereGeometry(0.05, 12, 8), C.glove, at(GRIP.x, GRIP.y, GRIP.z));
  stick.add(mesh(stickBin.merge(), softMat, 'stick'));
  root.add(stick);
  // The pilot's arms reaching the stick and throttle, shins on the pedals, the throttle lever.
  const pilot = new PilotRig(softMat, GRIP.clone().add(STICK_BASE));
  root.add(pilot.mesh);
  const grip = new Vector3();

  // Gauges on the pod's face, and the windscreen ahead of it.
  const face = mesh(new PlaneGeometry(0.3, 0.3 / GAUGES_ASPECT), gaugeMat, 'gauges');
  face.position.copy(POD_AT);
  face.rotation.x = POD_TILT;
  face.translateZ(0.036);
  root.add(face);
  const screen = grid(9, 2, (i, j) => {
    const phi = -0.75 + (1.5 * i) / 8, h = j * 0.12;
    return [0.36 * Math.sin(phi), POD_AT.y + 0.07 + h, -1.25 - 0.36 * Math.cos(phi) + 0.45 * h, 0, 0];
  });
  root.add(mesh(screen, screenMat, 'windscreen'));

  root.traverse((o) => {
    o.castShadow = true;
  });

  const angles = surfaceAngles(0, 0, 0);
  return {
    root,
    parts: { aileronLeft: ailerons[0], aileronRight: ailerons[1], elevator, rudder, waterRudders, stick, prop, pilot },
    setPropeller(angle, speed) {
      prop.rotation.z = angle;
      blades.visible = speed <= 0.4;
      disc.visible = speed > 0.25;
    },
    setControls(pitch, roll, yaw, throttle = 0) {
      surfaceAngles(pitch, roll, yaw, angles);
      ailerons[0].rotation.x = angles.aileronLeft;
      ailerons[1].rotation.x = angles.aileronRight;
      elevator.rotation.x = angles.elevator;
      rudder.rotation.y = angles.rudder;
      for (const r of waterRudders) r.rotation.y = angles.waterRudder;
      stick.rotation.set(angles.stickPitch, 0, -angles.stickRoll);
      stick.updateMatrix();
      pilot.pose(grip.copy(GRIP).applyMatrix4(stick.matrix), throttle, yaw);
    },
    setWaterRudders(up) {
      for (const h of rudderHinges) h.rotation.x = WATER_RUDDER_UP * Math.min(1, Math.max(0, up));
    },
    setScheme(scheme) {
      const canvas = sailMap?.image as HTMLCanvasElement | undefined;
      if (sailMap && canvas) {
        drawSail(canvas.getContext('2d')!, scheme);
        sailMap.needsUpdate = true;
      } else sailMat.color.set(scheme.sail);
      paint(tailMesh.geometry, scheme.sail);
      paint(elevator.geometry, scheme.trim);
      paint(rudder.geometry, scheme.trim);
      paint(blades.geometry, scheme.trim, 'trim');
      paint(floatsMesh.geometry, scheme.floats);
      paint(softMesh.geometry, scheme.jacket, 'jacket');
      pilot.setJacket(scheme.jacket);
    },
    updateInstruments(dt, state, units, live) {
      gauges?.update(dt, state, units, live);
    },
    setEnvironment(envMap) {
      for (const m of reflective) {
        m.envMap = envMap;
        m.envMapIntensity = m === metalMat || m === engineMat ? 1 : 0.6;
        m.needsUpdate = true;
      }
    },
  };
}
