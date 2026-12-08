/**
 * Bake roads from OpenStreetMap into public/roads (npm run bake:roads).
 *
 * - Downloads every highway in the detailed area once (tools/osm.mjs, cached in tools/.cache/osm).
 * - Keeps main roads down to streets, plus service roads that aren't driveways
 *   (roadData.ts classOf).
 * - Sets lanes and widths (shapeOf), and joins ways of the same road end to end, so its lane
 *   markings run on through the joins.
 * - Paved or not: OSM's `surface` where it's set. Otherwise the bake reads the 2019 Texas state
 *   photos (TxGIO StratMap, the flight the game's photos come from), at 1 m, along the road: grey
 *   is asphalt, warm and bright is caliche or gravel, and samples under trees are left out. A road
 *   with too few clear samples, or a main road, counts as paved.
 *
 * Data © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
 * Photos: TxGIO StratMap 2019 CapArea, CC0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { geoToWorld, worldToGeo } from '../../src/core/geo.ts';
import { overpass } from '../osm.mjs';
import {
  ROADS_VERSION, RoadClass, RoadFlag, classOf, encodeRoads, isOneway, painted, pavedOf, shapeOf,
} from '../../src/world/roadData.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/roads');
const PHOTO_CACHE = path.join(ROOT, 'tools/.cache/stratmap-roads');
const STRATMAP =
  'https://imagery.geographic.texas.gov/server/rest/services/StratMap/StratMap19_NCCIR_CapArea/ImageServer/exportImage';

/** Photo tiles for reading surfaces: this many metres a side, at 1 m. */
const PHOTO_TILE = 1024;
/** Keep roads this far past the detailed area, m (their ends still paint up to its edge). */
const MARGIN = 50;
/** Surface samples: every this many metres along, leaving out this much at each end (junctions). */
const SAMPLE_STEP = 4;
const SAMPLE_END = 8;

const imagery = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/imagery/imagery.json'), 'utf8'));
const core = imagery.core;

const osm = await overpass('roads', '[out:json][timeout:180];way["highway"]({bbox});out geom;');

// 1. The ways we keep, with what they share when joined.
const ways = [];
for (const el of osm.elements) {
  if (el.type !== 'way' || !el.tags || !el.geometry || el.geometry.length < 2) continue;
  const cls = classOf(el.tags);
  if (cls === null) continue;
  const { lanes, width } = shapeOf(cls, el.tags);
  let flags = 0;
  if (isOneway(el.tags)) flags |= RoadFlag.Oneway;
  if (el.tags.bridge && el.tags.bridge !== 'no') flags |= RoadFlag.Bridge;
  if (el.tags.tunnel && el.tags.tunnel !== 'no') flags |= RoadFlag.Tunnel;
  if (el.tags['tiger:reviewed'] === 'no') flags |= RoadFlag.Unchecked;
  const paved = pavedOf(el.tags.surface);
  if (paved === false) flags |= RoadFlag.Unpaved;
  const pts = el.geometry.map(({ lat, lon }) => geoToWorld(lat, lon));
  // oneway=-1 runs against the way's direction.
  if (el.tags.oneway === '-1') {
    pts.reverse();
    el.nodes.reverse();
  }
  const key = [cls, lanes, width.toFixed(1), flags, paved, el.tags.name ?? '', el.tags.ref ?? ''].join('|');
  // Bridges keep their road's name for crash messages ("The floats hit the RM 620 bridge").
  const name = flags & RoadFlag.Bridge ? (el.tags.ref ?? el.tags.name ?? '').split(';')[0].trim() : '';
  ways.push({ cls, lanes, width, flags, paved, key, nodes: el.nodes, pts, name });
}

// 2. Join ways of one road end to end where exactly one continues it.
const ends = new Map();
const addEnd = (node, w) => (ends.get(node) ?? ends.set(node, []).get(node)).push(w);
for (const w of ways) {
  addEnd(w.nodes[0], w);
  addEnd(w.nodes.at(-1), w);
}
const used = new Set();
const chains = [];
for (const w of ways) {
  if (used.has(w)) continue;
  used.add(w);
  let nodes = [...w.nodes], pts = [...w.pts];
  const oneway = w.flags & RoadFlag.Oneway;
  // Forward from the last node, then backward from the first.
  for (const forward of [true, false]) {
    for (;;) {
      const at = forward ? nodes.at(-1) : nodes[0];
      const next = (ends.get(at) ?? []).filter((o) => !used.has(o) && o.key === w.key);
      if (next.length !== 1) break;
      const o = next[0];
      let on = [...o.nodes], op = [...o.pts];
      const startsHere = on[0] === at;
      if (forward ? !startsHere : startsHere) {
        if (oneway) break;
        on.reverse();
        op.reverse();
      }
      used.add(o);
      if (forward) {
        nodes = nodes.concat(on.slice(1));
        pts = pts.concat(op.slice(1));
      } else {
        nodes = on.slice(0, -1).concat(nodes);
        pts = op.slice(0, -1).concat(pts);
      }
      if (nodes[0] === nodes.at(-1)) break; // a loop
    }
  }
  chains.push({ ...w, pts });
}

// 3. Clip to the detailed area (plus a margin): keep the runs of segments that touch it.
const box = { minX: core.minX - MARGIN, minZ: core.minZ - MARGIN, maxX: core.maxX + MARGIN, maxZ: core.maxZ + MARGIN };
const touches = (a, b) =>
  Math.max(a.x, b.x) >= box.minX && Math.min(a.x, b.x) <= box.maxX && Math.max(a.z, b.z) >= box.minZ && Math.min(a.z, b.z) <= box.maxZ;
const roads = [];
for (const c of chains) {
  let run = [];
  const flush = () => {
    if (run.length >= 2) roads.push({ ...c, pts: run });
    run = [];
  };
  for (let k = 0; k + 1 < c.pts.length; k++) {
    if (touches(c.pts[k], c.pts[k + 1])) {
      if (!run.length) run.push(c.pts[k]);
      run.push(c.pts[k + 1]);
    } else flush();
  }
  flush();
}

// 4. Paved or not, from the photos, where OSM doesn't say (streets, service roads, tertiaries).
const READ = new Set([RoadClass.Street, RoadClass.Service, RoadClass.Tertiary]);
const tileKey = (x, z) => `${Math.floor((x - core.minX) / PHOTO_TILE)}_${Math.floor((z - core.minZ) / PHOTO_TILE)}`;
const samples = new Map(); // tile -> [{ road, x, z }]
for (const r of roads) {
  r.seen = 0;
  r.asphalt = 0;
  r.hidden = 0;
  if (r.paved !== null || !READ.has(r.cls)) continue;
  const half = r.width / 2;
  let along = 0;
  const length = r.pts.reduce((s, p, k) => (k ? s + Math.hypot(p.x - r.pts[k - 1].x, p.z - r.pts[k - 1].z) : 0), 0);
  for (let k = 0; k + 1 < r.pts.length; k++) {
    const a = r.pts[k], b = r.pts[k + 1], L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 1e-6) continue;
    const tx = (b.x - a.x) / L, tz = (b.z - a.z) / L;
    for (let d = (SAMPLE_STEP - (along % SAMPLE_STEP)) % SAMPLE_STEP; d < L; d += SAMPLE_STEP) {
      const s = along + d;
      if (s < SAMPLE_END || s > length - SAMPLE_END) continue;
      for (const across of [-0.3, 0, 0.3]) {
        const x = a.x + tx * d - tz * across * half, z = a.z + tz * d + tx * across * half;
        if (x < core.minX || z < core.minZ || x >= core.maxX || z >= core.maxZ) continue;
        const key = tileKey(x, z);
        (samples.get(key) ?? samples.set(key, []).get(key)).push({ road: r, x, z });
      }
    }
    along += L;
  }
}
let fetched = 0;
for (const [key, list] of samples) {
  const [i, j] = key.split('_').map(Number);
  const photo = await photoTile(core.minX + i * PHOTO_TILE, core.minZ + j * PHOTO_TILE);
  if (photo.fetched) fetched++;
  for (const s of list) {
    const c = photo.at(s.x, s.z);
    const kind = c ? surfaceOf(c[0], c[1], c[2]) : 'hidden';
    if (kind === 'hidden') s.road.hidden++;
    else {
      s.road.seen++;
      if (kind === 'asphalt') s.road.asphalt++;
    }
  }
}
let read = 0, unpaved = 0, fallback = 0;
for (const r of roads) {
  if (r.paved !== null || !READ.has(r.cls)) continue;
  const total = r.seen + r.hidden;
  // Mostly under trees: the class's default, paved.
  if (r.seen < 6 || r.seen < 0.25 * total) {
    fallback++;
    continue;
  }
  read++;
  if (r.asphalt < 0.5 * r.seen) {
    r.flags |= RoadFlag.Unpaved;
    unpaved++;
  }
}

// 5. Write.
const out = roads.map((r) => ({
  cls: r.cls, flags: r.flags, lanes: r.lanes, width: r.width, name: r.name,
  points: Float32Array.from(r.pts.flatMap((p) => [p.x, p.z])),
}));
const bytes = encodeRoads(out, core.minX, core.minZ);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'roads.bin'), bytes);
fs.writeFileSync(
  path.join(OUT, 'roads.json'),
  JSON.stringify({
    version: ROADS_VERSION,
    credit: 'Roads © OpenStreetMap contributors (ODbL)',
    osmDate: osm.osm3s?.timestamp_osm_base ?? null,
    file: 'roads.bin',
    roads: out.length,
  }),
);

const names = Object.fromEntries(Object.entries(RoadClass).map(([k, v]) => [v, k]));
const km = (rs) => (rs.reduce((s, r) => s + r.pts.reduce((t, p, k) => (k ? t + Math.hypot(p.x - r.pts[k - 1].x, p.z - r.pts[k - 1].z) : 0), 0), 0) / 1000).toFixed(0);
console.log(`${ways.length} ways joined into ${chains.length} roads, ${roads.length} after clipping; ${km(roads)} km, ${(bytes.length / 1024).toFixed(0)} KB`);
for (const [v, name] of Object.entries(names)) {
  const rs = roads.filter((r) => r.cls === Number(v));
  console.log(`  ${name.padEnd(10)} ${String(rs.length).padStart(5)} roads, ${km(rs).padStart(4)} km, ${km(rs.filter((r) => painted(r)))} km painted`);
}
console.log(`Surfaces read from the photos: ${read} roads (${unpaved} unpaved), ${fallback} mostly hidden by trees (paved); ${fetched} photo tiles downloaded`);
const skipped = roads.filter((r) => !painted(r));
console.log(`Not painted: ${skipped.length} roads, ${km(skipped)} km (bridges, tunnels, unpaved streets nobody has checked)`);

/** What a 1 m photo pixel shows: 'asphalt' (grey), 'other' (caliche, gravel, grass), or 'hidden' (trees, shade). */
function surfaceOf(r, g, b) {
  const lum = 0.3 * r + 0.59 * g + 0.11 * b, max = Math.max(r, g, b);
  if (lum < 75) return 'hidden'; // shade and dark canopy
  if (g > r + 4 && g > b + 4) return 'hidden'; // green canopy or lawn over the road
  // Asphalt and concrete are neutral or a little blue; caliche, gravel and winter grass are warm.
  return (r - b) / max < 0.1 ? 'asphalt' : 'other';
}

/**
 * The state photo for a PHOTO_TILE square with north-west corner (x0, z0), at 1 m: cached in
 * tools/.cache/stratmap-roads. The service keeps pixels square in degrees, so the export is
 * PHOTO_TILE px wide and as tall as the square's latitude span needs.
 */
async function photoTile(x0, z0) {
  const sw = worldToGeo(x0, z0 + PHOTO_TILE), ne = worldToGeo(x0 + PHOTO_TILE, z0);
  const W = PHOTO_TILE, deg = (ne.lon - sw.lon) / W, H = Math.round((ne.lat - sw.lat) / deg);
  const north = sw.lat + H * deg;
  const file = path.join(PHOTO_CACHE, `${Math.round(x0)}_${Math.round(z0)}.jpg`);
  let fetchedNow = false;
  if (!fs.existsSync(file)) {
    const params = new URLSearchParams({
      bbox: [sw.lon, sw.lat, sw.lon + W * deg, north].join(','), bboxSR: '4326', imageSR: '4326', size: `${W},${H}`,
      format: 'jpg', compressionQuality: '85', bandIds: '0,1,2', interpolation: 'RSP_BilinearInterpolation', f: 'image',
    });
    for (let attempt = 0, wait = 5; ; attempt++, wait *= 2) {
      const res = await fetch(`${STRATMAP}?${params}`, { headers: { 'User-Agent': 'tfs-bake-roads/1.0' } }).catch((e) => e);
      if (res.ok && res.headers.get('content-type')?.includes('image')) {
        fs.mkdirSync(PHOTO_CACHE, { recursive: true });
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        fetchedNow = true;
        break;
      }
      if (attempt >= 5) throw new Error(`StratMap: ${res.status ?? res}`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
  const img = jpeg.decode(fs.readFileSync(file), { useTArray: true });
  return {
    fetched: fetchedNow,
    at(x, z) {
      const g = worldToGeo(x, z);
      const i = Math.floor((g.lon - sw.lon) / deg), j = Math.floor((north - g.lat) / deg);
      if (i < 0 || j < 0 || i >= img.width || j >= img.height) return null;
      const k = (j * img.width + i) * 4;
      return [img.data[k], img.data[k + 1], img.data[k + 2]];
    },
  };
}
