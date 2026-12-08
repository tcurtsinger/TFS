/**
 * Start screen (before the first flight) and pause screen: what the game is, the controls, and the
 * settings. Buttons fire the same actions as the keys, through GameInput.trigger.
 */
import { saveSettings, settings } from '../core/settings';
import type { Activities } from '../activities/activities';
import type { GameInput } from '../input/gameInput';
import './hud.css';

const KEYBOARD: [string, string][] = [
  ['Pitch', '<kbd>W</kbd><kbd>S</kbd> or <kbd>↑</kbd><kbd>↓</kbd><span class="note" data-pitch-note></span>'],
  ['Roll', '<kbd>A</kbd><kbd>D</kbd> or <kbd>←</kbd><kbd>→</kbd>'],
  ['Rudder', '<kbd>Q</kbd><kbd>E</kbd>'],
  ['Throttle', '<kbd>R</kbd> more <kbd>F</kbd> less'],
  ['Pitch trim', '<kbd>T</kbd> nose down <kbd>G</kbd> nose up'],
  ['Camera', '<kbd>C</kbd> change · drag to look · scroll to zoom'],
  ['Map', '<kbd>M</kbd> full map'],
  ['Pause · Reset', '<kbd>Esc</kbd> or <kbd>P</kbd> · <kbd>⌫</kbd>'],
];
const GAMEPAD: [string, string][] = [
  ['Pitch &amp; roll', 'Left stick'],
  ['Rudder', '<kbd>LT</kbd><kbd>RT</kbd>'],
  ['Throttle', '<kbd>RB</kbd> more <kbd>LB</kbd> less'],
  ['Pitch trim', 'D-pad <kbd>↑</kbd> nose down <kbd>↓</kbd> nose up'],
  ['Look', 'Right stick · click to recentre'],
  ['Camera · Map', '<kbd>Y</kbd> · <kbd>X</kbd>'],
  ['Pause · Reset', '<kbd>Menu</kbd> · <kbd>View</kbd>'],
];
const table = (rows: [string, string][]) =>
  `<table class="keys">${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;

export class PauseMenu {
  private readonly el: HTMLElement;
  private started = false;
  private shown: 'start' | 'pause' | null = null;
  private padName: string | null | undefined = undefined;

  constructor(
    root: HTMLElement,
    private readonly input: GameInput,
    private readonly activities: Activities,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'menu';
    this.el.innerHTML = `
      <div class="menu-card" role="dialog" aria-modal="true" aria-labelledby="menuTitle">
        <div class="eyebrow" data-eyebrow></div>
        <h1 id="menuTitle" data-title></h1>
        <p class="lede" data-lede></p>
        <div class="actions">
          <button class="btn primary" data-go></button>
          <button class="btn" data-reset>Reset flight</button>
        </div>
        <h2>Fly</h2>
        <div class="acts" data-acts></div>
        <div class="cols"><div><h2>Keyboard</h2>${table(KEYBOARD)}</div><div><h2>Gamepad</h2>${table(GAMEPAD)}</div></div>
        <div class="settings">
          <span>Speed<span class="seg" data-units><button data-v="kn">knots</button><button data-v="mph">mph</button></span></span>
          <span>Pitch<span class="seg" data-pitch><button data-v="normal">normal</button><button data-v="inverted">inverted</button></span></span>
          <span class="sound">Sound<input type="range" min="0" max="100" step="5" aria-label="Volume" data-volume><span class="seg"><button data-mute aria-pressed="false">mute</button></span></span>
          <span class="pad" data-pad><i></i><span data-pad-text></span></span>
        </div>
      </div>`;
    root.appendChild(this.el);

    this.q('[data-go]').addEventListener('click', () => this.input.trigger('togglePause'));
    this.q('[data-reset]').addEventListener('click', () => {
      this.input.trigger('reset');
      this.input.trigger('togglePause');
    });
    this.q('[data-units]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v === 'kn' || v === 'mph') {
        settings.speedUnits = v;
        this.saveAndSync();
      }
    });
    this.q('[data-pitch]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v) {
        settings.invertPitch = v === 'inverted';
        this.saveAndSync();
      }
    });
    this.q('[data-acts]').addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest('button')?.dataset.id;
      if (!id) return;
      this.activities.select(id);
      this.input.trigger('reset');
      this.input.trigger('togglePause');
    });
    const volume = this.q<HTMLInputElement>('[data-volume]');
    volume.addEventListener('input', () => {
      settings.volume = Number(volume.value) / 100;
      settings.muted = false;
      this.saveAndSync();
    });
    this.q('[data-mute]').addEventListener('click', () => {
      settings.muted = !settings.muted;
      this.saveAndSync();
    });
    this.syncSettings();
  }

  /** Call once per frame. */
  update(paused: boolean): void {
    if (!paused) this.started = true;
    const want = paused ? (this.started ? 'pause' : 'start') : null;
    if (want !== this.shown) {
      this.shown = want;
      this.el.classList.toggle('on', want !== null);
      if (want) this.fill(want);
    }
    if (want && this.padName !== this.input.gamepadName) {
      this.padName = this.input.gamepadName;
      this.q('[data-pad]').classList.toggle('ok', this.padName !== null);
      this.q('[data-pad-text]').textContent = this.padName
        ? `Gamepad connected: ${this.padName}`
        : 'No gamepad: press any button on it to connect';
    }
  }

  private fill(screen: 'start' | 'pause'): void {
    const start = screen === 'start';
    this.q('[data-eyebrow]').textContent = start ? 'Lake Travis · Texas' : 'Lake Travis Ultralight';
    this.q('[data-title]').textContent = start ? 'Lake Travis Ultralight' : 'Paused';
    this.q('[data-lede]').textContent = start
      ? 'A float ultralight, starting over the main basin just above Mansfield Dam. Land on the lake any time.'
      : 'The flight is frozen. Press Esc or P to carry on.';
    const go = this.q<HTMLButtonElement>('[data-go]');
    go.textContent = start ? 'Start flying' : 'Resume';
    this.q('[data-reset]').style.display = start ? 'none' : '';
    this.fillActivities();
    go.focus({ preventScroll: true });
  }

  /** One button per activity, the current one marked, with personal bests. */
  private fillActivities(): void {
    const box = this.q('[data-acts]');
    box.textContent = '';
    for (const c of this.activities.choices()) {
      const b = document.createElement('button');
      b.dataset.id = c.id;
      b.setAttribute('aria-pressed', String(c.id === this.activities.id));
      b.textContent = c.label;
      if (c.best) {
        const s = document.createElement('small');
        s.textContent = c.best;
        b.appendChild(s);
      }
      box.appendChild(b);
    }
  }

  private saveAndSync(): void {
    saveSettings();
    this.syncSettings();
  }

  private syncSettings(): void {
    for (const b of this.q('[data-units]').children) {
      b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.v === settings.speedUnits));
    }
    for (const b of this.q('[data-pitch]').children) {
      b.setAttribute('aria-pressed', String(((b as HTMLElement).dataset.v === 'inverted') === settings.invertPitch));
    }
    this.q('[data-pitch-note]').textContent = settings.invertPitch ? '↑ = nose up' : '↑ = nose down';
    this.q<HTMLInputElement>('[data-volume]').value = String(Math.round(settings.volume * 100));
    this.q('[data-mute]').setAttribute('aria-pressed', String(settings.muted));
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.el.querySelector(sel) as T;
  }
}
