#!/usr/bin/env node
// Deterministic 300-tick showcase tape -> 630x500 GIF (< 3 MB) for itch.io / README.
// No browser needed: renders the JS World directly into a fixed palette.
import fs from 'node:fs';
import path from 'node:path';
import { World, OBJECTS } from '../dist/core.js';

const W = 630, H = 500;
const WORLD_W = 800, WORLD_H = 450;
const SCALE = W / WORLD_W;                 // 0.7875 -> 630 x 354
const OFF_Y = Math.round((H - WORLD_H * SCALE) / 2);
const FRAMES = 60, TICKS = 300;

// 6x6x6 web-safe cube (216) + 40 grays = 256 colors.
function buildPalette() {
  const pal = new Uint8Array(768);
  for (let i = 0; i < 216; i++) {
    const r = Math.floor(i / 36), g = Math.floor((i % 36) / 6), b = i % 6;
    pal[i * 3] = r * 51; pal[i * 3 + 1] = g * 51; pal[i * 3 + 2] = b * 51;
  }
  for (let i = 216; i < 256; i++) { const v = (i - 216) * 6; pal[i * 3] = v; pal[i * 3 + 1] = v; pal[i * 3 + 2] = v; }
  return pal;
}
const PALETTE = buildPalette();
function q(r, g, b) {
  const ri = Math.max(0, Math.min(5, Math.round(r / 51)));
  const gi = Math.max(0, Math.min(5, Math.round(g / 51)));
  const bi = Math.max(0, Math.min(5, Math.round(b / 51)));
  return ri * 36 + gi * 6 + bi;
}
const SKY = q(191, 227, 255), GROUND = q(102, 178, 255), FLOOR = q(204, 178, 102);
const COLORS = {
  wood: q(165, 117, 72), crate: q(180, 130, 80), stone: q(130, 130, 130), 'rubber ball': q(230, 60, 60),
  anvil: q(70, 70, 80), 'iron ball': q(85, 85, 95), balloon: q(240, 70, 90), rope: q(170, 130, 80),
  ladder: q(160, 115, 70), 'bridge plank': q(150, 105, 65), magnet: q(200, 50, 60), fire: q(255, 160, 40),
  water: q(60, 130, 255), ice: q(160, 225, 255), rain: q(70, 140, 240), chai: q(210, 150, 90),
  tree: q(60, 160, 80), fan: q(90, 100, 110), cat: q(240, 160, 70), duck: q(250, 220, 80),
};

function makeFrame() { return new Uint8Array(W * H); }
function fillRect(buf, x0, y0, x1, y1, c) {
  x0 = Math.max(0, Math.round(x0)); x1 = Math.min(W, Math.round(x1));
  y0 = Math.max(0, Math.round(y0)); y1 = Math.min(H, Math.round(y1));
  for (let y = y0; y < y1; y++) buf.fill(c, y * W + x0, y * W + x1);
}
function fillCircle(buf, cx, cy, r, c) {
  cx = Math.round(cx); cy = Math.round(cy); r = Math.round(r);
  for (let dy = -r; dy <= r; dy++) {
    const yy = cy + dy; if (yy < 0 || yy >= H) continue;
    const half = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    const x0 = Math.max(0, cx - half), x1 = Math.min(W, cx + half + 1);
    if (x1 > x0) buf.fill(c, yy * W + x0, yy * W + x1);
  }
}
const OUTLINE = q(30, 30, 40);
function fillDisc(buf, cx, cy, r, c) {
  fillCircle(buf, cx, cy, r, OUTLINE);
  if (r > 2) fillCircle(buf, cx, cy, r - 1.5, c);
}
function renderWorld(world, buf) {
  buf.fill(SKY);
  fillRect(buf, 0, OFF_Y + world.waterY * SCALE, W, H, GROUND);
  fillRect(buf, 0, H - 26, W, H, FLOOR);
  for (const o of world.objs) {
    const x = o.x * SCALE, y = OFF_Y + o.y * SCALE, r = Math.max(4, o.r * SCALE);
    let c = COLORS[o.word];
    if (c === undefined) c = o.unknown ? q(200, 160, 250) : q(240, 240, 240);
    if (o.burning > 0) c = q(255, 160, 40);
    fillDisc(buf, x, y, r, c);
  }
}

// --- GIF LZW encoder ---
function lzwEncode(indices, minCodeSize = 8) {
  const clearCode = 1 << minCodeSize, eoi = clearCode + 1;
  let codeSize = minCodeSize + 1, nextCode = eoi + 1;
  let dict = new Map();
  const out = [];
  let bitBuf = 0, bitCount = 0;
  const emit = code => {
    bitBuf |= code << bitCount; bitCount += codeSize;
    while (bitCount >= 8) { out.push(bitBuf & 255); bitBuf >>>= 8; bitCount -= 8; }
  };
  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (nextCode < 4096) {
      dict.set(key, nextCode++);
      // Decoder adds its table entry one code later, so bump after nextCode passes the limit.
      if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
    } else {
      emit(clearCode);
      dict = new Map(); nextCode = eoi + 1; codeSize = minCodeSize + 1;
    }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (bitCount > 0) out.push(bitBuf & 255);
  return out;
}
function subBlocks(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 255) {
    const chunk = bytes.slice(i, i + 255);
    parts.push(Buffer.from([chunk.length]), Buffer.from(chunk));
  }
  parts.push(Buffer.from([0]));
  return parts;
}
function buildGif(frames, delay = 8) {
  const parts = [];
  const head = Buffer.alloc(13);
  head.write('GIF89a', 0, 'ascii');
  head.writeUInt16LE(W, 6); head.writeUInt16LE(H, 8);
  head[10] = 0xf7; // GCT present, 8-bit, 256 colors
  head[11] = 0; head[12] = 0;
  parts.push(head, Buffer.from(PALETTE));
  // NETSCAPE2.0 loop forever
  parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'ascii'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
  for (const frame of frames) {
    parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x04, delay & 0xff, delay >> 8, 0x00, 0x00]));
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c; desc.writeUInt16LE(0, 1); desc.writeUInt16LE(0, 3); desc.writeUInt16LE(W, 5); desc.writeUInt16LE(H, 7); desc[9] = 0;
    parts.push(desc, Buffer.from([8]), ...subBlocks(lzwEncode(frame)));
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

function main() {
  const world = new World(42);
  world.spawn('flaming balloon', 140, 120);
  world.spawn('wood', 260, 240);
  world.spawn('rain', 470, 80);
  world.spawn('giant anvil', 540, 160);
  const frames = [];
  const buf = makeFrame();
  for (let tick = 1; tick <= TICKS; tick++) {
    world.step();
    if (tick % (TICKS / FRAMES) === 0) {
      renderWorld(world, buf);
      frames.push(Uint8Array.from(buf));
    }
  }
  const gif = buildGif(frames);
  const out = path.join(process.cwd(), 'docs', 'cover.gif');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, gif);
  console.log(`cover:gif ok: docs/cover.gif ${W}x${H}, ${frames.length} frames, ${gif.length} bytes, objects=${world.objs.length}`);
}
main();
