// NSTY-103: part manifest, 50 core objects, pack lint, SVG sanitizer/style-locker tests.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lintPaths, CODES } from '../tools/lint-packs.mjs';
import { PALETTE, PALETTE_NAMES, CATEGORIES } from '../tools/generate-parts.mjs';
import { sanitizeSvg } from '../tools/pack-compiler.mjs';

// --- 24 semantic color tokens ---
assert.equal(PALETTE_NAMES.length, 24, 'exactly 24 semantic color tokens');
assert.equal(new Set(Object.values(PALETTE)).size, 24, 'all 24 tokens distinct hex');
for (const required of ['wood_primary', 'wood_dark', 'metal_light', 'metal_dark', 'accent_warm', 'accent_cool', 'fabric_green', 'flame_core', 'ice_tint', 'organic_tan', 'rubber_dark', 'glass_clear']) {
  assert.ok(required in PALETTE, `token ${required} exists`);
}

// --- 120-part kit manifest ---
const manifest = JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8'));
assert.equal(manifest.license, 'CC0-1.0');
assert.equal(manifest.parts.length, 120, '120 parts in kit');
const cats = ['wheels', 'limbs', 'wings', 'hulls', 'roofs', 'tools', 'blades', 'containers', 'foliage', 'structures', 'heads', 'eyes', 'flames', 'props'];
assert.deepEqual(Object.keys(CATEGORIES), cats, 'all 14 categories present');
const allowedSockets = new Set(['socket_wheel_front', 'socket_wheel_rear', 'socket_rider', 'socket_flame', 'socket_grip', 'socket_top', 'socket_base']);
const manifestIds = new Set();
const diskSvgs = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (e.name.endsWith('.svg')) diskSvgs.push(full.split(path.sep).join('/'));
  }
})('parts');
assert.equal(diskSvgs.length, 120, '120 SVG files on disk under parts/');
for (const p of manifest.parts) {
  assert.ok(!manifestIds.has(p.id), `unique part id ${p.id}`);
  manifestIds.add(p.id);
  assert.equal(p.license, 'CC0-1.0', `${p.id} is CC0-1.0`);
  assert.equal(p.source, 'original-nsty-kit', `${p.id} source original-nsty-kit`);
  assert.ok(cats.includes(p.category), `${p.id} category valid`);
  assert.ok(fs.existsSync(p.file), `${p.id} file exists: ${p.file}`);
  const svg = fs.readFileSync(p.file, 'utf8');
  assert.ok(svg.includes('data-license="CC0-1.0"'), `${p.id} SVG carries CC0 license marker`);
  assert.ok(svg.includes('stroke-width="3"'), `${p.id} uses fixed 3px stroke`);
  assert.ok(svg.includes('stroke-linecap="round"') && svg.includes('stroke-linejoin="round"'), `${p.id} rounded caps/joins`);
  assert.ok(p.bounds.w > 0 && p.bounds.h > 0, `${p.id} has positive bounds`);
  const sockets = Object.keys(p.sockets);
  assert.ok(sockets.length >= 1, `${p.id} has at least one anchor socket`);
  for (const s of sockets) {
    assert.ok(allowedSockets.has(s), `${p.id} socket ${s} is a named anchor socket`);
    assert.ok(Array.isArray(p.sockets[s]) && p.sockets[s].length === 2, `${p.id} socket ${s} is [x,y]`);
  }
  assert.ok(diskSvgs.includes(p.file), `${p.id} file listed on disk`);
}
assert.equal(manifestIds.size, 120, 'every disk SVG has a manifest entry');
for (const f of diskSvgs) assert.ok(manifest.parts.some((p: any) => p.file === f), `${f} has a manifest entry`);

// --- 50 core objects: originals preserved + new kit-based objects ---
const objects = JSON.parse(fs.readFileSync('packs/core/objects.json', 'utf8'));
assert.equal(objects.length, 50, '50 core objects');
const originalWords = ['wood', 'crate', 'stone', 'rubber ball', 'anvil', 'iron ball', 'balloon', 'rope', 'ladder', 'bridge plank', 'magnet', 'fire', 'water', 'ice', 'rain', 'chai', 'tree', 'fan', 'cat', 'duck'];
const originalTraits: Record<string, string[]> = {
  wood: ['flammable'], crate: ['flammable'], stone: ['heavy'], 'rubber ball': ['buoyant'], anvil: ['magnetic'], 'iron ball': ['magnetic'],
  balloon: ['buoyant', 'flammable'], rope: ['flammable'], ladder: ['flammable'], 'bridge plank': ['flammable'], magnet: ['magnetic'], fire: ['heat'],
  water: ['liquid', 'buoyant'], ice: ['buoyant'], rain: ['liquid'], chai: ['liquid'], tree: ['flammable'], fan: ['metallic'], cat: ['creature'], duck: ['buoyant', 'creature'],
};
const partById = new Map(manifest.parts.map((p: any) => [p.id, p])) as any;
for (const w of originalWords) {
  const o = objects.find((x: any) => x.id === `core.${w}`);
  assert.ok(o, `original launch word core.${w} preserved`);
  assert.deepEqual(o.traits, originalTraits[w], `core.${w} traits unchanged from v0.0.2`);
  assert.equal(o.schemaVersion, 1);
  assert.equal(o.license, 'CC0-1.0');
}
let partRefs = 0;
for (const o of objects) {
  assert.ok(o.id.startsWith('core.'), `${o.id} namespaced`);
  assert.ok(o.parts.length >= 1 && o.parts.length <= 4, `${o.id} uses 1..4 kit parts`);
  for (const p of o.parts) {
    partRefs++;
    const def = partById.get(p.part);
    assert.ok(def, `${o.id} references valid kit part ${p.part}`);
    assert.ok(PALETTE_NAMES.includes(p.color), `${o.id} color ${p.color} is a semantic token`);
    if (p.socket) assert.ok(Object.prototype.hasOwnProperty.call(def.sockets, p.socket), `${o.id} socket ${p.socket} valid on ${p.part}`);
  }
}
assert.ok(partRefs >= 100, `50 objects reference >=100 kit part instances (${partRefs})`);

// --- lint:packs passes repo packs and rejects invalid part refs/colors/sockets ---
assert.deepEqual(lintPaths(['packs']), [], 'packs pass lint');
const cli = spawnSync(process.execPath, ['tools/lint-packs.mjs'], { encoding: 'utf8' });
assert.equal(cli.status, 0, 'lint:packs CLI exits 0: ' + cli.stdout + cli.stderr);
assert.ok(cli.stdout.includes('lint:packs ok'));
const tmp = '_tmp_bad_ref.json';
fs.writeFileSync(tmp, JSON.stringify({ schemaVersion: 1, id: 'core.badref', license: 'CC0-1.0', rig: 'rigid', traits: [], material: 'wood', parts: [{ part: 'core.does-not-exist', pos: [0, 0], color: 'neon_pink', socket: 'socket_nope', joint: null }] }));
try {
  const errs = lintPaths([tmp]);
  const codes = new Set(errs.map((e: any) => e.code));
  assert.ok(codes.has(CODES.PART_UNKNOWN), 'unknown kit part rejected');
  assert.ok(codes.has(CODES.COLOR_TOKEN), 'off-token color rejected');
  assert.ok(codes.has(CODES.SOCKET_UNKNOWN), 'unknown socket rejected');
} finally {
  fs.rmSync(tmp, { force: true });
}

// --- Sanitizer & style-locker tests with malicious/off-style fixtures ---
{
  const evil = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" onload="alert(1)">
  <script>alert('xss')</script>
  <foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(2)"></body></foreignObject>
  <image href="https://evil.example/tracker.png" xlink:href="https://evil.example/tracker.png" width="64" height="64"/>
  <a href="javascript:alert(3)"><rect x="4" y="4" width="30" height="30" fill="#ff00ff" stroke="#00ff00" stroke-width="12" onclick="alert(4)"/></a>
  <circle cx="32" cy="32" r="10" fill="#123456" style="stroke-width: 9; stroke-linecap: square"/>
  <polygon points="10,10 50,10 30,50" fill="url(https://evil.example/x.svg#g)"/>
</svg>`;
  const r = sanitizeSvg(evil, { name: 'evil.svg' });
  for (const bad of ['<script', 'alert(', 'foreignObject', '<image', 'onload', 'onerror', 'onclick', 'javascript:', 'https://evil.example', 'url(', '#ff00ff', '#00ff00', '#123456']) {
    assert.ok(!r.svg.toLowerCase().includes(bad.toLowerCase()), `sanitized output has no ${bad}`);
  }
  assert.ok(r.svg.includes('stroke-width="3"'), 'stroke-width locked to 3px');
  assert.ok(r.svg.includes('stroke-linecap="round"'), 'linecap locked to round');
  assert.ok(r.svg.includes('stroke-linejoin="round"'), 'linejoin locked to round');
  assert.ok(Object.values(PALETTE).some((hex) => r.svg.includes(hex)), 'off-palette neon hex snapped to a palette token');
  assert.equal(r.offPalette >= 1, true, 'off-palette color flagged');
  assert.ok(r.removed >= 4, `script/foreignObject/image/handlers stripped (${r.removed})`);
  assert.ok(r.strokeFix >= 2, 'sharp 12px and inline style strokes normalized');
  // Every hex left in the output must be a palette or ink color.
  const allowedHex = new Set([...Object.values(PALETTE).map((h) => h.toLowerCase()), '#1b1b1b']);
  for (const m of r.svg.matchAll(/#[0-9a-fA-F]{6}/g)) assert.ok(allowedHex.has(m[0].toLowerCase()), `output color ${m[0]} is semantic palette`);
}
console.log('ok parts: 120 CC0 kit parts, 50 core objects, lint refs/sockets/colors, sanitizer strips XSS/raster/external and locks style');
