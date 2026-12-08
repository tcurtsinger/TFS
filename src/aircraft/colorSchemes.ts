/**
 * The aircraft's colour schemes (Settings → Aircraft): the sail cloth, its trim (the leading-edge
 * panel, wingtips, elevator, rudder and spinner) with a pinstripe, the floats and the pilot's jacket.
 * Each is a look real float ultralights wear: white or cream Dacron with a coloured leading edge, and
 * gelcoat floats. The model repaints itself in place (UltralightModel.setScheme).
 */
export interface ColorScheme {
  /** Shown on the Settings button. */
  name: string;
  sail: number;
  trim: number;
  /** The pinstripe behind the leading-edge panel. */
  stripe: number;
  floats: number;
  jacket: number;
}

export const COLOR_SCHEMES = {
  classic: { name: 'classic', sail: 0xf3f1ea, trim: 0xc8372d, stripe: 0x23395d, floats: 0xf2c230, jacket: 0x2f4b6e },
  lake: { name: 'lake', sail: 0xf4f5f2, trim: 0x1f5fa8, stripe: 0xe0a526, floats: 0xeceeec, jacket: 0xa8322d },
  cedar: { name: 'cedar', sail: 0xeee7d4, trim: 0x2f6b3a, stripe: 0xb08a4a, floats: 0x8f979c, jacket: 0x4b5233 },
  texas: { name: 'texas', sail: 0xf4f4f0, trim: 0x1d2f5c, stripe: 0xb22234, floats: 0xb22234, jacket: 0x1f2124 },
} as const satisfies Record<string, ColorScheme>;

export type ColorSchemeId = keyof typeof COLOR_SCHEMES;

export const isColorScheme = (id: unknown): id is ColorSchemeId => typeof id === 'string' && Object.hasOwn(COLOR_SCHEMES, id);
