/**
 * OpenStreetMap downloads for the bakes (buildings, roads): one Overpass query over the detailed
 * area, cached in tools/.cache/osm (delete the file to download again: OSM changes, our area
 * doesn't). The public servers turn queries away when they're busy, so this backs off and tries the
 * mirrors in turn.
 *
 * Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { worldToGeo } from '../src/core/geo.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

/** The detailed area's box as Overpass wants it: south, west, north, east. */
export function detailBbox() {
  const imagery = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/imagery/imagery.json'), 'utf8'));
  const { minX, minZ, maxX, maxZ } = imagery.core;
  const sw = worldToGeo(minX, maxZ), ne = worldToGeo(maxX, minZ);
  return `${sw.lat.toFixed(5)},${sw.lon.toFixed(5)},${ne.lat.toFixed(5)},${ne.lon.toFixed(5)}`;
}

/**
 * The answer to an Overpass query (`{bbox}` in it is replaced by the detailed area's box), from
 * tools/.cache/osm/`name`.json if it's there, else downloaded and cached.
 */
export async function overpass(name, query) {
  const cache = path.join(ROOT, 'tools/.cache/osm', `${name}.json`);
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const data = query.replaceAll('{bbox}', detailBbox());
  for (let attempt = 0, wait = 10; ; attempt++, wait = Math.min(wait * 2, 120)) {
    const server = SERVERS[attempt % SERVERS.length];
    console.log(`Downloading ${name} from ${new URL(server).host}…`);
    let status = 'no answer';
    try {
      const res = await fetch(server, {
        method: 'POST',
        body: new URLSearchParams({ data }),
        headers: { 'User-Agent': `tfs-bake-${name}/1.0` },
      });
      status = `HTTP ${res.status}`;
      if (res.ok) {
        const text = await res.text();
        // A busy server can answer 200 with an error page, or a timeout remark in the JSON.
        const json = JSON.parse(text);
        if (!json.remark?.includes('runtime error')) {
          fs.mkdirSync(path.dirname(cache), { recursive: true });
          fs.writeFileSync(cache, text);
          return json;
        }
        status = json.remark;
      }
    } catch (err) {
      status = String(err);
    }
    if (attempt >= 8) throw new Error(`Overpass: ${status}`);
    console.log(`${status}; trying again in ${wait} s`);
    await new Promise((r) => setTimeout(r, wait * 1000));
  }
}
