/**
 * The slip ball, shared by the HUD's ball and the inclinometer on the cockpit pod, so both read the
 * same. Display only: it shows sideslip, which here stands in for the side force a real ball feels.
 */

/** Full deflection at this sideslip, rad (~10°). */
export const SLIP_FULL = 0.17;

/** Where the ball sits, −1 (left) to 1 (right): on the side to step on (β+ = air from the right → right). */
export function slipBall(sideslip: number): number {
  return Math.max(-1, Math.min(1, sideslip / SLIP_FULL));
}

/** Seconds for the ball to settle about two-thirds of the way to a new slip. */
export const SLIP_SETTLE = 0.08;
