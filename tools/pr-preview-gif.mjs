#!/usr/bin/env node
// NSTY-501: PR visual preview generator.
// Runs the 180-tick (3s) drop + fire + water arena on changed/added pack objects, writes:
//   - artifacts/contact-sheet-pr.png + artifacts/contact-sheet-pr.json (via contact-sheet-qa)
//   - artifacts/pr-preview.gif (animated preview, bounded < 2 MB)
//   - artifacts/pr-preview-summary.json (totals, per-object metrics, atlas byte delta)
// Usage: node tools/pr-preview-gif.mjs --changed --base origin/main \
//          --out artifacts/pr-preview.gif --sheet artifacts/contact-sheet-pr.png \
//          --json artifacts/contact-sheet-pr.json --summary artifacts/pr-preview-summary.json
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { collectObjects, runQa, QA_LIMITS } from './contact-sheet-qa.mjs';
import { atlasByteDelta, measureAtlasBytesFromGit, measureAtlasBytesOnDisk } from './pr-preview-lib.mjs';
import { GifWriter } from 'omggif';

const GIF_MAX_BYTES = 2 * 1024 * 1024;
const GIF_W = 320;
const GIF_H = 168;

function arg(name, dflt = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}

function changedPaths(base) {
  for (const ref of [base, 'origin/main', 'main', 'HEAD~1']) {
    if (!ref) continue;
    const r = spawnSync('git', ['diff', '--name-only', `${ref}...HEAD`], { encoding: 'utf8' });
    if (r.status === 0) return r.stdout.split('\n').filter(Boolean);
  }
  return [];
}

function resolveObjects(base) {
  const ids = arg('--ids');
  if (ids) {
    const list = ids.split(',').map((s) => s.trim()).filter(Boolean);
    return collectObjects(['packs']).filter((it) => list.includes(it.obj.id));
  }
  if (!process.argv.includes('--changed')) return collectObjects(['packs']);
  const changed = changedPaths(base);
  const packFiles = changed.filter((f) => f.startsWith('packs/') && f.endsWith('.json') && fs.existsSync(f)
    && !/(^|\/)(manifest|aliases|situations)\.json$/.test(f));
  if (changed.some((f) => f.startsWith('parts/')) || packFiles.length === 0) return collectObjects(['packs']);
  return collectObjects(packFiles);
}

/** Quantize a frame to a 6x6x6 (216-color) web-safe palette, padded to 256. */
function gifPalette() {
  const pal = [];
  for (let r = 0; r < 6; r++) for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) {
    pal.push((r * 51 << 16) | (g * 51 << 8) | (b * 51));
  }
  while (pal.length < 256) pal.push(0);
  return pal;
}

function encodeGif(frames, width, height) {
  const buf = Buffer.alloc(8 * 1024 * 1024);
  const gif = new GifWriter(buf, width, height, { loop: 0, palette: gifPalette() });
  for (const f of frames) gif.addFrame(0, 0, width, height, f, { delay: 6, disposal: 1 });
  const size = gif.end();
  return buf.subarray(0, size);
}

async function captureFrames(items, ticks, stride) {
  const { chromium } = await import('playwright');
  const root = process.cwd();
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/__preview.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body style="margin:0;background:#fff"><canvas id="c"></canvas></body></html>');
      return;
    }
    const file = path.join(root, url.replace(/^\/+/, ''));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/__preview.html`, { waitUntil: 'load' });
    const payload = items.map((it) => ({ id: it.obj.id, obj: it.obj }));
    const framesB64 = await page.evaluate(async ({ payload, ticks, stride, W, H, paletteSize }) => {
      const mod = await import('/dist/wasm/nsty_sim.js');
      await (mod.default ?? (async () => undefined))();
      const SimHandle = mod.SimHandle ?? mod.default?.SimHandle;
      if (!SimHandle) throw new Error('SimHandle missing (run npm run build:wasm)');
      const canvas = document.getElementById('c');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const h = new SimHandle(42, '');
      const objects = payload.map((p) => p.obj);
      h.register_objects_json(JSON.stringify(objects));
      h.fill_water_basin();
      const n = payload.length;
      payload.forEach((p, i) => {
        const x = n === 1 ? 4.0 : 0.8 + (6.4 * i) / Math.max(1, n - 1);
        try { h.spawn_object_at(p.id, x, 0.75); } catch { /* keep the arena going */ }
      });
      try { h.request_spawn_at('fire', 4.0, 3.35); } catch { /* optional */ }
      try { h.request_spawn_at('fire', 4.7, 3.35); } catch { /* optional */ }
      const colors = ['#b07a4b', '#7a4f2b', '#c9d1d9', '#5c6670', '#5a9e5a', '#ffd166', '#a9dcff', '#8d99ae'];
      const b64 = (bytes) => {
        let s = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        return btoa(s);
      };
      const draw = (tick) => {
        ctx.fillStyle = '#bfe3ff';
        ctx.fillRect(0, 0, W, H);
        // Ground + water basin (world y 3.9..4.5).
        const gy = Math.round((3.9 / 4.5) * H);
        ctx.fillStyle = '#8a6a4a';
        ctx.fillRect(0, gy, W, H - gy);
        ctx.fillStyle = 'rgba(61,165,217,0.42)';
        ctx.fillRect(0, gy, W, H - gy);
        const f = h.frame();
        const u = new Uint32Array(new Float32Array(f).buffer);
        const count = Math.floor(f.length / 12);
        for (let i = 0; i < count; i++) {
          const x = (f[i * 12] / 8) * W;
          const y = (f[i * 12 + 1] / 4.5) * H;
          if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
          const flags = u[i * 12 + 10] >>> 0;
          const sx = Math.abs(f[i * 12 + 3]) || 1;
          const r = Math.max(3, Math.min(11, 2.5 + 5 * sx));
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fillStyle = (flags & 1) ? '#ff8a3d' : colors[i % colors.length];
          ctx.fill();
          ctx.lineWidth = 1;
          ctx.strokeStyle = '#1b1b1b';
          ctx.stroke();
        }
        // Title bar.
        ctx.fillStyle = 'rgba(10,16,24,0.72)';
        ctx.fillRect(6, 6, 208, 20);
        ctx.fillStyle = '#eaf2ff';
        ctx.font = 'bold 11px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${n} touched object(s) · tick ${tick}/${ticks}`, 12, 17);
        // Watermark.
        ctx.font = 'bold 13px sans-serif';
        const wm = 'No Such Thing Yet';
        const tw = ctx.measureText(wm).width;
        ctx.fillStyle = 'rgba(10,16,24,0.68)';
        ctx.fillRect(W - tw - 22, H - 26, tw + 16, 20);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(wm, W - tw - 14, H - 15);
      };
      const frames = [];
      draw(0);
      const capture = () => {
        const img = ctx.getImageData(0, 0, W, H).data;
        const idx = new Uint8Array(W * H);
        for (let i = 0, p = 0; i < img.length; i += 4, p++) {
          const r = Math.round(img[i] / 51);
          const g = Math.round(img[i + 1] / 51);
          const b = Math.round(img[i + 2] / 51);
          idx[p] = r * 36 + g * 6 + b;
        }
        frames.push(b64(idx));
      };
      capture();
      for (let t = 1; t <= ticks; t++) {
        h.step();
        if (t % stride === 0 || t === ticks) {
          draw(t);
          capture();
        }
      }
      h.free?.();
      void paletteSize;
      return frames;
    }, { payload, ticks, stride, W: GIF_W, H: GIF_H, paletteSize: 216 });
    if (errors.length) throw new Error('preview page errors: ' + errors.join('; '));
    return framesB64.map((s) => new Uint8Array(Buffer.from(s, 'base64')));
  } finally {
    await browser.close();
    server.close();
  }
}

async function main() {
  const baseRef = arg('--base', 'origin/main');
  const gifPath = arg('--out', 'artifacts/pr-preview.gif');
  const sheetPath = arg('--sheet', 'artifacts/contact-sheet-pr.png');
  const jsonPath = arg('--json', 'artifacts/contact-sheet-pr.json');
  const summaryPath = arg('--summary', 'artifacts/pr-preview-summary.json');
  const ticks = QA_LIMITS.TICKS;
  const objects = resolveObjects(baseRef);
  if (!objects.length) {
    console.error('pr-preview: no pack objects matched');
    process.exit(1);
  }
  fs.mkdirSync(path.dirname(summaryPath), { recursive: true });
  fs.mkdirSync(path.dirname(gifPath), { recursive: true });
  const { report } = await runQa({ objects, sheetPath, jsonPath, browser: true });

  // Animated arena: all touched objects up to 8 in one 180-tick scene.
  const arenaItems = objects.slice(0, 8);
  const stride = 4;
  const frames = await captureFrames(arenaItems, ticks, stride);
  let chosen = frames;
  let gif = encodeGif(chosen, GIF_W, GIF_H);
  while (gif.length > GIF_MAX_BYTES && chosen.length > 8) {
    chosen = chosen.filter((_, i) => i % 2 === 0 || i === chosen.length - 1);
    gif = encodeGif(chosen, GIF_W, GIF_H);
  }
  fs.writeFileSync(gifPath, gif);

  const baseBytes = measureAtlasBytesFromGit(baseRef);
  const head = measureAtlasBytesOnDisk('dist/packs');
  const atlas = atlasByteDelta(baseBytes ?? 0, head.bytes);
  if (baseBytes === null) atlas.baseRefMissing = true;
  const headSha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

  const summary = {
    schemaVersion: 1,
    generatedBy: 'tools/pr-preview-gif.mjs',
    baseRef,
    headSha,
    ticks,
    touched: objects.map((it) => it.obj.id),
    totals: report.totals,
    objects: report.objects,
    atlas,
    artifacts: {
      gif: gifPath,
      gifBytes: gif.length,
      gifWidth: GIF_W,
      gifHeight: GIF_H,
      gifFrames: chosen.length,
      gifTicks: ticks,
      sheet: sheetPath,
      json: jsonPath,
    },
  };
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');
  for (const o of report.objects) {
    if (o.ok) continue;
    for (const e of o.errors) console.log(`${e.where}: ${e.code} — ${e.message}`);
  }
  console.log(`pr-preview: ${report.totals.passed}/${report.totals.objects} objects passed · atlas ${atlas.summary} · gif ${gif.length} bytes (${chosen.length} frames) -> ${gifPath}`);
  console.log(`pr-preview: summary -> ${summaryPath}`);
  process.exit(report.totals.failed ? 1 : 0);
}

main().catch((e) => {
  console.error('pr-preview failed: ' + (e?.stack || e));
  process.exit(1);
});
