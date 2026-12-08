/** The HUD: the glass-tapes flight display, the crash screen, and the start/pause screen on top. */
import type { Aircraft, AircraftState, Hud, Weather, World } from '../core/contracts';
import type { Activities } from '../activities/activities';
import type { GameInput } from '../input/gameInput';
import { ActivityPanel } from './activityPanel';
import { CrashScreen } from './crashScreen';
import { GlassHud } from './glassHud';
import { MovingMap } from './movingMap';
import { PauseMenu } from './pauseMenu';

export class GameHud implements Hud {
  private readonly display: GlassHud;
  private readonly crash: CrashScreen;
  private readonly panel: ActivityPanel;
  readonly map: MovingMap;
  private readonly menu: PauseMenu;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
    world: World,
    private readonly aircraft: Aircraft,
    private readonly activities: Activities,
    private readonly weather: Weather,
  ) {
    this.display = new GlassHud(root, world);
    this.map = new MovingMap(this.display.frame, world);
    this.panel = new ActivityPanel(this.display.frame, root, activities, input);
    this.crash = new CrashScreen(root, aircraft, input);
    this.menu = new PauseMenu(root, input, activities);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    this.display.update(s, { paused: info.paused, cameraMode: info.cameraMode, trim: this.input.trim, wind: this.weather.surfaceWind });
    if (this.input.ui.toggleMap && !info.paused) this.map.open = !this.map.open;
    this.map.overlay = this.activities.active?.overlay ?? {};
    this.map.update(s, info.paused);
    this.panel.update(info.paused, this.aircraft.state.crashed);
    this.crash.update(info.paused);
    this.menu.update(info.paused);
  }
}
