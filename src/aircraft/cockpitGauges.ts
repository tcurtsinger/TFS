/**
 * The three round gauges on the instrument pod in front of the pilot: airspeed, altitude and engine
 * rpm, with a fuel bar. Drawn on a canvas that the model shows as a texture; the dial faces are drawn
 * once and only the needles each refresh. Needle angles are pure functions (tested); angles are
 * clockwise from 12 o'clock, rad.
 */
import { CanvasTexture, SRGBColorSpace } from 'three';
import type { AircraftState } from '../core/contracts';
import { FEET_PER_METER, KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { ULTRALIGHT as U } from './ultralightConfig';

export type SpeedUnits = 'kn' | 'mph';

/** Airspeed dial: top of scale, and the coloured arcs (stall to cruise, caution, never exceed). */
export const ASI = {
  kn: { max: 70, green: [24, 50], yellow: [50, 55], red: 55, step: 10 },
  mph: { max: 80, green: [28, 58], yellow: [58, 63], red: 63, step: 10 },
} as const;
/** The airspeed scale sweeps this far round from zero at 12 o'clock. */
const ASI_SWEEP = (320 * Math.PI) / 180;
/** Rpm dial: 0 to 8000 over 270°, from 7:30 to 4:30. */
const TACH_MAX = 8000;
const TACH_FROM = (-135 * Math.PI) / 180;
const TACH_SWEEP = (270 * Math.PI) / 180;

export function asiAngle(speed: number, units: SpeedUnits): number {
  const max = ASI[units].max;
  return (Math.max(0, Math.min(max, speed)) / max) * ASI_SWEEP;
}

/** The altimeter's long (hundreds, one turn per 1000 ft) and short (thousands) needles. */
export function altimeterAngles(feet: number): { long: number; short: number } {
  const f = Math.max(0, feet);
  return { long: ((f % 1000) / 1000) * 2 * Math.PI, short: ((f % 10_000) / 10_000) * 2 * Math.PI };
}

export function tachAngle(rpm: number): number {
  return TACH_FROM + (Math.max(0, Math.min(TACH_MAX, rpm)) / TACH_MAX) * TACH_SWEEP;
}

/** Canvas size, px. Three dials across, a fuel bar at the right. */
const W = 512;
const H = 160;
const R = 72;
const DIALS = [80, 240, 400];
/** Seconds between redraws: often in the cockpit view, rarely when the pod is far off. */
const LIVE_EVERY = 1 / 15;
const IDLE_EVERY = 1;

export class CockpitGauges {
  readonly texture: CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;
  private face: HTMLCanvasElement | null = null;
  private faceUnits: SpeedUnits | null = null;
  private since = Infinity;

  /** Null where there is no DOM (tests). */
  static create(): CockpitGauges | null {
    if (typeof document === 'undefined') return null;
    return new CockpitGauges();
  }

  private constructor() {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    this.ctx = canvas.getContext('2d')!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 4;
  }

  update(dt: number, s: AircraftState, units: SpeedUnits, live: boolean): void {
    this.since += dt;
    if (this.since < (live ? LIVE_EVERY : IDLE_EVERY)) return;
    this.since = 0;
    if (!this.face || this.faceUnits !== units) {
      this.face = drawFaces(units);
      this.faceUnits = units;
    }
    const c = this.ctx;
    c.drawImage(this.face, 0, 0);
    const speed = s.airspeed * (units === 'mph' ? MPH_PER_MPS : KNOTS_PER_MPS);
    needle(c, DIALS[0], asiAngle(speed, units), R * 0.78, 4);
    const alt = altimeterAngles(s.altitudeMSL * FEET_PER_METER);
    needle(c, DIALS[1], alt.short, R * 0.5, 6);
    needle(c, DIALS[1], alt.long, R * 0.8, 3.5);
    needle(c, DIALS[2], tachAngle(s.rpm), R * 0.78, 4);
    // Fuel: a bar that empties downward, amber under a quarter.
    const top = 22, bottom = H - 22, x = 474;
    const level = bottom - (bottom - top) * Math.max(0, Math.min(1, s.fuel));
    c.fillStyle = s.fuel < 0.25 ? '#f0a020' : '#3ccf6a';
    c.fillRect(x + 4, level, 18, bottom - level);
    this.texture.needsUpdate = true;
  }
}

function needle(c: CanvasRenderingContext2D, cx: number, angle: number, length: number, width: number): void {
  const cy = H / 2;
  const sx = Math.sin(angle), sy = -Math.cos(angle);
  c.strokeStyle = '#f4f4ee';
  c.lineCap = 'round';
  c.lineWidth = width;
  c.beginPath();
  c.moveTo(cx - sx * 10, cy - sy * 10);
  c.lineTo(cx + sx * length, cy + sy * length);
  c.stroke();
  c.fillStyle = '#2a2a2a';
  c.beginPath();
  c.arc(cx, cy, 7, 0, 2 * Math.PI);
  c.fill();
}

/** The fixed part: panel, dial faces, arcs, ticks and numbers. */
function drawFaces(units: SpeedUnits): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  const cy = H / 2;
  // Panel: dark grey with a slight sheen.
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#3a3d42');
  g.addColorStop(1, '#22252a');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);

  const dial = (cx: number) => {
    c.fillStyle = '#6d7178';
    c.beginPath();
    c.arc(cx, cy, R + 5, 0, 2 * Math.PI);
    c.fill();
    c.fillStyle = '#0d0e10';
    c.beginPath();
    c.arc(cx, cy, R, 0, 2 * Math.PI);
    c.fill();
  };
  const arc = (cx: number, a0: number, a1: number, color: string, r = R - 7, w = 7) => {
    c.strokeStyle = color;
    c.lineWidth = w;
    c.lineCap = 'butt';
    c.beginPath();
    c.arc(cx, cy, r, a0 - Math.PI / 2, a1 - Math.PI / 2);
    c.stroke();
  };
  const tick = (cx: number, a: number, inner: number, w: number, color = '#e8e8e0') => {
    const sx = Math.sin(a), sy = -Math.cos(a);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.beginPath();
    c.moveTo(cx + sx * inner, cy + sy * inner);
    c.lineTo(cx + sx * (R - 3), cy + sy * (R - 3));
    c.stroke();
  };
  const label = (cx: number, a: number, r: number, text: string, size: number) => {
    c.fillStyle = '#e8e8e0';
    c.font = `600 ${size}px system-ui, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, cx + Math.sin(a) * r, cy - Math.cos(a) * r);
  };
  const caption = (cx: number, text: string, dy: number) => {
    c.fillStyle = '#b8bcc2';
    c.font = '600 12px system-ui, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, cx, cy + dy);
  };

  // Airspeed.
  const a = ASI[units];
  dial(DIALS[0]);
  arc(DIALS[0], asiAngle(a.green[0], units), asiAngle(a.green[1], units), '#2fbf55');
  arc(DIALS[0], asiAngle(a.yellow[0], units), asiAngle(a.yellow[1], units), '#e6c229');
  tick(DIALS[0], asiAngle(a.red, units), R - 16, 4, '#e03a2f');
  for (let v = 0; v <= a.max; v += a.step / 2) {
    const major = v % a.step === 0;
    tick(DIALS[0], asiAngle(v, units), major ? R - 14 : R - 8, major ? 2.5 : 1.5);
    if (major && v > 0) label(DIALS[0], asiAngle(v, units), R - 27, String(v), 15);
  }
  caption(DIALS[0], units === 'mph' ? 'MPH' : 'KNOTS', 26);

  // Altimeter.
  dial(DIALS[1]);
  for (let k = 0; k < 50; k++) {
    const major = k % 5 === 0;
    tick(DIALS[1], (k / 50) * 2 * Math.PI, major ? R - 14 : R - 8, major ? 2.5 : 1.5);
    if (major) label(DIALS[1], (k / 50) * 2 * Math.PI, R - 27, String(k / 5), 16);
  }
  caption(DIALS[1], 'ALT', -24);
  caption(DIALS[1], 'FT ×100', 26);

  // Rpm.
  dial(DIALS[2]);
  arc(DIALS[2], tachAngle(U.engine.idleRpm), tachAngle(U.engine.maxRpm - 300), '#2fbf55');
  arc(DIALS[2], tachAngle(U.engine.maxRpm), tachAngle(TACH_MAX), '#e03a2f');
  for (let r = 0; r <= TACH_MAX; r += 500) {
    const major = r % 1000 === 0;
    tick(DIALS[2], tachAngle(r), major ? R - 14 : R - 8, major ? 2.5 : 1.5);
    if (major) label(DIALS[2], tachAngle(r), R - 27, String(r / 1000), 15);
  }
  caption(DIALS[2], 'RPM ×1000', 26);

  // Fuel bar frame.
  c.strokeStyle = '#8d9198';
  c.lineWidth = 2;
  c.strokeRect(476, 21, 22, H - 42);
  c.fillStyle = '#b8bcc2';
  c.font = '600 12px system-ui, sans-serif';
  c.textAlign = 'center';
  c.fillText('FUEL', 487, 12);
  c.fillStyle = '#0d0e10';
  c.fillRect(477, 22, 20, H - 44);
  return canvas;
}
