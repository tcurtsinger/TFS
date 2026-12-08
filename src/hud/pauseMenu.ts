/**
 * Start screen (before the first flight) and pause screen: what the game is, the controls, and the
 * settings. Buttons fire the same actions as the keys, through GameInput.trigger.
 */
import { KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { saveSettings, settings } from '../core/settings';
import { applyPreset, matchingPreset, WEATHER_PRESETS } from '../core/weatherPresets';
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
  ['Map · Photo', '<kbd>M</kbd> full map · <kbd>H</kbd> photo mode'],
  ['Pause · Reset', '<kbd>Esc</kbd> or <kbd>P</kbd> · <kbd>⌫</kbd>'],
];
const GAMEPAD: [string, string][] = [
  ['Pitch &amp; roll', 'Left stick'],
  ['Rudder', '<kbd>LT</kbd><kbd>RT</kbd>'],
  ['Throttle', '<kbd>RB</kbd> more <kbd>LB</kbd> less'],
  ['Pitch trim', 'D-pad <kbd>↑</kbd> nose down <kbd>↓</kbd> nose up'],
  ['Look', 'Right stick · click to recentre'],
  ['Camera · Map · Photo', '<kbd>Y</kbd> · <kbd>X</kbd> · <kbd>L3</kbd>'],
  ['Pause · Reset', '<kbd>Menu</kbd> · <kbd>View</kbd>'],
];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const KN_TO_MPH = MPH_PER_MPS / KNOTS_PER_MPS;
/** Two-way choice buttons: on / off. */
const onOff = (key: string) => `<span class="seg" data-${key}><button data-v="on">on</button><button data-v="off">off</button></span>`;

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
          <button class="btn" data-photo title="Freeze the flight, hide the display and fly a camera round to take pictures">Photo mode</button>
        </div>
        <h2>Fly</h2>
        <div class="acts" data-acts></div>
        <div class="wx-head"><h2>Weather</h2><span class="seg" data-wx-preset>${WEATHER_PRESETS.map((p) => `<button data-v="${p.id}">${p.label}</button>`).join('')}</span></div>
        <div class="settings wx">
          <span class="wx-range">Wind from
            <svg class="wx-dial" width="26" height="26" viewBox="-13 -13 26 26" aria-hidden="true"><circle r="12"/><path data-wx-dial d="M0 -7 V7 M-4 2.5 L0 7.5 L4 2.5"/></svg>
            <input type="range" min="0" max="350" step="10" aria-label="Wind direction, degrees it blows from" data-wx-from><b data-wx-from-out></b></span>
          <span class="wx-range">Wind speed<input type="range" min="0" max="30" step="1" aria-label="Wind speed, knots" data-wx-speed><b data-wx-speed-out></b></span>
          <span>Turbulence<span class="seg" data-wx-turb><button data-v="off">off</button><button data-v="light">light</button><button data-v="strong">strong</button></span></span>
          <span>Thermals${onOff('wx-thermals')}</span>
          <span title="Beeps faster and higher as you climb: handy for finding thermals">Variometer${onOff('wx-vario')}</span>
        </div>
        <div class="cols"><div><h2>Keyboard</h2>${table(KEYBOARD)}</div><div><h2>Gamepad</h2>${table(GAMEPAD)}</div></div>
        <div class="settings">
          <span>Speed<span class="seg" data-units><button data-v="kn">knots</button><button data-v="mph">mph</button></span></span>
          <span>Pitch<span class="seg" data-pitch><button data-v="normal">normal</button><button data-v="inverted">inverted</button></span></span>
          <span title="Painted colors are lighter on old graphics cards">Ground<span class="seg" data-ground><button data-v="photos">photos</button><button data-v="painted">painted</button></span></span>
          <span title="Trees are heavy on old graphics cards">Trees${onOff('trees')}</span>
          <span title="Shake with stall buffet and water chop, and bob with g-load">Camera shake${onOff('shake')}</span>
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
    this.q('[data-photo]').addEventListener('click', () => this.input.togglePhoto());
    this.q('[data-units]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v === 'kn' || v === 'mph') {
        settings.speedUnits = v;
        this.saveAndSync();
      }
    });
    this.q('[data-ground]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v === 'photos' || v === 'painted') {
        settings.ground = v;
        this.saveAndSync();
      }
    });
    this.onOff('[data-trees]', (on) => (settings.trees = on));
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
    // Weather: the wind and gusts change at once (main.ts passes settings changes to the weather).
    const from = this.q<HTMLInputElement>('[data-wx-from]');
    from.addEventListener('input', () => {
      settings.windFromDeg = Number(from.value);
      this.saveAndSync();
    });
    const speed = this.q<HTMLInputElement>('[data-wx-speed]');
    speed.addEventListener('input', () => {
      settings.windSpeedKt = Number(speed.value);
      this.saveAndSync();
    });
    this.q('[data-wx-turb]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v === 'off' || v === 'light' || v === 'strong') {
        settings.turbulence = v;
        this.saveAndSync();
      }
    });
    this.q('[data-wx-preset]').addEventListener('click', (e) => {
      const p = WEATHER_PRESETS.find((x) => x.id === (e.target as HTMLElement).dataset.v);
      if (!p) return;
      applyPreset(settings, p);
      this.saveAndSync();
    });
    this.onOff('[data-wx-thermals]', (on) => (settings.thermals = on));
    this.onOff('[data-wx-vario]', (on) => (settings.vario = on));
    this.onOff('[data-shake]', (on) => (settings.cameraShake = on));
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
    this.pressed('[data-ground]', settings.ground);
    this.pressed('[data-trees]', settings.trees ? 'on' : 'off');
    this.q('[data-pitch-note]').textContent = settings.invertPitch ? '↑ = nose up' : '↑ = nose down';
    this.q<HTMLInputElement>('[data-volume]').value = String(Math.round(settings.volume * 100));
    this.q('[data-mute]').setAttribute('aria-pressed', String(settings.muted));

    const from = settings.windFromDeg;
    this.q<HTMLInputElement>('[data-wx-from]').value = String(from);
    this.q('[data-wx-from-out]').textContent = `${String(from).padStart(3, '0')}° ${COMPASS[Math.round(from / 45) % 8]}`;
    this.q('[data-wx-dial]').setAttribute('transform', `rotate(${from})`);
    this.q<HTMLInputElement>('[data-wx-speed]').value = String(settings.windSpeedKt);
    const mph = settings.speedUnits === 'mph';
    this.q('[data-wx-speed-out]').textContent =
      settings.windSpeedKt === 0 ? 'calm' : `${Math.round(settings.windSpeedKt * (mph ? KN_TO_MPH : 1))} ${mph ? 'mph' : 'kt'}`;
    this.pressed('[data-wx-preset]', matchingPreset(settings)?.id ?? '');
    this.pressed('[data-wx-turb]', settings.turbulence);
    this.pressed('[data-wx-thermals]', settings.thermals ? 'on' : 'off');
    this.pressed('[data-wx-vario]', settings.vario ? 'on' : 'off');
    this.pressed('[data-shake]', settings.cameraShake ? 'on' : 'off');
  }

  /** Wire an on/off pair of buttons to a boolean setting. */
  private onOff(sel: string, set: (on: boolean) => void): void {
    this.q(sel).addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v !== 'on' && v !== 'off') return;
      set(v === 'on');
      this.saveAndSync();
    });
  }

  /** Mark the button whose value is `value` as the chosen one. */
  private pressed(sel: string, value: string): void {
    for (const b of this.q(sel).children) {
      b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.v === value));
    }
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.el.querySelector(sel) as T;
  }
}
