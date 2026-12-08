/**
 * The HUD: the glass-tapes flight display, the crash screen, and the start/pause screen on top.
 * In photo mode (camera mode 'photo') all of it is hidden but the photo hint.
 */
import type { PerspectiveCamera } from 'three';
import type { Aircraft, AircraftState, Hud, Weather, World } from '../core/contracts';
import type { Activities } from '../activities/activities';
import type { GameInput } from '../input/gameInput';
import { ActivityPanel } from './activityPanel';
import { CrashScreen } from './crashScreen';
import { FlightPathMarker } from './flightPathMarker';
import { settings } from '../core/settings';
import { GlassHud } from './glassHud';
import { MovingMap } from './movingMap';
import { PauseMenu } from './pauseMenu';
import { PhotoHint } from './photoHint';
import { HudNote } from './hudNote';

export class GameHud implements Hud {
  private readonly display: GlassHud;
  private readonly fpm: FlightPathMarker;
  private readonly crash: CrashScreen;
  private readonly panel: ActivityPanel;
  readonly map: MovingMap;
  private readonly menu: PauseMenu;
  private readonly photoHint: PhotoHint;
  private readonly passing: HudNote;

  constructor(
    private readonly root: HTMLElement,
    private readonly input: GameInput,
    world: World,
    private readonly aircraft: Aircraft,
    private readonly activities: Activities,
    private readonly weather: Weather,
    camera: PerspectiveCamera,
  ) {
    this.display = new GlassHud(root, world);
    this.fpm = new FlightPathMarker(this.display.frame, world, camera);
    this.map = new MovingMap(this.display.frame, world, weather.thermalsNear?.bind(weather));
    this.panel = new ActivityPanel(this.display.frame, root, activities, input);
    this.crash = new CrashScreen(root, aircraft, input);
    this.menu = new PauseMenu(root, input, activities);
    this.photoHint = new PhotoHint(root, input);
    this.passing = new HudNote(this.display.frame);
  }

  /** Tell the player something in passing, in flight (it fades after a few seconds). */
  note(text: string): void {
    this.passing.show(text);
  }

  /** Tell the player a photo-mode picture was saved. */
  pictureSaved(name: string): void {
    this.photoHint.saved(name);
  }

  update(s: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void {
    const photo = info.cameraMode === 'photo';
    this.root.classList.toggle('photo', photo);
    this.photoHint.update(photo);
    this.display.update(s, { paused: info.paused, cameraMode: info.cameraMode, trim: this.input.trim, wind: this.weather.surfaceWind });
    this.fpm.update(this.aircraft);
    if (this.input.ui.toggleMap && !info.paused) this.map.open = !this.map.open;
    this.map.overlay = this.activities.active?.overlay ?? {};
    this.map.showThermals = settings.vario;
    this.map.update(s, info.paused);
    this.panel.update(info.paused, this.aircraft.state.crashed);
    this.crash.update(info.paused);
    this.menu.update(info.paused);
  }
}
