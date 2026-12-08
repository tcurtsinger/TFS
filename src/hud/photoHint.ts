/**
 * Photo mode's only on-screen text: the keys, for a few seconds after going in, and "Saved …"
 * after each picture. Everything else in the HUD is hidden in photo mode (GameHud).
 */
import type { GameInput } from '../input/gameInput';
import { firstKey } from '../input/keyBindings';

/** Seconds the hint stays before fading. */
const SHOW_FOR = 4;

export class PhotoHint {
  private readonly el: HTMLElement;
  private on = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'photo-hint';
    this.el.setAttribute('role', 'status');
    root.appendChild(this.el);
  }

  update(photo: boolean): void {
    if (photo === this.on) return;
    this.on = photo;
    if (photo) this.show(this.keys());
    else this.hide();
  }

  /** A picture was saved under this file name. */
  saved(name: string): void {
    this.show(`Saved ${name}`);
  }

  private keys(): string {
    return this.input.gamepadName
      ? 'Photo mode · left stick moves · LT/RT down/up · right stick looks · A saves a picture · L3 or Menu goes back'
      : `Photo mode · ${firstKey('pitchForward')}${firstKey('rollLeft')}${firstKey('pitchBack')}${firstKey('rollRight')} moves · ` +
          `${firstKey('rudderLeft')}/${firstKey('rudderRight')} down/up · Shift faster · drag to look · scroll to zoom · ` +
          `Enter saves a picture · ${firstKey('photo')} or Esc goes back`;
  }

  private show(text: string): void {
    this.el.textContent = text;
    this.el.classList.add('on');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('on'), SHOW_FOR * 1000);
  }

  private hide(): void {
    clearTimeout(this.timer);
    this.el.classList.remove('on');
  }
}
