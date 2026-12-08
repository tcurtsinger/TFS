/** PLACEHOLDER (owner: Ultima). Plain text readout. Replace with the designed HUD. */
import type { AircraftState, Hud } from '../core/contracts';
import { FEET_PER_METER, KNOTS_PER_MPS } from '../core/geo';

export class PlaceholderHud implements Hud {
  private el: HTMLElement;

  constructor(root: HTMLElement) {
    this.el = document.createElement('pre');
    this.el.className = 'placeholder-hud';
    root.appendChild(this.el);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    const deg = (r: number) => Math.round((r * 180) / Math.PI);
    this.el.textContent = [
      `IAS  ${(s.airspeed * KNOTS_PER_MPS).toFixed(0)} kn`,
      `ALT  ${(s.altitudeMSL * FEET_PER_METER).toFixed(0)} ft MSL  ${(s.altitudeAGL * FEET_PER_METER).toFixed(0)} AGL`,
      `VS   ${(s.verticalSpeed * FEET_PER_METER * 60).toFixed(0)} fpm`,
      `HDG  ${String(deg(s.heading)).padStart(3, '0')}`,
      `THR  ${(s.throttle * 100).toFixed(0)}%  ${s.rpm.toFixed(0)} rpm  FUEL ${(s.fuel * 100).toFixed(0)}%`,
      s.stallWarning ? 'STALL' : '',
      s.crashed ? `CRASHED: ${s.crashReason} (R to reset)` : '',
      s.onGround ? 'ON WATER' : '',
      info.paused ? 'PAUSED' : '',
      `${info.cameraMode}  ${info.fps.toFixed(0)} fps`,
    ].filter(Boolean).join('\n');
  }
}
