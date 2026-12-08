/**
 * The automatic graphics level (Settings: Graphics auto, the default): high, until the frame rate
 * in flight stays under SLOW_FPS for WINDOW seconds, then low, once; the drop is remembered, so the
 * next visit starts low. Choosing high or low in Settings overrides it and forgets the drop.
 */
import type { GraphicsQuality } from './graphics';

/** Seconds of flying first, while the scenery around the start streams in. */
export const WARMUP = 10;
/** The frame rate is judged over this many seconds of flying. */
export const WINDOW = 5;
/** Below this many frames a second over the window, auto drops to low. */
export const SLOW_FPS = 45;
/** Frames this long (the game loop's cap) are stalls (a tab coming back, a hitch), not the frame rate. */
const STALL = 0.25;

const KEY = 'tfs.graphics.auto';

/** Watches the frame rate in flight. */
export class FrameWatch {
  private flown = 0;
  private readonly frames: number[] = [];
  private sum = 0;

  /**
   * One frame: its length (s), and whether it counts (flying: not paused, not in photo mode, the tab
   * shown). True when the last WINDOW seconds of flying ran under SLOW_FPS.
   */
  frame(dt: number, counts: boolean): boolean {
    if (!counts || !(dt > 0) || dt >= STALL) return false;
    this.flown += dt;
    if (this.flown < WARMUP) return false;
    this.frames.push(dt);
    this.sum += dt;
    while (this.frames.length > 1 && this.sum - this.frames[0] >= WINDOW) this.sum -= this.frames.shift()!;
    return this.sum >= WINDOW && this.frames.length / this.sum < SLOW_FPS;
  }

  /** Start over (after a change of level, so the new level gets judged on its own frames). */
  reset(): void {
    this.flown = 0;
    this.frames.length = 0;
    this.sum = 0;
  }
}

/** The level auto is on: low once it has dropped (on this browser), else high. */
export function autoLevel(): GraphicsQuality {
  try {
    return localStorage.getItem(KEY) === 'low' ? 'low' : 'high';
  } catch {
    return 'high';
  }
}

/** Remember that auto dropped to low, for the next visit. */
export function rememberAutoLow(): void {
  try {
    localStorage.setItem(KEY, 'low');
  } catch {
    // storage blocked: auto starts high again next visit
  }
}

/** Forget a drop (the player chose a level): auto starts at high again. */
export function forgetAutoLow(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // storage blocked: nothing was kept
  }
}

/** The level to draw at for the Graphics setting. */
export function graphicsFor(setting: GraphicsQuality | 'auto'): GraphicsQuality {
  return setting === 'auto' ? autoLevel() : setting;
}
