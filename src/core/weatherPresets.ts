/**
 * Weather presets for the pause screen: one pick sets the wind, turbulence and thermals, which can
 * still be changed one by one after.
 */
import type { Settings } from './settings';

export type WeatherFields = Pick<Settings, 'windFromDeg' | 'windSpeedKt' | 'turbulence' | 'thermals'>;

export interface WeatherPreset extends WeatherFields {
  id: string;
  label: string;
}

export const WEATHER_PRESETS: readonly WeatherPreset[] = [
  // Still air before the sun heats the hills: smooth, no lift.
  { id: 'calm', label: 'Calm morning', windFromDeg: 120, windSpeedKt: 2, turbulence: 'off', thermals: false },
  // The game's default: a southerly breeze off the Gulf and thermals over the sunny slopes.
  { id: 'breezy', label: 'Breezy afternoon', windFromDeg: 170, windSpeedKt: 8, turbulence: 'light', thermals: true },
  // A norther blowing through: strong and rough, cool air with little lift.
  { id: 'front', label: 'Gusty front', windFromDeg: 340, windSpeedKt: 18, turbulence: 'strong', thermals: false },
];

/** Copy a preset's weather into the settings (save them after). */
export function applyPreset(s: WeatherFields, p: WeatherFields): void {
  s.windFromDeg = p.windFromDeg;
  s.windSpeedKt = p.windSpeedKt;
  s.turbulence = p.turbulence;
  s.thermals = p.thermals;
}

/** The preset the weather settings match exactly, if any. */
export function matchingPreset(s: WeatherFields): WeatherPreset | undefined {
  return WEATHER_PRESETS.find(
    (p) => p.windFromDeg === s.windFromDeg && p.windSpeedKt === s.windSpeedKt && p.turbulence === s.turbulence && p.thermals === s.thermals,
  );
}
