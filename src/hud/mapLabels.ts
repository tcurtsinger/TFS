/**
 * Map label placement: each name goes in the first of eight spots around its marker (right, left,
 * the four corners, above, below) that overlaps nothing taken (markers, earlier names, the
 * aircraft); if none is free, the spot that overlaps least. A spot running off the map is slid
 * back onto it, so names are never clipped. Names placed first win, so place the important ones
 * first.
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
  for (const spot of spots) {
    let [tx, ty] = spot;
    const align = spot[2];
    const left = align === 'left' ? tx : align === 'right' ? tx - w : tx - w / 2;
    const box = { x0: left - pad, y0: ty - h / 2 - pad, x1: left + w + pad, y1: ty + h / 2 + pad };
    // Slide it onto the map (left/top edge first if it's bigger than the map).
    const dx = box.x0 < 0 ? -box.x0 : box.x1 > width ? Math.max(width - box.x1, -box.x0) : 0;
    const dy = box.y0 < 0 ? -box.y0 : box.y1 > height ? Math.max(height - box.y1, -box.y0) : 0;
    tx += dx;
    ty += dy;
    box.x0 += dx;
    box.x1 += dx;
    box.y0 += dy;
    box.y1 += dy;
    // Whatever still hangs off (a name wider than the map) counts double.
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
