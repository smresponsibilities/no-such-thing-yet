#!/usr/bin/env node
// Batch-postprocess Unlimited-SVG traces into candidate 64x64 parts with textures.
// Usage:
//   node tools/art-trace/postprocess.mjs --in art-traces/raw --out art-output --textures none,grain,halftone,hatch,scanlines
//   node tools/art-trace/postprocess.mjs --demo --out artifacts/art-trace-demo --textures grain,halftone,hatch,scanlines
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TEXTURES, processTrace, DEMO_TRACES } from './svg-post.mjs';

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const inDir = arg('--in', 'art-traces/raw');
const outDir = arg('--out', 'art-output');
const textures = arg('--textures', 'grain').split(',').map((s) => s.trim()).filter(Boolean);
if (!arg('--allow-empty', '')) {
  for (const t of textures) if (!TEXTURES.includes(t)) throw new Error(`unknown texture "${t}" (use ${TEXTURES.join(', ')})`);
}

let sources = [];
if (process.argv.includes('--demo')) {
  sources = DEMO_TRACES.map((d) => ({ slug: d.slug, raw: d.raw, origin: 'built-in demo fixture' }));
} else {
  if (!fs.existsSync(inDir)) throw new Error(`input directory not found: ${inDir}`);
  for (const f of fs.readdirSync(inDir).filter((n) => n.endsWith('.svg')).sort()) {
    sources.push({
      slug: f.replace(/\.svg$/i, '').replace(/[^a-z0-9-]+/gi, '-').toLowerCase(),
      raw: fs.readFileSync(path.join(inDir, f), 'utf8'),
      origin: path.join(inDir, f),
    });
  }
}
if (!sources.length) throw new Error(`no .svg traces found in ${inDir} — run the GPU tracer first or use --demo`);

const reportPath = path.join(inDir, 'traced-manifest.json');
let tracedMeta = {};
if (!process.argv.includes('--demo') && fs.existsSync(reportPath)) {
  try {
    const doc = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    for (const entry of doc.files ?? doc.entries ?? []) tracedMeta[entry.slug ?? path.basename(entry.svg ?? '', '.svg')] = entry;
  } catch { tracedMeta = {}; }
}

const results = [];
for (const t of textures) fs.mkdirSync(path.join(outDir, t), { recursive: true });
for (const src of sources) {
  for (const texture of textures) {
    let out;
    try {
      out = processTrace(src.raw, { slug: src.slug, texture });
    } catch (err) {
      results.push({ slug: src.slug, texture, ok: false, error: err.message });
      continue;
    }
    const dest = path.join(outDir, texture, `${src.slug}.svg`);
    fs.writeFileSync(dest, out.svg);
    const meta = tracedMeta[src.slug] ?? {};
    results.push({
      slug: src.slug,
      name: meta.name ?? src.slug.replaceAll('-', ' '),
      texture,
      ok: true,
      bytes: out.bytes,
      issues: out.issues.length,
      removed: out.removed,
      snapped: out.snapped,
      svg: path.relative(outDir, dest).split(path.sep).join('/'),
      sourceImage: meta.png ?? null,
      inputSha256: meta.inputSha256 ?? null,
      traceModel: meta.traceModel ?? (process.argv.includes('--demo') ? 'demo-fixture' : null),
      origin: src.origin,
    });
  }
}
fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify({
  schemaVersion: 1,
  generator: 'tools/art-trace/postprocess.mjs',
  note: 'Candidate artwork only; not part of parts/manifest.json or the live game.',
  textures,
  results,
}, null, 2) + '\n');

// Contact sheet: relative SVG images work when opened from a local static server or file://.
const bySlug = new Map();
for (const r of results) {
  if (!r.ok) continue;
  if (!bySlug.has(r.slug)) bySlug.set(r.slug, []);
  bySlug.get(r.slug).push(r);
}
const cards = [...bySlug].map(([slug, rows]) => `
    <article><h2>${rows[0].name}</h2><p class="slug">${slug}</p>
      <div class="row">${rows.map((r) => `<figure><img src="${r.svg}" alt="${r.name} with ${r.texture} texture" width="128" height="128"><figcaption>${r.texture} · ${r.bytes} B</figcaption></figure>`).join('')}</div>
    </article>`).join('');
const failures = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(outDir, 'contact-sheet.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unlimited-SVG trace candidates · No Such Thing Yet</title>
<style>body{max-width:1100px;margin:auto;padding:22px 16px 50px;background:#f5f7fb;color:#1b2435;font:14px system-ui}h1{font-size:26px}article{background:#fff;border:1px solid #d3dbe9;border-radius:14px;padding:12px 14px;margin:14px 0}h2{font-size:16px;margin:0}.slug{font:12px monospace;color:#5b6a82;margin:2px 0 8px}.row{display:flex;gap:10px;overflow-x:auto}figure{margin:0;min-width:136px;text-align:center}img{display:block;width:128px;height:128px;background:repeating-conic-gradient(#e5ebf3 0 25%,#fff 0 50%) 0 0/16px 16px;border:1px solid #dbe3ef;border-radius:10px}figcaption{font-size:12px;color:#5b6a82;margin-top:4px}.note{background:#fff7dd;padding:10px 12px;border-radius:10px;font-size:13px}</style>
<h1>Unlimited-SVG trace candidates</h1><p class="note">Candidate artwork only — not wired into parts, the atlas or the live game. ${results.filter((r) => r.ok).length} SVG(s), ${failures.length} failure(s). Raster source images, model weights and the GPU trace itself are not in this repository.</p>
${failures.length ? `<p>Failures: ${failures.map((f) => `${f.slug}/${f.texture}: ${f.error}`).join('; ')}</p>` : ''}
${cards}
</html>`);

const okCount = results.filter((r) => r.ok).length;
console.log(`art postprocess: ${bySlug.size} object(s), ${textures.length} texture(s), ${okCount} SVG(s), ${failures.length} failure(s) -> ${outDir}`);
for (const r of results) if (!r.ok) console.error(`  FAIL ${r.slug}/${r.texture}: ${r.error}`);
if (!okCount) process.exitCode = 1;
