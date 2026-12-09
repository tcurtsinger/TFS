import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3, Vector4 } from 'three';
import { mirrorCamera, mirrorMatrix, waterInView } from './reflection';

const LEVEL = 207.57;

/** The game's camera: 55° lens, 16:10, near 0.3 m, far 40 km, at `at` looking at `target`. */
function camera(at: [number, number, number], target: [number, number, number]): PerspectiveCamera {
  const c = new PerspectiveCamera(55, 1.6, 0.3, 40_000);
  c.position.set(...at);
  c.lookAt(...target);
  c.updateMatrixWorld();
  return c;
}

/** A world point in the camera's clip space. */
function clip(c: PerspectiveCamera, p: Vector3): Vector4 {
  return new Vector4(p.x, p.y, p.z, 1).applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix);
}

const inside = (v: Vector4) => Math.abs(v.x) <= v.w && Math.abs(v.y) <= v.w && Math.abs(v.z) <= v.w;

describe("the lake's mirror", () => {
  // 6 m over the water, looking at a shore 300 m off, a little down.
  const eye = camera([100, LEVEL + 6, 50], [-200, LEVEL, 60]);
  const mirror = new PerspectiveCamera();
  mirrorCamera(eye, LEVEL, mirror);

  it('puts the mirror camera under the water, looking along the mirrored line', () => {
    expect(mirror.position.x).toBeCloseTo(100, 6);
    expect(mirror.position.y).toBeCloseTo(LEVEL - 6, 6);
    expect(mirror.position.z).toBeCloseTo(50, 6);
    const f = new Vector3(0, 0, -1).applyQuaternion(eye.quaternion);
    const fm = new Vector3(0, 0, -1).applyQuaternion(mirror.quaternion);
    expect(fm.x).toBeCloseTo(f.x, 6);
    expect(fm.y).toBeCloseTo(-f.y, 6);
    expect(fm.z).toBeCloseTo(f.z, 6);
  });

  it('draws only what is above the water: the lake bed is cut, hills far off are not', () => {
    // On the line of sight 300 m out: just above and just below the water.
    expect(inside(clip(mirror, new Vector3(-200, LEVEL + 0.3, 60)))).toBe(true);
    const under = clip(mirror, new Vector3(-200, LEVEL - 0.3, 60));
    expect(under.z).toBeLessThan(-under.w);
    // The bed right in front of the camera, 3 m down.
    const bed = clip(mirror, new Vector3(60, LEVEL - 3, 51));
    expect(bed.z).toBeLessThan(-bed.w);
    // A hilltop 12 km off, 150 m up, in the mirrored view.
    expect(inside(clip(mirror, new Vector3(-11_900, LEVEL + 150, 300)))).toBe(true);
  });

  it('shows a tree top in the water where the line from the mirrored eye to it meets the lake', () => {
    const m = mirrorMatrix(mirror, new Matrix4());
    const uv = (p: Vector3) => {
      const v = new Vector4(p.x, p.y, p.z, 1).applyMatrix4(m);
      return [v.x / v.w, v.y / v.w];
    };
    // A tree top on the far shore, and where the real eye sees its reflection on the water.
    const top = new Vector3(-210, LEVEL + 12, 70);
    const from = mirror.position;
    const s = (LEVEL - from.y) / (top.y - from.y);
    const water = from.clone().lerp(top, s);
    expect(water.y).toBeCloseTo(LEVEL, 6);
    const [u, v] = uv(water), [ut, vt] = uv(top);
    expect(u).toBeCloseTo(ut, 6);
    expect(v).toBeCloseTo(vt, 6);
    // That spot of water is in the eye's picture, and its reflection inside the mirror image.
    expect(inside(clip(eye, water))).toBe(true);
    for (const x of [u, v]) {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('leaves the camera it mirrors as it was', () => {
    expect(eye.position.y).toBeCloseTo(LEVEL + 6, 9);
    expect(eye.projectionMatrix.elements[10]).toBeCloseTo(new PerspectiveCamera(55, 1.6, 0.3, 40_000).projectionMatrix.elements[10], 9);
  });
});

describe('whether the lake is in the picture', () => {
  // A lake west of x = 0 (bed 10 m down); land east of it, 30 m up. A ridge 200 m high across the
  // lake from x = -900 to -800 hides the water beyond it from a low eye.
  const ground = {
    heightAt: (x: number, z: number) => (x >= 0 ? LEVEL + 30 : x > -900 && x < -800 && z > -5_000 ? LEVEL + 200 : LEVEL - 10),
    waterLevelAt: (x: number) => (x < 0 && !(x > -900 && x < -800) ? LEVEL : null),
  };

  it('sees the lake when looking over it', () => {
    expect(waterInView(camera([200, LEVEL + 80, 0], [-500, LEVEL, 0]), LEVEL, ground)).toBe(true);
  });

  it('does not when looking away over the land', () => {
    expect(waterInView(camera([200, LEVEL + 80, 0], [2_000, LEVEL + 40, 0]), LEVEL, ground)).toBe(false);
  });

  it('does not when the water is behind a ridge', () => {
    // Low, east of the ridge, looking west over it: the lake beyond is hidden behind it.
    expect(waterInView(camera([-500, LEVEL + 50, 0], [-3_000, LEVEL + 90, 0]), LEVEL, {
      ...ground,
      // Only the lake beyond the ridge is water here.
      waterLevelAt: (x: number) => (x < -900 ? LEVEL : null),
    })).toBe(false);
  });

  it('does not for a lake above the eye', () => {
    expect(waterInView(camera([200, LEVEL - 20, 0], [-500, LEVEL - 40, 0]), LEVEL, ground)).toBe(false);
  });
});
