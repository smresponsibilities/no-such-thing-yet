#!/usr/bin/env node
// Build reference raster inputs for the Unlimited-SVG batch tracer.
// Renders every pack object composition (CC0 kit recipe or hand-authored study silhouette)
// to a 512x512 transparent PNG. These are inputs to tracing, not final assets.
// Usage:
//   node tools/art-trace/build-references.mjs
//   node tools/art-trace/build-references.mjs --scope core --limit 10
//   node tools/art-trace/build-references.mjs --ids core.cat,in.auto-rickshaw
//   node tools/art-trace/build-references.mjs --look 1
// Requires Playwright Chromium: npx playwright install chromium
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { compose } from '../../sprites/art.js';
import { paintSprite } from '../../sprites/render.js';

const PACKS = ['core', 'earth/asia', 'earth/asia/in', 'earth/asia/jp', 'earth/africa', 'earth/africa/eg',
  'earth/antarctica', 'earth/europe', 'earth/north_america', 'earth/north_america/us',
  'earth/south_america', 'earth/south_america/br', 'earth/oceania'];

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const outDir = arg('--out', 'art-sources/references');
const scope = arg('--scope', 'all');
const look = Math.max(0, Math.min(2, Number(arg('--look', '0')) || 0));
const limit = Number(arg('--limit', '0')) || 0;
const idsArg = arg('--ids', '');

function parsePartShapes(text) {
  const out = [];
  for (const m of text.matchAll(/<(circle|ellipse|rect|polygon)\b([^>]*?)\/?>/g)) {
    const tag = m[1];
    const attrs = [];
    for (const a of m[2].matchAll(/([a-z-]+)="([^"]*)"/g)) {
      if (/^(cx|cy|r|rx|ry|x|y|width|height|points|fill)$/.test(a[1]) && /^[#a-f\d., -]+$/i.test(a[2])) {
        attrs.push(`${a[1]}="${a[2]}"`);
      }
    }
    if (attrs.length) out.push(`<${tag} ${attrs.join(' ')}/>`);
  }
  return out.join('');
}

const manifest = JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8'));
const parts = new Map();
for (const p of manifest.parts) parts.set(p.id, parsePartShapes(fs.readFileSync(p.file, 'utf8')));

const library = [];
for (const pack of PACKS) {
  const file = path.join('packs', pack, 'objects.json');
  if (!fs.existsSync(file)) continue;
  for (const obj of JSON.parse(fs.readFileSync(file, 'utf8'))) {
    const art = compose(obj, parts);
    library.push({
      id: obj.id,
      name: obj.name ?? obj.id.split('.').pop().replaceAll('-', ' '),
      pack,
      kind: art[2].startsWith('<g transform="translate(32 32) scale(') ? 'Recipe' : 'Custom',
      art,
    });
  }
}

let targets = library;
if (idsArg) {
  const wanted = new Set(idsArg.split(',').map((s) => s.trim()).filter(Boolean));
  targets = library.filter((o) => wanted.has(o.id));
} else if (scope === 'core') {
  targets = library.filter((o) => o.pack === 'core');
}
if (!targets.length) { console.error('no matching objects found'); process.exit(1); }
if (limit > 0) targets = targets.slice(0, limit);

fs.mkdirSync(outDir, { recursive: true });
const seen = new Map();
const entries = [];
const { chromium } = await import('playwright').catch(() => {
  throw new Error('playwright is not installed — run npm ci and npx playwright install chromium');
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 });
  for (const item of targets) {
    let slug = item.id.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    if (count) slug = `${slug}-${count + 1}`;
    const svg = paintSprite(item, look, { still: true, texture: 0 });
    const svgPath = path.join(outDir, `${slug}.svg`);
    const pngPath = path.join(outDir, `${slug}.png`);
    fs.writeFileSync(svgPath, svg);
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:512px;height:512px;overflow:visible}</style>${svg}`);
    await page.screenshot({ path: pngPath, omitBackground: true, clip: { x: 0, y: 0, width: 512, height: 512 } });
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(pngPath)).digest('hex');
    entries.push({
      id: item.id, name: item.name, slug, kind: item.kind, pack: item.pack,
      license: 'CC0-1.0', source: 'original-nsty-composition', look: ['ink', 'paper', 'neon'][look],
      svg: path.relative('.', svgPath).split(path.sep).join('/'),
      png: path.relative('.', pngPath).split(path.sep).join('/'),
      width: 512, height: 512, sha256,
    });
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({
    schemaVersion: 1,
    note: 'Generated reference rasters for Unlimited-SVG tracing. Not final assets.',
    count: entries.length,
    entries,
  }, null, 2) + '\n');
} finally {
  await browser.close();
}
console.log(`art references: ${entries.length} object(s) rendered (${look === 0 ? 'ink' : look === 1 ? 'paper' : 'neon'} look) -> ${outDir}`);
for (const e of entries.slice(0, 5)) console.log(`  ${e.id} -> ${e.png}`);
if (entries.length > 5) console.log(`  ... and ${entries.length - 5} more (see ${path.join(outDir, 'manifest.json')})`);
