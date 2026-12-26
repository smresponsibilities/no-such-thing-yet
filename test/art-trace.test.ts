// Tests the Unlimited-SVG trace post-processor on synthetic fixtures (no GPU/model needed).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { sanitizeSvg } from '../tools/pack-compiler.mjs';
import { TEXTURES, normalizeToTile, applyTexture, processTrace, DEMO_TRACES } from '../tools/art-trace/svg-post.mjs';

const hostile = DEMO_TRACES[0].raw
  .replace('<svg ', '<svg onload="alert(1)" ')
  .replace('</svg>', '<script>alert(1)</script><image href="https://evil.example/x.png"/><style>body{}</style></svg>');

// Sanitizer strips unsafe nodes and event handlers; no script/image survives.
const sanitized = sanitizeSvg(hostile, { name: 'hostile' });
assert.ok(!/<script|onload=|<image|<style>/i.test(sanitized.svg), 'unsafe SVG nodes stripped');
assert.ok(sanitized.removed > 0, 'removed unsafe content');

// Every fixture becomes a valid 64x64 tile with controlled root attributes.
for (const fixture of DEMO_TRACES) {
  const normalized = normalizeToTile(fixture.raw, { tile: 64 });
  assert.ok(/viewBox="0 0 64 64"/.test(normalized), '64x64 viewBox');
  assert.ok(/width="64" height="64"/.test(normalized), '64x64 size');
  assert.ok(/id="trace-art"/.test(normalized), 'group id for texture clip');
  for (const texture of TEXTURES) {
    const out = processTrace(fixture.raw, { slug: fixture.slug, texture });
    assert.ok(out.bytes > 100, `${fixture.slug}/${texture} non-empty`);
    assert.ok(out.svg.includes('viewBox="0 0 64 64"'), `${fixture.slug}/${texture} stays 64x64`);
    if (texture !== 'none') {
      assert.ok(out.svg.includes('pattern id="trace-texture"'), `${texture} pattern present`);
      assert.ok(out.svg.includes('clip-path="url(#trace-clip)"'), `${texture} clipped to art`);
      assert.ok(applyTexture(normalized, texture).includes('url(#trace-texture)'), 'applyTexture output');
    } else {
      assert.ok(!out.svg.includes('trace-texture'), 'none adds no pattern');
    }
  }
}

// Direct normalization handles a non-square viewBox with an offset origin.
const offAxis = normalizeToTile('<svg viewBox="10 20 200 100"><rect x="10" y="20" width="200" height="100" fill="#e8613c"/></svg>');
assert.ok(offAxis.includes('scale(0.300000'), 'min-dimension fit scale applied: ' + offAxis.match(/scale\([^)]+\)/)?.[0]);
assert.ok(/translate\((?:[\d.-]+) ([\d.-]+)\) scale/.test(offAxis), 'translation for centering present');

// Unknown texture is rejected.
assert.throws(() => applyTexture(offAxis, 'not-a-texture'), /unknown texture/);

// CLI demo mode runs end-to-end and emits contact sheet + report.
const demoOut = path.join(os.tmpdir(), `nsty-art-trace-${process.pid}`);
const run = spawnSync(process.execPath, ['tools/art-trace/postprocess.mjs', '--demo', '--out', demoOut, '--textures', 'none,grain,halftone,hatch,scanlines'], { encoding: 'utf8' });
assert.equal(run.status, 0, 'demo CLI exits 0: ' + run.stderr);
assert.ok(fs.existsSync(path.join(demoOut, 'contact-sheet.html')), 'contact sheet written');
const report = JSON.parse(fs.readFileSync(path.join(demoOut, 'report.json'), 'utf8'));
assert.equal(report.results.length, DEMO_TRACES.length * TEXTURES.length, 'every demo object x texture processed');
assert.ok(report.results.every((r) => r.ok), 'all demo outputs ok');
for (const t of TEXTURES) assert.ok(fs.existsSync(path.join(demoOut, t, 'demo-cat.svg')), `texture dir ${t}`);
console.log(`art-trace tests ok: ${report.results.length} candidate variants, contact sheet + report emitted`);
