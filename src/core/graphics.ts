import type { SharpReach } from '../world/photos';

/**
 * Graphics quality (Settings): what each level draws. High is the full scenery; low keeps the game
 * smooth on older graphics cards and laptops, with the biggest savings first:
 *   - one pixel per CSS pixel on high-density screens (a quarter of the pixels on a Retina display);
 *   - the 0.5 m photo squares near the water only within 500 m (9 squares, not 24 within 1 km:
 *     ~50 MB of graphics memory instead of ~130 MB), still crisp under a take-off or a landing;
 *   - tree crowns of 80 triangles instead of 180 near the camera, without the leaf-clump shading;
 *   - trees and buildings drawn over a shorter range, and no far layer of trees out to 8 km;
 *   - the lakes reflect only the sky, not a mirror image of the shores (a second, smaller frame).
 */
export type GraphicsQuality = 'high' | 'low';

export interface GraphicsLevel {
  /** Most device pixels per CSS pixel the picture is drawn at. */
  maxPixelRatio: number;
  /** How many of the sharp 0.5 m photo squares near the water to keep, and out to what range (photos.ts). */
  sharp: SharpReach;
  /**
   * Trees (trees.ts): range (m), near crowns' detail (1: 80, 2: 180 triangles), leaf clumps, and the
   * reach of the far layer of cheap crowns beyond the range (m; 0: none).
   */
  trees: { radius: number; nearDetail: 1 | 2; leaves: boolean; far: number };
  /** Buildings' range (m, buildings.ts). */
  buildingRadius: number;
  /** The lakes mirror the shores, trees and aircraft (reflection.ts); without it, only the sky. */
  mirror: boolean;
}

export const GRAPHICS: Readonly<Record<GraphicsQuality, GraphicsLevel>> = {
  high: { maxPixelRatio: 2, sharp: { slots: 24, radius: 1_000 }, trees: { radius: 2_200, nearDetail: 2, leaves: true, far: 8_000 }, buildingRadius: 3_000, mirror: true },
  // 9 squares of 512 m: all a 500 m circle can touch, wherever the camera is.
  low: { maxPixelRatio: 1, sharp: { slots: 9, radius: 500 }, trees: { radius: 1_500, nearDetail: 1, leaves: false, far: 0 }, buildingRadius: 2_000, mirror: false },
};
