/**
 * "Glass tapes" flight display (Travis's pick, Designs/TFS/flight-hud/glass-tapes.html):
 * airspeed tape left, altitude tape + climb bar right, heading tape on top, slip ball and an
 * engine strip (throttle, rpm, fuel, trim) at the bottom, plus the stall banner (crashes: crashScreen.ts).
 *
 * Laid out on a 1600×900 frame scaled to fit the window, like the mockup (the HUD size setting
 * scales it further: HUD_SCALE below). Tape scales are built
 * once (the altitude scale in chunks) and slid with transforms; text only changes when it differs.
 */
import type { AircraftState, World } from '../core/contracts';
import { FEET_PER_METER, KNOTS_PER_MPS, MPH_PER_MPS } from '../core/geo';
import { onSettingsChange, settings } from '../core/settings';
import { firstKey, keys, onKeysChange } from '../input/keyBindings';
import { slipBall } from '../core/slip';

/** Airspeed bands, knots: stall, top of the normal range, never-exceed. Display only. */
const BANDS_KN = { vs0: 24, vno: 45, vne: 55 };
const KN_TO_MPH = MPH_PER_MPS / KNOTS_PER_MPS;
/** Tachometer bar full scale and red line, rpm (the engine tops out at 6,500). */
const RPM_SCALE = 7000;
const RPM_RED = 6500;
/** Below this height above the surface the AGL readout turns cyan, ft. */
const LOW_AGL_FT = 150;

export const FRAME_W = 1600;
export const FRAME_H = 900;
/**
 * The HUD size setting, as a scale on the fitted frame. The frame always covers the same part of
 * the window, so a larger HUD has fewer frame pixels across; parts are pinned to its edges or
 * centre (left: calc(50% ± …)), and keep clear of each other from small to large.
 */
export const HUD_SCALE = { small: 0.8, normal: 1, large: 1.15 } as const;
/** The frame as laid out now: its size in frame pixels and its scale to CSS pixels. */
export const hudFrame = { width: FRAME_W, height: FRAME_H, scale: 1 };

// Tape geometry (frame pixels).
const TAPE_H = 360;
const TAPE_C = TAPE_H / 2;
const SPD_W = 90;
const SPD_PX = 8; // per kn or mph
const ALT_W = 100;
const ALT_PX = 0.6; // per ft
const ALT_CHUNK = 1200; // ft each side of the built altitude scale
const HDG_W = 600;
const HDG_H = 40;
const HDG_PX = 7.5; // per degree
const VSI_MAX = 1000; // fpm
const CARDINAL: Record<number, string> = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const pad3 = (deg: number) => String(((Math.round(deg) % 360) + 360) % 360).padStart(3, '0');

export interface HudExtras {
  paused: boolean;
  cameraMode: string;
  /** Pitch trim, −1..1 of stick travel (+ = nose up). */
  trim: number;
  /** Steady surface wind: compass direction it blows from (rad) and speed (m/s). */
  wind?: { from: number; speed: number };
}

export class GlassHud {
  /** The 1600×900 HUD frame (other HUD parts, like the map, are placed in it). */
  readonly frame: HTMLElement;
  private readonly el: Record<string, Element> = {};
  private readonly text = new Map<Element, string>();
  private spdUnits: string | null = null;
  private altBuiltAt = Number.NaN;
  private slip = 0;

  constructor(
    root: HTMLElement,
    private readonly world: World,
  ) {
    this.frame = document.createElement('div');
    this.frame.className = 'ghud';
    this.frame.innerHTML = `
      <svg class="g-svg" data-hdg style="left:calc(50% - ${HDG_W / 2}px); top:26px" width="${HDG_W}" height="80">
        <defs><clipPath id="ghHdgClip"><rect width="${HDG_W}" height="${HDG_H}"/></clipPath></defs>
        <rect class="g-bg" width="${HDG_W}" height="${HDG_H}" rx="6"/>
        <g clip-path="url(#ghHdgClip)"><g data-hdg-scale></g></g>
        <path class="g-box" d="M${HDG_W / 2 - 38} ${HDG_H + 6} H${HDG_W / 2 + 38} V${HDG_H + 36} H${HDG_W / 2 - 38} Z"/>
        <path d="M${HDG_W / 2 - 7} ${HDG_H + 6} L${HDG_W / 2} ${HDG_H - 2} L${HDG_W / 2 + 7} ${HDG_H + 6} Z" fill="#fff"/>
        <text data-hdg-num x="${HDG_W / 2}" y="${HDG_H + 29}" font-size="22" font-weight="700" text-anchor="middle"></text>
      </svg>

      <svg class="g-svg" style="left:calc(50% - 550px); top:var(--tape-top)" width="120" height="${TAPE_H}">
        <defs><clipPath id="ghSpdClip"><rect width="${SPD_W + 8}" height="${TAPE_H}"/></clipPath></defs>
        <rect class="g-bg" width="${SPD_W}" height="${TAPE_H}" rx="6"/>
        <g clip-path="url(#ghSpdClip)"><g data-spd-scale></g></g>
        <path class="g-box" data-spd-box d="M-14 ${TAPE_C - 24} H${SPD_W - 4} L${SPD_W + 10} ${TAPE_C} L${SPD_W - 4} ${TAPE_C + 24} H-14 Z"/>
        <text data-spd-num x="${SPD_W - 8}" y="${TAPE_C + 11}" font-size="32" font-weight="700" text-anchor="end"></text>
        <text class="g-lbl" data-spd-unit x="${SPD_W / 2}" y="-12" text-anchor="middle"></text>
        <g transform="translate(-6 ${TAPE_H + 24})">
          <circle class="g-bg" r="14"/>
          <path class="g-wind" data-wind-arrow d="M0 -9 V8 M-5 2.5 L0 8.5 L5 2.5"/>
          <text x="24" y="6" font-size="18"><tspan class="g-lbl" style="font-size:14px">WIND </tspan><tspan data-wind></tspan></text>
        </g>
      </svg>

      <svg class="g-svg" style="left:calc(50% + 430px); top:var(--tape-top)" width="130" height="${TAPE_H}">
        <defs>
          <clipPath id="ghAltClip"><rect x="-8" width="${ALT_W + 8}" height="${TAPE_H}"/></clipPath>
          <pattern id="ghWater" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="8" fill="rgba(103,232,249,.55)"/></pattern>
          <pattern id="ghLand" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="8" fill="rgba(214,180,120,.6)"/></pattern>
        </defs>
        <rect class="g-bg" width="${ALT_W}" height="${TAPE_H}" rx="6"/>
        <g clip-path="url(#ghAltClip)"><g data-alt-scale>
          <g data-alt-ticks></g>
          <rect data-surf x="0" width="${ALT_W}" height="4000"/>
          <line data-surf-line x1="0" x2="${ALT_W}" stroke-width="2"/>
        </g></g>
        <path class="g-box" d="M-12 ${TAPE_C} L2 ${TAPE_C - 24} H${ALT_W + 22} V${TAPE_C + 24} H2 Z"/>
        <text data-alt-num x="${ALT_W + 16}" y="${TAPE_C + 10}" font-size="28" font-weight="700" text-anchor="end"></text>
        <text class="g-lbl" x="${ALT_W / 2}" y="-12" text-anchor="middle">FT MSL</text>
        <text x="${ALT_W / 2}" y="${TAPE_H + 30}" font-size="18" text-anchor="middle"><tspan class="g-lbl" style="font-size:14px">AGL </tspan><tspan data-agl></tspan></text>
      </svg>

      <svg class="g-svg" style="left:calc(50% + 572px); top:var(--tape-top)" width="60" height="${TAPE_H}">
        <rect class="g-bg" width="16" height="${TAPE_H}" rx="4"/>
        ${[-1000, -500, 0, 500, 1000]
          .map((t) => {
            const y = TAPE_C - (t * TAPE_C) / VSI_MAX;
            return `<line class="g-tick" x1="16" x2="${t === 0 ? 28 : 22}" y1="${y}" y2="${y}"/>`;
          })
          .join('')}
        <rect data-vsi-bar x="3" width="10" rx="2"/>
        <text data-vsi-num x="8" font-size="17" text-anchor="middle"></text>
        <text class="g-lbl" data-vsi-unit x="8" text-anchor="middle" style="font-size:12px">FPM</text>
      </svg>

      <svg class="g-svg" data-slip style="left:calc(50% - 80px); top:calc(100% - 158px)" width="160" height="40">
        <rect class="g-bg" y="8" width="160" height="24" rx="12"/>
        <line x1="68" x2="68" y1="8" y2="32" stroke="#fff" stroke-width="2"/>
        <line x1="92" x2="92" y1="8" y2="32" stroke="#fff" stroke-width="2"/>
        <circle data-ball cx="80" cy="20" r="9" fill="#fff"/>
      </svg>

      <div class="g-cam"><span data-cam></span><kbd data-cam-key></kbd></div>

      <div class="g-engine">
        <div class="g-cell">THR <div class="g-bar"><i data-thr-bar></i></div><b data-thr></b>%</div>
        <div class="g-cell">RPM <div class="g-bar"><i data-rpm-bar></i><span class="g-red" style="left:${(RPM_RED / RPM_SCALE) * 100}%"></span></div><b data-rpm></b></div>
        <div class="g-cell">FUEL <div class="g-bar"><i data-fuel-bar></i></div><b data-fuel></b>%</div>
        <div class="g-cell">TRIM <b data-trim style="min-width:4ch"></b></div>
      </div>

      <div class="g-banner g-stall" data-stall>STALL <small>nose down, add power</small></div>`;
    root.appendChild(this.frame);

    for (const node of this.frame.querySelectorAll('*')) {
      for (const a of node.getAttributeNames()) {
        if (a.startsWith('data-')) this.el[a.slice(5)] = node;
      }
    }
    this.buildHeadingScale();
    const fit = () => {
      const k = HUD_SCALE[settings.hudSize];
      hudFrame.width = FRAME_W / k;
      hudFrame.height = FRAME_H / k;
      hudFrame.scale = Math.min(window.innerWidth / FRAME_W, window.innerHeight / FRAME_H) * k;
      this.frame.style.width = `${hudFrame.width}px`;
      this.frame.style.height = `${hudFrame.height}px`;
      this.frame.style.transform = `translate(-50%, -50%) scale(${hudFrame.scale})`;
      this.frame.classList.toggle('hud-large', settings.hudSize === 'large');
    };
    window.addEventListener('resize', fit);
    onSettingsChange(fit);
    fit();
    // The camera key beside the camera's name follows the Keys tab.
    const camKey = () => {
      const k = this.el['cam-key'] as HTMLElement;
      k.textContent = firstKey('camera');
      k.style.display = keys.camera.length ? '' : 'none';
    };
    onKeysChange(camKey);
    camKey();
  }

  update(s: AircraftState, x: HudExtras): void {
    const mph = settings.speedUnits === 'mph';
    const unitLabel = mph ? 'MPH' : 'KT';
    if (this.spdUnits !== unitLabel) this.buildSpeedScale(unitLabel);

    // ---- airspeed ----
    const spd = s.airspeed * (mph ? MPH_PER_MPS : KNOTS_PER_MPS);
    this.move('spd-scale', 0, TAPE_C + spd * SPD_PX);
    this.setText('spd-num', String(Math.round(spd)));
    const warn = s.stallWarning && !s.crashed;
    this.toggle('spd-box', 'g-warn', warn);
    this.toggle('spd-num', 'g-warn', warn);

    // ---- altitude, surface below, AGL ----
    const altFt = s.altitudeMSL * FEET_PER_METER;
    if (!(Math.abs(altFt - this.altBuiltAt) < ALT_CHUNK / 2)) this.buildAltitudeScale(altFt);
    this.move('alt-scale', 0, TAPE_C + altFt * ALT_PX);
    // altitudeMSL − altitudeAGL is where the floats would touch: the surface plus the float depth.
    const touchFt = (s.altitudeMSL - s.altitudeAGL) * FEET_PER_METER;
    const water = this.world.isWater(s.position.x, s.position.z);
    const surfY = -touchFt * ALT_PX;
    this.attr('surf', 'y', surfY.toFixed(1));
    this.attr('surf', 'fill', water ? 'url(#ghWater)' : 'url(#ghLand)');
    this.attr('surf-line', 'y1', surfY.toFixed(1));
    this.attr('surf-line', 'y2', surfY.toFixed(1));
    this.attr('surf-line', 'stroke', water ? '#67e8f9' : '#d6b478');
    this.setText('alt-num', fmt(altFt));
    const aglFt = Math.max(0, s.altitudeAGL * FEET_PER_METER);
    this.setText('agl', fmt(aglFt));
    this.toggle('agl', 'g-low', aglFt < LOW_AGL_FT);

    // ---- climb ----
    const fpm = s.verticalSpeed * FEET_PER_METER * 60;
    const v = Math.max(-VSI_MAX, Math.min(VSI_MAX, fpm));
    const yv = TAPE_C - (v * TAPE_C) / VSI_MAX;
    this.attr('vsi-bar', 'y', Math.min(TAPE_C, yv).toFixed(1));
    this.attr('vsi-bar', 'height', Math.abs(TAPE_C - yv).toFixed(1));
    this.attr('vsi-bar', 'fill', fpm < -500 ? '#fbbf24' : '#67e8f9');
    const fpm10 = Math.round(Math.abs(fpm) / 10) * 10;
    this.setText('vsi-num', `${fpm >= 0 ? '+' : '−'}${fmt(fpm10)}`);
    this.attr('vsi-num', 'y', v >= 0 ? '-12' : String(TAPE_H + 30));
    this.attr('vsi-unit', 'y', v >= 0 ? String(TAPE_H + 26) : '-12');

    // ---- heading ----
    const hdg = ((s.heading * 180) / Math.PI + 360) % 360;
    this.move('hdg-scale', HDG_W / 2 - hdg * HDG_PX, 0);
    this.setText('hdg-num', `${pad3(hdg)}°`);

    // ---- wind: the arrow shows where it blows, nose up (pointing down = headwind) ----
    const wind = x.wind;
    const windSpd = wind ? Math.round(wind.speed * (mph ? MPH_PER_MPS : KNOTS_PER_MPS)) : 0;
    this.setText('wind', windSpd > 0 ? `${windSpd} ${mph ? 'MPH' : 'KT'}` : 'CALM');
    this.attr('wind-arrow', 'visibility', windSpd > 0 ? 'visible' : 'hidden');
    if (wind && windSpd > 0) {
      const rel = (((wind.from - s.heading) * 180) / Math.PI + 360) % 360;
      this.attr('wind-arrow', 'transform', `rotate(${Math.round(rel)})`);
    }

    // ---- slip ball: sits on the side to step on (β+ = air from the right → ball right) ----
    this.slip += (s.sideslip - this.slip) * 0.2;
    const ball = 80 + slipBall(this.slip) * 62;
    this.attr('ball', 'cx', ball.toFixed(1));
    // From the cockpit, the pod's inclinometer shows it instead (and the ball would sit on the pod).
    this.toggle('slip', 'g-off', x.cameraMode === 'cockpit');

    // ---- engine strip ----
    this.setText('thr', String(Math.round(s.throttle * 100)));
    this.width('thr-bar', s.throttle);
    this.setText('rpm', fmt(Math.round(s.rpm / 10) * 10));
    this.width('rpm-bar', Math.min(1, s.rpm / RPM_SCALE));
    this.setText('fuel', String(Math.round(s.fuel * 100)));
    this.width('fuel-bar', s.fuel);
    const fuelBar = this.el['fuel-bar'] as HTMLElement;
    fuelBar.style.background = s.fuel < 0.1 ? '#f43f5e' : s.fuel < 0.25 ? '#fbbf24' : '#fff';
    const trimPct = Math.round(Math.abs(x.trim) * 100);
    this.setText('trim', trimPct === 0 ? '0' : `${x.trim > 0 ? '▲' : '▼'}${trimPct}`);
    this.setText('cam', x.cameraMode.toUpperCase());

    // ---- banners ----
    this.toggle('stall', 'on', warn && !x.paused);
  }

  // ------------------------------------------------------------------------------------------

  private buildSpeedScale(unitLabel: string): void {
    this.spdUnits = unitLabel;
    const k = unitLabel === 'MPH' ? KN_TO_MPH : 1;
    const b = { vs0: BANDS_KN.vs0 * k, vno: BANDS_KN.vno * k, vne: BANDS_KN.vne * k };
    const top = Math.ceil((BANDS_KN.vne * 1.6 * k) / 10) * 10;
    const y = (v: number) => -v * SPD_PX;
    const band = (from: number, to: number, col: string) =>
      `<rect x="${SPD_W}" y="${y(to)}" width="7" height="${(to - from) * SPD_PX}" fill="${col}"/>`;
    let g =
      band(-30, b.vs0, '#f43f5e') + band(b.vs0, b.vno, '#4ade80') + band(b.vno, b.vne, '#fbbf24') + band(b.vne, top + 30, '#f43f5e');
    for (let t = 0; t <= top; t += 5) {
      const major = t % 10 === 0;
      g += `<line class="g-tick" x1="${major ? SPD_W - 18 : SPD_W - 10}" y1="${y(t)}" x2="${SPD_W}" y2="${y(t)}"/>`;
      if (major) g += `<text x="${SPD_W - 24}" y="${y(t) + 6}" font-size="18" text-anchor="end">${t}</text>`;
    }
    this.el['spd-scale'].innerHTML = g;
    this.setText('spd-unit', unitLabel);
  }

  private buildAltitudeScale(altFt: number): void {
    const center = Math.round(altFt / 100) * 100;
    this.altBuiltAt = center;
    let g = '';
    for (let t = Math.floor((center - ALT_CHUNK) / 20) * 20; t <= center + ALT_CHUNK; t += 20) {
      const yy = -t * ALT_PX;
      const major = t % 100 === 0;
      g += `<line class="g-tick" x1="0" y1="${yy}" x2="${major ? 16 : 8}" y2="${yy}"/>`;
      if (major) g += `<text x="22" y="${yy + 6}" font-size="17">${fmt(t)}</text>`;
    }
    this.el['alt-ticks'].innerHTML = g;
  }

  private buildHeadingScale(): void {
    let g = '';
    for (let t = -60; t <= 420; t += 5) {
      const x = t * HDG_PX;
      const d = ((t % 360) + 360) % 360;
      const major = d % 10 === 0;
      g += `<line class="g-tick" x1="${x}" x2="${x}" y1="${HDG_H}" y2="${HDG_H - (major ? 12 : 6)}"/>`;
      if (major) {
        const c = CARDINAL[d];
        g += `<text x="${x}" y="22" font-size="${c ? 19 : 14}" font-weight="${c ? 700 : 400}" text-anchor="middle">${c ?? pad3(d)}</text>`;
      }
    }
    this.el['hdg-scale'].innerHTML = g;
  }

  private move(key: string, x: number, y: number): void {
    this.el[key].setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  }

  private attr(key: string, name: string, value: string): void {
    const e = this.el[key];
    if (e.getAttribute(name) !== value) e.setAttribute(name, value);
  }

  private width(key: string, fraction: number): void {
    (this.el[key] as HTMLElement).style.width = `${(Math.max(0, Math.min(1, fraction)) * 100).toFixed(1)}%`;
  }

  private setText(key: string, value: string): void {
    const e = this.el[key];
    if (this.text.get(e) !== value) {
      this.text.set(e, value);
      e.textContent = value;
    }
  }

  private toggle(key: string, cls: string, on: boolean): void {
    this.el[key].classList.toggle(cls, on);
  }
}
