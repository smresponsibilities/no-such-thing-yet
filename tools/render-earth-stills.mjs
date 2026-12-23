#!/usr/bin/env node
// NSTY-405: render deterministic proof stills for the presskit from real WAsm runs.
// Usage: node tools/render-earth-stills.mjs  (needs dist/wasm + dist/packs built)
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
const root = process.cwd();

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
    const file = path.join(root, rel || 'index.html');
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const SCENES = [
  {
    file: 'press/stills/india-monsoon.png',
    query: 'country=in',
    seed: 1101,
    spawns: [
      ['giant flaming auto rickshaw', 1.1, 3.4],
      ['monsoon cloud', 4.0, 1.0],
      ['banyan', 6.8, 3.2],
      ['chai', 2.6, 3.7],
      ['diya', 3.5, 3.8],
      ['samosa', 5.2, 3.9],
      ['patang', 5.9, 1.4],
    ],
    steps: 70,
  },
  {
    file: 'press/stills/antarctica-freeze.png',
    query: 'continent=antarctica',
    seed: 707,
    spawns: [
      ['penguin', 1.4, 3.8],
      ['igloo', 2.6, 2.6],
      ['glacier block', 4.2, 2.2],
      ['snow sled', 5.6, 3.8],
      ['ice pick', 6.6, 3.5],
      ['snow pile', 0.9, 2.0],
    ],
    steps: 70,
  },
  {
    file: 'press/stills/africa-savanna.png',
    query: 'continent=africa',
    seed: 202,
    spawns: [
      ['baobab', 1.3, 2.4],
      ['camel', 3.0, 3.8],
      ['acacia', 5.6, 2.2],
      ['lion', 4.3, 3.8],
      ['djembe drum', 6.4, 3.8],
      ['spear', 2.2, 3.8],
      ['flaming gourd', 6.9, 3.2],
    ],
    steps: 70,
  },
];

const { server, port } = await serve();
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
try {
  for (const scene of SCENES) {
    const context = await browser.newContext({ viewport: { width: 900, height: 620 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${port}/index.html?engine=wasm&${scene.query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__nstyDebugStats && window.__nstyDebugStats().adapter === 'wasm', null, { timeout: 30000 });
    await page.waitForFunction(() => {
      const a = window.__nstyDebugStats().atlas;
      const r = window.__nstyDebugStats().region;
      return a && a.loaded && r && r.atlas && r.atlas.loaded;
    }, null, { timeout: 20000 });
    await page.evaluate(({ spawns }) => {
      window.__nstyBridge.clear(42);
      for (const [prompt, x, y] of spawns) window.__nstyBridge.spawn(prompt, x, y);
      window.__nstyStep(2);
    }, scene);
    await page.waitForFunction(() => window.__nstyDebugStats().tick >= 2, null, { timeout: 15000 });
    await page.evaluate(({ steps }) => window.__nstyStep(steps), scene);
    await page.waitForFunction((n) => window.__nstyDebugStats().tick >= n + 2, scene.steps, { timeout: 30000 });
    await page.waitForTimeout(250);
    const stats = await page.evaluate(() => {
      const s = window.__nstyDebugStats();
      return { tick: s.tick, bodies: s.activeBodies, parts: s.parts, region: s.region?.packId, adapter: s.adapter };
    });
    assert.equal(stats.adapter, 'wasm', `${scene.file}: real wasm adapter`);
    assert.ok(stats.bodies >= scene.spawns.length, `${scene.file}: spawned bodies visible (${stats.bodies})`);
    assert.ok(stats.parts > 0, `${scene.file}: parts rendered`);
    assert.deepEqual(errors, [], `${scene.file}: zero console errors`);
    fs.mkdirSync(path.dirname(scene.file), { recursive: true });
    await page.locator('#game').screenshot({ path: scene.file });
    console.log(`still ${scene.file}: region=${stats.region} tick=${stats.tick} bodies=${stats.bodies} parts=${stats.parts}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
