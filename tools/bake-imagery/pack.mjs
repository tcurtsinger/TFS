/**
 * The sharp photos travel as one plain tar file (ustar: no compression, since JPEGs don't shrink),
 * written and read here so the bake and the download work the same on any machine. Packing is
 * deterministic: files in name order, no dates or owners, so the same photos give the same bytes.
 */
import fs from 'node:fs';
import path from 'node:path';

const BLOCK = 512;

/** Every file under `dir` (relative paths with '/'), in name order. */
function listFiles(dir, prefix = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, prefix), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, rel));
    else if (e.isFile() && !e.name.startsWith('.')) out.push(rel);
  }
  return out;
}

/** The files under `dir` as a tar. */
export function pack(dir) {
  const parts = [];
  for (const name of listFiles(dir)) {
    if (Buffer.byteLength(name) > 100) throw new Error(`pack: name too long: ${name}`);
    const data = fs.readFileSync(path.join(dir, name));
    const h = Buffer.alloc(BLOCK);
    h.write(name, 0, 'utf8');
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148); // checksum counts as spaces while summing
    h.write('0', 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    parts.push(h, data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(2 * BLOCK));
  return Buffer.concat(parts);
}

/** Write a tar's files under `dir`; returns how many. Refuses names that would leave `dir`. */
export function unpack(buf, dir) {
  let at = 0, files = 0;
  while (at + BLOCK <= buf.length) {
    const h = buf.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) break;
    const str = (a, b) => h.toString('utf8', a, b).replace(/\0.*$/s, '');
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
    if (sum !== parseInt(str(148, 156).trim(), 8)) throw new Error(`unpack: bad header at byte ${at}`);
    const name = [str(345, 500), str(0, 100)].filter(Boolean).join('/');
    const size = parseInt(str(124, 136).trim(), 8);
    const type = str(156, 157);
    at += BLOCK;
    if (type === '0' || type === '') {
      if (name.startsWith('/') || name.split('/').includes('..')) throw new Error(`unpack: unsafe name ${name}`);
      const file = path.join(dir, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, buf.subarray(at, at + size));
      files++;
    }
    at += Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}
