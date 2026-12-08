import { describe, expect, it } from 'vitest';
import { Box3, Mesh, Raycaster, Vector3, type Object3D } from 'three';
import { buildUltralightModel } from './ultralightModel';
import { ULTRALIGHT as U } from './ultralightConfig';
import { AILERON_MAX, ELEVATOR_MAX, RUDDER_MAX, surfaceAngles } from './controlSurfaces';
import { altimeterAngles, asiAngle, inclinometerBall, tachAngle } from './cockpitGauges';
import { SLIP_FULL, slipBall } from '../core/slip';

/** World position of the part's vertex farthest along `dir` (e.g. a trailing edge). */
function extreme(o: Object3D, dir: Vector3): Vector3 {
  o.updateWorldMatrix(true, true);
  let best = -Infinity;
  const out = new Vector3(), p = new Vector3();
  o.traverse((m) => {
    if (!(m instanceof Mesh)) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld);
      // Ignore the hinge side: only points well aft (or right) count.
      const d = p.dot(dir);
      if (d > best) {
        best = d;
        out.copy(p);
      }
    }
  });
  return out;
}

/** Mean height of a part's trailing edge (its aftmost vertices). */
function trailingEdgeY(o: Object3D): number {
  o.updateWorldMatrix(true, true);
  const pts: Vector3[] = [];
  o.traverse((m) => {
    if (!(m instanceof Mesh)) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) pts.push(new Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  const zMax = Math.max(...pts.map((p) => p.z));
  const te = pts.filter((p) => p.z > zMax - 0.03);
  return te.reduce((a, p) => a + p.y, 0) / te.length;
}

describe('aircraft model', () => {
  it('moves the surfaces and the stick the way the controls say', () => {
    const m = buildUltralightModel();
    const { aileronLeft, aileronRight, elevator, rudder, stick, waterRudders } = m.parts;
    m.setControls(0, 0, 0);
    const l0 = trailingEdgeY(aileronLeft), r0 = trailingEdgeY(aileronRight), e0 = trailingEdgeY(elevator);
    const grip0 = extreme(stick, new Vector3(0, 1, 0));

    // Roll right: right aileron up, left down.
    m.setControls(0, 1, 0);
    expect(trailingEdgeY(aileronRight) - r0).toBeCloseTo(0.35 * Math.sin(AILERON_MAX), 1);
    expect(trailingEdgeY(aileronRight)).toBeGreaterThan(r0 + 0.1);
    expect(trailingEdgeY(aileronLeft)).toBeLessThan(l0 - 0.1);
    expect(extreme(stick, new Vector3(0, 1, 0)).x).toBeGreaterThan(grip0.x + 0.04);

    // Stick back: elevator trailing edge up, grip aft.
    m.setControls(1, 0, 0);
    expect(trailingEdgeY(elevator) - e0).toBeCloseTo(0.35 * Math.sin(ELEVATOR_MAX), 1);
    expect(extreme(stick, new Vector3(0, 1, 0)).z).toBeGreaterThan(grip0.z + 0.05);

    // Right rudder: trailing edge (and the water rudders') swings right.
    m.setControls(0, 0, 1);
    const te = extreme(rudder, new Vector3(0, 0, 1));
    expect(te.x).toBeGreaterThan(0.4 * Math.sin(RUDDER_MAX) - 0.05);
    for (const w of waterRudders) {
      const tip = extreme(w, new Vector3(0, 0, 1));
      expect(tip.x).toBeGreaterThan(w.position.x + 0.05);
    }
  });

  it('maps full inputs to full travel, clamped', () => {
    const a = surfaceAngles(2, -3, 0.5);
    expect(a.elevator).toBeCloseTo(-ELEVATOR_MAX);
    expect(a.aileronRight).toBeCloseTo(AILERON_MAX);
    expect(a.aileronLeft).toBeCloseTo(-AILERON_MAX);
    expect(a.rudder).toBeCloseTo(RUDDER_MAX / 2);
  });

  it("puts the float bottoms where the flight model's contact points are", () => {
    const m = buildUltralightModel();
    m.root.updateMatrixWorld(true);
    const floats = m.root.getObjectByName('floats')!;
    const ray = new Raycaster();
    for (const side of [-1, 1]) {
      for (const p of U.floats.points) {
        ray.set(new Vector3(side * U.floats.halfTrack, 0, p.z), new Vector3(0, -1, 0));
        const hits = ray.intersectObject(floats);
        const bottom = hits[hits.length - 1].point.y;
        expect(Math.abs(bottom - p.y), `float ${side} at z ${p.z}`).toBeLessThan(0.04);
      }
    }
  });

  it('fits the flight model: wingtips, tail and nose where the crash points are', () => {
    const m = buildUltralightModel();
    const box = new Box3().setFromObject(m.root);
    expect(box.max.x).toBeCloseTo(U.wing.span / 2, 1);
    expect(box.min.x).toBeCloseTo(-U.wing.span / 2, 1);
    expect(box.max.z).toBeGreaterThan(4.2);
    expect(box.max.z).toBeLessThan(4.8);
    expect(box.min.z).toBeLessThan(-1.8);
    expect(box.min.y).toBeGreaterThan(-1.45);
  });

  it('keeps everything out of the propeller', () => {
    const m = buildUltralightModel();
    m.root.updateMatrixWorld(true);
    const prop = m.parts.prop;
    const hub = prop.getWorldPosition(new Vector3());
    const p = new Vector3();
    const inArc: string[] = [];
    m.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      for (let q: Object3D | null = o; q; q = q.parent) if (q === prop) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const r = Math.hypot(p.x - hub.x, p.y - hub.y);
        if (Math.abs(p.z - hub.z) < 0.07 && r > 0.1 && r < U.engine.propDiameter / 2 + 0.03) inArc.push(o.name);
      }
    });
    expect([...new Set(inArc)]).toEqual([]);
  });

  it('draws in about 20 calls', () => {
    const m = buildUltralightModel();
    let meshes = 0;
    m.root.traverse((o) => {
      if (o instanceof Mesh) meshes++;
    });
    expect(meshes).toBeLessThanOrEqual(20);
  });
});

describe('cockpit gauges', () => {
  it('reads airspeed clockwise from zero, clamped at the top of the scale', () => {
    expect(asiAngle(0, 'kn')).toBe(0);
    expect(asiAngle(35, 'kn')).toBeGreaterThan(asiAngle(24, 'kn'));
    expect(asiAngle(200, 'kn')).toBe(asiAngle(70, 'kn'));
    expect(asiAngle(-5, 'mph')).toBe(0);
  });

  it('turns the altimeter needles once per 1,000 and 10,000 ft', () => {
    const a = altimeterAngles(1_500);
    expect(a.long).toBeCloseTo(Math.PI);
    expect(a.short).toBeCloseTo(0.15 * 2 * Math.PI);
  });

  it('sweeps rpm from 7:30 to 4:30', () => {
    expect(tachAngle(0)).toBeCloseTo((-135 * Math.PI) / 180);
    expect(tachAngle(8_000)).toBeCloseTo((135 * Math.PI) / 180);
    expect(tachAngle(4_000)).toBeCloseTo(0);
  });

  it('rolls the inclinometer ball the way the HUD ball goes, up the bowed tube', () => {
    // Air from the right (β+): step on the right pedal, ball right; full at SLIP_FULL, then clamped.
    expect(slipBall(SLIP_FULL / 2)).toBeCloseTo(0.5);
    expect(slipBall(-1)).toBe(-1);
    const mid = inclinometerBall(0), right = inclinometerBall(slipBall(0.1)), left = inclinometerBall(-1);
    expect(right.x).toBeGreaterThan(mid.x + 30);
    // At rest in the middle, the lowest point (canvas y grows downward); both ways alike.
    expect(right.y).toBeLessThan(mid.y);
    expect(left.y).toBeLessThan(mid.y);
    expect(inclinometerBall(1).x - mid.x).toBeCloseTo(mid.x - left.x);
    expect(inclinometerBall(1.5)).toEqual(inclinometerBall(1));
  });
});
