// Browser-level checks for NSTY-010.3 (mobile WebKit touch) and NSTY-011.1 (itch relative bundle).
// Run with: npm run test:browser   (needs `npx playwright install chromium webkit` and system libs)
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';

function serve(root) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.gif': 'image/gif', '.css': 'text/css' };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
    if (rel === 'favicon.ico') { res.writeHead(204); res.end(); return; }
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

function watch(page, errors) {
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + String(e)));
}

const root = process.cwd();

// --- NSTY-010.3: mobile WebKit (390x844, hasTouch) spawn + drag ---
{
  const { server, port } = await serve(root);
  const browser = await webkit.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
    const title = await page.title();
    assert.ok(title.length <= 60, `title stays unclipped on mobile SERPs (${title.length} chars): ${title}`);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('game')).touchAction), 'none', 'canvas has touch-action: none');
    assert.ok(await page.evaluate(() => document.querySelector('meta[name="viewport"]')?.content.includes('width=device-width')), 'responsive viewport meta');
    await page.locator('#prompt').tap();
    await page.locator('#prompt').fill('giant flaming anvil');
    await page.locator('#spawn').tap();
    await page.waitForFunction(() => window.__nsty && window.__nsty.world.objs.length > 0);
    await page.evaluate(() => window.__nsty.step(20));
    const before = await page.evaluate(() => { const o = window.__nsty.world.objs[0]; return { x: o.x, y: o.y }; });
    await page.locator('#game').scrollIntoViewIfNeeded();
    const box = await page.locator('#game').boundingBox();
    const toClient = p => ({ x: box.x + p.x * box.width / 800, y: box.y + p.y * box.height / 450 });
    const c0 = toClient(before), c1 = toClient({ x: before.x + 140, y: before.y - 60 });
    await page.mouse.move(c0.x, c0.y);
    await page.mouse.down();
    await page.mouse.move(c1.x, c1.y, { steps: 10 });
    await page.mouse.up();
    const after = await page.evaluate(() => { const o = window.__nsty.world.objs[0]; return { x: o.x, y: o.y }; });
    assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 5, `drag moves body (delta=${Math.hypot(after.x - before.x, after.y - before.y).toFixed(1)})`);
    assert.deepEqual(errors, [], 'zero console errors on WebKit mobile');
    console.log('ok browser webkit-mobile: title, viewport, touch-action, spawn, drag, zero errors');
  } finally {
    await browser.close();
    server.close();
  }
}

// --- NSTY-011.1: dist-itch.zip unzipped under /sub/path/ in Chromium and WebKit ---
{
  const build = spawnSync(process.execPath, ['tools/build-itch.mjs'], { encoding: 'utf8' });
  assert.equal(build.status, 0, 'build-itch failed: ' + build.stderr);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-itch-browser-'));
  const nested = path.join(tmp, 'sub', 'path');
  fs.mkdirSync(nested, { recursive: true });
  let unzip = spawnSync('unzip', ['-q', '-o', path.resolve('dist-itch.zip'), '-d', nested], { encoding: 'utf8' });
  if (unzip.error && unzip.error.code === 'ENOENT') {
    unzip = spawnSync('tar', ['-xf', path.resolve('dist-itch.zip'), '-C', nested], { encoding: 'utf8' });
  }
  assert.equal(unzip.status, 0, 'unzip failed: ' + (unzip.stderr || unzip.error?.message));
  const { server, port } = await serve(tmp);
  try {
    for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
      const browser = await type.launch(name === 'chromium' && process.platform === 'win32' ? { channel: 'chromium' } : {});
      try {
        const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
        const errors = [], bad = [];
        watch(page, errors);
        page.on('response', r => { if (r.status() >= 400) bad.push(r.status() + ' ' + r.url()); });
        page.on('requestfailed', r => bad.push('failed ' + r.url()));
        await page.goto(`http://127.0.0.1:${port}/sub/path/index.html`, { waitUntil: 'load' });
        await page.locator('#prompt').fill('giant flaming anvil');
        await page.locator('#spawn').click();
        await page.waitForFunction(() => window.__nsty && window.__nsty.world.objs.length > 0);
        await page.evaluate(() => window.__nsty.step(120));
        const state = await page.evaluate(() => ({ n: window.__nsty.world.objs.length, finite: window.__nsty.world.objs.every(o => Number.isFinite(o.x + o.y + o.vx + o.vy)) }));
        assert.ok(state.n > 0 && state.finite, `${name}: bundle spawns and simulates`);
        assert.deepEqual(bad, [], `${name}: zero 404/failed requests`);
        assert.deepEqual(errors, [], `${name}: zero console errors`);
        console.log(`ok browser itch ${name}: nested sub-path, zero 404, spawn+simulate pass`);
      } finally { await browser.close(); }
    }
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
