/**
 * The lake's mirror (high graphics): each frame, the scene drawn from the camera mirrored in the
 * water, into an image the water shader reads instead of the sky's environment map (water.ts). The
 * shores, trees, docks, boats, bridges, clouds and the aircraft itself then show in the lake.
 *
 * The mirror camera is the camera reflected in the lake's level, with its near plane bent onto the
 * water (an oblique projection, as three.js's Reflector does): nothing under the water is drawn, so
 * the lake bed isn't mirrored. The image is half the picture's size, in linear colour at half-float
 * depth: three.js tone-maps only what goes to the screen, so it is in the same units as the sky's
 * environment map it stands in for.
 *
 * One lake at a time (the world picks the one under or nearest the camera): water at another level
 * keeps the sky's reflection.
 */
import {
  HalfFloatType, LinearFilter, Matrix4, PerspectiveCamera, Plane, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Object3D, type Scene, type Texture, type WebGLRenderer,
} from 'three';

/** The mirror image's size against the picture's. */
const SCALE = 0.5;

/** For the water shader: the image, world position → its uv (xy / w), the mirrored level, and on (1) or off. */
export interface MirrorUniforms {
  uMirror: { value: Texture };
  uMirrorMatrix: { value: Matrix4 };
  uMirrorLevel: { value: number };
  uMirrorOn: { value: number };
  /** How far past the water a ripple's tilt is taken to carry the reflected ray, m (most: its distance from the eye). */
  uMirrorReach: { value: number };
}

export class LakeMirror {
  readonly camera = new PerspectiveCamera();
  readonly uniforms: MirrorUniforms;
  /** Left out of the mirror: the water itself, and what lies on it (wake, spray, the aircraft's shadow). */
  readonly hidden: Object3D[] = [];
  /** Drawn at all (high graphics); off, the water reflects only the sky. */
  enabled = true;
  private readonly target = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: true,
  });
  private readonly size = new Vector2();

  constructor() {
    this.uniforms = {
      uMirror: { value: this.target.texture },
      uMirrorMatrix: { value: new Matrix4() },
      uMirrorLevel: { value: 0 },
      uMirrorOn: { value: 0 },
      uMirrorReach: { value: 6 },
    };
  }

  /**
   * Draw the mirror image of `scene` for `camera` in the water at `level` (null: no lake near), before
   * the frame. `around` runs just before and after it: cheaper stand-ins for the costliest detail.
   */
  render(
    renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, level: number | null,
    around?: { before(mirror: PerspectiveCamera): void; after(): void },
  ): void {
    camera.updateMatrixWorld();
    const on = this.enabled && level !== null && camera.matrixWorld.elements[13] > level + 0.05;
    this.uniforms.uMirrorOn.value = on ? 1 : 0;
    if (!on) return;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.max(1, Math.round(this.size.x * SCALE)), h = Math.max(1, Math.round(this.size.y * SCALE));
    if (w !== this.target.width || h !== this.target.height) this.target.setSize(w, h);

    mirrorCamera(camera, level, this.camera);
    mirrorMatrix(this.camera, this.uniforms.uMirrorMatrix.value);
    this.uniforms.uMirrorLevel.value = level;

    const shown = this.hidden.map((o) => o.visible);
    for (const o of this.hidden) o.visible = false;
    around?.before(this.camera);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(scene, this.camera);
    renderer.setRenderTarget(previous);
    around?.after();
    this.hidden.forEach((o, i) => (o.visible = shown[i]));
  }

  dispose(): void {
    this.target.dispose();
  }
}

const _c = new Vector3();
const _forward = new Vector3();
const _rotation = new Matrix4();
const _plane = new Plane();
const _clip = new Vector4();
const _q = new Vector4();
const UP = new Vector3(0, 1, 0);

/**
 * `out` becomes `camera` mirrored in the water plane y = level (upside down, as a real reflection's
 * camera is), with the same lens, and its near plane bent onto the water so only what is above the
 * water draws.
 */
export function mirrorCamera(camera: PerspectiveCamera, level: number, out: PerspectiveCamera): void {
  camera.updateMatrixWorld();
  _c.setFromMatrixPosition(camera.matrixWorld);
  _rotation.extractRotation(camera.matrixWorld);
  _forward.set(0, 0, -1).applyMatrix4(_rotation);
  out.position.set(_c.x, 2 * level - _c.y, _c.z);
  out.up.set(0, 1, 0).applyMatrix4(_rotation);
  out.up.y = -out.up.y;
  out.lookAt(_c.x + _forward.x, 2 * level - _c.y - _forward.y, _c.z + _forward.z);
  out.fov = camera.fov;
  out.aspect = camera.aspect;
  out.zoom = camera.zoom;
  out.near = camera.near;
  out.far = camera.far;
  out.projectionMatrix.copy(camera.projectionMatrix);
  out.updateMatrixWorld();

  // The water plane in the mirror camera's view space, and the projection's near plane moved onto it
  // (Lengyel's oblique near plane): its z row is replaced, so x, y and w, and the image, are unchanged.
  _plane.setFromNormalAndCoplanarPoint(UP, _c.set(0, level, 0)).applyMatrix4(out.matrixWorldInverse);
  _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
  const e = out.projectionMatrix.elements;
  _q.set((Math.sign(_clip.x) + e[8]) / e[0], (Math.sign(_clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
  _clip.multiplyScalar(2 / _clip.dot(_q));
  e[2] = _clip.x;
  e[6] = _clip.y;
  e[10] = _clip.z + 1;
  e[14] = _clip.w;
  out.projectionMatrixInverse.copy(out.projectionMatrix).invert();
}

/** World position → the mirror image's uv (after dividing by w), for the mirror camera `mirror`. */
export function mirrorMatrix(mirror: PerspectiveCamera, out: Matrix4): Matrix4 {
  return out
    .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
    .multiply(mirror.projectionMatrix)
    .multiply(mirror.matrixWorldInverse);
}

/** View rays across and up the picture for waterInView, and ground samples along each. */
const VIEW_COLS = 16;
const VIEW_ROWS = 10;
const VIEW_STEPS = 8;
/** Water farther than this isn't looked for, m (it is a thin line in the haze by then). */
const VIEW_REACH = 30_000;
const _ray = new Vector3();

/**
 * Whether any of the lake at `level` shows in the camera's picture: a grid of view rays, each to
 * where it meets the water plane, counted if there is lake there and the ground doesn't rise above
 * the ray on the way (sampled VIEW_STEPS times). Water between the rays can be missed; the caller
 * keeps the mirror on a while after it was last seen.
 */
export function waterInView(
  camera: PerspectiveCamera, level: number,
  ground: { heightAt(x: number, z: number): number; waterLevelAt(x: number, z: number): number | null },
): boolean {
  camera.updateMatrixWorld();
  const c = _c.setFromMatrixPosition(camera.matrixWorld);
  const cx = c.x, cy = c.y, cz = c.z;
  if (cy <= level) return false;
  for (let j = 0; j < VIEW_ROWS; j++) {
    for (let i = 0; i < VIEW_COLS; i++) {
      _ray.set(-1 + (2 * (i + 0.5)) / VIEW_COLS, -1 + (2 * (j + 0.5)) / VIEW_ROWS, 0.5).unproject(camera);
      _ray.x -= cx;
      _ray.y -= cy;
      _ray.z -= cz;
      _ray.normalize();
      if (_ray.y > -1e-4) continue;
      const t = (level - cy) / _ray.y;
      if (t > VIEW_REACH) continue;
      const lake = ground.waterLevelAt(cx + _ray.x * t, cz + _ray.z * t);
      if (lake === null || Math.abs(lake - level) > 0.5) continue;
      let open = true;
      for (let k = 1; k <= VIEW_STEPS && open; k++) {
        const s = (t * k) / (VIEW_STEPS + 1);
        open = ground.heightAt(cx + _ray.x * s, cz + _ray.z * s) <= cy + _ray.y * s;
      }
      if (open) return true;
    }
  }
  return false;
}
