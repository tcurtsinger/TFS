/**
 * Graphics quality (Settings): what each level draws. High is the full scenery; low keeps the game
 * smooth on older graphics cards and laptops, with the biggest savings first:
 *   - one pixel per CSS pixel on high-density screens (a quarter of the pixels on a Retina display);
 *   - no 0.5 m photo squares near the water (~130 MB of graphics memory, and their downloads);
 *   - tree crowns of 80 triangles instead of 180 near the camera, without the leaf-clump shading;
 *   - trees and buildings drawn over a shorter range.
 */
export type GraphicsQuality = 'high' | 'low';

export interface GraphicsLevel {
  /** Most device pixels per CSS pixel the picture is drawn at. */
  maxPixelRatio: number;
  /** The sharp 0.5 m photo squares near the water (photos.ts). */
  sharpPhotos: boolean;
  /** Trees (trees.ts): range (m), near crowns' detail (1: 80, 2: 180 triangles), leaf clumps. */
  trees: { radius: number; nearDetail: 1 | 2; leaves: boolean };
  /** Buildings' range (m, buildings.ts). */
  buildingRadius: number;
}

export const GRAPHICS: Readonly<Record<GraphicsQuality, GraphicsLevel>> = {
  high: { maxPixelRatio: 2, sharpPhotos: true, trees: { radius: 2_200, nearDetail: 2, leaves: true }, buildingRadius: 3_000 },
  low: { maxPixelRatio: 1, sharpPhotos: false, trees: { radius: 1_500, nearDetail: 1, leaves: false }, buildingRadius: 2_000 },
};
