/**
 * Map label placement: each name goes in the first of eight spots around its marker (right, left,
 * the four corners, above, below) that overlaps no marker or earlier name and stays on the map;
 * if none is free, the spot that overlaps least. Names placed first win, so place the important
 * ones first.
 */

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelSpot {
  /** Where to draw the text, with textBaseline 'middle' and this textAlign. */
  x: number;
  y: number;
  align: 'left' | 'right' | 'center';
  /** The space it takes, padded, to add to the taken list. */
  box: Box;
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

/**
 * Place a name `w` × `h` (px) beside a marker at (x, y), `gap` px from it, on a `width` × `height`
 * map, avoiding the boxes in `taken`. `pad` px is kept clear round the text.
 */
export function placeLabel(
  x: number, y: number, w: number, h: number,
  taken: readonly Box[], width: number, height: number, gap: number, pad = 0,
): LabelSpot {
  const spots: [number, number, LabelSpot['align']][] = [
    [x + gap, y, 'left'],
    [x - gap, y, 'right'],
    [x + gap * 0.6, y - h, 'left'],
    [x + gap * 0.6, y + h, 'left'],
    [x - gap * 0.6, y - h, 'right'],
    [x - gap * 0.6, y + h, 'right'],
    [x, y - h * 1.3, 'center'],
    [x, y + h * 1.3, 'center'],
  ];
  const map: Box = { x0: 0, y0: 0, x1: width, y1: height };
  let best: LabelSpot | undefined;
  let bestCost = Infinity;
  for (const [tx, ty, align] of spots) {
    const left = align === 'left' ? tx : align === 'right' ? tx - w : tx - w / 2;
    const box = { x0: left - pad, y0: ty - h / 2 - pad, x1: left + w + pad, y1: ty + h / 2 + pad };
    // Off the map counts double: a clipped name can't be read at all.
    let cost = 2 * ((box.x1 - box.x0) * (box.y1 - box.y0) - overlap(box, map));
    for (const t of taken) cost += overlap(box, t);
    if (cost < bestCost) {
      best = { x: tx, y: ty, align, box };
      bestCost = cost;
      if (cost === 0) break;
    }
  }
  return best!;
}
