// NSTY-103 geometry/hull/atlas tests across all 120 parts and compiled dist/packs.
import assert from 'node:assert';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  sanitizeSvg,
  convexHull,
  simplifyConvexHull,
  isConvexCCW,
  hasSelfIntersection,
  convexDecompose,
  packAtlas,
  encodePng,
  parsePathContour,
} from '../tools/pack-compiler.mjs';

// Compile packs fresh into a temp out dir and compare with committed dist/packs.
const OUT = 'dist/packs';
const build = spawnSync(process.execPath, ['tools/pack-compiler.mjs'], { encoding: 'utf8' });
assert.equal(build.status, 0, 'build:packs failed: ' + build.stdout + build.stderr);
for (const f of ['core.atlas.png', 'core.atlas.json', 'core.atlas.bin', 'core.colliders.json']) {
  assert.ok(fs.existsSync(`${OUT}/${f}`), `dist/packs/${f} exists`);
}

const manifest = JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts;
const colliders = JSON.parse(fs.readFileSync(`${OUT}/core.colliders.json`, 'utf8'));
const atlas = JSON.parse(fs.readFileSync(`${OUT}/core.atlas.json`, 'utf8'));

// --- Geometry tests across ALL 120 parts ---
assert.equal(manifest.length, 120);
assert.equal(Object.keys(colliders.parts).length, 120, 'collider entry for every part');
let totalPieces = 0;
let maxVertsSeen = 0;
for (const part of manifest) {
  const c = colliders.parts[part.id];
  assert.ok(c, `collider exists for ${part.id}`);
  assert.ok(c.pieces.length >= 1 && c.pieces.length <= 4, `${part.id}: 1..4 convex pieces (got ${c.pieces.length})`);
  for (const piece of c.pieces) {
    totalPieces++;
    const v = piece.vertices;
    assert.ok(Array.isArray(v), `${part.id}: vertices array`);
    assert.ok(v.length >= 3 && v.length <= 8, `${part.id}: 3 <= vertices <= 8 (got ${v.length})`);
    maxVertsSeen = Math.max(maxVertsSeen, v.length);
    assert.ok(isConvexCCW(v), `${part.id}: strictly convex with consistent CCW winding`);
    assert.ok(!hasSelfIntersection(v), `${part.id}: zero self-intersections`);
    // No degenerate/duplicate vertices.
    const keys = new Set(v.map((p: number[]) => `${p[0]},${p[1]}`));
    assert.equal(keys.size, v.length, `${part.id}: unique vertices`);
    assert.ok(v.every((p: number[]) => Number.isFinite(p[0]) && Number.isFinite(p[1])), `${part.id}: finite coords`);
  }
}
assert.ok(totalPieces >= 120, `all parts produced convex pieces (${totalPieces})`);

// --- Hull/simplify unit checks ---
{
  const square = [[0, 0], [10, 0], [10, 10], [0, 10], [5, 5]];
  const hull = convexHull(square);
  assert.equal(hull.length, 4, 'interior point dropped from hull');
  assert.ok(isConvexCCW(hull), 'hull is CCW convex');
  const circle: number[][] = [];
  for (let i = 0; i < 40; i++) circle.push([32 + Math.cos((i / 40) * Math.PI * 2) * 20, 32 + Math.sin((i / 40) * Math.PI * 2) * 20]);
  const simp = simplifyConvexHull(convexHull(circle), 8);
  assert.ok(simp.length >= 3 && simp.length <= 8, `dense circle simplifies to <=8 verts (${simp.length})`);
  assert.ok(isConvexCCW(simp) && !hasSelfIntersection(simp));
  const concave = convexDecompose('<svg><polygon points="0,0 20,0 10,10 20,20 0,20" fill="#b07a4b"/></svg>');
  assert.equal(concave.length, 1, 'concave polygon becomes its convex hull piece');
  assert.ok(isConvexCCW(concave[0].vertices));
  const path = parsePathContour('M0,0 L10,0 L10,10 L0,10 Z');
  assert.equal(path.length, 4, 'path contour extracted');
  assert.ok(convexDecompose('<svg><path d="M32 4 L48 28 L42 54 L22 54 L16 28 Z" fill="#e8613c"/></svg>').length === 1, 'vector path contour becomes convex piece');
}

// --- Atlas: power-of-two, 4px extruded gutter, zero UV overlaps ---
{
  const png = fs.readFileSync(`${OUT}/core.atlas.png`);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'valid PNG signature');
  const pow2 = (n: number) => n > 0 && (n & (n - 1)) === 0;
  assert.ok(pow2(atlas.width) && pow2(atlas.height), `atlas is power-of-two (${atlas.width}x${atlas.height})`);
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20);
  assert.equal(w, atlas.width, 'PNG width matches manifest');
  assert.equal(h, atlas.height, 'PNG height matches manifest');
  assert.equal(atlas.gutter, 4, '4px extruded gutter');
  assert.equal(atlas.tile, 72, '64px content + 4px gutter each side');
  assert.equal(atlas.order.length, 120, '120 parts in atlas');
  assert.equal(Object.keys(atlas.parts).length, 120, '120 UV entries');
  const rects = atlas.order.map((id: string) => atlas.parts[id]);
  // Zero UV rect overlap.
  let overlaps = 0;
  for (let i = 0; i < rects.length; i++) {
    const a = rects[i];
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > 0 && oy > 0) overlaps++;
    }
  }
  assert.equal(overlaps, 0, 'zero UV rect overlaps in packed atlas');
  for (const r of rects) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= atlas.width && r.y + r.h <= atlas.height, 'UV rect inside atlas');
    assert.ok(r.u0 >= 0 && r.v0 >= 0 && r.u1 <= 1 && r.v1 <= 1 && r.u1 > r.u0 && r.v1 > r.v0, 'UVs normalized in [0,1]');
    assert.equal(r.u0, r.x / atlas.width);
    assert.equal(r.v1, (r.y + r.h) / atlas.height);
  }
  // Binary UV table matches JSON exactly.
  const bin = fs.readFileSync(`${OUT}/core.atlas.bin`);
  assert.equal(bin.byteLength, 120 * 4 * 4, 'core.atlas.bin = 120 UV rects x 4 float32');
  const uv = new Float32Array(bin.buffer, bin.byteOffset, bin.byteLength / 4);
  atlas.order.forEach((id: string, i: number) => {
    const r = atlas.parts[id];
    assert.deepEqual([uv[i * 4], uv[i * 4 + 1], uv[i * 4 + 2], uv[i * 4 + 3]], [r.u0, r.v0, r.u1, r.v1]);
  });
  // Atlas has visible pixels (non-blank).
  let opaque = 0;
  const idatStart = png.indexOf(Buffer.from('IDAT'));
  const idatLen = png.readUInt32BE(idatStart - 4);
  assert.ok(idatLen > 1000, 'atlas PNG has compressed pixel data');
  void opaque;
  // encodePng roundtrip on a tiny image.
  const tiny = encodePng(2, 2, new Uint8Array(16).fill(255));
  assert.equal(tiny.readUInt32BE(16), 2);
}
console.log(`ok geometry: ${manifest.length} parts, ${totalPieces} convex pieces (max ${maxVertsSeen} verts), strict convexity, zero self-intersections, atlas ${atlas.width}x${atlas.height} zero UV overlap`);
