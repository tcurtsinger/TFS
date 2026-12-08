/** Still air. The default until the wind/thermal model lands, and handy in tests. */
import type { Vector3 } from 'three';
import type { Weather } from '../core/contracts';

export class CalmWeather implements Weather {
  readonly surfaceWind = { from: 0, speed: 0 };
  windAt(_x: number, _y: number, _z: number, out: Vector3): Vector3 {
    return out.set(0, 0, 0);
  }
  step(_dt: number): void {}
}
