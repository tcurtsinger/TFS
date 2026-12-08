/** The HUD: the glass-tapes flight display plus the start/pause screen on top of it. */
import type { AircraftState, Hud, World } from '../core/contracts';
import type { GameInput } from '../input/gameInput';
import { GlassHud } from './glassHud';
import { PauseMenu } from './pauseMenu';

export class GameHud implements Hud {
  private readonly display: GlassHud;
  private readonly menu: PauseMenu;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
    world: World,
  ) {
    this.display = new GlassHud(root, world);
    this.menu = new PauseMenu(root, input);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    this.display.update(s, { paused: info.paused, cameraMode: info.cameraMode, trim: this.input.trim });
    this.menu.update(info.paused);
  }
}
