/** Fixed-step physics with variable-rate rendering. */
export const PHYSICS_HZ = 120;
export const PHYSICS_DT = 1 / PHYSICS_HZ;
/** Never simulate more than this per frame (tab was hidden, debugger, etc.). */
const MAX_FRAME_TIME = 0.25;

export interface LoopCallbacks {
  /** Once per rendered frame, before physics. */
  frame(dt: number): void;
  /** Zero or more times per frame, fixed dt. */
  step(dt: number): void;
  /** Once per frame after physics; alpha 0..1 blends previous -> current physics state. */
  render(alpha: number, dt: number): void;
}

export function startLoop(cb: LoopCallbacks): () => void {
  let last = performance.now();
  let acc = 0;
  let handle = 0;
  let running = true;

  const tick = (now: number) => {
    if (!running) return;
    const dt = Math.min((now - last) / 1000, MAX_FRAME_TIME);
    last = now;
    cb.frame(dt);
    acc += dt;
    while (acc >= PHYSICS_DT) {
      cb.step(PHYSICS_DT);
      acc -= PHYSICS_DT;
    }
    cb.render(acc / PHYSICS_DT, dt);
    handle = requestAnimationFrame(tick);
  };
  handle = requestAnimationFrame(tick);

  return () => {
    running = false;
    cancelAnimationFrame(handle);
  };
}
