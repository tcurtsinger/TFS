import type { GraphicsQuality } from './graphics';
import { isColorScheme, type ColorSchemeId } from '../aircraft/colorSchemes';

/** Player settings, changed on the pause screen and kept in localStorage between visits. */
export interface Settings {
  /** Airspeed shown in knots or miles per hour. */
  speedUnits: 'kn' | 'mph';
  /** false: Up/W/stick forward = nose down (flight-sim default). true: Up = nose up. */
  invertPitch: boolean;
  /** Master volume, 0..1. */
  volume: number;
  /** Sound off, keeping the volume for when it comes back on. */
  muted: boolean;
  /** Weather: compass degrees the wind blows from, its speed in knots, gusts, thermals. */
  windFromDeg: number;
  windSpeedKt: number;
  turbulence: 'off' | 'light' | 'strong';
  thermals: boolean;
  /** Variometer beeps when climbing (helps find thermals). */
  vario: boolean;
  /** Cameras shake with stall buffet and water chop, and bob with g-load. */
  cameraShake: boolean;
  /**
   * Graphics quality: high, low for older graphics cards and laptops (core/graphics.ts), or auto:
   * high until the frames run slow (core/autoGraphics.ts).
   */
  graphics: GraphicsQuality | 'auto';
  /** Ground look: aerial photos, or the painted colors (lighter on old graphics cards). */
  ground: 'photos' | 'painted';
  /** Trees where the photos show woods (off is lighter on old graphics cards). */
  trees: boolean;
  /** Houses and buildings from OpenStreetMap (off is lighter on old graphics cards). */
  buildings: boolean;
  /** Roads from OpenStreetMap painted on the ground (off leaves the photo's own roads). */
  roads: boolean;
  /** How big the flight display is drawn: small for big monitors, large for small laptops. */
  hudSize: 'small' | 'normal' | 'large';
  /** The aircraft's colours: sail trim, floats and the pilot's jacket (aircraft/colorSchemes.ts). */
  colors: ColorSchemeId;
}

const KEY = 'tfs.settings.v1';
/** Stored with the settings. 2: Graphics has auto (saves without it hold the old default, high). */
const VERSION = 2;
const DEFAULTS: Settings = {
  speedUnits: 'kn',
  invertPitch: false,
  volume: 0.8,
  muted: false,
  // A light southerly breeze on a sunny afternoon (see weather/lakeWeather.ts).
  windFromDeg: 170,
  windSpeedKt: 8,
  turbulence: 'light',
  thermals: true,
  vario: false,
  cameraShake: true,
  graphics: 'auto',
  ground: 'photos',
  trees: true,
  buildings: true,
  roads: true,
  hudSize: 'normal',
  colors: 'classic',
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const stored = JSON.parse(raw) as Partial<Settings> & { version?: number };
      // Before auto, every save held graphics high, picked or not: those players get auto too.
      if ((stored.version ?? 1) < 2 && stored.graphics === 'high') stored.graphics = 'auto';
      return sanitize({ ...DEFAULTS, ...stored });
    }
  } catch {
    // storage blocked or corrupt: fall back to defaults
  }
  return { ...DEFAULTS };
}

/** Keep stored values in range, so a hand-edited or older entry can't break anything. */
function sanitize(s: Settings): Settings {
  return {
    speedUnits: s.speedUnits === 'mph' ? 'mph' : 'kn',
    invertPitch: s.invertPitch === true,
    volume: Number.isFinite(s.volume) ? Math.min(1, Math.max(0, s.volume)) : DEFAULTS.volume,
    muted: s.muted === true,
    windFromDeg: Number.isFinite(s.windFromDeg) ? ((Math.round(s.windFromDeg) % 360) + 360) % 360 : DEFAULTS.windFromDeg,
    windSpeedKt: Number.isFinite(s.windSpeedKt) ? Math.min(30, Math.max(0, s.windSpeedKt)) : DEFAULTS.windSpeedKt,
    turbulence: s.turbulence === 'off' || s.turbulence === 'strong' ? s.turbulence : 'light',
    thermals: s.thermals !== false,
    vario: s.vario === true,
    cameraShake: s.cameraShake !== false,
    graphics: s.graphics === 'high' || s.graphics === 'low' ? s.graphics : 'auto',
    ground: s.ground === 'painted' ? 'painted' : 'photos',
    trees: s.trees !== false,
    buildings: s.buildings !== false,
    roads: s.roads !== false,
    hudSize: s.hudSize === 'small' || s.hudSize === 'large' ? s.hudSize : 'normal',
    colors: isColorScheme(s.colors) ? s.colors : 'classic',
  };
}

export const settings: Settings = load();

const listeners = new Set<(s: Readonly<Settings>) => void>();

/** Be told whenever a setting changes (e.g. audio following volume/mute). Returns an unsubscribe. */
export function onSettingsChange(fn: (s: Readonly<Settings>) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The volume to play at: 0 when muted. */
export function effectiveVolume(): number {
  return settings.muted ? 0 : settings.volume;
}

/** Store the settings and tell listeners. Call after changing `settings`. */
export function saveSettings(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...settings, version: VERSION }));
  } catch {
    // storage blocked: settings last for this visit only
  }
  for (const fn of listeners) fn(settings);
}
