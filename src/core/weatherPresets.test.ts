import { describe, expect, it } from 'vitest';
import { settings } from './settings';
import { applyPreset, matchingPreset, WEATHER_PRESETS } from './weatherPresets';

describe('weather presets', () => {
  it('starts a new game on the breezy afternoon (the default weather)', () => {
    expect(matchingPreset(settings)?.id).toBe('breezy');
  });

  it('sets all four weather fields, and stops matching once one is changed', () => {
    const s = { windFromDeg: 0, windSpeedKt: 0, turbulence: 'light' as const, thermals: true };
    for (const p of WEATHER_PRESETS) {
      const copy = { ...s };
      applyPreset(copy, p);
      expect(matchingPreset(copy)).toBe(p);
      expect(matchingPreset({ ...copy, windSpeedKt: copy.windSpeedKt + 1 })).toBeUndefined();
    }
  });
});
