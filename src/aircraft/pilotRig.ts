/**
 * The pilot's moving limbs, the rudder pedals and the throttle lever (aircraft/ultralightModel.ts
 * builds the rest): one skinned mesh whose pieces each ride on one bone, so they are a single draw
 * call. The right hand follows the stick's grip and the left the throttle knob, the elbows bending to
 * reach them (two-bone IK, out and down like a seated pilot's); the feet push the pedals, the right one
 * forward for right rudder, the knees bending to suit. Body metres (+x right, +y up, −z forward).
 */
import {
  Bone, CapsuleGeometry, BoxGeometry, BufferAttribute, Matrix4, Quaternion, Skeleton, SkinnedMesh,
  SphereGeometry, Vector3, type BufferGeometry, type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PartBin, alongMatrix, at, paint, tube, type PieceTags } from './modelParts';
import { COLOR_SCHEMES } from './colorSchemes';

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Arm segments, m. */
export const UPPER_ARM = 0.28;
export const FOREARM = 0.26;
/** Shoulders, and where each elbow leans (out, down and a little back). */
const SHOULDER = [v(-0.2, 0.11, -0.72), v(0.2, 0.11, -0.72)];
const ELBOW_POLE = [v(-0.6, -0.5, 0.25), v(0.6, -0.5, 0.25)];
/** The right wrist sits this far from the glove on the stick's grip, toward the pilot. */
const WRIST_FROM_GRIP = v(0.02, -0.02, 0.06);
/** The throttle lever pivots on top of the hand-hold left of the seat; the knob is LEVER_LENGTH up it. */
export const LEVER_PIVOT = v(-0.32, -0.2, -0.98);
const LEVER_LENGTH = 0.11;
/** The lever's tilt, rad (positive leans the knob aft): back at idle, forward at full throttle. */
export const LEVER_IDLE = 0.4;
export const LEVER_FULL = -0.5;
/** The left wrist sits this far behind the knob (the glove wraps it). */
const WRIST_FROM_KNOB = v(0.01, -0.01, 0.05);
/**
 * Hips, the ankles at rest on the pedals, and where each knee leans (up and a little out); each pedal
 * travels this far fore and aft, m.
 */
const HIP = [v(-0.1, -0.3, -0.8), v(0.1, -0.3, -0.8)];
const ANKLE = [v(-0.15, -0.35, -1.6), v(0.15, -0.35, -1.6)];
const KNEE_POLE = [v(-0.25, 1, 0), v(0.25, 1, 0)];
export const THIGH = 0.46;
export const SHIN = 0.44;
export const PEDAL_TRAVEL = 0.07;

const C = {
  jacket: COLOR_SCHEMES.classic.jacket,
  pants: 0x3a3f47,
  glove: 0x26282b,
  boot: 0x3b2a1f,
  black: 0x1d1e21,
  alu: 0xc9ced4,
};

const enum B {
  LeftUpper, LeftFore, RightUpper, RightFore, Lever, LeftThigh, LeftShin, RightThigh, RightShin,
}
const BONES = 9;

/** Where the elbow goes for a hand at `hand`: two-bone IK in the plane of the shoulder, hand and pole. */
const _u = new Vector3();
const _w = new Vector3();

export function elbowFor(shoulder: Vector3, hand: Vector3, pole: Vector3, upper = UPPER_ARM, fore = FOREARM, out = new Vector3()): Vector3 {
  const u = _u.subVectors(hand, shoulder);
  const d = Math.min(Math.max(u.length(), Math.abs(upper - fore) + 1e-3), upper + fore - 1e-3);
  u.normalize();
  const x = (upper * upper - fore * fore + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, upper * upper - x * x));
  const w = _w.copy(pole).addScaledVector(u, -pole.dot(u));
  if (w.lengthSq() < 1e-9) w.set(0, -1, 0).addScaledVector(u, u.y);
  w.normalize();
  return out.copy(shoulder).addScaledVector(u, x).addScaledVector(w, h);
}

/** The knob's place for a lever tilt, rad. */
export function knobAt(tilt: number, out = new Vector3()): Vector3 {
  return out.set(LEVER_PIVOT.x, LEVER_PIVOT.y + LEVER_LENGTH * Math.cos(tilt), LEVER_PIVOT.z + LEVER_LENGTH * Math.sin(tilt));
}

/** The lever's tilt at a throttle setting, 0..1. */
export function leverTilt(throttle: number): number {
  return LEVER_IDLE + (LEVER_FULL - LEVER_IDLE) * Math.min(1, Math.max(0, throttle));
}

/** The joints the rig puts the limbs on (body metres), for the model and for checks. */
export interface PilotJoints {
  /** Shoulder, elbow and wrist of each arm, left first. */
  arms: [Vector3, Vector3, Vector3][];
  knob: Vector3;
  leverTilt: number;
  /** Hip, knee and ankle of each leg, left first. */
  legs: [Vector3, Vector3, Vector3][];
}

const three = (): [Vector3, Vector3, Vector3] => [new Vector3(), new Vector3(), new Vector3()];

/** Joints to fill in (pilotJoints). */
export function emptyJoints(): PilotJoints {
  return { arms: [three(), three()], knob: new Vector3(), leverTilt: 0, legs: [three(), three()] };
}

/**
 * Work out the joints for the stick's grip (the glove's centre), the throttle and the rudder input,
 * into `out` (new joints unless given: the rig reuses its own each frame).
 */
export function pilotJoints(grip: Vector3, throttle: number, yaw: number, out = emptyJoints()): PilotJoints {
  out.leverTilt = leverTilt(throttle);
  knobAt(out.leverTilt, out.knob);
  for (const k of [0, 1]) {
    const [s, e, w] = out.arms[k];
    s.copy(SHOULDER[k]);
    if (k === 0) w.copy(out.knob).add(WRIST_FROM_KNOB);
    else w.copy(grip).add(WRIST_FROM_GRIP);
    // The forearm can't reach past the hand: pull the wrist in along the arm if it would.
    const reach = UPPER_ARM + FOREARM - 0.002;
    if (w.distanceTo(s) > reach) w.sub(s).setLength(reach).add(s);
    elbowFor(s, w, ELBOW_POLE[k], UPPER_ARM, FOREARM, e);
  }
  const y = Math.min(1, Math.max(-1, yaw));
  for (const k of [0, 1]) {
    const side = k === 0 ? -1 : 1;
    const [h, knee, ankle] = out.legs[k];
    // Right rudder: the right foot pushes forward (−z), the left comes back; the knees bend to suit.
    h.copy(HIP[k]);
    ankle.copy(ANKLE[k]);
    ankle.z -= side * y * PEDAL_TRAVEL;
    elbowFor(h, ankle, KNEE_POLE[k], THIGH, SHIN, knee);
  }
  return out;
}

const _q = new Quaternion();
const _a = new Vector3();
const _b = new Vector3();
const _p = new Vector3();
const _m = new Matrix4();

/** The matrix that carries segment a0→b0 onto a1→b1 (turning about a0, then moving a0 to a1). */
function segmentMatrix(a0: Vector3, b0: Vector3, a1: Vector3, b1: Vector3, out: Matrix4): Matrix4 {
  _q.setFromUnitVectors(_a.subVectors(b0, a0).normalize(), _b.subVectors(b1, a1).normalize());
  out.makeRotationFromQuaternion(_q);
  const p = _p.copy(a0).applyMatrix4(out);
  return out.setPosition(a1.x - p.x, a1.y - p.y, a1.z - p.z);
}

export class PilotRig {
  readonly mesh: SkinnedMesh;
  private readonly bones: Bone[];
  private readonly rest: PilotJoints;
  /** The joints as last posed (filled in again each pose). */
  readonly joints: PilotJoints;

  /** `restGrip`: the stick's glove with the stick centred. */
  constructor(material: Material, restGrip: Vector3) {
    // Rest: stick centred, lever upright, feet even; the pieces are built there.
    const restThrottle = LEVER_IDLE / (LEVER_IDLE - LEVER_FULL);
    this.rest = pilotJoints(restGrip, restThrottle, 0);
    this.joints = pilotJoints(restGrip, restThrottle, 0);
    const r = this.rest;
    const pieces: BufferGeometry[] = [];
    // Where the tagged pieces (the jacket) land in the merged mesh, for setJacket.
    const tags: PieceTags = {};
    let first = 0;
    const part = (bone: B, fill: (bin: PartBin) => void) => {
      const bin = new PartBin();
      fill(bin);
      const g = bin.merge();
      const n = g.getAttribute('position').count;
      for (const [tag, ranges] of Object.entries((g.userData.tags ?? {}) as PieceTags)) {
        for (const [at0, count] of ranges) (tags[tag] ??= []).push([first + at0, count]);
      }
      first += n;
      const idx = new Uint16Array(n * 4), wt = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        idx[4 * i] = bone;
        wt[4 * i] = 1;
      }
      g.setAttribute('skinIndex', new BufferAttribute(idx, 4));
      g.setAttribute('skinWeight', new BufferAttribute(wt, 4));
      pieces.push(g);
    };
    const limb = (bin: PartBin, a: Vector3, b: Vector3, radius: number, color: number, tag?: string) =>
      bin.add(new CapsuleGeometry(radius, Math.max(0.01, a.distanceTo(b)), 4, 10), color, alongMatrix(a, b), tag);
    for (const k of [0, 1]) {
      const [s, e, w] = r.arms[k];
      part(k === 0 ? B.LeftUpper : B.RightUpper, (bin) => limb(bin, s, e, 0.05, C.jacket, 'jacket'));
      part(k === 0 ? B.LeftFore : B.RightFore, (bin) => {
        limb(bin, e, w, 0.045, C.jacket, 'jacket');
        // The left glove round the knob (the right one is on the stick).
        if (k === 0) bin.add(new SphereGeometry(0.048, 12, 8), C.glove, at(r.knob.x + 0.005, r.knob.y, r.knob.z + 0.02));
      });
      const [hip, knee, ankle] = r.legs[k];
      const side = k === 0 ? -1 : 1;
      part(k === 0 ? B.LeftThigh : B.RightThigh, (bin) => limb(bin, hip, knee, 0.075, C.pants));
      part(k === 0 ? B.LeftShin : B.RightShin, (bin) => {
        limb(bin, knee, ankle, 0.06, C.pants);
        limb(bin, ankle, v(ankle.x, ankle.y + 0.05, ankle.z - 0.18), 0.055, C.boot);
        bin.add(new BoxGeometry(0.1, 0.16, 0.03), C.black, at(side * 0.15, ankle.y - 0.01, ankle.z - 0.14));
      });
    }
    part(B.Lever, (bin) => {
      tube(bin, LEVER_PIVOT, r.knob, 0.008, C.alu);
      bin.add(new SphereGeometry(0.018, 10, 8), C.black, at(r.knob.x, r.knob.y, r.knob.z));
    });
    const geometry = mergeGeometries(pieces, false);
    if (!geometry) throw new Error('pilot rig: pieces could not be merged');
    geometry.userData = { tags };
    for (const p of pieces) p.dispose();
    this.mesh = new SkinnedMesh(geometry, material);
    this.mesh.name = 'pilot limbs, pedals and throttle';
    this.bones = Array.from({ length: BONES }, () => {
      const b = new Bone();
      b.matrixAutoUpdate = false;
      return b;
    });
    this.mesh.add(...this.bones);
    // Bound where the mesh is (the model's root, before it flies anywhere): the bones then carry the
    // pieces from their rest places in the mesh's own space, wherever the aircraft goes.
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new Skeleton(this.bones));
    // The limbs move a few cm: keep them drawn.
    this.mesh.frustumCulled = false;
  }

  /** Repaint the sleeves (the aircraft's colour scheme). */
  setJacket(color: number): void {
    paint(this.mesh.geometry, color, 'jacket');
  }

  /** Pose for the stick's grip (glove centre, body metres), the throttle (0..1) and rudder (−1..1). */
  pose(grip: Vector3, throttle: number, yaw: number): void {
    const j = pilotJoints(grip, throttle, yaw, this.joints);
    const r = this.rest;
    const set = (bone: B, m: Matrix4) => {
      this.bones[bone].matrix.copy(m);
      this.bones[bone].matrixWorldNeedsUpdate = true;
    };
    for (const k of [0, 1]) {
      const [s0, e0, w0] = r.arms[k], [s1, e1, w1] = j.arms[k];
      set(k === 0 ? B.LeftUpper : B.RightUpper, segmentMatrix(s0, e0, s1, e1, _m));
      set(k === 0 ? B.LeftFore : B.RightFore, segmentMatrix(e0, w0, e1, w1, _m));
      const [h0, k0, a0] = r.legs[k], [h1, k1, a1] = j.legs[k];
      set(k === 0 ? B.LeftThigh : B.RightThigh, segmentMatrix(h0, k0, h1, k1, _m));
      set(k === 0 ? B.LeftShin : B.RightShin, segmentMatrix(k0, a0, k1, a1, _m));
    }
    set(B.Lever, segmentMatrix(LEVER_PIVOT, r.knob, LEVER_PIVOT, j.knob, _m));
  }
}
