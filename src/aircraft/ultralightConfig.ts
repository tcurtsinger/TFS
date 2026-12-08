/**
 * A Part 103-class, 3-axis, single-seat float ultralight (open-frame, high wing, pusher engine).
 * Numbers are tuned for: stall ~24 kn, best glide ~29 kn at about 7.5:1, cruise ~40 kn,
 * top level speed ~50 kn, climb ~650 fpm at full power.
 *
 * Frames: three.js body axes are +x right, +y up, -z forward; the center of gravity is the origin.
 */
export const ULTRALIGHT = {
  /** kg: ~115 empty with floats, 85 pilot, 14 fuel. */
  mass: 215,
  /** kg·m², about the roll, pitch and yaw axes. */
  inertia: { roll: 350, pitch: 300, yaw: 550 },

  /** incidence: wing angle above the floats' waterline, rad (the wing has lift sitting level on the water). */
  wing: { area: 15, span: 10, chord: 1.5, oswald: 0.8, incidence: 0.06 },

  aero: {
    cl0: 0.3,
    /** per rad (finite wing, aspect ratio ~6.7). */
    clAlpha: 4.84,
    clMax: 1.5,
    /** rad (~14°): where CL reaches clMax. */
    alphaStall: 0.248,
    /** rad over which lift blends from attached flow to a flat plate after the stall. */
    stallBlend: 0.14,
    /** CL of the fully stalled wing = plateLift * sin(2·alpha). */
    plateLift: 1.2,
    cd0: 0.07,
    cdStall: 1.2,
    cdBeta: 0.3,
    cyBeta: -0.6,
    // Pitch
    cm0: 0.087,
    cmAlpha: -1.0,
    cmQ: -8,
    /** Elevator: Cm per unit of pitch input (+ = nose up). */
    cmElevator: 0.22,
    // Roll
    clBeta: -0.08,
    clP: -0.45,
    clR: 0.12,
    /** Aileron: Cl per unit of roll input (+ = roll right). */
    clAileron: 0.1,
    // Yaw
    cnBeta: 0.06,
    cnR: -0.12,
    cnP: -0.03,
    /** Rudder: Cn per unit of yaw input (+ = nose right). */
    cnRudder: 0.05,
    /** Adverse yaw from aileron input (nose away from the turn). */
    cnAileron: -0.012,
    /** Extra rolling moment from sideslip once stalled: the wing drops toward the slip. */
    clBetaStall: -0.25,
  },

  /** Forgiving defaults: a yaw damper that keeps the ball nearly centered. */
  assists: { yawDamperCnBeta: 0.08 },

  engine: {
    idleRpm: 2000,
    maxRpm: 6500,
    /** s, time constant of rpm changes. */
    spool: 0.6,
    /** N at full rpm, standstill. */
    staticThrust: 1100,
    /** m/s where thrust falls to zero at full rpm (scales with rpm). */
    pitchSpeed: 45,
    /** m: thrust line above the CG; more power pitches the nose down a little. */
    thrustLineHeight: 0.15,
    propDiameter: 1.5,
    /** Fraction of the propwash dynamic pressure the tail sees (rudder/elevator work while taxiing). */
    propwashOnTail: 0.35,
    /** Liters: 5 US gallons. */
    tankLiters: 18.9,
    /** L/h at idle and the added burn at full rpm (scales with rpm³). */
    burnIdle: 1.5,
    burnFull: 12.5,
  },

  floats: {
    /** Contact points per float, in body space (x is mirrored for the left float). */
    halfTrack: 1.0,
    points: [
      { y: -1.05, z: -1.8, bow: true },
      { y: -1.3, z: -0.6, bow: false },
      { y: -1.3, z: 0.3, bow: false },
      { y: -1.15, z: 1.6, bow: false, stern: true },
    ],
    /** N/m of buoyancy per submerged point, up to maxDepth. */
    buoyancy: 3000,
    maxDepth: 0.6,
    /** N·s/m vertical damping per point. */
    heaveDamping: 400,
    /** Depth at which a point counts as fully wetted for drag. */
    wetDepth: 0.15,
    /** Hydrodynamic drag along the float: linear and quadratic terms. */
    dragLinear: 4,
    dragQuadratic: 1.0,
    /**
     * Hull drag acts low on the floats and pitches the nose down. Real pilots fight it with full back
     * stick; we scale its lever arm to keep water handling forgiving.
     */
    dragArmScale: 0.3,
    /** Lateral (keel) resistance: linear and quadratic. */
    lateralLinear: 200,
    lateralQuadratic: 60,
    /** Planing lift on the forebody (points ahead of the CG), N per (m/s)² per point. */
    planingLift: 2.1,
    /** Water-rudder side force at the sterns, N per (m/s) per unit yaw input. */
    waterRudder: 40,
  },

  /** Parts that crash the aircraft if they touch water or ground (body space). */
  structure: [
    { name: 'right wingtip', x: 5, y: 1.3, z: 0 },
    { name: 'left wingtip', x: -5, y: 1.3, z: 0 },
    { name: 'tail', x: 0, y: 0.4, z: 4.2 },
    { name: 'propeller', x: 0, y: 0.25, z: 0.9 },
    { name: 'nose', x: 0, y: -0.3, z: -1.8 },
  ],

  limits: {
    /** m/s: a float touching down faster than this (vertically) breaks. */
    touchdownSink: 3.5,
    /** rad: bank allowed on the water above taxi speed before a float digs in. */
    waterBank: 0.52,
    /** m/s: above this speed on the water, bank and pitch limits apply. */
    waterFastSpeed: 6,
    /** rad: nose-down attitude on the water that buries the bows. */
    waterNoseDown: -0.3,
    /** m/s: touching dry land faster than this is a crash (floats only slide when slow). */
    landSpeed: 4,
  },

  /** Where the pilot's eyes are, for the cockpit camera. */
  eye: { x: 0, y: 0.35, z: -0.9 },
  /** Height of the float bottoms below the CG, for AGL readouts. */
  floatBottom: 1.3,
} as const;

export const AIR_DENSITY = 1.2; // kg/m³ (~650 ft, warm Texas day)
export const GRAVITY = 9.81;
