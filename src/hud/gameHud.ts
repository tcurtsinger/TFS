/** The HUD: the glass-tapes flight display, the crash screen, and the start/pause screen on top. */
import type { Aircraft, AircraftState, Hud, World } from '../core/contracts';
import type { GameInput } from '../input/gameInput';
import { CrashScreen } from './crashScreen';
import { GlassHud } from './glassHud';
import { MovingMap } from './movingMap';
import { PauseMenu } from './pauseMenu';

export class GameHud implements Hud {
  private readonly display: GlassHud;
  private readonly crash: CrashScreen;
  readonly map: MovingMap;
  private readonly menu: PauseMenu;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
    world: World,
    aircraft: Aircraft,
  ) {
    this.display = new GlassHud(root, world);
    this.map = new MovingMap(this.display.frame, world);
    this.crash = new CrashScreen(root, aircraft, input);
    this.menu = new PauseMenu(root, input);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    this.display.update(s, { paused: info.paused, cameraMode: info.cameraMode, trim: this.input.trim });
    if (this.input.ui.toggleMap && !info.paused) this.map.open = !this.map.open;
    this.map.update(s, info.paused);
    this.crash.update(info.paused);
    this.menu.update(info.paused);
  }
}
