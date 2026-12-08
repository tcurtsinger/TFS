/**
 * Graphics quality (Settings): what each level draws. High is the full scenery; low keeps the game
 * smooth on older graphics cards and laptops, with the biggest savings first:
 *   - one pixel per CSS pixel on high-density screens (a quarter of the pixels on a Retina display);
 *   - no 0.5 m photo squares near the water (~130 MB of graphics memory, and their downloads);
 *   - tree crowns of 80 triangles instead of 180 near the camera, without the leaf-clump shading;
 *   - trees and buildings drawn over a shorter range, and no far layer of trees out to 8 km.
 */
export type GraphicsQuality = 'high' | 'low';

export interface GraphicsLevel {
  /** Most device pixels per CSS pixel the picture is drawn at. */
  maxPixelRatio: number;
  /** The sharp 0.5 m photo squares near the water (photos.ts). */
  sharpPhotos: boolean;
  /**
   * Trees (trees.ts): range (m), near crowns' detail (1: 80, 2: 180 triangles), leaf clumps, and the
   * reach of the far layer of cheap crowns beyond the range (m; 0: none).
   */
  trees: { radius: number; nearDetail: 1 | 2; leaves: boolean; far: number };
  /** Buildings' range (m, buildings.ts). */
  buildingRadius: number;
}

export const GRAPHICS: Readonly<Record<GraphicsQuality, GraphicsLevel>> = {
  high: { maxPixelRatio: 2, sharpPhotos: true, trees: { radius: 2_200, nearDetail: 2, leaves: true, far: 8_000 }, buildingRadius: 3_000 },
  low: { maxPixelRatio: 1, sharpPhotos: false, trees: { radius: 1_500, nearDetail: 1, leaves: false, far: 0 }, buildingRadius: 2_000 },
};
