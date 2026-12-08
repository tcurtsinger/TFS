/**
 * The HUD: flight readouts plus the start/pause screen.
 * The readout is still a plain text block; it becomes the HUD design Travis picks
 * (Designs/TFS/flight-hud) in the next change.
 */
import type { AircraftState, Hud } from '../core/contracts';
import { FEET_PER_METER, KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { settings } from '../core/settings';
import type { GameInput } from '../input/gameInput';
import { PauseMenu } from './pauseMenu';

export class GameHud implements Hud {
  private readonly readout: HTMLElement;
  private readonly menu: PauseMenu;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
  ) {
    this.readout = document.createElement('pre');
    this.readout.className = 'placeholder-hud';
    root.appendChild(this.readout);
    this.menu = new PauseMenu(root, input);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    this.menu.update(info.paused);
    const mph = settings.speedUnits === 'mph';
    const speed = s.airspeed * (mph ? MPH_PER_MPS : KNOTS_PER_MPS);
    const hdg = Math.round((s.heading * 180) / Math.PI) % 360;
    const trim = Math.round(this.input.trim * 100);
    this.readout.textContent = [
      `IAS  ${speed.toFixed(0)} ${mph ? 'mph' : 'kn'}`,
      `ALT  ${(s.altitudeMSL * FEET_PER_METER).toFixed(0)} ft MSL  ${(s.altitudeAGL * FEET_PER_METER).toFixed(0)} AGL`,
      `VS   ${(s.verticalSpeed * FEET_PER_METER * 60).toFixed(0)} fpm`,
      `HDG  ${String(hdg).padStart(3, '0')}`,
      `THR  ${(s.throttle * 100).toFixed(0)}%  ${s.rpm.toFixed(0)} rpm  FUEL ${(s.fuel * 100).toFixed(0)}%`,
      `TRIM ${trim > 0 ? '+' : ''}${trim}%`,
      s.onGround ? 'ON WATER' : '',
      s.stallWarning ? 'STALL' : '',
      s.crashed ? `CRASHED: ${s.crashReason}. Press Backspace to fly again` : '',
      `${info.cameraMode}  ${info.fps.toFixed(0)} fps`,
    ]
      .filter(Boolean)
      .join('\n');
  }
}
