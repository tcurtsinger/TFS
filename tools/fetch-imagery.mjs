#!/usr/bin/env node
/**
 * Download the sharp aerial photos into public/imagery-hd/ (npm run fetch:imagery). They are ~120 MB,
 * too big for the repository, so tools/bake-imagery/bake-naip.mjs packs them as a GitHub release
 * asset and records it in tools/imagery-hd.json, which this reads: where the pack is, its size and
 * its SHA-256. Without them the game shows the committed 4 m photos (public/imagery).
 *
 *   npm run fetch:imagery    # does nothing if the photos there are already this pack
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpack } from './bake-imagery/pack.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public/imagery-hd');
const STAMP = path.join(OUT, '.pack');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/imagery-hd.json'), 'utf8'));

if (fs.existsSync(STAMP) && fs.readFileSync(STAMP, 'utf8').trim() === manifest.sha256) {
  console.log(`public/imagery-hd is up to date (${manifest.tag}).`);
} else {
  console.log(`Downloading ${(manifest.bytes / 1e6).toFixed(0)} MB of aerial photos (${manifest.tag})…`);
  let tar;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(manifest.url, { headers: { 'User-Agent': 'tfs-fetch-imagery' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      tar = Buffer.from(await res.arrayBuffer());
      if (tar.length !== manifest.bytes) throw new Error(`got ${tar.length} bytes, expected ${manifest.bytes}`);
      const sha = crypto.createHash('sha256').update(tar).digest('hex');
      if (sha !== manifest.sha256) throw new Error(`SHA-256 ${sha} is not ${manifest.sha256}`);
      break;
    } catch (err) {
      if (attempt >= 3) {
        console.error(`fetch:imagery: ${manifest.url}: ${err.message}`);
        process.exit(1);
      }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  // Unpack beside the old photos, then swap, so a failure never leaves half a set.
  const next = `${OUT}.next`;
  fs.rmSync(next, { recursive: true, force: true });
  const files = unpack(tar, next);
  fs.writeFileSync(path.join(next, '.pack'), manifest.sha256);
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.renameSync(next, OUT);
  console.log(`public/imagery-hd: ${files} files.`);
}
