/** Wing coefficient curves. Pure functions so they can be tested and graphed. */
import { ULTRALIGHT } from './ultralightConfig';

const A = ULTRALIGHT.aero;
const W = ULTRALIGHT.wing;
const ASPECT = (W.span * W.span) / W.area;
const INDUCED_K = 1 / (Math.PI * W.oswald * ASPECT);

function smoothstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

/** 0 with attached flow, 1 fully stalled. Symmetric for negative angles (lower stall at -0.2 rad). */
export function stallFactor(alpha: number): number {
  const pos = smoothstep((alpha - A.alphaStall) / A.stallBlend);
  const neg = smoothstep((-alpha - 0.2) / A.stallBlend);
  return Math.max(pos, neg);
}

export function liftCoefficient(alpha: number): number {
  const attached = Math.min(A.clMax, Math.max(-0.8, A.cl0 + A.clAlpha * alpha));
  const plate = A.plateLift * Math.sin(2 * alpha);
  const t = stallFactor(alpha);
  return attached * (1 - t) + plate * t;
}

/**
 * @param groundEffect 0..1 multiplier on induced drag (1 = free air).
 */
export function dragCoefficient(alpha: number, beta: number, cl: number, groundEffect = 1): number {
  const s = Math.sin(alpha);
  return A.cd0 + INDUCED_K * cl * cl * groundEffect + A.cdStall * s * s * stallFactor(alpha) + A.cdBeta * beta * beta;
}

/** Induced-drag multiplier near a surface (McCormick). h = height of the wing above it, m. */
export function groundEffectFactor(h: number): number {
  if (h <= 0) return 0.1;
  const r = (16 * h) / W.span;
  return Math.max(0.1, (r * r) / (1 + r * r));
}
