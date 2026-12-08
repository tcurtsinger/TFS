/**
 * PLACEHOLDER (owner: Ultima). Bare keyboard input. Replace with smoothed keyboard + gamepad.
 * Arrows/WASD: pitch & roll (Up = nose down). Q/E: rudder. Shift/Ctrl: throttle.
 * C: camera. P/Esc: pause. R: reset.
 */
import type { Actions, Controls, Input } from '../core/contracts';

export class PlaceholderInput implements Input {
  readonly controls: Controls = { pitch: 0, roll: 0, yaw: 0, throttle: 0.6, brake: 0 };
  readonly actions: Actions = { cycleCamera: false, togglePause: false, reset: false };
  private held = new Set<string>();
  private pressed = new Set<string>();

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (!e.repeat) this.pressed.add(e.code);
      this.held.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
  }

  update(dt: number): void {
    const k = (...codes: string[]) => (codes.some((c) => this.held.has(c)) ? 1 : 0);
    const c = this.controls;
    c.pitch = k('ArrowDown', 'KeyS') - k('ArrowUp', 'KeyW');
    c.roll = k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA');
    c.yaw = k('KeyE') - k('KeyQ');
    c.throttle = Math.min(1, Math.max(0, c.throttle + (k('ShiftLeft', 'ShiftRight') - k('ControlLeft', 'ControlRight')) * 0.5 * dt));
    c.brake = k('KeyB');
    const p = (...codes: string[]) => codes.some((code) => this.pressed.has(code));
    this.actions.cycleCamera = p('KeyC');
    this.actions.togglePause = p('KeyP', 'Escape');
    this.actions.reset = p('KeyR');
    this.pressed.clear();
  }
}
