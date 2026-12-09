/** Test helper: the committed bake in public/docks, read from disk (Node only). */
import { decodeDocks, type PrivateDock } from './dockData';
import { DockLayout } from './privateDocks';
import type { Terrain } from './terrainData';

export async function bakedDocks(): Promise<PrivateDock[]> {
  const fs = (await import(/* @vite-ignore */ 'node:' + 'fs')) as { readFileSync(path: URL): Uint8Array };
  return decodeDocks(fs.readFileSync(new URL('../../public/docks/docks.bin', import.meta.url)));
}

/** The baked private docks laid out on the baked terrain's lakes. */
export async function bakedDockLayout(terrain: Terrain): Promise<DockLayout> {
  return new DockLayout(await bakedDocks(), new Map(terrain.meta.lakes.map((l) => [l.id, l.level])));
}
