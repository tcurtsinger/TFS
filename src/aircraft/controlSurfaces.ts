/**
 * How far the control surfaces and the stick move for the pilot's inputs, as hinge angles for the
 * model (aircraft/ultralightModel.ts). Pure, so it can be tested.
 *
 * Angles are the rotation each surface's hinge gets in the model, in its own frame:
 *  - ailerons and elevator turn about their spanwise hinge (+ = trailing edge down);
 *  - the rudder turns about its upright hinge (+ = trailing edge to the right, nose right);
 *  - the stick leans from its base (pitch: + = grip back; roll: + = grip right).
 */

/** Full travel, rad. */
export const AILERON_MAX = (20 * Math.PI) / 180;
export const ELEVATOR_MAX = (25 * Math.PI) / 180;
export const RUDDER_MAX = (25 * Math.PI) / 180;
export const STICK_PITCH_MAX = (12 * Math.PI) / 180;
export const STICK_ROLL_MAX = (10 * Math.PI) / 180;
/** The water rudders on the float sterns turn with the rudder pedals. */
export const WATER_RUDDER_MAX = (30 * Math.PI) / 180;

export interface SurfaceAngles {
  aileronLeft: number;
  aileronRight: number;
  elevator: number;
  rudder: number;
  waterRudder: number;
  stickPitch: number;
  stickRoll: number;
}

const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * Inputs (each −1..1, as Controls: pitch + = stick back, roll + = right, yaw + = right rudder) to
 * hinge angles. Roll right raises the right aileron and lowers the left; stick back raises the
 * elevator; right rudder swings the rudder's trailing edge right.
 */
export function surfaceAngles(pitch: number, roll: number, yaw: number, out?: SurfaceAngles): SurfaceAngles {
  const p = clamp1(pitch), r = clamp1(roll), y = clamp1(yaw);
  const o = out ?? ({} as SurfaceAngles);
  o.aileronRight = -r * AILERON_MAX;
  o.aileronLeft = r * AILERON_MAX;
  o.elevator = -p * ELEVATOR_MAX;
  o.rudder = y * RUDDER_MAX;
  o.waterRudder = y * WATER_RUDDER_MAX;
  o.stickPitch = p * STICK_PITCH_MAX;
  o.stickRoll = r * STICK_ROLL_MAX;
  return o;
}
