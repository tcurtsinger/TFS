import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterAll, describe, expect, it } from 'vitest';
import { pack, unpack } from './pack.mjs';

describe('photo pack (tar)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tfs-pack-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const src = path.join(tmp, 'src');
  const files = {
    'imagery.json': '{"version":2}\n',
    'sharp/3_14.jpg': Buffer.alloc(1300, 7),
    'core/0_0.jpg': Buffer.alloc(512, 1),
    'core/overview.jpg': Buffer.alloc(0),
  };
  for (const [name, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(src, name)), { recursive: true });
    fs.writeFileSync(path.join(src, name), data);
  }

  it('round-trips every file, the same bytes each time', () => {
    const tar = pack(src);
    expect(tar.length % 512).toBe(0);
    expect(pack(src).equals(tar)).toBe(true);
    const out = path.join(tmp, 'out');
    expect(unpack(tar, out)).toBe(4);
    for (const [name, data] of Object.entries(files)) expect(fs.readFileSync(path.join(out, name)).equals(Buffer.from(data))).toBe(true);
  });

  it('is a tar the system tar reads', () => {
    const file = path.join(tmp, 'p.tar');
    fs.writeFileSync(file, pack(src));
    const listed = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).trim().split('\n').sort();
    expect(listed).toEqual(Object.keys(files).sort());
  });

  it('refuses names that would leave the folder', () => {
    const tar = pack(src);
    tar.write('../evil.jpg\0', 0, 'utf8');
    // Fix the checksum so only the name is wrong.
    tar.write('        ', 148);
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += tar[i];
    tar.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    expect(() => unpack(tar, path.join(tmp, 'evil'))).toThrow(/unsafe/);
  });
});
