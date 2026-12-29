#!/usr/bin/env node
// M3 review montage: artifacts/pilot-3d-montage.png over a dark checkerboard.
// Each pilot object shows [512px cel-render | 96px runtime preview | 0-hole body |
// parts + rig pivots + convex hull] with labels.
//
// Usage:
//   node tools/assets/build_pilot_montage.mjs \
//       --pack packs/pilot-3d --out artifacts/pilot-3d-montage.png
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

function arg(name, dflt) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}

export async function buildMontage({ packDir = 'packs/pilot-3d', outDir = 'dist/packs/pilot-3d', out = 'artifacts/pilot-3d-montage.png', reportPath = 'artifacts/pilot-3d-report.json', root = '.' } = {}) {
  const { chromium } = await import('playwright');
  const absRoot = path.resolve(root);
  const absPack = path.resolve(root, packDir);
  const renders = path.join(packDir, 'renders');
  const objects = JSON.parse(fs.readFileSync(path.join(absPack, 'objects.json'), 'utf8'));
  const atlas = JSON.parse(fs.readFileSync(path.resolve(root, outDir, 'atlas.json'), 'utf8'));
  const entries = Array.isArray(objects) ? objects : objects.objects;
  const rigs = {};
  for (const obj of entries) {
    const slug = String(obj.id).split('.').slice(1).join('.');
    const rigFile = path.join(absPack, 'renders', `${slug}.rig.json`);
    rigs[obj.id] = fs.existsSync(rigFile) ? JSON.parse(fs.readFileSync(rigFile, 'utf8')) : null;
  }
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/__montage.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body><div id="root"></div></body></html>');
      return;
    }
    const file = path.join(absRoot, url.replace(/^\/+/, ''));
    if (!file.startsWith(absRoot) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  const port = await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 2180, height: 1200 }, deviceScaleFactor: 1 });
    await page.goto(`http://127.0.0.1:${port}/__montage.html`, { waitUntil: 'load' });
    const payload = {
      objects: entries.map((obj) => {
        const slug = String(obj.id).split('.').slice(1).join('.');
        return {
          id: obj.id,
          slug,
          name: obj.name,
          category: rigs[obj.id]?.category ?? '',
          renderUrl: `http://127.0.0.1:${port}/${renders}/${slug}.png`,
          bodyUrl: `http://127.0.0.1:${port}/${renders}/${slug}.body.png`,
          hull: obj.parts?.[0]?.hull ?? [],
          rig: rigs[obj.id],
          atlasEntry: atlas.parts?.[obj.id] ?? null,
        };
      }),
      atlasUrl: `http://127.0.0.1:${port}/${outDir}/atlas.png`,
    };
    await page.evaluate(async (data) => {
      const root = document.getElementById('root');
      const checker = 'repeating-conic-gradient(#151922 0% 25%, #1e2430 0% 50%) 50% / 24px 24px';
      root.style.cssText = `font-family: 'DejaVu Sans', Arial, sans-serif; color:#e8edf5; padding:20px; width:2140px; background:${checker};`;
      root.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin:0 6px 14px">
          <div style="font-size:24px;font-weight:700;letter-spacing:.3px">NSTY Pilot 3D — CC0-1.0 orthographic cel-render review</div>
          <div style="font-size:13px;color:#9fb0c8">Quaternius showcase + KayKit Dungeon Remastered · Blender Cycles CPU 16 samples · 2-tone palette · ink outline 1.5% · convex hull ≤ 8 verts</div>
        </div>
        <div id="grid" style="display:grid;grid-template-columns:repeat(2, 1048px);gap:16px"></div>`;
      const grid = document.getElementById('grid');

      async function loadImage(src) {
        return new Promise((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('failed to load ' + src));
          img.src = src;
        });
      }
      const atlasImg = await loadImage(data.atlasUrl);

      for (const obj of data.objects) {
        const cell = document.createElement('div');
        cell.style.cssText = 'background:#10141c;border:1px solid #2a3242;border-radius:10px;padding:12px;';
        cell.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <div style="font-size:16px;font-weight:700">${obj.id} <span style="color:#8fa3bd;font-weight:400">— ${obj.name ?? ''}</span></div>
            <div style="font-size:12px;color:#ffd166;border:1px solid #4a3f20;border-radius:999px;padding:2px 9px">${obj.category || 'pilot'} · CC0-1.0</div>
          </div>
          <div style="display:flex;gap:12px;align-items:flex-start">
            <div style="display:flex;flex-direction:column;align-items:center">
              <div style="width:512px;height:512px;background:${checker};border:1px solid #2a3242;border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden">
                <img src="${obj.renderUrl}" width="512" height="512" style="display:block">
              </div>
              <div style="font-size:11px;color:#9fb0c8;margin-top:4px">512px cel-render (transparent PNG)</div>
            </div>
            <div style="display:flex;flex-direction:column;gap:10px;width:500px">
              <div style="display:flex;gap:12px;align-items:flex-start">
                <div style="display:flex;flex-direction:column;align-items:center">
                  <div style="width:96px;height:96px;background:${checker};border:1px solid #2a3242;border-radius:6px;display:flex;align-items:center;justify-content:center">
                    <canvas id="rt-${obj.id}" width="96" height="96" style="display:block;image-rendering:pixelated"></canvas>
                  </div>
                  <div style="font-size:11px;color:#9fb0c8;margin-top:4px;text-align:center">96px runtime<br>preview</div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:center">
                  <div style="width:160px;height:160px;background:${checker};border:1px solid #2a3242;border-radius:6px;display:flex;align-items:center;justify-content:center;overflow:hidden">
                    <img src="${obj.bodyUrl}" width="160" height="160" style="display:block">
                  </div>
                  <div style="font-size:11px;color:#9fb0c8;margin-top:4px;text-align:center">0-hole body<br>(children hide_render)</div>
                </div>
              </div>
              <div style="display:flex;flex-direction:column;align-items:center">
                <div style="width:220px;height:220px;background:${checker};border:1px solid #2a3242;border-radius:6px;position:relative;overflow:hidden">
                  <canvas id="ov-${obj.id}" width="220" height="220" style="display:block"></canvas>
                </div>
                <div style="font-size:11px;color:#9fb0c8;margin-top:4px">parts + rig pivots (cyan/magenta) + convex hull (amber) + sockets (green)</div>
              </div>
              <div style="font-size:11px;color:#8fa3bd;line-height:1.5">
                hull: ${obj.hull.length} verts · parts: ${obj.rig?.parts?.length ?? 0} · pivots: ${obj.rig?.pivots?.length ?? 0} · sockets: ${obj.rig?.sockets?.length ?? 0}
              </div>
            </div>
          </div>`;
        grid.appendChild(cell);

        // 96px runtime preview drawn from the compiled atlas tile.
        const rt = document.getElementById(`rt-${obj.id}`);
        const rctx = rt.getContext('2d');
        rctx.imageSmoothingEnabled = false;
        if (obj.atlasEntry) {
          const c = obj.atlasEntry.content;
          rctx.drawImage(atlasImg, c.x, c.y, c.w, c.h, 0, 0, 96, 96);
        } else {
          const img = await loadImage(obj.renderUrl);
          rctx.drawImage(img, 0, 0, 96, 96);
        }

        // Parts + rig pivots + convex hull overlay on the 0-hole body.
        const ov = document.getElementById(`ov-${obj.id}`);
        const ctx = ov.getContext('2d');
        const bodyImg = await loadImage(obj.bodyUrl);
        ctx.drawImage(bodyImg, 0, 0, 220, 220);
        // hull in 64-unit tile coords -> overlay pixels.
        if (obj.hull.length >= 3) {
          ctx.beginPath();
          obj.hull.forEach(([hx, hy], i) => {
            const px = 110 + (hx / 64) * 220;
            const py = 110 + (hy / 64) * 220;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          });
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 209, 102, 0.14)';
          ctx.fill();
          ctx.strokeStyle = '#ffd166';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        const rig = obj.rig;
        if (rig) {
          for (const p of rig.parts ?? []) {
            const nx = p.pivotNormalized?.[0] ?? 0.5, ny = p.pivotNormalized?.[1] ?? 0.5;
            const px = nx * 220, py = ny * 220;
            ctx.strokeStyle = p.role === 'body' ? '#3da5d9' : '#e8613c';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(px - 6, py); ctx.lineTo(px + 6, py);
            ctx.moveTo(px, py - 6); ctx.lineTo(px, py + 6);
            ctx.stroke();
            ctx.fillStyle = p.role === 'body' ? '#3da5d9' : '#e8613c';
            ctx.beginPath();
            ctx.arc(px, py, 3.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.font = 'bold 8px monospace';
            ctx.fillStyle = p.role === 'body' ? '#9fd8f5' : '#ffb9a5';
            ctx.fillText(String(p.role || 'part').slice(0, 12), px + 6, py - 4);
          }
          for (const s of rig.sockets ?? []) {
            const n = s.normalized ?? [0.5, 0.5];
            const px = n[0] * 220, py = n[1] * 220;
            ctx.fillStyle = '#5a9e5a';
            ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
            ctx.font = '7px monospace';
            ctx.fillStyle = '#a9e0a9';
            ctx.fillText(String(s.name || '').replace('socket_', ''), px + 5, py + 8);
          }
          for (const p of rig.pivots ?? []) {
            const n = p.normalized ?? [0.5, 0.5];
            ctx.strokeStyle = '#e5989b';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(n[0] * 220, n[1] * 220, 4.5, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
        ctx.strokeStyle = 'rgba(255,255,255,0.22)';
        ctx.lineWidth = 1;
        ctx.strokeRect(0.5, 0.5, 219, 219);
      }
      await document.fonts.ready;
    }, payload);
    await page.waitForTimeout(150);
    fs.mkdirSync(path.dirname(path.resolve(root, out)), { recursive: true });
    const target = path.resolve(root, out);
    const gridEl = page.locator('#root');
    await gridEl.screenshot({ path: target });
    if (reportPath && fs.existsSync(path.resolve(root, reportPath))) {
      const rp = path.resolve(root, reportPath);
      const report = JSON.parse(fs.readFileSync(rp, 'utf8'));
      report.montage = { file: out, bytes: fs.statSync(target).size };
      fs.writeFileSync(rp, JSON.stringify(report, null, 2) + '\n');
    }
    return { out: target, bytes: fs.statSync(target).size };
  } finally {
    await browser.close();
    server.close();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const r = await buildMontage({
      packDir: arg('--pack', 'packs/pilot-3d'),
      outDir: arg('--out-dir', 'dist/packs/pilot-3d'),
      out: arg('--out', 'artifacts/pilot-3d-montage.png'),
      reportPath: arg('--report', 'artifacts/pilot-3d-report.json'),
    });
    console.log(`build_pilot_montage ok: ${r.out} (${r.bytes} bytes)`);
  } catch (e) {
    console.error(`build_pilot_montage FAILED: ${e.message}`);
    process.exit(1);
  }
}
