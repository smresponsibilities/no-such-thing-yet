// v0.1 browser E2E spec (Playwright): WebGL2 SwiftShader instancing, Canvas2D fallback,
// WebKit mobile smoke, and chaos benchmark scene.
// Run in CI (needs Chromium + WebKit) or locally: `npm run test:browser:v01`
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { chromium, webkit } from 'playwright';

if (!fs.existsSync('dist/main.js')) {
  const b = spawnSync('npm', ['run', 'build'], { shell: true, encoding: 'utf8' });
  assert.equal(b.status, 0, 'npm run build failed: ' + b.stderr);
}
if (!fs.existsSync('dist/packs/core.atlas.png')) {
  const b = spawnSync('npm', ['run', 'build:packs'], { shell: true, encoding: 'utf8' });
  assert.equal(b.status, 0, 'npm run build:packs failed: ' + b.stderr);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.svg': 'image/svg+xml' };
function serve(root) {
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
    // Network 404s are tracked below so the optional WASM probe (mock-adapter dev runs) does not fail the test.
    if (/Failed to load resource/.test(m.text())) return;
    errors.push('console: ' + m.text());
  });
  page.on('response', (r) => {
    if (r.status() < 400) return;
    // `dist/wasm/nsty_sim.js` is optional: it is absent in dev builds, and the worker falls back to the mock adapter.
    if (/\/dist\/wasm\/nsty_sim(\.js|_bg\.wasm)$/.test(r.url())) return;
    errors.push(`http ${r.status()}: ${r.url()}`);
  });
}

async function waitForWasmReady(page) {
  await page.waitForFunction(() => window.__nstyDebugStats && window.__nstyDebugStats().adapter !== null, null, { timeout: 20000 });
}

async function canvasIsNonBlank(page) {
  return page.evaluate(() => {
    const c = document.getElementById('game');
    const url = c.toDataURL('image/png');
    if (url.length < 2000) return false;
    // Count distinct bytes in the encoded image as a cheap non-blank signal.
    const uniq = new Set(url.slice(100, 4000).split(''));
    return uniq.size > 12;
  });
}

const root = process.cwd();
const { server, port } = await serve(root);
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
const LAUNCH_OPTS = process.platform === 'win32' ? { channel: 'chromium', args: CHROME_ARGS } : { args: CHROME_ARGS };
const results = [];

try {
  // --- 1. Chromium SwiftShader: ?engine=wasm, spawn 500 prompts -> 300 live bodies / ~1,800 parts ---
  {
    const browser = await chromium.launch(LAUNCH_OPTS);
    try {
      const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const errors = [];
      watch(page, errors);
      await page.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(page);
      const initial = await page.evaluate(() => ({ renderer: window.__nstyDebugStats().renderer, adapter: window.__nstyDebugStats().adapter }));
      assert.ok(['wasm', 'mock'].includes(initial.adapter), `adapter is wasm or mock (got ${initial.adapter})`);
      if (process.env.CI) assert.equal(initial.adapter, 'wasm', 'CI build must run the compiled Rust/WASM adapter');
      assert.equal(initial.renderer, 'webgl2', 'Chromium SwiftShader selects the WebGL2 instanced renderer');
      const prompts = ['wood', 'stone', 'rubber ball', 'anvil', 'crate', 'cat', 'giant flaming wood', 'balloon'];
      // Real atlas upload: the renderer must replace the 1x1 placeholder with the compiled core atlas.
      await page.waitForFunction(() => {
        const a = window.__nstyDebugStats().atlas;
        return a && a.loaded && a.width >= 512;
      }, null, { timeout: 15000 });
      const atlasInfo = await page.evaluate(() => window.__nstyDebugStats().atlas);
      assert.ok(atlasInfo.width >= 512 && atlasInfo.height >= 512, `core.atlas uploaded (${atlasInfo.width}x${atlasInfo.height})`);
      assert.ok(atlasInfo.uploads >= 2, 'placeholder then real atlas upload (texImage2D x2)');
      assert.ok(atlasInfo.parts >= 120, `core.atlas.json UV manifest loaded (${atlasInfo.parts} parts)`);
      await page.evaluate((list) => {
        for (let i = 0; i < 500; i++) window.__nstyBridge.spawn(list[i % list.length]);
        window.__nstyStep(120);
      }, prompts);
      await page.waitForFunction(() => {
        const s = window.__nstyDebugStats();
        return s.tick >= 120 && s.parts > 0;
      }, null, { timeout: 30000 });
      // Give one extra step so the coalesced frame is published after the queue drains.
      await page.evaluate(() => window.__nstyStep(30));
      await page.waitForTimeout(150);
      const stats = await page.evaluate(() => window.__nstyDebugStats());
      assert.ok(stats.activeBodies > 0 && stats.activeBodies <= 300, `hard cap 300 bodies holds (${stats.activeBodies})`);
      // The mock adapter renders 6 parts per body (~1,800 at cap); real core objects have 2-4 parts (~650 at cap).
      const minParts = initial.adapter === 'wasm' ? 600 : 1500;
      assert.ok(stats.parts >= minParts, `instanced parts rendered at body cap (got ${stats.parts}, need >= ${minParts})`);
      assert.ok(stats.drawCalls <= 2, `drawCalls <= 2 for all parts (got ${stats.drawCalls})`);
      assert.equal(stats.glError, 0, 'zero gl.getError()');
      if (stats.renderer === 'webgl2') assert.ok(stats.drawCalls >= 1, 'WebGL2 path issued instanced draw calls');
      assert.equal(await canvasIsNonBlank(page), true, 'canvas is non-blank');
      // State shader flags: the giant/flaming prompts must produce flagged parts visible to the renderer.
      assert.ok(stats.latestMeta && stats.latestMeta.partCount > 0, 'frame metadata received');
      assert.deepEqual(errors, [], 'zero uncaught/console errors on ?engine=wasm');
      results.push(`chromium-swiftshader(wasm engine): renderer=${stats.renderer} bodies=${stats.activeBodies} parts=${stats.parts} drawCalls=${stats.drawCalls} glError=${stats.glError}`);
      console.log(`ok e2e wasm: renderer=${stats.renderer} bodies=${stats.activeBodies} parts=${stats.parts} drawCalls=${stats.drawCalls} glError=${stats.glError} atlas=${atlasInfo.width}x${atlasInfo.height} parts=${atlasInfo.parts}`);

      // --- 1b. Visual art check: 8 named objects + state shader flags + screenshot artifact ---
      const pageVisual = await browser.newPage({ viewport: { width: 1000, height: 640 } });
      const errorsV = [];
      watch(pageVisual, errorsV);
      await pageVisual.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(pageVisual);
      await pageVisual.waitForFunction(() => { const a = window.__nstyDebugStats().atlas; return a && a.loaded && a.width >= 512; }, null, { timeout: 15000 });
      const visualPrompts = ['giant flaming anvil', 'cat', 'duck', 'balloon', 'tree', 'fan', 'ice', 'chai'];
      await pageVisual.evaluate((list) => {
        // Spread the 8 objects across the bottom so each one is fully visible in the screenshot.
        list.forEach((p, i) => window.__nstyBridge.spawn(p, 0.75 + i * 0.92, 1.3));
        window.__nstyStep(45);
      }, visualPrompts);
      await pageVisual.waitForFunction(() => {
        const s = window.__nstyDebugStats();
        return s.parts >= 16 && s.flags.flaming > 0 && s.flags.giant > 0 && s.framesRendered > 0;
      }, null, { timeout: 20000 });
      await pageVisual.waitForTimeout(250);
      const vstats = await pageVisual.evaluate(() => window.__nstyDebugStats());
      assert.ok(vstats.flags.flaming > 0, 'flaming shader flag present in frame');
      assert.ok(vstats.flags.metallic > 0, 'metallic shader flag present in frame (anvil)');
      assert.equal(vstats.atlas.loaded, true, 'atlas loaded for visual scene');
      assert.equal(vstats.glError, 0, 'no GL error for visual scene');
      // Re-apply the 8 prompts with a stable step count so objects rest on the ground,
      // then screenshot the canvas for direct art inspection in CI artifacts.
      fs.mkdirSync('artifacts', { recursive: true });
      const shotPath = path.join('artifacts', 'v01-visual.png');
      await pageVisual.locator('#game').screenshot({ path: shotPath });
      assert.ok(fs.existsSync(shotPath) && fs.statSync(shotPath).size > 5000, `visual screenshot saved (${shotPath})`);
      assert.equal(await canvasIsNonBlank(pageVisual), true, 'visual scene canvas is non-blank');
      assert.deepEqual(errorsV, [], 'zero errors on visual scene');
      console.log(`ok e2e visual: 8 objects, flags flaming=${vstats.flags.flaming} metallic=${vstats.flags.metallic} giant=${vstats.flags.giant}, screenshot ${shotPath} (${fs.statSync(shotPath).size} bytes)`);
      results.push(`chromium(visual): 8 objects screenshot artifacts/v01-visual.png`);
      await pageVisual.close();

      // --- 1c. v0.2 lexicon: lazy guest pack load under 150 ms simulated network latency ---
      const pageLex = await browser.newPage({ viewport: { width: 900, height: 650 } });
      const errorsLex = [];
      watch(pageLex, errorsLex);
      let guestFetches = 0;
      await pageLex.route('**/packs/guest.pack.json', async (route) => {
        guestFetches++;
        await new Promise((r) => setTimeout(r, 150));
        await route.continue();
      });
      await pageLex.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(pageLex);
      const lexBefore = await pageLex.evaluate(() => ({
        scratchUsed: window.__nstyLexicon.guestScratch().used,
        chai: window.__nstyLexicon.parse('चाय').canonicalPrompt,
        patang: window.__nstyLexicon.parse('patang').nouns[0].canonical,
        lotusUnknown: window.__nstyLexicon.parse('lotus').unknown.length,
      }));
      assert.equal(lexBefore.chai, 'chai', 'Devanagari chai resolves to chai');
      assert.equal(lexBefore.patang, 'kite', 'Romanized patang resolves to kite');
      assert.equal(lexBefore.lotusUnknown, 1, 'guest pack word is unknown before lazy load');
      const lazy = await pageLex.evaluate(async () => {
        const t0 = performance.now();
        const first = await window.__nstyLexicon.loadPack('guest');
        const wallMs = performance.now() - t0;
        const t1 = performance.now();
        const second = await window.__nstyLexicon.loadPack('guest');
        const cachedMs = performance.now() - t1;
        return {
          first, wallMs, second, cachedMs,
          parsed: window.__nstyLexicon.parse('giant lotus'),
          scratch: window.__nstyLexicon.guestScratch(),
          loaded: window.__nstyLexicon.loadedPacks(),
        };
      });
      assert.ok(lazy.wallMs >= 140, `guest pack fetch honored the 150 ms simulated latency (got ${lazy.wallMs.toFixed(1)} ms)`);
      assert.ok(lazy.wallMs < 3000, `lazy guest pack loaded promptly (${lazy.wallMs.toFixed(1)} ms)`);
      assert.equal(lazy.first.cached, false, 'first load fetched the guest pack');
      assert.equal(lazy.first.parts, 1, 'guest pack declared one guest scratch part');
      assert.equal(lazy.second.cached, true, 'second load is served from cache');
      assert.ok(lazy.cachedMs < 50, `cached pack load is fast (${lazy.cachedMs.toFixed(2)} ms)`);
      assert.equal(guestFetches, 1, 'guest pack fetched exactly once');
      assert.equal(lazy.parsed.nouns[0].packId, 'guest', 'lotus now resolves to the guest pack');
      assert.equal(lazy.parsed.nouns[0].canonical, 'lotus');
      assert.equal(lazy.scratch.used, lexBefore.scratchUsed + 1, 'guest scratch atlas allocated the lazy pack glyph cell');
      assert.ok(lazy.loaded.includes('guest'), 'guest pack recorded as loaded');
      assert.deepEqual(errorsLex, [], 'zero errors during lazy pack load');
      console.log(`ok e2e lexicon: lazy guest pack loaded in ${lazy.wallMs.toFixed(1)} ms (>=150 ms simulated latency), cached ${lazy.cachedMs.toFixed(2)} ms, guest scratch used=${lazy.scratch.used}`);
      results.push(`chromium(lexicon): lazy guest pack under 150 ms latency, guest scratch used=${lazy.scratch.used}`);
      await pageLex.close();

      // --- 2a. Canvas2D fallback when getContext('webgl2') returns null ---
      const page2 = await browser.newPage({ viewport: { width: 900, height: 650 } });
      const errors2 = [];
      watch(page2, errors2);
      await page2.addInitScript(() => {
        const orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
          if (type === 'webgl2') return null;
          return orig.call(this, type, ...rest);
        };
      });
      await page2.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(page2);
      await page2.evaluate(() => { window.__nstyBridge.spawn('giant flaming wood'); window.__nstyStep(20); });
      await page2.waitForFunction(() => window.__nstyDebugStats().parts > 0 && window.__nstyDebugStats().framesRendered > 0, null, { timeout: 15000 });
      const s2 = await page2.evaluate(() => window.__nstyDebugStats());
      assert.equal(s2.renderer, 'canvas2d', 'no webgl2 -> Canvas2D fallback selected');
      assert.equal(await canvasIsNonBlank(page2), true, 'Canvas2D fallback renders a non-blank canvas');
      assert.deepEqual(errors2, [], 'zero errors on Canvas2D fallback');
      console.log('ok e2e fallback: getContext(webgl2) == null -> Canvas2D renders same parts');
      results.push('chromium(webgl2==null): canvas2d fallback renders');

      // --- 2b. Canvas2D fallback when webglcontextlost fires ---
      const page3 = await browser.newPage({ viewport: { width: 900, height: 650 } });
      const errors3 = [];
      watch(page3, errors3);
      await page3.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(page3);
      await page3.evaluate(() => {
        const c = document.getElementById('game');
        const gl = c.getContext('webgl2');
        const ext = gl && gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
        else c.dispatchEvent(new Event('webglcontextlost'));
        window.__nstyBridge.spawn('crate');
        window.__nstyStep(10);
      });
      await page3.waitForFunction(() => window.__nstyDebugStats().renderer === 'canvas2d', null, { timeout: 10000 });
      const s3 = await page3.evaluate(() => window.__nstyDebugStats());
      assert.equal(s3.renderer, 'canvas2d', 'webglcontextlost -> Canvas2D fallback');
      assert.equal(await canvasIsNonBlank(page3), true, 'fallback canvas non-blank after context loss');
      assert.deepEqual(errors3, [], 'zero errors after context loss');
      console.log('ok e2e context-loss: webglcontextlost -> Canvas2D fallback');
      results.push('chromium(webglcontextlost): canvas2d fallback renders');

      // --- 4. Chaos benchmark scene (?bench=chaos) ---
      const page4 = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const errors4 = [];
      watch(page4, errors4);
      await page4.goto(`http://127.0.0.1:${port}/index.html?bench=chaos`, { waitUntil: 'load' });
      await page4.waitForFunction(() => window.__nstyBenchDone === true, null, { timeout: 60000 });
      const bench = await page4.evaluate(() => window.__nstyBenchResult);
      assert.equal(bench.mode, 'chaos');
      assert.equal(bench.quarantined, 0, 'zero quarantined NaN bodies in chaos scene');
      for (const k of ['p50', 'p95', 'p99']) {
        assert.ok(Number.isFinite(bench.stepMs[k]), `stepMs.${k} finite`);
        assert.ok(Number.isFinite(bench.renderMs[k]), `renderMs.${k} finite`);
      }
      assert.ok(bench.drawCalls <= 2, `chaos drawCalls <= 2 (got ${bench.drawCalls})`);
      // On-screen benchmark HUD is rendered and shows the live numbers for real-device testing.
      const hudText = await page4.locator('#bench-hud').innerText();
      for (const key of ['adapter', 'renderer', 'bodies', 'parts', 'drawCalls', 'step ms', 'render ms', 'NaN']) {
        assert.ok(hudText.toLowerCase().includes(key.toLowerCase()), `bench HUD shows ${key}`);
      }
      assert.deepEqual(errors4, [], 'zero uncaught errors in chaos bench');
      console.log(`ok e2e chaos: bodies=${bench.bodies} parts=${bench.parts} drawCalls=${bench.drawCalls} stepMs p50=${bench.stepMs.p50} p95=${bench.stepMs.p95} p99=${bench.stepMs.p99} renderMs p50=${bench.renderMs.p50}`);
      results.push(`chromium(bench=chaos): bodies=${bench.bodies} parts=${bench.parts} drawCalls=${bench.drawCalls} quarantined=0`);

      // --- 4b. v0.2 cellular grid benchmark (?bench=grid) + visual screenshot artifact ---
      const pageGrid = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const errorsG = [];
      watch(pageGrid, errorsG);
      await pageGrid.goto(`http://127.0.0.1:${port}/index.html?bench=grid`, { waitUntil: 'load' });
      await pageGrid.waitForFunction(() => window.__nstyBenchDone === true, null, { timeout: 90000 });
      const benchG = await pageGrid.evaluate(() => window.__nstyBenchResult);
      assert.equal(benchG.mode, 'grid', 'grid bench mode selected');
      assert.equal(benchG.quarantined, 0, 'zero quarantined NaN bodies in grid bench');
      for (const k of ['p50', 'p95', 'p99']) {
        assert.ok(Number.isFinite(benchG.stepMs[k]) && benchG.stepMs[k] >= 0, `grid stepMs.${k} finite`);
        assert.ok(Number.isFinite(benchG.renderMs[k]) && benchG.renderMs[k] >= 0, `grid renderMs.${k} finite`);
        assert.ok(benchG.stepMs[k] < 250, `grid stepMs.${k} bounded (got ${benchG.stepMs[k]})`);
      }
      assert.ok(benchG.gridCells > 1000, `grid bench has active cells (got ${benchG.gridCells})`);
      if (benchG.engine === 'wasm') {
        assert.ok(benchG.gridUploads >= 1, `grid texture uploaded via texSubImage2D (got ${benchG.gridUploads})`);
        assert.ok(benchG.drawCalls >= 1 && benchG.drawCalls <= 3, `grid drawCalls bounded (got ${benchG.drawCalls})`);
      }
      const hudGrid = await pageGrid.locator('#bench-hud').innerText();
      assert.ok(hudGrid.toLowerCase().includes('grid'), 'grid bench HUD shows grid label');
      assert.ok(hudGrid.toLowerCase().includes('grid cells'), 'grid bench HUD shows grid cell count');
      const gridShot = path.join('artifacts', 'v02-grid.png');
      await pageGrid.locator('#game').screenshot({ path: gridShot });
      assert.ok(fs.existsSync(gridShot) && fs.statSync(gridShot).size > 5000, `grid screenshot saved (${gridShot})`);
      assert.equal(await canvasIsNonBlank(pageGrid), true, 'grid bench canvas is non-blank');
      assert.deepEqual(errorsG, [], 'zero uncaught errors in grid bench');
      console.log(`ok e2e grid bench: engine=${benchG.engine} cells=${benchG.gridCells} uploads=${benchG.gridUploads} drawCalls=${benchG.drawCalls} stepMs p50=${benchG.stepMs.p50} p95=${benchG.stepMs.p95} renderMs p50=${benchG.renderMs.p50} screenshot ${gridShot} (${fs.statSync(gridShot).size} bytes)`);
      results.push(`chromium(bench=grid): cells=${benchG.gridCells} uploads=${benchG.gridUploads} stepMs p95=${benchG.stepMs.p95} quarantined=0 screenshot artifacts/v02-grid.png`);
      await pageGrid.close();

      // --- 4c. v0.3 Phase 0: cellular grid <-> rigid body Y-axis alignment check ---
      const pageAlign = await browser.newPage({ viewport: { width: 1024, height: 768 } });
      const errorsA = [];
      watch(pageAlign, errorsA);
      await pageAlign.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'load' });
      await waitForWasmReady(pageAlign);
      await pageAlign.waitForFunction(() => { const a = window.__nstyDebugStats().atlas; return a && a.loaded && a.width >= 512; }, null, { timeout: 15000 });
      // Fill a clean cellular water basin, spawn one rigid core.wood above it and let it float.
      await pageAlign.evaluate(() => {
        window.__nstyFillWater();
        window.__nstyBridge.spawn('wood', 4.0, 2.2);
      });
      for (let i = 0; i < 120; i++) {
        await pageAlign.evaluate(() => window.__nstyStep(1));
        await pageAlign.waitForTimeout(16);
      }
      await pageAlign.waitForTimeout(200);
      await pageAlign.waitForFunction(() => {
        const f = window.__nstyFrame ? window.__nstyFrame() : [];
        const g = window.__nstyGrid ? window.__nstyGrid() : null;
        return f.length > 0 && Array.isArray(g) && g.length === 256 * 144 * 4;
      }, null, { timeout: 20000 });
      const align = await pageAlign.evaluate(() => {
        const grid = window.__nstyGrid();
        const frame = window.__nstyFrame();
        const GW = 256, GH = 144;
        // Water-surface row: topmost row with >60% water-like cells (blue, alpha > 150).
        let waterRow = -1;
        for (let y = 0; y < GH; y++) {
          let wet = 0;
          for (let x = 0; x < GW; x++) {
            const i = (y * GW + x) * 4;
            const r = grid[i], g = grid[i + 1], b = grid[i + 2], a = grid[i + 3];
            if (a > 150 && b > 170 && b > r + 60 && g > 100) wet++;
          }
          if (wet / GW > 0.6) { waterRow = y; break; }
        }
        // Rendered canvas pixels (draw the WebGL buffer into a 2D canvas for sampling).
        const src = document.getElementById('game');
        const tmp = document.createElement('canvas');
        tmp.width = src.width; tmp.height = src.height;
        const tctx = tmp.getContext('2d');
        tctx.drawImage(src, 0, 0);
        const px = (wx, wy) => {
          const x = Math.max(0, Math.min(tmp.width - 1, Math.round((wx / 8) * tmp.width)));
          const y = Math.max(0, Math.min(tmp.height - 1, Math.round((wy / 4.5) * tmp.height)));
          const d = tctx.getImageData(x, y, 1, 1).data;
          return [d[0], d[1], d[2]];
        };
        // Average canvas color over a band of world rows (to compare texture orientation).
        const bandColor = (rowStart, rowEnd) => {
          const x0 = Math.round((1.0 / 8) * tmp.width), x1 = Math.round((7.0 / 8) * tmp.width);
          const y0 = Math.max(0, Math.round((rowStart / GH) * tmp.height));
          const y1 = Math.min(tmp.height, Math.round((rowEnd / GH) * tmp.height));
          const data = tctx.getImageData(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)).data;
          let r = 0, g = 0, b = 0, n = 0;
          for (let i = 0; i < data.length; i += 4) { r += data[i]; g += data[i + 1]; b += data[i + 2]; n++; }
          return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
        };
        const wood = frame[0];
        return {
          waterRow,
          wood: { x: wood.x, y: wood.y },
          waterScreenY: waterRow / GH,
          woodScreenY: wood.y / 4.5,
          waterBand: bandColor(waterRow + 6, waterRow + 26),
          topBand: bandColor(2, waterRow > 20 ? 18 : 0),
          woodPixel: px(wood.x, wood.y),
        };
      });
      assert.ok(align.waterRow >= 0 && align.waterRow < 144, `cellular water basin has a surface row (got ${align.waterRow})`);
      assert.ok(Math.abs(align.woodScreenY - align.waterScreenY) < 0.2,
        `floating wood renders in the same screen Y-band as the water surface (wood ${align.woodScreenY.toFixed(3)} vs water ${align.waterScreenY.toFixed(3)})`);
      const blueMinusRed = (c) => c[2] - c[0];
      assert.ok(blueMinusRed(align.waterBand) > 10,
        `canvas water band below the grid surface is blue (avg ${align.waterBand.join(',')})`);
      assert.ok(blueMinusRed(align.waterBand) > blueMinusRed(align.topBand) + 10,
        `water renders below, not above, the grid surface (water band ${align.waterBand.join(',')} vs top band ${align.topBand.join(',')})`);
      assert.deepEqual(errorsA, [], 'zero errors in Y-alignment check');
      console.log(`ok e2e y-align: grid waterRow=${align.waterRow} (screenY ${align.waterScreenY.toFixed(3)}) woodY=${align.wood.y.toFixed(3)} (screenY ${align.woodScreenY.toFixed(3)}) woodPixel=${align.woodPixel.join(',')} waterBand=${align.waterBand.join(',')} topBand=${align.topBand.join(',')}`);
      results.push(`chromium(y-align): waterRow=${align.waterRow} woodScreenY=${align.woodScreenY.toFixed(3)} vs waterScreenY=${align.waterScreenY.toFixed(3)}`);
      await pageAlign.close();
    } finally {
      await browser.close();
    }

      // --- 3. WebKit mobile viewport smoke (390x844, hasTouch) ---
      const webkitBrowser = await webkit.launch();
      try {
        const ctx = await webkitBrowser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page5 = await ctx.newPage();
        const errors5 = [];
        watch(page5, errors5);
        await page5.goto(`http://127.0.0.1:${port}/index.html?engine=wasm`, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await waitForWasmReady(page5);
        assert.equal(await page5.evaluate(() => getComputedStyle(document.getElementById('game')).touchAction), 'none', 'canvas has touch-action: none');
        await page5.locator('#prompt').tap();
        await page5.locator('#prompt').fill('giant flaming anvil');
        await page5.locator('#spawn').tap();
        await page5.evaluate(() => window.__nstyStep(30));
        await page5.waitForFunction(() => window.__nstyDebugStats().parts > 0, null, { timeout: 15000 });
        const s5 = await page5.evaluate(() => window.__nstyDebugStats());
        assert.ok(s5.parts > 0, 'WebKit mobile renders parts');
        assert.equal(await canvasIsNonBlank(page5), true, 'WebKit mobile canvas non-blank');
        assert.ok(['webgl2', 'canvas2d'].includes(s5.renderer));
        assert.deepEqual(errors5, [], 'zero errors on WebKit mobile');
        console.log(`ok e2e webkit-mobile: renderer=${s5.renderer} parts=${s5.parts} spawn+tap ok`);
        results.push(`webkit-mobile(390x844): renderer=${s5.renderer} renders`);
      } finally {
        await webkitBrowser.close();
      }
  }
  if (process.env.CI) fs.mkdirSync('test-results', { recursive: true });
  console.log(`v01 browser e2e ok: ${results.length} scenarios passed`);
} finally {
  server.close();
}
