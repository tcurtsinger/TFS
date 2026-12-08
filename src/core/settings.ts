/** Player settings, changed on the pause screen and kept in localStorage between visits. */
export interface Settings {
  /** Airspeed shown in knots or miles per hour. */
  speedUnits: 'kn' | 'mph';
  /** false: Up/W/stick forward = nose down (flight-sim default). true: Up = nose up. */
  invertPitch: boolean;
  /** Weather: compass degrees the wind blows from, its speed in knots, gusts, thermals. */
  windFromDeg: number;
  windSpeedKt: number;
  turbulence: 'off' | 'light' | 'strong';
  thermals: boolean;
}

const KEY = 'tfs.settings.v1';
const DEFAULTS: Settings = {
  speedUnits: 'kn',
  invertPitch: false,
  // A light southerly breeze on a sunny afternoon (see weather/lakeWeather.ts).
  windFromDeg: 170,
  windSpeedKt: 8,
  turbulence: 'light',
  thermals: true,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    // storage blocked or corrupt: fall back to defaults
  }
  return { ...DEFAULTS };
}

export const settings: Settings = load();

export function saveSettings(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // storage blocked: settings last for this visit only
  }
}
