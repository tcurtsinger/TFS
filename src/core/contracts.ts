/**
 * Shared contracts between world, aircraft, input, camera and HUD.
 * Units: meters, seconds, radians. Axes: +x east, +y up (meters MSL), -z north.
 * Origin: Mansfield Dam (see core/geo.ts) at sea level.
 */
import type { Object3D, Quaternion, Scene, Vector3, PerspectiveCamera } from 'three';

export interface World {
  /**
   * Ground height (meters MSL) at a world x/z, on the same triangles as the most detailed terrain
   * mesh. Under a lake this is the lake bottom. Outside `bounds` it clamps to the edge.
   */
  heightAt(x: number, z: number): number;
  /** Water surface height (meters MSL) at x/z, or null on dry land. Each lake has its own level. */
  waterLevelAt(x: number, z: number): number | null;
  /** waterLevelAt(x, z) !== null. */
  isWater(x: number, z: number): boolean;
  /** Map extent in world meters. */
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  /**
   * The name of a built structure whose top `heightAt` gives at x/z (e.g. "Mansfield Dam"), or null
   * for natural ground and water. Optional; used to say what the aircraft hit.
   */
  structureAt?(x: number, z: number): string | null;
  /**
   * The name of what a point in the air is inside (e.g. "the RM 620 bridge": a deck you can fly
   * under; "a tree"), or null. Optional; checked at the same points as `heightAt`.
   */
  obstacleAt?(x: number, y: number, z: number): string | null;
  /** Whether a dock (a marina's or a private one) is at x/z. Optional; landing lanes keep clear of them. */
  dockAt?(x: number, z: number): boolean;
  /** Called once per rendered frame (water animation, terrain LOD around the camera). */
  update(dt: number, camera: PerspectiveCamera): void;
}

/** Continuous pilot intent. Read every physics step; constant across one frame's steps. */
export interface Controls {
  /** +1 = nose up (stick back). */
  pitch: number;
  /** +1 = roll right. */
  roll: number;
  /** +1 = nose right (right rudder). */
  yaw: number;
  /** 0..1 lever position; stays where it is left. */
  throttle: number;
  /** 0..1 (water rudder / brake). */
  brake: number;
}

/** One-shot actions: true for exactly one frame. Read in the frame loop, never in the physics step. */
export interface Actions {
  cycleCamera: boolean;
  togglePause: boolean;
  reset: boolean;
}

export interface Input {
  readonly controls: Controls;
  readonly actions: Actions;
  /** Poll devices and refresh controls/actions. Called once per frame before physics. */
  update(dt: number): void;
}

export interface AircraftState {
  position: Vector3;
  quaternion: Quaternion;
  /** World-frame velocity, m/s. */
  velocity: Vector3;
  /** True airspeed, m/s. */
  airspeed: number;
  /** Angle of attack, radians. */
  aoa: number;
  /** Sideslip angle, radians (+ = air coming from the right). */
  sideslip: number;
  altitudeMSL: number;
  altitudeAGL: number;
  /** m/s, + = climbing. */
  verticalSpeed: number;
  /** Compass heading, radians: 0 = north, clockwise positive, 0..2π. */
  heading: number;
  /** 0..1 as the engine sees it. */
  throttle: number;
  rpm: number;
  /** 0..1 fraction of a full tank. */
  fuel: number;
  stallWarning: boolean;
  /** Touching water or ground (floats). */
  onGround: boolean;
  crashed: boolean;
  /** Why it crashed, for the HUD ('' when not crashed). */
  crashReason: string;
  /**
   * 0..1 how hard the airframe is shaking: buffet as the wing nears the stall, and chop from the
   * floats on the water at speed. Cameras and sound can use it.
   */
  buffet: number;
  /** Load factor felt by the pilot (1 = level flight, 0 = weightless), lightly smoothed. */
  gLoad: number;
}

/**
 * Something that happened during a physics step, with the values at that moment, for the HUD,
 * sound and challenges. Angles in radians, speeds in m/s, positions in world meters.
 */
export type AircraftEvent =
  | {
      type: 'touchdown';
      /** m/s, positive = descending. */
      sinkRate: number;
      airspeed: number;
      /** Nose above the horizon, rad. */
      pitch: number;
      /** Right wing down positive, rad. */
      bank: number;
      x: number;
      z: number;
      onWater: boolean;
    }
  | { type: 'liftoff'; airspeed: number; x: number; z: number }
  | { type: 'crash'; reason: string; airspeed: number; verticalSpeed: number; x: number; z: number };

/** Where to start a flight (tour start, landing-challenge approach). */
export interface StartSpot {
  x: number;
  z: number;
  altitudeMSL: number;
  /** Compass heading, rad. */
  heading: number;
  /** Airspeed through the air, m/s. */
  airspeed: number;
}

export interface Aircraft {
  readonly state: AircraftState;
  /** Smoothed render transform. Cameras follow this, never state.position. */
  readonly object3d: Object3D;
  /** Pilot eye position in aircraft space (for the cockpit camera). */
  readonly eyeOffset: Vector3;
  /**
   * Events from this frame's physics steps, oldest first. The frame loop calls clearEvents() before
   * physics; anyone may read them after physics (render). Don't keep references across frames.
   */
  readonly events: readonly AircraftEvent[];
  clearEvents(): void;
  /** Advance physics by a fixed step. */
  step(dt: number, controls: Controls, world: World, weather: Weather): void;
  /** Blend render transform between previous and current physics state (alpha 0..1). */
  interpolate(alpha: number): void;
  /**
   * Put the aircraft in trimmed flight at `start`, or at the default start (airborne over Lake
   * Travis, north of Mansfield Dam) when it is left out.
   */
  reset(world: World, start?: StartSpot): void;
}

/** Air movement. Built with the world (ridge lift and thermals read the terrain). */
export interface Weather {
  /**
   * Wind at a point: the velocity of the air, m/s, world frame (the direction it moves toward,
   * +y = rising air). Writes into `out` and returns it.
   */
  windAt(x: number, y: number, z: number, out: Vector3): Vector3;
  /** The steady wind for the HUD and the pause screen: compass direction it blows FROM (rad), m/s. */
  readonly surfaceWind: { from: number; speed: number };
  /** Advance gusts and thermals by one physics step. Called before the aircraft's step. */
  step(dt: number): void;
  /**
   * Thermals alive now within `range` m of x/z: core position, radius (m) and strength (m/s), for
   * the map. Optional.
   */
  thermalsNear?(x: number, z: number, range: number): ThermalMark[];
}

/** A thermal as the map shows it. */
export interface ThermalMark {
  x: number;
  z: number;
  radius: number;
  strength: number;
}

export interface CameraRig {
  readonly camera: PerspectiveCamera;
  /** Current mode name, for the HUD. */
  readonly mode: string;
  cycle(): void;
  /** `paused`: the flight is frozen (the orbit camera still moves; nothing should shake). */
  update(dt: number, aircraft: Aircraft, paused?: boolean): void;
  resize(width: number, height: number): void;
}

export interface Hud {
  update(state: AircraftState, info: { paused: boolean; cameraMode: string; fps: number }): void;
}

export interface GameContext {
  scene: Scene;
  world: World;
  weather: Weather;
  aircraft: Aircraft;
  input: Input;
  cameraRig: CameraRig;
  hud: Hud;
}
