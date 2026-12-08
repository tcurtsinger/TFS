/**
 * Start screen (before the first flight) and pause screen: what the game is, the controls, and the
 * settings. Buttons fire the same actions as the keys, through GameInput.trigger.
 */
import { KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { saveSettings, settings } from '../core/settings';
import { forgetAutoLow, graphicsFor } from '../core/autoGraphics';
import { COLOR_SCHEMES, isColorScheme } from '../aircraft/colorSchemes';
import { applyPreset, matchingPreset, WEATHER_PRESETS } from '../core/weatherPresets';
import type { Activities } from '../activities/activities';
import { formatDistance } from '../activities/activity';
import { formatAloft, formatSink, type LogEntry } from '../activities/flightLog';
import { bestLandingAnywhere } from '../activities/records';
import { LANDMARKS } from '../core/landmarks';
import type { GameInput } from '../input/gameInput';
import {
  bindKey, clearKey, firstKey, isReserved, keyLabel, keys, normalizeCode, onKeysChange, resetKeys, saveKeys, SLOTS,
  type BindId,
} from '../input/keyBindings';
import './hud.css';

/**
 * The keyboard rows on the Keys tab, each key a button that changes it: a row's label, and its
 * binds with a word for each where the row has two (Pitch: nose down, nose up).
 */
const KEY_ROWS: { label: string; binds: [BindId, string][] }[] = [
  { label: 'Pitch', binds: [['pitchForward', 'nose down'], ['pitchBack', 'nose up']] },
  { label: 'Roll', binds: [['rollLeft', 'left'], ['rollRight', 'right']] },
  { label: 'Rudder', binds: [['rudderLeft', 'left'], ['rudderRight', 'right']] },
  { label: 'Throttle', binds: [['throttleUp', 'more'], ['throttleDown', 'less']] },
  { label: 'Pitch trim', binds: [['trimDown', 'nose down'], ['trimUp', 'nose up']] },
  { label: 'Camera · Map · Photo', binds: [['camera', ''], ['map', ''], ['photo', '']] },
  { label: 'Pause · Reset', binds: [['pause', ''], ['reset', '']] },
];
const KEYS_NOTE = 'Click a key to change it. Mouse: drag the view to look, wheel to zoom.';
const escapeHtml = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const GAMEPAD: [string, string][] = [
  ['Pitch &amp; roll', 'Left stick'],
  ['Rudder', '<kbd>LT</kbd><kbd>RT</kbd>'],
  ['Throttle', '<kbd>RB</kbd> more <kbd>LB</kbd> less'],
  ['Pitch trim', 'D-pad <kbd>↑</kbd> nose down <kbd>↓</kbd> nose up'],
  ['Look', 'Right stick · click to recentre'],
  ['Camera · Map', '<kbd>Y</kbd> · <kbd>X</kbd>'],
  ['Photo mode', '<kbd>L3</kbd> left stick click'],
  ['Pause · Reset', '<kbd>Menu</kbd> · <kbd>View</kbd>'],
];
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const KN_TO_MPH = MPH_PER_MPS / KNOTS_PER_MPS;
const hexColor = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
/** One button per colour scheme, each showing its trim, floats and jacket. */
const schemeButtons = Object.entries(COLOR_SCHEMES)
  .map(([id, s]) => {
    const chips = [s.trim, s.floats, s.jacket].map((c) => `<i style="background:${hexColor(c)}"></i>`).join('');
    return `<button data-v="${id}"><span class="chips" aria-hidden="true">${chips}</span>${s.name}</button>`;
  })
  .join('');
/** Two-way choice buttons: on / off. */
const onOff = (key: string) => `<span class="seg" data-${key}><button data-v="on">on</button><button data-v="off">off</button></span>`;

/** The tabs under the buttons: what to fly, the weather, the keys, the settings. */
const TABS = [['fly', 'Fly'], ['weather', 'Weather'], ['keys', 'Keys'], ['settings', 'Settings']] as const;
type Tab = (typeof TABS)[number][0];

/** The flight log's rows: a label, and how to show it for one flight or all of them. */
const LOG_ROWS: [string, (e: LogEntry) => string][] = [
  ['Time aloft', (e) => formatAloft(e.seconds)],
  ['Distance flown', (e) => formatDistance(e.meters)],
  ['Landings', (e) => String(e.landings)],
  ['Softest landing', (e) => formatSink(e.softest)],
];

const table = (rows: [string, string][]) =>
  `<table class="keys">${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;

export class PauseMenu {
  private readonly el: HTMLElement;
  private started = false;
  private shown: 'start' | 'pause' | null = null;
  private padName: string | null | undefined = undefined;
  /** The open tab: kept between pauses. */
  private tab: Tab = 'fly';
  /** The key button waiting for a key press, if any. */
  private capture: { id: BindId; slot: number } | null = null;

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
        <div class="tabs" role="tablist" aria-label="Menu" data-tabs>
          ${TABS.map(([id, label]) => `<button role="tab" id="tab-${id}" aria-controls="panel-${id}" data-tab="${id}">${label}</button>`).join('')}
        </div>
        <div class="panels">
          <section role="tabpanel" id="panel-fly" aria-labelledby="tab-fly" data-panel="fly">
            <div class="acts" data-acts></div>
            <p class="about" data-about></p>
            <div class="log">
              <h2>Flight log</h2>
              <table class="log-table" data-log-table></table>
              <p class="note" data-log-note></p>
            </div>
          </section>
          <section role="tabpanel" id="panel-weather" aria-labelledby="tab-weather" data-panel="weather">
            <div class="form">
              <span class="lbl">Preset</span><span class="seg" data-wx-preset>${WEATHER_PRESETS.map((p) => `<button data-v="${p.id}">${p.label}</button>`).join('')}</span>
              <span class="lbl">Wind from</span><span class="wx-range">
                <svg class="wx-dial" width="26" height="26" viewBox="-13 -13 26 26" aria-hidden="true"><circle r="12"/><path data-wx-dial d="M0 -7 V7 M-4 2.5 L0 7.5 L4 2.5"/></svg>
                <input type="range" min="0" max="350" step="10" aria-label="Wind direction, degrees it blows from" data-wx-from><b data-wx-from-out></b></span>
              <span class="lbl">Wind speed</span><span class="wx-range"><i class="wx-dial-space"></i><input type="range" min="0" max="30" step="1" aria-label="Wind speed, knots" data-wx-speed><b data-wx-speed-out></b></span>
              <span class="lbl">Turbulence</span><span class="seg" data-wx-turb><button data-v="off">off</button><button data-v="light">light</button><button data-v="strong">strong</button></span>
              <span class="lbl">Thermals</span>${onOff('wx-thermals')}
              <span class="lbl">Variometer</span><span class="row">${onOff('wx-vario')}<span class="note">beeps faster and higher as you climb, and shows thermals on the map</span></span>
            </div>
          </section>
          <section role="tabpanel" id="panel-keys" aria-labelledby="tab-keys" data-panel="keys">
            <div class="cols">
              <div>
                <h2>Keyboard</h2>
                <table class="keys rebind" data-rebind></table>
                <div class="rebind-foot"><span class="note" data-keys-note aria-live="polite"></span><button class="link" data-keys-reset>Reset keys</button></div>
              </div>
              <div><h2>Gamepad</h2>${table(GAMEPAD)}</div>
            </div>
          </section>
          <section role="tabpanel" id="panel-settings" aria-labelledby="tab-settings" data-panel="settings">
            <div class="form">
              <span class="lbl">Speed</span><span class="seg" data-units><button data-v="kn">knots</button><button data-v="mph">mph</button></span>
              <span class="lbl">Pitch</span><span class="seg" data-pitch><button data-v="normal">normal</button><button data-v="inverted">inverted</button></span>
              <span class="lbl">Aircraft</span><span class="row"><span class="seg" data-colors>${schemeButtons}</span></span>
              <span class="lbl">HUD size</span><span class="row"><span class="seg" data-hud-size><button data-v="small">small</button><button data-v="normal">normal</button><button data-v="large">large</button></span><span class="note">small for big monitors, large for small laptops</span></span>
              <span class="lbl">Graphics</span><span class="row"><span class="seg" data-graphics><button data-v="auto">auto</button><button data-v="high">high</button><button data-v="low">low</button></span><span class="note" data-graphics-note></span></span>
              <span class="lbl">Ground</span><span class="row"><span class="seg" data-ground><button data-v="photos">photos</button><button data-v="painted">painted</button></span><span class="note">painted colors are lighter on old graphics cards</span></span>
              <span class="lbl">Trees</span><span class="row">${onOff('trees')}<span class="note">heavy on old graphics cards</span></span>
              <span class="lbl">Buildings</span><span class="row">${onOff('buildings')}<span class="note">from OpenStreetMap: © OpenStreetMap contributors</span></span>
              <span class="lbl">Roads</span><span class="row">${onOff('roads')}<span class="note">painted on the ground, from OpenStreetMap</span></span>
              <span class="lbl">Camera shake</span><span class="row">${onOff('shake')}<span class="note">with stall buffet and water chop, and a bob with g-load</span></span>
              <span class="lbl">Sound</span><span class="sound"><input type="range" min="0" max="100" step="5" aria-label="Volume" data-volume><span class="seg"><button data-mute aria-pressed="false">mute</button></span></span>
              <span class="lbl">Gamepad</span><span class="pad" data-pad><i></i><span data-pad-text></span></span>
            </div>
          </section>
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
    this.q('[data-colors]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).closest('button')?.dataset.v;
      if (isColorScheme(v)) {
        settings.colors = v;
        this.saveAndSync();
      }
    });
    this.q('[data-graphics]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if ((v === 'auto' || v === 'high' || v === 'low') && v !== settings.graphics) {
        // Any change forgets an automatic drop: auto starts over at high.
        forgetAutoLow();
        settings.graphics = v;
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
    this.onOff('[data-buildings]', (on) => (settings.buildings = on));
    this.onOff('[data-roads]', (on) => (settings.roads = on));
    this.q('[data-hud-size]').addEventListener('click', (e) => {
      const v = (e.target as HTMLElement).dataset.v;
      if (v === 'small' || v === 'normal' || v === 'large') {
        settings.hudSize = v;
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

    // Keys: click a key, then press the new one (Esc cancels, Delete removes it).
    this.q('[data-rebind]').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-bind]');
      if (!b) return;
      const id = b.dataset.bind as BindId;
      const slot = Number(b.dataset.slot);
      if (this.capture?.id === id && this.capture.slot === slot) this.endCapture();
      else this.startCapture(id, slot);
    });
    this.el.addEventListener('pointerdown', (e) => {
      if (this.capture && !(e.target as HTMLElement).closest('[data-bind]')) this.endCapture();
    });
    // Before GameInput sees it (capture phase), so the key pressed doesn't also fly or unpause.
    window.addEventListener('keydown', (e) => this.captureKey(e), { capture: true });
    this.q('[data-keys-reset]').addEventListener('click', () => {
      this.capture = null;
      resetKeys();
      saveKeys();
      this.keysNote('Keys are back to the defaults.');
    });
    onKeysChange(() => {
      this.renderKeys();
      this.fillLede();
    });

    // Tabs: click, or the arrow keys, Home and End along the tab row (the usual tab keys).
    const tabs = this.q('[data-tabs]');
    tabs.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
      if (id) this.showTab(id);
    });
    tabs.addEventListener('keydown', (e) => {
      const ids = TABS.map(([id]) => id);
      const i = ids.indexOf(this.tab);
      const next =
        e.key === 'ArrowRight' ? ids[(i + 1) % ids.length]
        : e.key === 'ArrowLeft' ? ids[(i + ids.length - 1) % ids.length]
        : e.key === 'Home' ? ids[0]
        : e.key === 'End' ? ids[ids.length - 1]
        : undefined;
      if (!next) return;
      e.preventDefault();
      this.showTab(next);
      this.q(`[data-tab="${next}"]`).focus();
    });
    this.showTab(this.tab);
    this.syncSettings();
    this.keysNote(KEYS_NOTE);
  }

  private showTab(id: Tab): void {
    if (this.capture) this.endCapture();
    this.tab = id;
    for (const b of this.el.querySelectorAll<HTMLElement>('[data-tab]')) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    // Every panel keeps its place (so the card keeps its height); only the open one shows.
    for (const p of this.el.querySelectorAll<HTMLElement>('[data-panel]')) p.classList.toggle('off', p.dataset.panel !== id);
  }

  /** Call once per frame. */
  update(paused: boolean): void {
    if (!paused) this.started = true;
    const want = paused ? (this.started ? 'pause' : 'start') : null;
    if (want !== this.shown) {
      this.shown = want;
      if (this.capture) this.endCapture();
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
    this.fillLede();
    this.graphicsNote();
    const go = this.q<HTMLButtonElement>('[data-go]');
    go.textContent = start ? 'Start flying' : 'Resume';
    this.q('[data-reset]').style.display = start ? 'none' : '';
    this.fillActivities();
    this.fillLog(start);
    go.focus({ preventScroll: true });
  }

  /** The line under the title; the pause screen's names the pause keys. */
  private fillLede(): void {
    this.q('[data-lede]').textContent = this.shown !== 'pause'
      ? 'A float ultralight, starting over the main basin just above Mansfield Dam. Land on the lake any time.'
      : `The flight is frozen. Press Esc${keys.pause.length ? ` or ${firstKey('pause')}` : ''} to carry on.`;
  }

  /** One button per activity, the current one marked, with personal bests. */
  private fillActivities(): void {
    const box = this.q('[data-acts]');
    box.textContent = '';
    for (const c of this.activities.choices()) {
      const b = document.createElement('button');
      b.dataset.id = c.id;
      b.setAttribute('aria-pressed', String(c.id === this.activities.id));
      b.title = c.about;
      b.textContent = c.label;
      if (c.best) {
        const s = document.createElement('small');
        s.textContent = c.best;
        b.appendChild(s);
      }
      box.appendChild(b);
      if (c.id === this.activities.id) this.q('[data-about]').textContent = c.about;
    }
  }

  /**
   * The flight log: this flight (not on the start screen) and all flights, and the best landing
   * challenge score. Before anything is logged, one line on what it will show.
   */
  private fillLog(start: boolean): void {
    const { flight, total } = this.activities.log;
    const table = this.q('[data-log-table]');
    const empty = total.seconds < 1 && total.landings === 0;
    table.hidden = empty;
    table.innerHTML =
      `<tr><th></th>${start ? '' : '<th>This flight</th>'}<th>All flights</th></tr>` +
      LOG_ROWS.map(([label, show]) => `<tr><td>${label}</td>${start ? '' : `<td>${show(flight)}</td>`}<td>${show(total)}</td></tr>`).join('');
    const best = bestLandingAnywhere();
    const where = best && LANDMARKS.find((l) => l.id === best.marinaId)?.name;
    this.q('[data-log-note]').textContent = empty
      ? 'Your log fills in as you fly: time aloft, distance flown and landings on the water.'
      : best
        ? `Best landing challenge: ${best.score} / 100${where ? ` at ${where}` : ''}.`
        : '';
  }

  /** The keyboard rows: each key a button, a "+" to add a second, the one being changed marked. */
  private renderKeys(): void {
    this.q('[data-rebind]').innerHTML = KEY_ROWS.map((row) => {
      const cells = row.binds.map(([id, word]) => {
        const list = keys[id];
        const name = this.bindName(id);
        const caps = Array.from({ length: Math.min(SLOTS, list.length + 1) }, (_, slot) => {
          const code = list[slot];
          const waiting = this.capture?.id === id && this.capture.slot === slot;
          const cls = `cap${code ? '' : ' add'}${list.length === 0 ? ' none' : ''}${waiting ? ' waiting' : ''}`;
          const label = code ? `${name}: ${keyLabel(code)}. Change it` : `${name}: add a key`;
          const text = waiting ? '…' : code ? escapeHtml(keyLabel(code)) : '+';
          return `<button class="${cls}" data-bind="${id}" data-slot="${slot}" aria-label="${escapeHtml(label)}">${text}</button>`;
        });
        const w = this.bindWord(id, word);
        return `<span class="bind">${w ? `<small>${w}</small>` : ''}${id === 'pause' ? '<kbd title="Esc always pauses">Esc</kbd>' : ''}${caps.join('')}</span>`;
      });
      return `<tr><td>${row.label}</td><td>${cells.join('')}</td></tr>`;
    }).join('');
    if (this.capture) this.q(`[data-bind="${this.capture.id}"][data-slot="${this.capture.slot}"]`).focus({ preventScroll: true });
  }

  /** The word under a bind; the pitch keys' swap when pitch is inverted. */
  private bindWord(id: BindId, word: string): string {
    if (settings.invertPitch && (id === 'pitchForward' || id === 'pitchBack')) return id === 'pitchForward' ? 'nose up' : 'nose down';
    return word;
  }

  /** A bind's name for the notes: "Throttle more", "Map". */
  private bindName(id: BindId): string {
    for (const row of KEY_ROWS) {
      const i = row.binds.findIndex(([b]) => b === id);
      if (i < 0) continue;
      const w = this.bindWord(id, row.binds[i][1]);
      return w ? `${row.label} ${w}` : row.label.split(' · ')[i];
    }
    return id;
  }

  private startCapture(id: BindId, slot: number): void {
    this.capture = { id, slot };
    this.renderKeys();
    this.keysNote(`Press a key for ${this.bindName(id)}. Esc cancels${slot < keys[id].length ? ', Delete removes it' : ''}.`);
  }

  private endCapture(note = KEYS_NOTE): void {
    const was = this.capture;
    this.capture = null;
    this.renderKeys();
    this.keysNote(note);
    if (was) this.q(`[data-bind="${was.id}"][data-slot="${Math.min(was.slot, keys[was.id].length)}"]`)?.focus({ preventScroll: true });
  }

  /** A key pressed while a key button waits for one: bind it, and say what moved. */
  private captureKey(e: KeyboardEvent): void {
    if (!this.capture || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    const { id, slot } = this.capture;
    const code = normalizeCode(e.code);
    const name = this.bindName(id);
    if (code === 'Escape') return this.endCapture();
    if (code === 'Delete') {
      if (slot < keys[id].length) clearKey(id, slot);
      saveKeys();
      return this.endCapture(keys[id].length ? `${name}: key removed.` : `${name} now has no key.`);
    }
    if (isReserved(code)) {
      this.keysNote(`${keyLabel(code)} is kept for the browser or photo mode. Press another key, or Esc to cancel.`);
      return;
    }
    const from = bindKey(id, slot, code);
    saveKeys();
    const moved = from && from !== id;
    this.endCapture(
      moved
        ? `${keyLabel(code)} moved here from ${this.bindName(from)}${keys[from].length ? '' : ', which now has no key'}.`
        : `${name}: ${keyLabel(code)}.`,
    );
  }

  private keysNote(text: string): void {
    this.q('[data-keys-note]').textContent = text;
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
    this.pressed('[data-colors]', settings.colors);
    this.pressed('[data-graphics]', settings.graphics);
    this.graphicsNote();
    this.pressed('[data-ground]', settings.ground);
    this.pressed('[data-trees]', settings.trees ? 'on' : 'off');
    this.pressed('[data-buildings]', settings.buildings ? 'on' : 'off');
    this.pressed('[data-roads]', settings.roads ? 'on' : 'off');
    this.pressed('[data-hud-size]', settings.hudSize);
    this.renderKeys();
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

  /** What auto is on now (it can drop to low in flight, so this is refreshed on each pause). */
  private graphicsNote(): void {
    this.q('[data-graphics-note]').textContent =
      settings.graphics !== 'auto'
        ? 'low is smoother on older graphics cards and laptops'
        : graphicsFor('auto') === 'low'
          ? 'on low now: the frames ran slow on high'
          : 'high, and low if the frames run slow';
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
