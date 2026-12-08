/** Image helpers shared by the photo bakes (bake.mjs, bake-hd.mjs): RGB rasters in world meters. */
import fs from 'node:fs';
import path from 'node:path';
import jpeg from 'jpeg-js';
import { paintBed } from './bed.mjs';

/**
 * Sample the photo at every pixel center of a w x h image at `m` meters per pixel from the rect's
 * north-west corner (row 0 north); paint the lake bed (bed.mjs) of each of `lakes`: { lake, inPhoto
 * (where the photo's own lake stands) }.
 */
export function render(rect, m, w, h, sample, grid, lakes) {
  const img = new Uint8Array(w * h * 3);
  const rgb = [0, 0, 0];
  let painted = 0, missing = 0;
  for (let py = 0; py < h; py++) {
    const z = rect.minZ + (py + 0.5) * m;
    for (let px = 0; px < w; px++) {
      const x = rect.minX + (px + 0.5) * m;
      if (!sample(x, z, rgb)) {
        missing++;
        rgb[0] = 93; rgb[1] = 99; rgb[2] = 64; // the apron's color, where the service has no photo
      }
      for (const { lake, inPhoto } of lakes) if (paintBed(x, z, rgb, grid, lake, inPhoto)) painted++;
      const k = (py * w + px) * 3;
      img[k] = rgb[0]; img[k + 1] = rgb[1]; img[k + 2] = rgb[2];
    }
  }
  return { img, painted: painted / (w * h), missing };
}

export function crop(img, w, x0, y0, cw, ch) {
  const out = new Uint8Array(cw * ch * 3);
  for (let y = 0; y < ch; y++) out.set(img.subarray(((y0 + y) * w + x0) * 3, ((y0 + y) * w + x0 + cw) * 3), y * cw * 3);
  return out;
}

/** Box-filter shrink by an integer factor. */
export function shrink(img, w, h, f) {
  const ow = w / f, oh = h / f, out = new Uint8Array(ow * oh * 3);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      for (let c = 0; c < 3; c++) {
        let s = 0;
        for (let dy = 0; dy < f; dy++) for (let dx = 0; dx < f; dx++) s += img[((y * f + dy) * w + x * f + dx) * 3 + c];
        out[(y * ow + x) * 3 + c] = Math.round(s / (f * f));
      }
    }
  }
  return out;
}

/** Encode RGB as a JPEG file (folders made as needed); returns the byte count. */
export function writeJpeg(file, rgb, w, h, quality) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let k = 0, p = 0; k < rgb.length; k += 3, p += 4) {
    rgba[p] = rgb[k]; rgba[p + 1] = rgb[k + 1]; rgba[p + 2] = rgb[k + 2]; rgba[p + 3] = 255;
  }
  const { data } = jpeg.encode({ data: rgba, width: w, height: h }, quality);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return data.length;
}

export function progress(label, every = 100) {
  let last = 0;
  return (done, total) => {
    if (done === total || done - last >= every) {
      last = done;
      console.log(`  ${label}: ${done}/${total}`);
    }
  };
}
