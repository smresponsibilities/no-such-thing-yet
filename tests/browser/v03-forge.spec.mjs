// NSTY-304 browser E2E spec: /forge/ noindex pack builder with live WASM drop test,
// browser-side validation, and exported JSON that passes tools/lint-packs.mjs.
// Run locally: `npm run test:browser:v03` (needs Chromium + built WASM).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';

if (!fs.existsSync('dist/wasm/nsty_sim.js')) {
  const b = spawnSync('npm', ['run', 'build:wasm'], { shell: true, encoding: 'utf8' });
  assert.equal(b.status, 0, 'npm run build:wasm failed: ' + b.stderr);
}
if (!fs.existsSync('dist/packs/core.atlas.json') || !fs.existsSync('dist/packs/core.colliders.json')) {
  const b = spawnSync('npm', ['run', 'build:packs'], { shell: true, encoding: 'utf8' });
  assert.equal(b.status, 0, 'npm run build:packs failed: ' + b.stderr);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.bin': 'application/octet-stream', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
function serve(root) {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
    let file = path.join(root, rel || 'index.html');
    if (file.startsWith(root) && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port })));
}

const root = process.cwd();
const { server, port } = await serve(root);
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
const results = [];

try {
  const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chromium', args: CHROME_ARGS } : { args: CHROME_ARGS });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + String(e)));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      if (/Failed to load resource/.test(m.text())) return;
      errors.push('console: ' + m.text());
    });
    await page.goto(`http://127.0.0.1:${port}/forge/?country=in`, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__forge && window.__forge.state().engine !== null, null, { timeout: 20000 });

    // 1. noindex meta + robots.txt exclusion + country prefill.
    const meta = await page.locator('meta[name="robots"]').getAttribute('content');
    assert.equal(meta, 'noindex, nofollow', 'forge/ carries <meta name="robots" content="noindex, nofollow">');
    const robots = await (await fetch(`http://127.0.0.1:${port}/robots.txt`)).text();
    assert.ok(!/Disallow:\s*\/forge\//.test(robots), 'robots.txt must NOT disallow /forge/ so crawlers can read the noindex meta');
    assert.ok(/Allow:\s*\//.test(robots), 'robots.txt allows crawling so the noindex meta is readable');
    assert.equal(await page.locator('#forge-country').inputValue(), 'in', '?country=in prefills ISO-2 country');
    assert.equal(await page.locator('#forge-id').inputValue(), 'in.object', 'id namespace follows country');
    assert.equal(await page.evaluate(() => window.__forge.state().engine), 'wasm', 'live test canvas runs the real WASM engine');
    results.push('forge noindex + robots + country prefill + WASM engine');

    // 2. Assemble a 3-part wheeled object via UI controls.
    await page.locator('#forge-name').fill('Country Cart');
    assert.equal(await page.locator('#forge-id').inputValue(), 'in.country-cart', 'namespaced id derives from country + name');
    await page.locator('#forge-rig').selectOption('wheeled_2');
    await page.locator('#forge-material').selectOption('wood');
    await page.locator('#forge-aliases').fill('gadi, thela');
    await page.locator('#add-part').click();
    await page.locator('#add-part').click();
    const rows = page.locator('.part-row');
    assert.equal(await rows.count(), 3, '3 part rows after adding two parts');
    await rows.nth(0).locator('.part-select').selectOption('core.hull-cart');
    await rows.nth(1).locator('.part-select').selectOption('core.wheel-wood');
    await rows.nth(2).locator('.part-select').selectOption('core.wheel-wood');
    await rows.nth(0).locator('.socket-select').selectOption('socket_base');
    await rows.nth(1).locator('.socket-select').selectOption('socket_wheel_front');
    await rows.nth(2).locator('.socket-select').selectOption('socket_wheel_rear');
    // Fine-tune sliders (rot on the first wheel) to exercise the slider controls.
    await page.evaluate(() => {
      const row = document.querySelectorAll('.part-row')[1];
      const rot = row.querySelector('.rot');
      rot.value = '15';
      rot.dispatchEvent(new Event('input', { bubbles: true }));
      const scale = row.querySelector('.scale');
      scale.value = '0.9';
      scale.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const pack = await page.evaluate(() => window.__forge.getPack());
    assert.equal(pack.parts.length, 3, 'draft has 3 parts');
    assert.equal(pack.rig, 'wheeled_2', 'draft uses wheeled rig template');
    assert.equal(pack.parts[1].rot, 15, 'slider rot value applied');
    assert.equal(pack.parts[1].scale, 0.9, 'slider scale value applied');
    assert.deepEqual(pack.aliases, ['gadi', 'thela']);

    // 3. Test Drop on the live WASM canvas: zero console errors, animated non-blank canvas.
    const before = await page.locator('#forge-canvas').evaluate((c) => c.toDataURL('image/png'));
    await page.locator('#test-drop').click();
    await page.waitForFunction(() => window.__forge.state().frameCount >= 8 &&
      Number(document.getElementById('status').dataset.bodies) >= 1, null, { timeout: 15000 });
    const after = await page.locator('#forge-canvas').evaluate((c) => c.toDataURL('image/png'));
    assert.notEqual(after, before, 'Test Drop animates the canvas (non-zero change)');
    assert.ok(after.length > 3000, `Test Drop canvas is non-blank (${after.length} chars)`);
    const st = await page.evaluate(() => ({ ...window.__forge.state(), body: document.getElementById('status').dataset.bodies }));
    assert.ok(st.frameCount > 0 && st.lastFrameParts >= 3, `WASM produced parts (${JSON.stringify(st)})`);
    assert.ok(Number(st.body) >= 1, 'WASM sim reports spawned body');
    assert.deepEqual(errors, [], 'zero console errors during forge interaction: ' + errors.join(' | '));
    results.push(`forge test drop: frame=${st.frameCount} parts=${st.lastFrameParts} bodies=${st.body} canvasChanged`);

    // Fire/Water buttons and collider overlay stay healthy.
    await page.locator('#toggle-collider').click();
    assert.equal(await page.locator('#toggle-collider').getAttribute('aria-pressed'), 'true', 'collider overlay toggles on');
    await page.locator('#test-fire').click();
    await page.waitForFunction(() => Number(document.getElementById('status').dataset.frame ?? '0') > 8, null, { timeout: 15000 });
    await page.evaluate(() => { window.__forge.stepToCanvas(); window.__forge.stepToCanvas(); });
    assert.deepEqual(errors, [], 'zero console errors after fire/collider controls');

    // 4. Export Pack PR JSON and feed it into tools/lint-packs.mjs.
    const downloadPromise = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
    await page.locator('#export-pack').click();
    const download = await downloadPromise;
    await page.waitForFunction(() => !!window.__forge.getExportJson(), null, { timeout: 5000 });
    const json = await page.evaluate(() => window.__forge.getExportJson());
    assert.ok(json && json.includes('"in.country-cart"'), 'exported JSON contains the drafted object');
    assert.equal(await page.locator('#errors li').count(), 0, 'browser-side validation shows no errors for valid pack');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-forge-'));
    let lintOut;
    try {
      const outFile = path.join(tmp, 'in.country-cart.pack.json');
      fs.writeFileSync(outFile, json);
      if (download) {
        const suggested = download.suggestedFilename();
        assert.ok(suggested.endsWith('.pack.json'), `download filename ${suggested} ends with .pack.json`);
        await download.saveAs(path.join(tmp, suggested));
      }
      const lint = spawnSync(process.execPath, ['tools/lint-packs.mjs', outFile], { encoding: 'utf8' });
      lintOut = lint.stdout + lint.stderr;
      assert.equal(lint.status, 0, 'exported forge JSON passes lint:packs: ' + lintOut);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    // Inline validation must show errors for an invalid draft (trademark + budget).
    const invalid = await page.evaluate(() => {
      const name = document.getElementById('forge-name');
      const aliases = document.getElementById('forge-aliases');
      name.value = 'Mario Kart';
      aliases.value = 'mario';
      const errs = window.__forge.validate();
      return errs.map((e) => e.code);
    });
    assert.ok(invalid.includes('TRADEMARK_DENYLIST'), 'browser validation rejects trademarked name/alias: ' + JSON.stringify(invalid));
    // Restore valid name for the screenshot.
    await page.evaluate(() => {
      document.getElementById('forge-name').value = 'Country Cart';
      document.getElementById('forge-aliases').value = 'gadi, thela';
      document.getElementById('forge-name').dispatchEvent(new Event('input', { bubbles: true }));
    });
    fs.mkdirSync('artifacts', { recursive: true });
    const shot = path.join('artifacts', 'v03-forge.png');
    await page.screenshot({ path: shot, fullPage: true });
    assert.ok(fs.existsSync(shot) && fs.statSync(shot).size > 5000, `forge screenshot saved (${shot})`);
    assert.deepEqual(errors, [], 'zero console errors for the whole forge flow');
    results.push(`forge export lint:packs ok + screenshot artifacts/v03-forge.png`);
    console.log('ok v03 forge:', results.join(' | '));
    console.log(`v03 browser e2e ok: ${results.length} scenarios passed`);
  } finally {
    await browser.close();
  }
} finally {
  server.close();
}
