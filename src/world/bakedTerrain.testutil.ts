/** Test helper: the committed bake in public/terrain, read from disk (Node only). */
import { Terrain, decodeGrid, gunzip, type TerrainMeta } from './terrainData';

export async function bakedTerrain(): Promise<Terrain> {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL, enc?: string): Uint8Array | string };
  const dir = new URL('../../public/terrain/', import.meta.url);
  const meta = JSON.parse(fs.readFileSync(new URL('terrain.json', dir), 'utf8') as string) as TerrainMeta;
  const read = (name: string) => gunzip((fs.readFileSync(new URL(name, dir)) as Uint8Array).slice().buffer);
  const { core, ring } = meta.grids;
  const [ch, cw, rh, rw] = await Promise.all([core.height, core.water, ring.height, ring.water].map(read));
  return new Terrain(meta, decodeGrid(meta, core, ch, cw), decodeGrid(meta, ring, rh, rw));
}
