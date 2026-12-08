/**
 * Keyboard + gamepad (+ mouse look) input. Produces the shared `controls` (continuous pilot intent)
 * and `actions` (one-shot presses), plus a `look` block that only the camera rig reads.
 *
 * Keyboard (the defaults; the Keys tab changes them: keyBindings.ts)
 *                                  Gamepad (standard mapping)
 *   Pitch    W/S or Up/Down          Left stick
 *            (Up = nose down)
 *   Roll     A/D or Left/Right       Left stick
 *   Rudder   Q/E                     LT/RT
 *   Throttle R more, F less (or +/-) RB more, LB less
 *   Trim     T nose down, G nose up  D-pad up nose down, down nose up
 *   Camera   C                       Y
 *   Look     drag mouse, wheel zoom  Right stick, click to recentre
 *   Map      M                       X
 *   Photo    H                       Left stick click
 *   Pause    Esc (fixed) or P        Menu (Start)
 *   Reset    Backspace               View (Back)
 *
 * In photo mode the flight controls hold still and the same keys fly the free camera:
 *   Move     W/S A/D (or arrows)     Left stick
 *   Down/up  Q/E (or F/R)            LT/RT
 *   Faster   Shift (fixed)           RB
 *   Save     Enter or Space (fixed)  A
 */
import type { Actions, Controls, Input } from '../core/contracts';
import { settings } from '../core/settings';
import { bindOf, keys, loadKeyboardLayout, normalizeCode, type BindId } from './keyBindings';

/** Camera look input. Refreshed once per frame by GameInput.update; read by the camera rig. */
export interface LookInput {
  /** Mouse drag since last frame, CSS pixels (+x right, +y down). */
  dragX: number;
  dragY: number;
  /** A mouse button is held on the view. */
  dragging: boolean;
  /** Right stick after dead zone, −1..1 (+x right, +y down). */
  stickX: number;
  stickY: number;
  /** Zoom since last frame: + = farther. Mouse wheel notches ≈ ±1. */
  zoom: number;
  /** One-shot: snap the view back to straight ahead. */
  recenter: boolean;
  /** Photo mode's free camera: move −1..1 (forward, right, up) and go faster. Zero otherwise. */
  moveForward: number;
  moveRight: number;
  moveUp: number;
  fast: boolean;
}

export type ActionName = keyof Actions;

/** Throttle lever position at the start and after a reset. Matches the aircraft's start state. */
export const START_THROTTLE = 0.7;

/** Keyboard stick: how fast it moves toward a held key, and back to centre (full travel per second). */
const KEY_RISE = 3;
const KEY_RETURN = 5;
const THROTTLE_RATE = 0.5;
const TRIM_RATE = 0.25;
const TRIM_LIMIT = 0.5;
const DEAD_ZONE = 0.08;
/** 0 = linear stick, 1 = fully cubic. Softens small stick movements. */
const EXPO = 0.35;

/** Kept from the page only in photo mode, where no button needs them. */
const PHOTO_KEYS = new Set(['Enter', 'Space']);

const enum Pad {
  A = 0, B = 1, X = 2, Y = 3, LB = 4, RB = 5, LT = 6, RT = 7, View = 8, Menu = 9, LStick = 10, RStick = 11,
  Up = 12, Down = 13, Left = 14, Right = 15,
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

function approach(value: number, target: number, step: number): number {
  return value < target ? Math.min(target, value + step) : Math.max(target, value - step);
}

/** Dead zone with rescale, then expo. */
function shapeAxis(v: number): number {
  const a = Math.abs(v);
  if (a < DEAD_ZONE) return 0;
  const x = (a - DEAD_ZONE) / (1 - DEAD_ZONE);
  return Math.sign(v) * (EXPO * x * x * x + (1 - EXPO) * x);
}

export class GameInput implements Input {
  readonly controls: Controls = { pitch: 0, roll: 0, yaw: 0, throttle: START_THROTTLE, brake: 0 };
  readonly actions: Actions = { cycleCamera: false, togglePause: false, reset: false };
  readonly look: LookInput = {
    dragX: 0, dragY: 0, dragging: false, stickX: 0, stickY: 0, zoom: 0, recenter: false,
    moveForward: 0, moveRight: 0, moveUp: 0, fast: false,
  };
  /** One-shot UI presses outside the shared contract (true for one frame). */
  readonly ui = { toggleMap: false, togglePhoto: false, savePicture: false };
  /** Photo mode is on (set by the game loop): keys fly the free camera, the aircraft's controls hold. */
  photo = false;

  /** Pitch trim, −1..1 of stick travel (+ = nose up). Added to pitch. */
  get trim(): number {
    return this.trimValue;
  }

  /** Short name of the connected gamepad, or null. */
  get gamepadName(): string | null {
    return this.padName;
  }

  private held = new Set<string>();
  private pressed = new Set<string>();
  private queued = new Set<ActionName>();
  private photoQueued = false;
  private padPrev: boolean[] = [];
  private padName: string | null = null;
  private keyPitch = 0;
  private keyRoll = 0;
  private keyYaw = 0;
  private trimValue = 0;
  private dragAccX = 0;
  private dragAccY = 0;
  private zoomAcc = 0;
  private dragPointer: number | null = null;

  /** @param view the element mouse-look drags on (the canvas). */
  constructor(view: HTMLElement) {
    // The real key labels for this keyboard (Chrome and Edge), for the Keys tab and hints.
    void loadKeyboardLayout();
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return; // leave browser shortcuts alone (Cmd+R etc.)
      const code = normalizeCode(e.code);
      // Bound keys are the game's (no scrolling, no Backspace going back a page).
      if (bindOf(code) || (this.photo && PHOTO_KEYS.has(code))) e.preventDefault();
      if (!e.repeat) this.pressed.add(code);
      this.held.add(code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(normalizeCode(e.code)));
    window.addEventListener('blur', () => {
      this.held.clear();
      this.endDrag();
    });

    view.addEventListener('pointerdown', (e) => {
      if (this.dragPointer !== null) return;
      this.dragPointer = e.pointerId;
      view.setPointerCapture(e.pointerId);
    });
    view.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.dragPointer) return;
      this.dragAccX += e.movementX;
      this.dragAccY += e.movementY;
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId === this.dragPointer) this.endDrag();
    };
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('contextmenu', (e) => e.preventDefault());
    view.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
        this.zoomAcc += px / 100;
      },
      { passive: false },
    );
  }

  /** Fire an action from the UI (pause screen buttons). Delivered on the next update. */
  trigger(action: ActionName): void {
    this.queued.add(action);
  }

  /** Go into (or out of) photo mode from the UI. Delivered on the next update. */
  togglePhoto(): void {
    this.photoQueued = true;
  }

  update(dt: number): void {
    // A bind is held or tapped when any of its keys is.
    const key = (...ids: BindId[]) => (ids.some((id) => keys[id].some((c) => this.held.has(c))) ? 1 : 0);
    const tap = (...ids: BindId[]) => ids.some((id) => keys[id].some((c) => this.pressed.has(c)));
    const pitchSign = settings.invertPitch ? -1 : 1;

    // ---- keyboard stick, smoothed so taps are gentle ----
    const kp = (key('pitchBack') - key('pitchForward')) * pitchSign;
    const kr = key('rollRight') - key('rollLeft');
    const ky = key('rudderRight') - key('rudderLeft');
    this.keyPitch = this.smoothKey(this.keyPitch, kp, dt);
    this.keyRoll = this.smoothKey(this.keyRoll, kr, dt);
    this.keyYaw = this.smoothKey(this.keyYaw, ky, dt);

    let throttleDir = key('throttleUp') - key('throttleDown');
    let trimDir = key('trimUp') - key('trimDown');
    let padPitch = 0;
    let padRoll = 0;
    let padYaw = 0;

    let toggleMap = tap('map');
    let togglePhoto = tap('photo') || this.photoQueued;
    // Fixed keys (keyBindings.ts): Enter/Space save, Shift goes faster, Esc pauses.
    let savePicture = this.pressed.has('Enter') || this.pressed.has('Space');
    let moveForward = key('pitchForward') - key('pitchBack');
    let moveRight = key('rollRight') - key('rollLeft');
    let moveUp = key('rudderRight', 'throttleUp') - key('rudderLeft', 'throttleDown');
    let fast = this.held.has('ShiftLeft') || this.held.has('ShiftRight');
    const act = {
      cycleCamera: tap('camera'),
      togglePause: tap('pause') || this.pressed.has('Escape'),
      reset: tap('reset'),
    };
    this.look.recenter = false;
    this.look.stickX = 0;
    this.look.stickY = 0;

    // ---- gamepad ----
    const pad = this.pollPad();
    if (pad) {
      const b = (i: number) => pad.buttons[i]?.pressed ?? false;
      const bv = (i: number) => pad.buttons[i]?.value ?? 0;
      const edge = (i: number) => b(i) && !this.padPrev[i];
      const ax = (i: number) => shapeAxis(pad.axes[i] ?? 0);

      padRoll = ax(0);
      padPitch = ax(1) * pitchSign; // stick back (+y) = nose up
      padYaw = bv(Pad.RT) - bv(Pad.LT);
      throttleDir += (b(Pad.RB) ? 1 : 0) - (b(Pad.LB) ? 1 : 0);
      trimDir += (b(Pad.Down) ? 1 : 0) - (b(Pad.Up) ? 1 : 0);
      this.look.stickX = ax(2);
      this.look.stickY = ax(3);
      this.look.recenter = edge(Pad.RStick);
      act.cycleCamera ||= edge(Pad.Y);
      toggleMap ||= edge(Pad.X);
      act.togglePause ||= edge(Pad.Menu);
      act.reset ||= edge(Pad.View);
      togglePhoto ||= edge(Pad.LStick);
      savePicture ||= edge(Pad.A);
      moveForward -= ax(1);
      moveRight += ax(0);
      moveUp += bv(Pad.RT) - bv(Pad.LT);
      fast ||= b(Pad.RB);
      this.padPrev = pad.buttons.map((x) => x.pressed);
    } else {
      this.padPrev = [];
    }

    // ---- photo mode: the free camera gets the keys; the aircraft's controls hold still ----
    const photo = this.photo;
    this.look.moveForward = photo ? clamp(moveForward, -1, 1) : 0;
    this.look.moveRight = photo ? clamp(moveRight, -1, 1) : 0;
    this.look.moveUp = photo ? clamp(moveUp, -1, 1) : 0;
    this.look.fast = photo && fast;
    this.ui.togglePhoto = togglePhoto;
    this.ui.savePicture = photo && savePicture;
    this.photoQueued = false;
    if (photo) {
      act.cycleCamera = act.reset = toggleMap = false;
      this.queued.delete('cycleCamera');
      this.queued.delete('reset');
      throttleDir = trimDir = 0;
      this.keyPitch = this.keyRoll = this.keyYaw = 0;
      padPitch = padRoll = padYaw = 0;
    }

    // ---- controls ----
    const c = this.controls;
    this.trimValue = clamp(this.trimValue + clamp(trimDir, -1, 1) * TRIM_RATE * dt, -TRIM_LIMIT, TRIM_LIMIT);
    c.pitch = clamp(this.keyPitch + padPitch + this.trimValue, -1, 1);
    c.roll = clamp(this.keyRoll + padRoll, -1, 1);
    c.yaw = clamp(this.keyYaw + padYaw, -1, 1);
    c.throttle = clamp(c.throttle + clamp(throttleDir, -1, 1) * THROTTLE_RATE * dt, 0, 1);
    c.brake = 0; // unbound: the flight model steers the water rudders from yaw

    // ---- actions (one frame only) ----
    const a = this.actions;
    a.cycleCamera = act.cycleCamera || this.queued.has('cycleCamera');
    a.togglePause = act.togglePause || this.queued.has('togglePause');
    a.reset = act.reset || this.queued.has('reset');
    if (a.reset) {
      c.throttle = START_THROTTLE;
      this.trimValue = 0;
    }
    this.ui.toggleMap = toggleMap;
    this.queued.clear();
    this.pressed.clear();

    // ---- mouse look ----
    this.look.dragX = this.dragAccX;
    this.look.dragY = this.dragAccY;
    this.look.dragging = this.dragPointer !== null;
    this.look.zoom = this.zoomAcc;
    this.dragAccX = this.dragAccY = this.zoomAcc = 0;
  }

  private smoothKey(value: number, target: number, dt: number): number {
    const returning = target === 0 || Math.sign(target) !== Math.sign(value);
    return approach(value, target, (returning ? KEY_RETURN : KEY_RISE) * dt);
  }

  private pollPad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    let best: Gamepad | null = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      if (!best || (p.mapping === 'standard' && best.mapping !== 'standard')) best = p;
    }
    this.padName = best ? best.id.replace(/\s*\(.*$/, '').trim() || 'Gamepad' : null;
    return best;
  }

  private endDrag(): void {
    this.dragPointer = null;
  }
}
