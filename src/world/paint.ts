/**
 * Painted ground colors for the Texas Hill Country in winter: cedar and live-oak woods, dry grass,
 * pale limestone on steep ground, the bare bed between the lake and its full level, and the lake
 * bottom (seen through the water). Colors depend only on world position and data, so every level
 * of detail paints a place the same.
 */
import { Color } from 'three';

// sRGB hex, converted to linear by Color.
const COLORS = {
  cedar: new Color(0x34421f),
  oak: new Color(0x4f5a2a),
  grass: new Color(0x8a875f),
  grassDry: new Color(0xa39878),
  limestone: new Color(0xb9ae94),
  bank: new Color(0xd0c4a6),
  bankWet: new Color(0x8f8268),
  bedShallow: new Color(0x8c7f5f),
  bedDeep: new Color(0x2c3a36),
};

const tmp = new Color();

export interface PaintInput {
  x: number;
  z: number;
  /** Ground height, meters MSL. */
  h: number;
  /** Up component of the ground normal (1 = flat). */
  ny: number;
  /** Surface of the lake over this point, when it is under water. */
  waterLevel: number | null;
  /** Bank of a lake (dry bed below full pool): that lake's level and full pool. */
  bank: { level: number; fullPool: number } | null;
}

export function paint(p: PaintInput, out: Color): Color {
  if (p.waterLevel !== null && p.h < p.waterLevel) {
    const t = smoothstep(0, 9, p.waterLevel - p.h);
    return out.copy(COLORS.bedShallow).lerp(COLORS.bedDeep, t);
  }

  // Woods vs open grass: patches at three scales, denser on slopes.
  const slope = 1 - p.ny;
  const n1 = valueNoise(p.x / 900, p.z / 900);
  const n2 = valueNoise(p.x / 210 + 17.3, p.z / 210 - 4.1);
  const n3 = valueNoise(p.x / 55 - 9.7, p.z / 55 + 31.4);
  const woods = smoothstep(0.38, 0.62, n1 * 0.55 + n2 * 0.3 + n3 * 0.15 + slope * 1.6 + 0.05);
  tmp.copy(COLORS.grass).lerp(COLORS.grassDry, valueNoise(p.x / 400 + 3.3, p.z / 400 + 8.8));
  out.copy(COLORS.cedar).lerp(COLORS.oak, valueNoise(p.x / 120 + 50, p.z / 120 - 20));
  out.lerp(tmp, 1 - woods);

  // Limestone where it is steep.
  out.lerp(COLORS.limestone, smoothstep(0.86, 0.68, p.ny) * 0.85);

  // Bare lake bed between the water and full pool, fading into the plants at its top.
  if (p.bank) {
    const above = p.h - p.bank.level;
    tmp.copy(COLORS.bankWet).lerp(COLORS.bank, smoothstep(0, 1.2, above));
    const top = p.bank.fullPool - p.bank.level;
    out.lerp(tmp, 1 - smoothstep(top - 2.5, top + 0.5, above) * 0.85);
  }
  return out;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, v: number): number {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash(i: number, j: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1. */
function valueNoise(x: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(z);
  const fx = x - i, fz = z - j;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}
