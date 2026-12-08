import { describe, expect, it, vi } from 'vitest';
import { FrameWatch, SLOW_FPS, WARMUP, WINDOW, forgetAutoLow, graphicsFor, rememberAutoLow } from './autoGraphics';

/** Run `seconds` of frames at `fps` through the watch; the time it first says low, or null. */
function run(watch: FrameWatch, fps: number, seconds: number, counts = true): number | null {
  for (let t = 0, n = Math.round(seconds * fps); n > 0; n--) {
    t += 1 / fps;
    if (watch.frame(1 / fps, counts)) return t;
  }
  return null;
}

describe('automatic graphics', () => {
  it('keeps high while frames run smooth, at 60 or 120 Hz', () => {
    expect(run(new FrameWatch(), 60, 120)).toBeNull();
    expect(run(new FrameWatch(), 120, 120)).toBeNull();
    expect(run(new FrameWatch(), SLOW_FPS + 3, 120)).toBeNull();
  });

  it('drops to low once a window of flying runs slow, after the warm-up', () => {
    const at = run(new FrameWatch(), 30, 60)!;
    expect(at).toBeGreaterThanOrEqual(WARMUP + WINDOW - 0.1);
    expect(at).toBeLessThan(WARMUP + WINDOW + 0.5);
  });

  it('judges the last few seconds, so a slow patch while the world loads passes', () => {
    const watch = new FrameWatch();
    expect(run(watch, 20, WARMUP)).toBeNull(); // the warm-up doesn't count
    expect(run(watch, 60, 60)).toBeNull();
    // A short hitch in a smooth flight doesn't do it either.
    expect(run(watch, 25, 2)).toBeNull();
    expect(run(watch, 60, 10)).toBeNull();
  });

  it("doesn't count paused frames, photo mode or stalls", () => {
    const watch = new FrameWatch();
    expect(run(watch, 20, 60, false)).toBeNull();
    for (let k = 0; k < 400; k++) expect(watch.frame(0.25, true)).toBe(false);
    // ...nor carry them over: real slow flying still has to last the warm-up and a window.
    const at = run(watch, 30, 60)!;
    expect(at).toBeGreaterThanOrEqual(WARMUP + WINDOW - 0.1);
  });

  it('starts over after a reset', () => {
    const watch = new FrameWatch();
    expect(run(watch, 30, 60)).not.toBeNull();
    watch.reset();
    expect(run(watch, 30, WARMUP + WINDOW - 1)).toBeNull();
  });

  it('draws at the chosen level, and at high on auto until it drops', () => {
    expect(graphicsFor('high')).toBe('high');
    expect(graphicsFor('low')).toBe('low');
    // No storage in the tests: auto hasn't dropped.
    expect(graphicsFor('auto')).toBe('high');
  });

  it('remembers a drop for the next visit, until a level is picked', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    try {
      rememberAutoLow();
      expect(graphicsFor('auto')).toBe('low');
      expect(graphicsFor('high')).toBe('high');
      forgetAutoLow();
      expect(graphicsFor('auto')).toBe('high');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
