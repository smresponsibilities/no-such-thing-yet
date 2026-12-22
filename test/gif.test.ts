import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { GifReader } from 'omggif';

const run = spawnSync(process.execPath, ['tools/record-cover-gif.mjs'], { encoding: 'utf8' });
assert.equal(run.status, 0, 'cover gif recorder failed: ' + run.stdout + run.stderr);
const gif = fs.readFileSync('docs/cover.gif');

// Header: GIF89a + logical screen descriptor.
assert.equal(gif.subarray(0, 6).toString('ascii'), 'GIF89a');
assert.equal(gif.readUInt16LE(6), 630, 'gif width 630');
assert.equal(gif.readUInt16LE(8), 500, 'gif height 500');
assert.ok(gif.length < 3_000_000, `gif under 3 MB (got ${gif.length})`);

// Independent decode check: every frame must fully decode (no truncated LZW stream).
const reader = new GifReader(gif);
assert.equal(reader.width, 630);
assert.equal(reader.height, 500);
assert.ok(reader.numFrames() >= 60, `at least 60 frames (got ${reader.numFrames()})`);

const W = 630, H = 500;
const SKY = [204, 204, 255]; // quantized #bfe3ff
const px = Buffer.alloc(W * H * 4);
const fnv = (bytes: Uint8Array, h = 2166136261) => { for (const b of bytes) h = Math.imul(h ^ b, 16777619) >>> 0; return h };
const hashes: number[] = [];
const nonSkyByFrame: number[] = [];
for (let f = 0; f < reader.numFrames(); f++) {
  reader.decodeAndBlitFrameRGBA(f, px);
  let nonSky = 0;
  for (let i = 0; i < px.length; i += 4) {
    const isSky = px[i] === SKY[0] && px[i + 1] === SKY[1] && px[i + 2] === SKY[2];
    if (!isSky) nonSky++;
  }
  nonSkyByFrame.push(nonSky);
  hashes.push(fnv(px));
  // No frame may be mostly black (guards against corrupt palette/LZW output).
  let black = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] === 0 && px[i + 1] === 0 && px[i + 2] === 0) black++;
  assert.ok(black / (W * H) < 0.05, `frame ${f} has no large black area (${(black / (W * H) * 100).toFixed(1)}%)`);
}
// Action inside the first second: frame 0 already shows sky + water + floor + objects.
assert.ok(nonSkyByFrame[0] > 60_000, `frame 0 has visible world/objects (nonSky=${nonSkyByFrame[0]})`);
assert.ok(nonSkyByFrame[0] < 310_000, `frame 0 is not a single flat fill (nonSky=${nonSkyByFrame[0]})`);

const first = hashes[0], mid = hashes[Math.floor(hashes.length / 2)], last = hashes[hashes.length - 1];
assert.notEqual(first, mid, 'first and middle frames differ');
assert.notEqual(mid, last, 'middle and last frames differ');
assert.notEqual(first, last, 'first and last frames differ');
console.log(`ok gif: docs/cover.gif 630x500, ${hashes.length} frames, ${gif.length} bytes, decoded cleanly, distinct first/mid/last frames, action in frame 0`);
