#!/usr/bin/env node
// Bundle budget gate: measures initial gzipped boot payload (JS + WASM + core atlas).
// Target: < 450 KB gzipped. Usage: node tools/check-bundle-budget.mjs [--json] [--out FILE]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const BUDGET_BYTES = 450 * 1024;

function walk(dir, ext, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, ext, out);
    else if (ext.some((x) => e.name.endsWith(x))) out.push(full.split(path.sep).join('/'));
  }
  return out;
}

export function measureBundle() {
  const groups = {
    js: [
      'dist/main.js',
      'dist/core.js',
      'dist/lexicon.js',
      ...walk('dist/worker', ['.js']),
      ...walk('dist/renderer', ['.js']),
      ...walk('dist/audio', ['.js']),
      ...walk('dist/wasm', ['.js']),
    ],
    wasm: walk('dist/wasm', ['.wasm']),
    atlas: ['dist/packs/core.atlas.png', 'dist/packs/core.atlas.json', 'dist/packs/core.atlas.bin'].filter((f) => fs.existsSync(f)),
  };
  const files = [];
  const totals = { js: { raw: 0, gzip: 0 }, wasm: { raw: 0, gzip: 0 }, atlas: { raw: 0, gzip: 0 } };
  for (const [group, list] of Object.entries(groups)) {
    for (const f of list) {
      const buf = fs.readFileSync(f);
      const gz = zlib.gzipSync(buf, { level: 9 });
      files.push({ group, file: f, rawBytes: buf.length, gzipBytes: gz.length });
      totals[group].raw += buf.length;
      totals[group].gzip += gz.length;
    }
  }
  const rawBytes = files.reduce((n, f) => n + f.rawBytes, 0);
  const gzipBytes = files.reduce((n, f) => n + f.gzipBytes, 0);
  return {
    budgetBytes: BUDGET_BYTES,
    gzipBytes,
    rawBytes,
    withinBudget: gzipBytes < BUDGET_BYTES,
    headroomBytes: BUDGET_BYTES - gzipBytes,
    totals,
    files,
    wasmBuilt: totals.wasm.raw > 0,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const m = measureBundle();
  const outIdx = process.argv.indexOf('--out');
  if (outIdx >= 0) {
    const out = process.argv[outIdx + 1];
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(m, null, 2) + '\n');
  }
  const kb = (n) => `${(n / 1024).toFixed(2)} KB`;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(m, null, 2));
  } else {
    console.log(`bundle budget: initial gzipped boot payload ${kb(m.gzipBytes)} / ${kb(m.budgetBytes)} (raw ${kb(m.rawBytes)})`);
    for (const g of ['js', 'wasm', 'atlas']) {
      console.log(`  ${g.padEnd(5)} gzip ${kb(m.totals[g].gzip).padStart(11)}  raw ${kb(m.totals[g].raw).padStart(11)}`);
    }
    for (const f of m.files) console.log(`    ${f.group.padEnd(5)} ${kb(f.gzipBytes).padStart(10)} gz  ${kb(f.rawBytes).padStart(10)}  ${f.file}`);
    if (!m.wasmBuilt) console.log('  note: dist/wasm is not built yet (run `npm run build:wasm`); WASM gzip counted as 0 bytes locally');
    console.log(m.withinBudget ? `check:bundle-budget ok: ${kb(m.headroomBytes)} headroom` : `check:bundle-budget FAILED: over budget by ${kb(-m.headroomBytes)}`);
  }
  process.exit(m.withinBudget ? 0 : 1);
}
