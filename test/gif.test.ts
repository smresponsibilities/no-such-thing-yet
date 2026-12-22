import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const run = spawnSync(process.execPath, ['tools/record-cover-gif.mjs'], { encoding: 'utf8' });
assert.equal(run.status, 0, 'cover gif recorder failed: ' + run.stdout + run.stderr);
const gif = fs.readFileSync('docs/cover.gif');

// Header: GIF89a + logical screen descriptor.
assert.equal(gif.subarray(0, 6).toString('ascii'), 'GIF89a');
const width = gif.readUInt16LE(6), height = gif.readUInt16LE(8);
assert.equal(width, 630, 'gif width 630');
assert.equal(height, 500, 'gif height 500');
assert.ok(gif.length < 3_000_000, `gif under 3 MB (got ${gif.length})`);

// Walk blocks: count frames and hash their compressed image data.
const hashes: number[] = [];
let i = 13 + 768; // header + GCT
let pendingGce = false;
const fnv = (bytes: Uint8Array, h = 2166136261) => { for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0; return h };
while (i < gif.length) {
  const b = gif[i];
  if (b === 0x3b) break;
  if (b === 0x21) {
    const label = gif[i + 1];
    i += 2;
    if (label === 0xf9) pendingGce = true;
    while (gif[i] !== 0) i += 1 + gif[i];
    i++;
  } else if (b === 0x2c) {
    assert.ok(pendingGce, 'frame has a graphic control extension');
    pendingGce = false;
    const fw = gif.readUInt16LE(i + 5), fh = gif.readUInt16LE(i + 7);
    assert.equal(fw, 630); assert.equal(fh, 500);
    i += 10;
    const minCodeSize = gif[i++];
    assert.equal(minCodeSize, 8);
    let h = 2166136261;
    while (gif[i] !== 0) { const len = gif[i]; h = fnv(gif.subarray(i + 1, i + 1 + len), h); i += 1 + len; }
    i++;
    hashes.push(h);
  } else {
    throw new Error(`unexpected gif block 0x${b.toString(16)} at ${i}`);
  }
}
assert.ok(hashes.length >= 60, `at least 60 frames (got ${hashes.length})`);
const first = hashes[0], mid = hashes[Math.floor(hashes.length / 2)], last = hashes[hashes.length - 1];
assert.notEqual(first, mid, 'first and middle frames differ');
assert.notEqual(mid, last, 'middle and last frames differ');
assert.notEqual(first, last, 'first and last frames differ');
console.log(`ok gif: docs/cover.gif 630x500, ${hashes.length} frames, ${gif.length} bytes, distinct first/mid/last frames`);
