/** PLACEHOLDER (owner: Ultima). Chase camera only. Replace with chase / cockpit / orbit. */
import { PerspectiveCamera, Vector3 } from 'three';
import type { Aircraft, CameraRig } from '../core/contracts';

export class PlaceholderCamera implements CameraRig {
  readonly camera = new PerspectiveCamera(65, 1, 0.5, 40_000);
  readonly mode = 'chase';
  private offset = new Vector3();

  cycle(): void {}

  update(_dt: number, aircraft: Aircraft): void {
    const o = aircraft.object3d;
    this.offset.set(0, 3, 14).applyQuaternion(o.quaternion);
    this.camera.position.copy(o.position).add(this.offset);
    this.camera.lookAt(o.position);
  }

  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
