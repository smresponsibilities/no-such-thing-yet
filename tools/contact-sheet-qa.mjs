#!/usr/bin/env node
// NSTY-302: automated visual + physics contact-sheet QA for pack objects.
// Usage:
//   node tools/contact-sheet-qa.mjs --all
//   node tools/contact-sheet-qa.mjs --changed
//   node tools/contact-sheet-qa.mjs --ids core.wood,core.anvil
//   node tools/contact-sheet-qa.mjs --fixtures [--static]
// Renders a labeled PNG contact sheet (0.5x / 1x / 2x + collider hulls + COM crosshairs)
// and runs a deterministic 180-tick WASM arena test (gravity drop, fire contact, water basin).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { PALETTE } from './generate-parts.mjs';
import { isConvexCCW, hasSelfIntersection } from './pack-compiler.mjs';

export const QA_CODES = {
  COM_OUTSIDE_BBOX: 'COM_OUTSIDE_BBOX',
  HULL_SELF_INTERSECTING: 'HULL_SELF_INTERSECTING',
  HULL_NON_CONVEX: 'HULL_NON_CONVEX',
  DETACHED_PART: 'DETACHED_PART',
  EXPLODING_JOINT: 'EXPLODING_JOINT',
  PART_CLIPPING: 'PART_CLIPPING',
  VELOCITY_EXPLOSION: 'VELOCITY_EXPLOSION',
  NAN_QUARANTINE: 'NAN_QUARANTINE',
  WASM_SPAWN_FAILED: 'WASM_SPAWN_FAILED',
};

export const QA_LIMITS = {
  GAP_METERS: 0.08,
  MAX_SPEED_MPS: 100,
  MAX_JOINT_SCALE: 8,
  MAX_JOINT_REACH_M: 1.0,
  TICKS: 180,
};

const TILE_METERS = 0.44; // 64px kit tile at scale 1 ≈ 0.44 m (matches sim export size)
let PART_MANIFEST = null;
try {
  PART_MANIFEST = new Map(JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts.map((p) => [p.id, p]));
} catch { PART_MANIFEST = null; }
let COLLIDERS = null;
try {
  COLLIDERS = JSON.parse(fs.readFileSync('dist/packs/core.colliders.json', 'utf8')).parts ?? {};
} catch { COLLIDERS = {}; }

/** Static geometry / budget checks for one pack object. */
export function staticCheckObject(obj) {
  const errors = [];
  const id = obj?.id ?? '(unknown)';
  const parts = Array.isArray(obj?.parts) ? obj.parts : [];
  const err = (code, message, where = id) => errors.push({ code, objectId: id, where, message });
  const geo = [];
  const centers = [];
  parts.forEach((p, i) => {
    const def = PART_MANIFEST?.get(p.part);
    const b = def?.bounds ?? { x: 0, y: 0, w: 64, h: 64 };
    const scale = typeof p.scale === 'number' && p.scale > 0 ? p.scale : 1;
    const sizeX = (b.w / 64) * TILE_METERS * scale;
    const sizeY = (b.h / 64) * TILE_METERS * scale;
    const pos = Array.isArray(p.pos) ? p.pos : [0, 0];
    centers.push([pos[0] / 100, pos[1] / 100]);
    let hullPieces = [];
    if (Array.isArray(p.hull)) {
      const pts = p.hull.filter((v) => Array.isArray(v) && Number.isFinite(v[0]) && Number.isFinite(v[1]));
      if (pts.length !== p.hull.length || pts.length < 3) {
        err(QA_CODES.HULL_NON_CONVEX, `parts[${i}] custom hull needs >= 3 finite vertices`, `${id} parts[${i}]`);
      } else if (hasSelfIntersection(pts)) {
        err(QA_CODES.HULL_SELF_INTERSECTING, `parts[${i}] hull self-intersects`, `${id} parts[${i}]`);
      } else if (!isConvexCCW(pts)) {
        err(QA_CODES.HULL_NON_CONVEX, `parts[${i}] hull is not strictly convex CCW`, `${id} parts[${i}]`);
      }
      hullPieces = [pts];
    } else {
      const pieces = COLLIDERS?.[p.part]?.pieces;
      if (Array.isArray(pieces) && pieces.length) {
        hullPieces = pieces.map((pc) => pc.vertices);
        for (const v of hullPieces) {
          if (hasSelfIntersection(v)) err(QA_CODES.HULL_SELF_INTERSECTING, `parts[${i}] kit hull self-intersects`, `${id} parts[${i}]`);
          else if (!isConvexCCW(v)) err(QA_CODES.HULL_NON_CONVEX, `parts[${i}] kit hull is not convex CCW`, `${id} parts[${i}]`);
        }
      } else {
        hullPieces = [[[b.x - b.w / 2, b.y - b.h / 2], [b.x + b.w / 2, b.y - b.h / 2], [b.x + b.w / 2, b.y + b.h / 2], [b.x - b.w / 2, b.y + b.h / 2]]];
      }
    }
    geo.push({
      part: p.part,
      color: typeof p.color === 'string' && p.color in PALETTE ? p.color : 'stone_gray',
      center: [pos[0] / 100, pos[1] / 100],
      scale,
      size: [sizeX, sizeY],
      radius: 0.5 * Math.max(sizeX, sizeY, TILE_METERS * scale * 0.5),
      hull: hullPieces,
      joint: p.joint ?? null,
    });
  });

  // Bounding box + center of mass.
  if (geo.length) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const g of geo) {
      minX = Math.min(minX, g.center[0] - g.size[0] / 2);
      maxX = Math.max(maxX, g.center[0] + g.size[0] / 2);
      minY = Math.min(minY, g.center[1] - g.size[1] / 2);
      maxY = Math.max(maxY, g.center[1] + g.size[1] / 2);
    }
    let com;
    if (Array.isArray(obj.com) && obj.com.length === 2 && Number.isFinite(obj.com[0]) && Number.isFinite(obj.com[1])) {
      com = [obj.com[0] / 100, obj.com[1] / 100];
    } else {
      com = [geo.reduce((s, g) => s + g.center[0], 0) / geo.length, geo.reduce((s, g) => s + g.center[1], 0) / geo.length];
    }
    const eps = 1e-6;
    if (com[0] < minX - eps || com[0] > maxX + eps || com[1] < minY - eps || com[1] > maxY + eps) {
      err(QA_CODES.COM_OUTSIDE_BBOX, `center of mass [${com[0].toFixed(2)}, ${com[1].toFixed(2)}] m is outside bbox [${minX.toFixed(2)}..${maxX.toFixed(2)}, ${minY.toFixed(2)}..${maxY.toFixed(2)}]`);
    }
    // Detached / floating parts (gap > 0.08 m from every other part).
    if (geo.length > 1) {
      for (let i = 0; i < geo.length; i++) {
        let minGap = Infinity;
        for (let j = 0; j < geo.length; j++) {
          if (i === j) continue;
          const dx = geo[i].center[0] - geo[j].center[0];
          const dy = geo[i].center[1] - geo[j].center[1];
          const gap = Math.hypot(dx, dy) - (geo[i].radius + geo[j].radius);
          minGap = Math.min(minGap, gap);
        }
        if (minGap > QA_LIMITS.GAP_METERS) {
          err(QA_CODES.DETACHED_PART, `parts[${i}] (${geo[i].part}) floats ${minGap.toFixed(3)} m from the body (max ${QA_LIMITS.GAP_METERS} m)`, `${id} parts[${i}]`);
        }
      }
      // Excessive clipping: two exactly coincident, identically sized parts duplicate each other.
      for (let i = 0; i < geo.length; i++) {
        for (let j = i + 1; j < geo.length; j++) {
          const a = geo[i], b = geo[j];
          const sameCenter = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) < 1e-6;
          const sameSize = Math.abs(a.size[0] - b.size[0]) < 1e-6 && Math.abs(a.size[1] - b.size[1]) < 1e-6;
          if (sameCenter && sameSize && a.part !== b.part) {
            err(QA_CODES.PART_CLIPPING, `parts[${i}] and parts[${j}] fully clip each other`, `${id} parts[${i}]`);
          }
        }
      }
    }
    // Unstable / exploding joints: joined sub-part with extreme scale or unreachable joint offset.
    for (let i = 0; i < geo.length; i++) {
      if (!geo[i].joint) continue;
      if (geo[i].scale > QA_LIMITS.MAX_JOINT_SCALE) {
        err(QA_CODES.EXPLODING_JOINT, `joined parts[${i}] scale ${geo[i].scale} exceeds stable joint torque limit (${QA_LIMITS.MAX_JOINT_SCALE})`, `${id} parts[${i}]`);
      }
      if (i > 0) {
        const reach = Math.hypot(geo[i].center[0] - geo[0].center[0], geo[i].center[1] - geo[0].center[1]);
        if (reach > QA_LIMITS.MAX_JOINT_REACH_M) {
          err(QA_CODES.EXPLODING_JOINT, `joined parts[${i}] anchor is ${reach.toFixed(2)} m from parts[0] (max ${QA_LIMITS.MAX_JOINT_REACH_M} m)`, `${id} parts[${i}]`);
        }
      }
    }
    return {
      errors,
      visual: {
        id,
        com,
        parts: geo.map((g) => ({ part: g.part, color: g.color, center: g.center, scale: g.scale, hull: g.hull })),
      },
    };
  }
  err(QA_CODES.HULL_NON_CONVEX, 'object has no parts');
  return { errors, visual: { id, com: [0, 0], parts: [] } };
}

export function collectObjects(paths) {
  const out = [];
  for (const p of paths) {
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const f of fs.readdirSync(p).sort()) {
        const full = path.join(p, f);
        if (!fs.statSync(full).isDirectory() && !f.endsWith('.json')) continue;
        out.push(...collectObjects([full]));
      }
    } else {
      // Earth/pilot pack meta files are not object files.
      const rel = p.split(path.sep).join('/');
      if (/(^|\/)packs\/earth\/.+\/(manifest|aliases|situations)\.json$/.test(rel)) continue;
      if (/(^|\/)packs\/pilot-3d\/renders\//.test(rel)) continue;
      if (/(^|\/)packs\/pilot-3d\/[^/]+\.rig\.json$/.test(rel)) continue;
      if (/(^|\/)packs\/pilot-3d\/(manifest|aliases|situations|parts|atlas)(\.[a-z0-9]+)?\.json$/.test(rel)) continue;
      const doc = JSON.parse(fs.readFileSync(p, 'utf8'));
      const list = Array.isArray(doc) ? doc : [doc];
      for (const o of list) out.push({ file: p, obj: o });
    }
  }
  return out;
}

function changedPaths() {
  for (const base of ['origin/main', 'main', 'HEAD~1']) {
    const r = spawnSync('git', ['diff', '--name-only', `${base}...HEAD`], { encoding: 'utf8' });
    if (r.status === 0) return r.stdout.split('\n').filter(Boolean);
  }
  return [];
}

async function runBrowser(items, sheetPath, { skipSheet = false } = {}) {
  const { chromium } = await import('playwright');
  const root = process.cwd();
  const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent((req.url || '/').split('?')[0]);
    if (url === '/__qa.html') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html><body style="margin:0;background:#fff"><canvas id="sheet"></canvas></body></html>');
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
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`http://127.0.0.1:${port}/__qa.html`, { waitUntil: 'load' });
    const payload = items.map((it) => ({ id: it.obj.id, obj: it.obj }));
    const arena = await page.evaluate(async ({ payload, ticks }) => {
      const mod = await import('/dist/wasm/nsty_sim.js');
      await (mod.default ?? (async () => undefined))();
      const SimHandle = mod.SimHandle ?? mod.default?.SimHandle;
      if (!SimHandle) throw new Error('SimHandle missing (run npm run build:wasm)');
      const results = {};
      const runScenario = (obj, id, mode) => {
        const h = new SimHandle(42, '');
        try {
          h.register_objects_json(JSON.stringify([obj]));
          if (mode === 'water') h.fill_water_basin();
          if (mode === 'drop') h.spawn_object_at(id, 4.0, 0.8);
          else if (mode === 'fire') { h.spawn_object_at(id, 3.0, 3.6); h.request_spawn_at('fire', 3.9, 3.6); }
          else if (mode === 'water') h.spawn_object_at(id, 4.0, 3.0);
          h.step();
          let prev = null;
          let maxSpeed = 0;
          let finite = true;
          let minY = Infinity, maxY = -Infinity, finalY = 0;
          for (let t = 0; t < ticks; t++) {
            h.step();
            const f = h.frame();
            // Slots 9 and 10 are packed tint/flag bit patterns (not numeric floats).
            for (let k = 0; k < f.length; k++) {
              const slot = k % 12;
              if (slot === 9 || slot === 10) continue;
              if (!Number.isFinite(f[k])) { finite = false; break; }
            }
            const n = Math.floor(f.length / 12);
            const cur = [];
            for (let i = 0; i < n; i++) {
              const x = f[i * 12], y = f[i * 12 + 1];
              cur.push([x, y]);
              if (mode === 'water' && i === 0) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); finalY = y; }
            }
            if (prev && prev.length === cur.length) {
              for (let i = 0; i < cur.length; i++) {
                const d = Math.hypot(cur[i][0] - prev[i][0], cur[i][1] - prev[i][1]);
                maxSpeed = Math.max(maxSpeed, d * 60);
              }
            }
            prev = cur;
          }
          const st = JSON.parse(h.stats_json());
          return { maxSpeed: Math.round(maxSpeed * 100) / 100, finite, quarantined: st.quarantined, parts: Math.floor(h.frame().length / 12), minY: mode === 'water' ? Math.round(minY * 1000) / 1000 : undefined, finalY: mode === 'water' ? Math.round(finalY * 1000) / 1000 : undefined };
        } finally {
          h.free?.();
        }
      };
      for (const it of payload) {
        try {
          results[it.id] = {
            drop: runScenario(it.obj, it.id, 'drop'),
            fire: runScenario(it.obj, it.id, 'fire'),
            water: runScenario(it.obj, it.id, 'water'),
          };
        } catch (e) {
          results[it.id] = { error: String(e) };
        }
      }
      return results;
    }, { payload, ticks: QA_LIMITS.TICKS });

    const arenaErrors = new Map();
    for (const it of items) {
      const id = it.obj.id;
      const r = arena[id];
      const errs = [];
      if (!r || r.error) {
        errs.push({ code: QA_CODES.WASM_SPAWN_FAILED, objectId: id, where: id, message: r?.error ?? 'no arena result' });
      } else {
        for (const mode of ['drop', 'fire', 'water']) {
          const s = r[mode];
          if (s.quarantined > 0) errs.push({ code: QA_CODES.NAN_QUARANTINE, objectId: id, where: `${id} ${mode}`, message: `${s.quarantined} NaN body quarantine event(s) in ${mode} arena` });
          if (!s.finite) errs.push({ code: QA_CODES.NAN_QUARANTINE, objectId: id, where: `${id} ${mode}`, message: `non-finite frame value in ${mode} arena` });
          if (s.maxSpeed > QA_LIMITS.MAX_SPEED_MPS) errs.push({ code: QA_CODES.VELOCITY_EXPLOSION, objectId: id, where: `${id} ${mode}`, message: `part speed ${s.maxSpeed} m/s exceeds ${QA_LIMITS.MAX_SPEED_MPS} m/s in ${mode} arena` });
        }
      }
      arenaErrors.set(id, errs);
    }

    if (!skipSheet) {
      const sheetItems = items.map((it) => ({
        visual: it.visual,
        codes: [...new Set([...it.errors, ...(arenaErrors.get(it.obj.id) ?? [])].map((e) => e.code))],
        arena: arena[it.obj.id],
      }));
      await page.evaluate(({ sheetItems, palette }) => {
        const cols = Math.min(8, Math.max(1, sheetItems.length));
        const rows = Math.ceil(sheetItems.length / cols);
        const CELL_W = 200, CELL_H = 172, HEAD = 36;
        const canvas = document.getElementById('sheet');
        canvas.width = cols * CELL_W;
        canvas.height = HEAD + rows * CELL_H;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#1b1b1b';
        ctx.font = 'bold 15px sans-serif';
        ctx.fillText(`NSTY contact-sheet QA — ${sheetItems.length} objects × 0.5x / 1x / 2x (hull + COM crosshair)`, 12, 23);
        sheetItems.forEach((it, idx) => {
          const cx0 = (idx % cols) * CELL_W;
          const cy0 = HEAD + Math.floor(idx / cols) * CELL_H;
          const ok = it.codes.length === 0;
          ctx.fillStyle = ok ? '#f5fbf5' : '#fff1f1';
          ctx.fillRect(cx0 + 2, cy0 + 2, CELL_W - 4, CELL_H - 4);
          ctx.strokeStyle = ok ? '#4d9a4d' : '#c0392b';
          ctx.lineWidth = 2;
          ctx.strokeRect(cx0 + 2, cy0 + 2, CELL_W - 4, CELL_H - 4);
          ctx.fillStyle = '#1b1b1b';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(it.visual.id.slice(0, 28), cx0 + 8, cy0 + 16);
          ctx.font = '10px sans-serif';
          ctx.fillStyle = ok ? '#2d6a2d' : '#b02020';
          ctx.fillText(ok ? 'PASS' : it.codes.join(','), cx0 + 8, cy0 + 30);
          const scales = [0.5, 1, 2];
          scales.forEach((s, si) => {
            const bx = cx0 + 34 + si * 62;
            const by = cy0 + 68;
            const pxPerMeter = 22;
            ctx.save();
            ctx.beginPath();
            ctx.rect(cx0 + 4 + si * 66, cy0 + 34, 64, 92);
            ctx.clip();
            for (const p of it.visual.parts) {
              const fill = palette[p.color] ?? '#8d99ae';
              const relX = (p.center[0] - it.visual.com[0]) * s * pxPerMeter;
              const relY = (p.center[1] - it.visual.com[1]) * s * pxPerMeter;
              for (const piece of p.hull) {
                ctx.beginPath();
                piece.forEach((v, vi) => {
                  const vx = bx + relX + (v[0] / 64) * 0.44 * p.scale * s * pxPerMeter;
                  const vy = by + relY + (v[1] / 64) * 0.44 * p.scale * s * pxPerMeter;
                  if (vi === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
                });
                ctx.closePath();
                ctx.fillStyle = fill + '99';
                ctx.fill();
                ctx.strokeStyle = '#1b1b1b';
                ctx.lineWidth = 1;
                ctx.stroke();
              }
            }
            ctx.restore();
            // COM crosshair at the silhouette origin (relative to COM).
            ctx.strokeStyle = '#d62828';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(bx - 6, by); ctx.lineTo(bx + 6, by);
            ctx.moveTo(bx, by - 6); ctx.lineTo(bx, by + 6);
            ctx.stroke();
            ctx.fillStyle = '#666';
            ctx.font = '8px sans-serif';
            ctx.fillText(`${s}x`, cx0 + 26 + si * 62, cy0 + 128);
          });
          if (it.arena && !it.arena.error) {
            ctx.fillStyle = '#555';
            ctx.font = '8px monospace';
            ctx.fillText(`vmax ${Math.max(it.arena.drop.maxSpeed, it.arena.fire.maxSpeed, it.arena.water.maxSpeed)} m/s  waterY ${it.arena.water.finalY}`, cx0 + 8, cy0 + CELL_H - 8);
          }
        });
      }, { sheetItems, palette: PALETTE });
      fs.mkdirSync(path.dirname(sheetPath), { recursive: true });
      await page.locator('#sheet').screenshot({ path: sheetPath });
    }
    if (errors.length) throw new Error('QA page errors: ' + errors.join('; '));
    return { arenaErrors, arenaResults: new Map(Object.entries(arena)) };
  } finally {
    await browser.close();
    server.close();
  }
}

export async function runQa({ objects, sheetPath, jsonPath, browser = true }) {
  const items = [];
  for (const { file, obj } of objects) {
    const { errors, visual } = staticCheckObject(obj);
    items.push({ file, obj, errors, visual });
  }
  let arenaErrors = new Map();
  let arenaResults = new Map();
  let sheetWritten = false;
  if (browser) {
    try {
      const out = await runBrowser(items, sheetPath);
      arenaErrors = out.arenaErrors;
      arenaResults = out.arenaResults;
      sheetWritten = true;
    } catch (e) {
      throw new Error(`QA browser/WASM arena failed: ${e.message}`);
    }
  }
  const report = {
    schemaVersion: 1,
    ticks: QA_LIMITS.TICKS,
    arenaRan: browser,
    sheet: browser ? sheetPath : null,
    objects: items.map((it) => {
      const errors = [...it.errors, ...(arenaErrors.get(it.obj.id) ?? [])];
      const arena = arenaResults.get(it.obj.id);
      let metrics = null;
      if (browser) {
        const codes = new Set(errors.map((e) => e.code));
        const maxSpeed = arena && !arena.error
          ? Math.max(arena.drop?.maxSpeed ?? 0, arena.fire?.maxSpeed ?? 0, arena.water?.maxSpeed ?? 0)
          : null;
        metrics = {
          comOk: !codes.has(QA_CODES.COM_OUTSIDE_BBOX),
          hullsOk: !codes.has(QA_CODES.HULL_NON_CONVEX) && !codes.has(QA_CODES.HULL_SELF_INTERSECTING) && !codes.has(QA_CODES.DETACHED_PART) && !codes.has(QA_CODES.PART_CLIPPING),
          nanOk: !codes.has(QA_CODES.NAN_QUARANTINE),
          maxSpeed,
          arenaOk: !codes.has(QA_CODES.NAN_QUARANTINE) && !codes.has(QA_CODES.VELOCITY_EXPLOSION) && !codes.has(QA_CODES.WASM_SPAWN_FAILED),
        };
      }
      return { id: it.obj.id, file: it.file, ok: errors.length === 0, errors, metrics, arena: browser ? undefined : 'skipped' };
    }),
  };
  report.totals = {
    objects: report.objects.length,
    passed: report.objects.filter((o) => o.ok).length,
    failed: report.objects.filter((o) => !o.ok).length,
    codes: [...new Set(report.objects.flatMap((o) => o.errors.map((e) => e.code)))].sort(),
  };
  if (jsonPath) {
    fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
    fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n');
  }
  return { report, sheetWritten };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const fixtures = args.includes('--fixtures');
  const staticOnly = args.includes('--static') || args.includes('--no-browser');
  const idsIdx = args.indexOf('--ids');
  const ids = idsIdx >= 0 ? (args[idsIdx + 1] || '').split(',').map((s) => s.trim()).filter(Boolean) : null;
  const outIdx = args.indexOf('--out');
  const jsonIdx = args.indexOf('--json');
  let sourcePaths;
  if (fixtures) sourcePaths = ['tests/fixtures/bad-qa'];
  else if (ids) sourcePaths = ['packs'];
  else if (args.includes('--changed')) {
    const changed = changedPaths();
    const packFiles = changed.filter((f) => f.startsWith('packs/') && f.endsWith('.json') && fs.existsSync(f));
    if (changed.some((f) => f.startsWith('parts/')) || packFiles.length === 0) sourcePaths = ['packs'];
    else sourcePaths = packFiles;
  } else sourcePaths = ['packs'];
  let objects = collectObjects(sourcePaths);
  if (ids) objects = objects.filter((it) => ids.includes(it.obj.id));
  if (!objects.length) {
    console.log('qa:contact-sheet: no objects matched');
    process.exit(1);
  }
  const sheetPath = outIdx >= 0 ? args[outIdx + 1] : fixtures ? 'artifacts/contact-sheet-fixtures.png' : 'artifacts/contact-sheet.png';
  const jsonPath = jsonIdx >= 0 ? args[jsonIdx + 1] : fixtures ? 'artifacts/contact-sheet-fixtures.json' : 'artifacts/contact-sheet.json';
  const { report, sheetWritten } = await runQa({ objects, sheetPath, jsonPath, browser: !staticOnly });
  for (const o of report.objects) {
    if (o.ok) continue;
    for (const e of o.errors) console.log(`${e.where}: ${e.code} — ${e.message}`);
  }
  console.log(`qa:contact-sheet: ${report.totals.passed}/${report.totals.objects} objects passed, ${report.totals.failed} failed${report.arenaRan ? `, ${QA_LIMITS.TICKS}-tick arena ran` : ' (static only)'}${sheetWritten ? `, sheet ${sheetPath}` : ''}${jsonPath ? `, report ${jsonPath}` : ''}`);
  process.exit(report.totals.failed ? 1 : 0);
}
