/**
 * The lake's private boat docks, found on the 2019 Texas state photos by tools/bake-docks, and their
 * binary format.
 *
 * docks.bin: "TFSD", u16 version, u16 0, u32 docks; then each dock (16 bytes):
 *   f32 x, f32 z (world metres, its centre), u16 heading (out from the shore, 2π / 65536 steps),
 *   u8 length (out from the shore), u8 width (0.25 m steps), u8 flags (bit 0: covered; bits 1-2:
 *   lake id), u8 r, g, b (its roof or deck colour in the photo, sRGB).
 *
 * No three.js in here: the bake runs this file in Node.
 */

export const DOCKS_VERSION = 1;
const SIZE_STEP = 0.25;
const BYTES = 16;

export interface PrivateDock {
  /** Centre, world metres. */
  x: number;
  z: number;
  /** Direction out from the shore, radians from +x toward +z. */
  heading: number;
  /** Out from the shore, and across, m. */
  length: number;
  width: number;
  /** A boathouse with a roof, or an open deck. */
  covered: boolean;
  /** Lake id (terrain.json `lakes`). */
  lake: number;
  /** Roof (or deck) colour in the photo, sRGB 0..255. */
  color: readonly [number, number, number];
}

export function encodeDocks(docks: readonly PrivateDock[]): Uint8Array {
  const out = new Uint8Array(12 + docks.length * BYTES);
  const view = new DataView(out.buffer);
  out.set([0x54, 0x46, 0x53, 0x44]); // "TFSD"
  view.setUint16(4, DOCKS_VERSION, true);
  view.setUint32(8, docks.length, true);
  docks.forEach((d, n) => {
    const at = 12 + n * BYTES;
    view.setFloat32(at, d.x, true);
    view.setFloat32(at + 4, d.z, true);
    const turn = ((d.heading / (2 * Math.PI)) % 1 + 1) % 1;
    view.setUint16(at + 8, Math.round(turn * 65536) & 0xffff, true);
    out[at + 10] = Math.min(255, Math.round(d.length / SIZE_STEP));
    out[at + 11] = Math.min(255, Math.round(d.width / SIZE_STEP));
    out[at + 12] = (d.covered ? 1 : 0) | ((d.lake & 3) << 1);
    out.set(d.color.map((c) => Math.max(0, Math.min(255, Math.round(c)))), at + 13);
  });
  return out;
}

export function decodeDocks(bytes: Uint8Array): PrivateDock[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'TFSD') throw new Error('docks: not a docks.bin');
  const version = view.getUint16(4, true);
  if (version !== DOCKS_VERSION) throw new Error(`docks: version ${version}, expected ${DOCKS_VERSION}`);
  const count = view.getUint32(8, true);
  const docks: PrivateDock[] = [];
  for (let n = 0; n < count; n++) {
    const at = 12 + n * BYTES;
    docks.push({
      x: view.getFloat32(at, true),
      z: view.getFloat32(at + 4, true),
      heading: (view.getUint16(at + 8, true) / 65536) * 2 * Math.PI,
      length: bytes[at + 10] * SIZE_STEP,
      width: bytes[at + 11] * SIZE_STEP,
      covered: (bytes[at + 12] & 1) === 1,
      lake: (bytes[at + 12] >> 1) & 3,
      color: [bytes[at + 13], bytes[at + 14], bytes[at + 15]],
    });
  }
  return docks;
}
