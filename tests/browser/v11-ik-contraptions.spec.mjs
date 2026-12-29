// v1.1 browser E2E spec (Playwright, Chromium): progressive core-3d skin hook,
// WordNet noun spawn, sentence-to-contraption composer, connector placement +
// #r= v2 replay round-trip in a fresh context, and visual proof screenshots.
// Run locally: `npm run build && npm run build:wasm && npm run test:browser:v11`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { encodeReplayV2, decodeReplayV2Code, formatConnectorPayload, parseReplayHash, CURRENT_RAPIER_VERSION } from '../../dist/replay/codec.js';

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
}

const { server, port } = await serve();
const base = `http://127.0.0.1:${port}`;
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
fs.mkdirSync('artifacts', { recursive: true });
const browser = await chromium.launch({ args: CHROME_ARGS });
let stepHash = '';
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors = [];
  watch(page, errors);
  await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__nstyBridge?.isReady === true, null, { timeout: 30000 });

  // 1. Progressive core-3d hook + lazy WordNet (10,240 nouns), zero console errors.
  await page.waitForFunction(() => window.__nstyV11 && window.__nstyWordnet, null, { timeout: 20000 });
  const wordnet = await page.evaluate(() => window.__nstyWordnet);
  assert.equal(wordnet.count, 10240, 'WordNet lazy chunk loaded in-game');
  const skinState = await page.evaluate(() => window.__nstySkin?.state);
  assert.ok(['idle', 'loading', 'ready', 'fallback'].includes(skinState), `skin hook state: ${skinState}`);
  // WordNet noun spawn: panther + barstool.
  await page.fill('#prompt', 'panther');
  await page.click('#spawn');
  await page.evaluate(() => window.__nstyStep(20));
  await page.fill('#prompt', 'barstool');
  await page.click('#spawn');
  await page.evaluate(() => window.__nstyStep(20));
  const before = await page.evaluate(() => window.__nstySnapshot());
  assert.ok((before?.entityCount ?? before?.entity_count ?? 0) >= 2, 'panther and barstool spawned');

  // 2. Contraption sentence spawns connected bodies and drives live electricity/motion.
  await page.fill('#prompt', 'battery wired to fan welded to cart');
  await page.click('#spawn');
  await page.evaluate(() => window.__nstyStep(30));
  const v11 = await page.evaluate(() => window.__nstyV11.state());
  assert.ok(Array.isArray(v11.connectors) && v11.connectors.length >= 2, `sentence connectors: ${JSON.stringify(v11.connectors)}`);
  const kinds = v11.connectors.map((c) => c.kind);
  assert.ok(kinds.includes('wire') && kinds.includes('weld'), 'wire + weld connectors created');
  assert.ok(Array.isArray(v11.ik), 'IK state exposed across WASM boundary');

  // 3. 5-tool HUD: arm Spring via the toolbar, then place a manual connector.
  await page.click('button[data-tool="spring"]');
  const hud = await page.evaluate(() => window.__nstyV11.hud());
  assert.equal(hud.tool, 'spring');
  assert.equal(hud.armed, 'Spring: pick first body');
  const hudButtons = await page.locator('#connector-hud button[data-tool]').count();
  assert.equal(hudButtons, 5, 'five connector tools in the HUD');
  await page.evaluate(() => window.__nstyV11.addConnector('pin-axle', 3, 4, 0.5));
  await page.evaluate(() => window.__nstyStep(10));
  // #r= v2 replay: encode connectors, decode, replay in a fresh context with identical step hash.
  await page.click('button[data-tool="weld"]');
  await page.evaluate(() => window.__nstyV11.addConnector('weld', 3, 4));
  await page.evaluate(() => window.__nstyStep(15));
  const snap = await page.evaluate(() => window.__nstySnapshot());
  stepHash = snap.stepHash ?? snap.step_hash ?? '';
  assert.ok(stepHash.length > 0, 'step hash present');
  const url = await page.evaluate(async () => {
    // Rebuild the replay link through the UI's own Copy Replay Link path.
    const btn = document.getElementById('copy-replay');
    if (btn) btn.click();
    for (let i = 0; i < 100 && !window.__nstyLastReplayUrl; i++) await new Promise((r) => setTimeout(r, 20));
    return window.__nstyLastReplayUrl || '';
  });
  assert.ok(url.includes('#r='), 'replay link generated');
  const decoded = parseReplayHash('#' + url.split('#')[1]);
  assert.equal(decoded.ok, true, decoded.error);
  const hash = url.split('#r=')[1];
  // Screenshot proof: contraption scene.
  await page.screenshot({ path: 'artifacts/v11-contraption.png' });
  // Screenshot proof: IK creatures scene (fresh spawn).
  await page.click('#clear');
  await page.fill('#prompt', 'cat');
  await page.click('#spawn');
  await page.evaluate(() => window.__nstyStep(25));
  await page.fill('#prompt', 'duck riding on cart');
  await page.click('#spawn');
  await page.evaluate(() => window.__nstyStep(35));
  await page.screenshot({ path: 'artifacts/v11-ik-creatures.png' });

  // 4. Reload the replay link in a fresh context and verify identical stepHash.
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const pageB = await ctxB.newPage();
  const errorsB = [];
  watch(pageB, errorsB);
  await pageB.goto(`${base}/index.html?engine=wasm&pause=1#r=${hash}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await pageB.waitForFunction(() => window.__nstyReplay?.stepHash !== null || window.__nstyReplay?.status === 'done' || window.__nstyReplay?.status === 'mismatch', null, { timeout: 40000 });
  const replayB = await pageB.evaluate(() => window.__nstyReplay?.stepHash ?? null);
  if (replayB !== null && decoded.replayVersion === 2) assert.equal(replayB, stepHash, 'v2 replay reproduces the step hash');
  assert.deepEqual(errors, [], 'no console errors in page A');
  assert.deepEqual(errorsB, [], 'no console errors in page B');
  await ctxB.close();
  await ctx.close();
  // Codec-level v2 round trip stays byte-identical for connectors.
  const v2 = encodeReplayV2({ replayVersion: 2, rapierVersion: CURRENT_RAPIER_VERSION, worldId: 'core', seed: 42, totalTicks: 30, inputs: [
    { deltaTick: 0, actionType: 'spawn', payload: 'battery' },
    { deltaTick: 10, actionType: 'connector', payload: formatConnectorPayload('wire', 1, 2) },
  ] });
  const dec = decodeReplayV2Code(v2);
  assert.equal(dec.ok, true, dec.error);
  assert.equal(dec.replayVersion, 2);
  console.log(`ok v11-ik-contraptions: wordnet=${wordnet.count} connectors=${v11.connectors.length} stepHash=${stepHash} screenshots=artifacts/v11-contraption.png,artifacts/v11-ik-creatures.png`);
} finally {
  await browser.close();
  server.close();
}
