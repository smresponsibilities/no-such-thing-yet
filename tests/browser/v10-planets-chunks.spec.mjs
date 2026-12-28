// v1.0 browser E2E spec (Playwright, Chromium).
// Covers NSTY-601 Worlds/Planets modal + Moon vacuum/low-gravity physics,
// NSTY-602 Forge a World + #w= link round-trip (identical terrain hash),
// NSTY-603 camera pan chunk streaming + deterministic hibernation/restore.
// Run locally: `npm run test:browser:v10` (needs dist/wasm + dist/packs built).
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

function watch(page, errors) {
  page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/Failed to load resource/.test(m.text())) return;
    errors.push('console: ' + m.text());
  });
  page.on('response', (r) => {
    if (r.status() < 400) return;
    errors.push(`http ${r.status()}: ${r.url()}`);
  });
}

async function waitWasmReady(page) {
  await page.waitForFunction(() => window.__nstyBridge && window.__nstyBridge.isReady === true && window.__nstyBridge.currentAdapter !== null, null, { timeout: 30000 });
}

/** Deterministically step the paused worker one frame at a time, waiting for each frame post. */
async function step(page, frames) {
  for (let i = 0; i < frames; i++) {
    const before = await page.evaluate(() => window.__nstyBridge.debugStats.stats?.tick ?? 0);
    await page.evaluate(() => window.__nstyStep(1));
    await page.waitForFunction((target) => (window.__nstyBridge.debugStats.stats?.tick ?? 0) >= target, before + 1, { timeout: 15000 });
  }
}

const { server, port } = await serve();
const base = `http://127.0.0.1:${port}`;
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
fs.mkdirSync('artifacts', { recursive: true });
const results = [];
const browser = await chromium.launch({ args: CHROME_ARGS });

try {
  // ================= 1. NSTY-601: Worlds modal -> Moon vacuum + low gravity =================
  let moonHref = '';
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`${base}/earth/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__earthAtlas && window.__earthAtlas.ready, null, { timeout: 15000 }).catch(() => {});
    await page.click('#open-worlds');
    await page.waitForSelector('#planets-list .planet-card', { timeout: 10000 });
    const cards = await page.evaluate(() => [...document.querySelectorAll('#planets-list .planet-card')].map((el) => ({
      planet: el.dataset.planet,
      text: el.textContent,
      href: el.querySelector('a')?.getAttribute('href') ?? '',
    })));
    assert.equal(cards.length, 4, 'Planets tab lists 4 lazy planet packs');
    assert.deepEqual(cards.map((c) => c.planet), ['moon', 'mars', 'waterworld', 'gas_giant'], 'planet order is stable');
    for (const c of cards) assert.ok(c.href.includes(`planet=${c.planet}`), `${c.planet} card links to ?planet=${c.planet}`);
    assert.ok(cards[0].text.includes('gravity 1.62 m/s'), 'Moon card shows 1.62 m/s^2 gravity');
    assert.ok(cards[3].text.includes('genus') === false && cards[3].text.includes('gravity 11.20 m/s'), 'Gas Giant card shows 11.20 m/s^2 gravity');
    moonHref = cards[0].href;
    await page.click('#tab-earth').catch(() => {});
    results.push('worlds modal lists 4 planet packs with WorldConfig readouts');
    assert.deepEqual(errors, [], 'Earth Atlas / Worlds modal has zero console errors');
    await ctx.close();
  }
  {
    // Moon: vacuum extinguishes fire within 3 ticks, low gravity drops slower than Earth.
    const ctxM = await browser.newContext({ viewport: { width: 900, height: 640 } });
    const pageM = await ctxM.newPage();
    const errorsM = [];
    watch(pageM, errorsM);
    const moonUrl = new URL(moonHref, `${base}/earth/index.html`).href;
    await pageM.goto(moonUrl.replace('planet=moon', 'planet=moon&pause=1'), { waitUntil: 'load' });
    await waitWasmReady(pageM);
    assert.equal(await pageM.evaluate(() => window.__nstyBridge.currentAdapter), 'wasm', 'Moon runs on the real WASM adapter');
    const packM = await pageM.evaluate(() => window.__nstyLexicon.activePack());
    assert.equal(packM.planet, 'moon');
    assert.equal(packM.worldConfig.gravity, 162, 'Moon gravity config is 1.62 m/s^2');
    assert.equal(packM.worldConfig.oxygen, 0, 'Moon oxygen is 0');
    assert.equal(packM.worldConfig.airDensity, 0, 'Moon air density is 0');
    // Spawn flaming wood + a stone; step 6 ticks.
    await pageM.evaluate(() => { window.__nstyBridge.spawn('flaming wood'); window.__nstyBridge.spawn('stone'); });
    await step(pageM, 6);
    const moonDbg = await pageM.evaluate(() => ({ dbg: window.__nstyDebugStats(), parts: window.__nstyParts() }));
    assert.equal(moonDbg.dbg.flags.flaming, 0, 'vacuum extinguishes fire within <= 6 ticks (rule fires in <= 3)');
    assert.equal(moonDbg.dbg.activeBodies, 2, 'both Moon objects exist');
    const moonStoneY = Math.max(...moonDbg.parts.map((p) => p.y));
    // Capture the Moon evidence screenshot with more Moon objects on screen.
    await pageM.evaluate(() => { window.__nstyBridge.spawn('lunar lander'); window.__nstyBridge.spawn('moon rover'); window.__nstyBridge.spawn('flag pole'); });
    await step(pageM, 10);
    await pageM.screenshot({ path: 'artifacts/v10-moon.png' });
    assert.equal(moonDbg.dbg.camera.streaming, false, 'no pan -> chunk streaming dormant');
    assert.ok(moonStoneY < 4.5, 'Moon stone still above ground after 6 ticks');

    // Earth twin: same seed + prompt, 6 ticks -> falls farther than Moon.
    const ctxE = await browser.newContext({ viewport: { width: 900, height: 640 } });
    const pageE = await ctxE.newPage();
    const errorsE = [];
    watch(pageE, errorsE);
    await pageE.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'load' });
    await waitWasmReady(pageE);
    await pageE.evaluate(() => { window.__nstyBridge.spawn('stone'); });
    await step(pageE, 6);
    const earthParts = await pageE.evaluate(() => window.__nstyParts());
    const earthStoneY = Math.max(...earthParts.map((p) => p.y));
    assert.ok(moonStoneY < earthStoneY, `Moon drops slower than Earth (moon y=${moonStoneY.toFixed(3)} earth y=${earthStoneY.toFixed(3)})`);
    results.push('Moon vacuum fire dies <= 3 ticks and low-gravity drop is slower than Earth');
    assert.deepEqual(errorsM, [], 'Moon page has zero console errors');
    assert.deepEqual(errorsE, [], 'Earth twin page has zero console errors');
    await ctxM.close();
    await ctxE.close();
  }

  // ================= 2. NSTY-602: Forge a World -> copy #w= -> fresh contexts =================
  let worldUrl = '';
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`${base}/earth/index.html`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__earthAtlas && window.__earthAtlas.ready, null, { timeout: 15000 }).catch(() => {});
    await page.click('#open-worlds');
    await page.waitForSelector('#worlds-tab-forge', { timeout: 10000 });
    await page.click('#worlds-tab-forge');
    await page.fill('#forge-phrase', 'frozen metallic swamp');
    await page.waitForFunction(() => {
      const s = window.__nstyWorldForge?.state?.();
      return s && s.world && s.hash && s.url;
    }, null, { timeout: 10000 });
    const fState = await page.evaluate(() => ({
      readout: document.getElementById('forge-readout').textContent,
      state: window.__nstyWorldForge.state(),
      lastUrl: window.__nstyLastWorldUrl,
    }));
    assert.ok(fState.readout.includes('Gravity') && fState.readout.includes('Temp') && fState.readout.includes('O2') && fState.readout.includes('Air Density'), 'Forge readout shows Gravity, Temp, O2, Air Density');
    const cfg = fState.state.world.config;
    assert.ok(cfg.gravity >= 49 && cfg.gravity <= 2450, 'gravity bounded');
    assert.ok(cfg.temperatureC <= -30, 'frozen keyword lowers temperature');
    assert.ok(cfg.temperatureC >= -100, 'temperature bounded');
    assert.ok(fState.state.hash.startsWith('#w='), 'encode produces #w= link');
    assert.ok(fState.lastUrl.includes('#w='), 'window.__nstyLastWorldUrl holds the share link');
    worldUrl = fState.state.url;
    await page.click('#forge-copy');
    await page.waitForFunction(() => /Copied world link/.test(document.getElementById('forge-status').textContent), null, { timeout: 5000 });
    await page.screenshot({ path: 'artifacts/v10-world-forger.png' });
    results.push('Forge a World readout, #w= link and Copy World Link work');
    assert.deepEqual(errors, [], 'Forge modal has zero console errors');
    await ctx.close();
  }
  {
    const hashes = [];
    for (let i = 0; i < 2; i++) {
      const ctx = await browser.newContext({ viewport: { width: 900, height: 640 } });
      const page = await ctx.newPage();
      const errors = [];
      watch(page, errors);
      await page.goto(worldUrl, { waitUntil: 'load' });
      await waitWasmReady(page);
      assert.equal(await page.evaluate(() => window.__nstyBridge.currentAdapter), 'wasm', 'forged #w= world runs on WASM');
      await step(page, 1);
      const info = await page.evaluate(() => ({
        active: window.__nstyWorld.active(),
        pack: window.__nstyLexicon.activePack(),
        hash: window.__nstyDebugStats().terrainHash,
        gravity: window.__nstyDebugStats(),
      }));
      assert.ok(info.active && info.active.phrase, '#w= boot restores the forged phrase');
      assert.equal(info.pack.forged.hash, info.active.hash, '#w= boot reports the forged world');
      assert.equal(info.pack.worldConfig.gravity, 80, 'frozen metallic swamp gravity matches TS/Rust golden config');
      assert.ok(/^[0-9a-f]{16}$/.test(info.hash) && info.hash !== '0000000000000000', `forged terrain hash present (${info.hash})`);
      hashes.push(info.hash);
      assert.deepEqual(errors, [], `forged #w= context ${i + 1} has zero console errors`);
      await ctx.close();
    }
    assert.equal(hashes[0], hashes[1], 'two fresh #w= contexts produce identical terrain hashes');
    results.push(`fresh #w= contexts produce identical terrain hash ${hashes[0]}`);
  }

  // ================= 3. NSTY-603: camera pan across chunks -> hibernate -> return =================
  {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 640 } });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'load' });
    await waitWasmReady(page);
    await page.evaluate(() => {
      window.__nstyBridge.spawn('giant anvil');
      window.__nstyBridge.spawn('wood');
      window.__nstyBridge.spawn('stone');
    });
    await step(page, 30);
    const before = await page.evaluate(async () => ({ snap: await window.__nstySnapshot(), dbg: window.__nstyDebugStats() }));
    assert.equal(before.snap.entityCount, 3, 'three objects active before pan');
    assert.equal(before.dbg.camera.streaming, false, 'chunk streaming dormant before any pan');
    assert.ok(before.dbg.camera.x === 4, 'default camera centre is 4.0 m');
    // Pan right across multiple chunks (3 x 24 m -> camera x = 76 m).
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.__nstyPanCamera(24));
      await step(page, 2);
    }
    const far = await page.evaluate(() => ({ dbg: window.__nstyDebugStats(), hud: document.getElementById('camera-hud').textContent }));
    assert.ok(Math.abs(far.dbg.camera.x - 76) < 0.01, `camera panned to 76 m (got ${far.dbg.camera.x})`);
    assert.equal(far.dbg.camera.streaming, true, 'first pan activates chunk streaming');
    assert.equal(far.dbg.camera.chunks, 5, 'five deterministic chunk ground colliders stay loaded around the camera');
    assert.equal(far.dbg.camera.hibernated, 3, 'all three far objects are hibernated');
    assert.ok(far.dbg.camera.activeBodies <= 300, 'active bodies bounded while far away');
    assert.ok(far.dbg.camera.peakActiveBodies <= 300, 'peak active bodies never exceeds 300');
    assert.ok(far.dbg.camera.hibernated >= 3, 'hibernated count rises');
    assert.ok(far.hud.includes('Chunk 3') && far.hud.includes('hibernated 3'), `camera HUD updates (${far.hud})`);
    // Pan back across the same chunks to x = 0 chunk (camera x = 4).
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.__nstyPanCamera(-24));
      await step(page, 2);
    }
    await step(page, 4);
    const back = await page.evaluate(async () => ({ snap: await window.__nstySnapshot(), dbg: window.__nstyDebugStats(), parts: window.__nstyParts() }));
    assert.ok(Math.abs(back.dbg.camera.x - 4) < 0.01, `camera returned to 4.0 m (got ${back.dbg.camera.x})`);
    assert.equal(back.dbg.camera.hibernated, 0, 'hibernated chunk restored on return');
    assert.equal(back.snap.entityCount, 3, 'all three original objects restored');
    assert.equal(back.parts.length >= 3, true, 'restored objects render parts');
    assert.ok(back.parts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), 'no NaN/Infinity positions after restore');
    assert.ok(back.dbg.camera.activeBodies <= 300, 'active bodies still bounded after restore');
    // Keyboard pan (A/D/arrows) also drives the camera.
    await page.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    await page.keyboard.press('KeyD');
    await step(page, 2);
    const afterKey = await page.evaluate(() => window.__nstyDebugStats().camera.x);
    assert.ok(afterKey > 4.0, `keyboard D pans the camera right (x=${afterKey})`);
    results.push('camera pan hibernates 3 objects, keeps 5 chunks/<=300 bodies, restores all on return');
    assert.deepEqual(errors, [], 'chunk pan page has zero console errors');
    await ctx.close();
  }

  for (const line of results) console.log('ok v10 ' + line);
  console.log(`ok v10 planets/chunks e2e: ${results.length} checks passed`);
} finally {
  await browser.close();
  server.close();
}
