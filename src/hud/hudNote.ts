/**
 * A passing note to the player in flight (e.g. "Graphics set to low…"), in the HUD frame under the
 * heading readout, fading away.
 */

/** Seconds a note stays before fading. */
const SHOW_FOR = 8;

export class HudNote {
  private readonly el: HTMLElement;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(frame: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'g-note';
    this.el.setAttribute('role', 'status');
    frame.appendChild(this.el);
  }

  show(text: string): void {
    this.el.textContent = text;
    this.el.classList.add('on');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.el.classList.remove('on'), SHOW_FOR * 1000);
  }
}
