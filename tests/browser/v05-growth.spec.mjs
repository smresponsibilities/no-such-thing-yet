// v0.5 growth-flywheel browser E2E spec (Playwright, Chromium).
// Covers: NSTY-502 deterministic #r= replay round-trip + mismatch banner,
// NSTY-503 lazy 8s watermarked clip recorder (WebM video + PNG fallback).
// Run locally: `npm run test:browser:v05` (needs dist/wasm + dist/packs built).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';
import { decodeReplayCode, encodeReplay, MISMATCH_BANNER, INVALID_BANNER } from '../../dist/replay/codec.js';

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

const { server, port } = await serve();
const base = `http://127.0.0.1:${port}`;
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
fs.mkdirSync('artifacts', { recursive: true });
const results = [];
const browser = await chromium.launch({ args: CHROME_ARGS });

try {
  // ================= 1. NSTY-502: record in Context A -> replay in fresh Context B =================
  let recordedHash = '';
  let recordedStepHash = '';
  let recordedTick = 0;
  {
    const ctxA = await browser.newContext();
    const pageA = await ctxA.newPage();
    const errorsA = [];
    watch(pageA, errorsA);
    await pageA.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'load' });
    await waitWasmReady(pageA);
    assert.equal(await pageA.evaluate(() => window.__nstyBridge.currentAdapter), 'wasm', 'replay recording runs on the real WASM adapter');

    await pageA.fill('#prompt', 'giant anvil');
    await pageA.click('#spawn');
    await pageA.evaluate(() => window.__nstyStep(20));
    await pageA.fill('#prompt', 'flaming balloon');
    await pageA.click('#spawn');
    await pageA.evaluate(() => window.__nstyStep(40));
    const snapA = await pageA.evaluate(() => window.__nstySnapshot());
    recordedStepHash = snapA.stepHash;
    recordedTick = snapA.tick;
    assert.equal(typeof recordedStepHash, 'string');
    assert.ok(/^[0-9a-f]{16}$/.test(recordedStepHash), `stepHash is 16 hex chars (${recordedStepHash})`);
    assert.equal(recordedTick, 60, 'two spawns + 20 + 40 ticks stepped');

    await pageA.click('#copy-replay');
    await pageA.waitForFunction(() => typeof window.__nstyLastReplayUrl === 'string', null, { timeout: 5000 });
    const copied = await pageA.evaluate(() => ({ url: window.__nstyLastReplayUrl, info: document.getElementById('replay-info').textContent, inputs: window.__nstyReplay.inputs() }));
    assert.ok(copied.url.includes('#r='), 'Copy Replay Link produces a #r= URL');
    recordedHash = '#' + copied.url.split('#')[1];
    assert.ok(/^#r=[A-Za-z0-9_-]+$/.test(recordedHash), 'replay hash is URL-safe base64url');
    assert.ok(recordedHash.length < 500, `2-spawn replay is compact (${recordedHash.length} chars)`);
    assert.ok(/Replay link copied · \d+ chars/.test(copied.info), copied.info);
    assert.equal(copied.inputs.length, 2, 'both spawns recorded');
    const decodedA = decodeReplayCode(recordedHash);
    assert.equal(decodedA.ok, true, decodedA.error);
    assert.equal(decodedA.replay.totalTicks, 60);
    assert.deepEqual(decodedA.replay.inputs.map((i) => i.actionType), ['spawn', 'spawn']);
    assert.deepEqual(errorsA, []);
    results.push('replay A: recorded 2 spawns, stepHash ' + recordedStepHash + ', hash ' + recordedHash.length + ' chars');
    await ctxA.close();

    // Fresh Context B: open the #r= link, replay deterministically, compare final stepHash byte-for-byte.
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();
    const errorsB = [];
    watch(pageB, errorsB);
    await pageB.goto(`${base}/index.html?engine=wasm&pause=1${recordedHash}`, { waitUntil: 'load' });
    await pageB.waitForFunction(() => window.__nstyReplay && window.__nstyReplay.state().status === 'done', null, { timeout: 30000 });
    const stateB = await pageB.evaluate(() => window.__nstyReplay.state());
    const snapB = await pageB.evaluate(() => window.__nstySnapshot());
    assert.equal(stateB.status, 'done');
    assert.equal(stateB.stepHash, recordedStepHash, 'replayed final stepHash matches the recorded session byte-for-byte');
    assert.equal(snapB.stepHash, recordedStepHash);
    assert.equal(snapB.tick, recordedTick, 'replayed tick matches');
    assert.equal(stateB.inputs, 2, 'both inputs replayed');
    assert.equal(await pageB.locator('#replay-banner').isVisible(), false, 'no banner for a compatible replay');
    assert.deepEqual(errorsB, []);
    results.push('replay B: fresh context reproduced stepHash ' + snapB.stepHash + ' at tick ' + snapB.tick);
    await ctxB.close();

    // Mismatch: re-encode the same session as replayVersion 0 -> exact compatibility banner, playback still runs.
    const mismatched = encodeReplay({ ...decodedA.replay, replayVersion: 0 });
    const ctxC = await browser.newContext();
    const pageC = await ctxC.newPage();
    const errorsC = [];
    watch(pageC, errorsC);
    await pageC.goto(`${base}/index.html?engine=wasm&pause=1${mismatched}`, { waitUntil: 'load' });
    await pageC.waitForFunction(() => window.__nstyReplay && window.__nstyReplay.state().status === 'done', null, { timeout: 30000 });
    await pageC.waitForFunction(() => document.getElementById('replay-banner') && !document.getElementById('replay-banner').hidden, null, { timeout: 5000 });
    const bannerText = await pageC.locator('#replay-banner').innerText();
    assert.equal(bannerText, MISMATCH_BANNER);
    assert.equal(bannerText, 'Recorded on an older simulation version — playback may differ');
    const stateC = await pageC.evaluate(() => window.__nstyReplay.state());
    assert.equal(stateC.stepHash, recordedStepHash, 'mismatched-version replay still replays the same inputs');
    assert.deepEqual(errorsC, []);
    results.push('replay mismatch: exact banner + playback still completes');
    await ctxC.close();

    // Malformed hash: safe, non-breaking banner, no replay started, no uncaught errors.
    const ctxD = await browser.newContext();
    const pageD = await ctxD.newPage();
    const errorsD = [];
    watch(pageD, errorsD);
    await pageD.goto(`${base}/index.html?engine=wasm&pause=1#r=not-a-valid-replay$$$`, { waitUntil: 'load' });
    await waitWasmReady(pageD);
    await pageD.waitForFunction(() => document.getElementById('replay-banner') && !document.getElementById('replay-banner').hidden, null, { timeout: 5000 });
    assert.equal(await pageD.locator('#replay-banner').innerText(), INVALID_BANNER);
    assert.equal(await pageD.evaluate(() => window.__nstyReplay.state().status), 'idle', 'malformed hash does not start playback');
    assert.deepEqual(errorsD, []);
    results.push('replay malformed: safe invalid banner, no playback, zero errors');
    await ctxD.close();
  }

  // ================= 2. NSTY-503: lazy 8s watermarked clip recorder (Chromium WebM) =================
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    const recorderRequests = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.includes('/recorder/')) recorderRequests.push(u.pathname);
    });
    await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'load' });
    await waitWasmReady(page);
    await page.fill('#prompt', 'giant anvil');
    await page.click('#spawn');
    await page.evaluate(() => window.__nstyStep(30));
    assert.equal(recorderRequests.length, 0, 'recorder module is lazy: not requested before the Record button is clicked');

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      page.click('#record-clip'),
    ]);
    await page.waitForFunction(() => window.__nstyLastClip, null, { timeout: 30000 });
    const clip = await page.evaluate(() => window.__nstyLastClip);
    assert.equal(clip.kind, 'video', 'Chromium MediaRecorder produces a video clip');
    assert.ok(/^no-such-thing-yet-clip\.(webm|mp4)$/.test(clip.filename), clip.filename);
    assert.equal(download.suggestedFilename(), clip.filename, 'download uses no-such-thing-yet-clip.<ext>');
    assert.ok(/^video\/(webm|mp4)/.test(clip.mimeType), clip.mimeType);
    assert.ok(clip.bytes > 5 * 1024, `recorded blob is non-empty (>5 KB, got ${clip.bytes} bytes)`);
    assert.equal(clip.watermark, 'No Such Thing Yet');
    assert.equal(clip.tracksReleased, true, 'stream tracks are released on stop');
    assert.equal(clip.tracksActive, 0, 'zero live tracks after stop');
    assert.ok(clip.frames >= 60, `recorder drew frames for 8s (got ${clip.frames})`);
    assert.ok(clip.durationMs >= 7500 && clip.durationMs <= 12000, `auto-stopped near 8s (got ${clip.durationMs} ms)`);
    assert.ok(clip.avgFrameMs < 25, `watermark compositing overhead stays low (${clip.avgFrameMs} ms/frame)`);
    assert.ok(recorderRequests.length >= 1, 'recorder module loads lazily on click');
    const clipPath = path.join('artifacts', clip.filename);
    await download.saveAs(clipPath);
    const saved = fs.readFileSync(clipPath);
    assert.equal(saved.length, clip.bytes, 'downloaded file matches recorded blob size');
    assert.deepEqual(errors, []);
    results.push(`clip: ${clip.filename} ${clip.bytes} bytes, ${clip.frames} frames, ${clip.durationMs} ms, ${clip.avgFrameMs} ms/frame, tracks released`);
    await ctx.close();
  }

  // ================= 3. NSTY-503: PNG fallback when MediaRecorder is missing =================
  {
    const ctx = await browser.newContext({ acceptDownloads: true });
    await ctx.addInitScript(() => {
      try {
        Object.defineProperty(window, 'MediaRecorder', { value: undefined, configurable: true, writable: true });
      } catch { /* ignore */ }
    });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'load' });
    await waitWasmReady(page);
    assert.equal(await page.evaluate(() => typeof window.MediaRecorder), 'undefined', 'MediaRecorder is mocked away');
    await page.fill('#prompt', 'giant anvil');
    await page.click('#spawn');
    await page.evaluate(() => window.__nstyStep(20));

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }),
      page.click('#record-clip'),
    ]);
    await page.waitForFunction(() => window.__nstyLastClip, null, { timeout: 15000 });
    const clip = await page.evaluate(() => window.__nstyLastClip);
    assert.equal(clip.kind, 'image', 'falls back to a PNG snapshot');
    assert.equal(clip.filename, 'no-such-thing-yet-clip.png');
    assert.equal(download.suggestedFilename(), 'no-such-thing-yet-clip.png');
    assert.equal(clip.mimeType, 'image/png');
    assert.equal(clip.watermark, 'No Such Thing Yet');
    assert.ok(typeof clip.fallbackReason === 'string' && clip.fallbackReason.includes('MediaRecorder'), clip.fallbackReason);
    assert.ok(clip.bytes > 5 * 1024, `watermarked PNG fallback is non-empty (${clip.bytes} bytes)`);
    const fallbackPath = path.join('artifacts', 'v05-clip-fallback.png');
    await download.saveAs(fallbackPath);
    const png = fs.readFileSync(fallbackPath);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'fallback file has a PNG signature');
    assert.equal(png.length, clip.bytes);
    assert.deepEqual(errors, [], 'fallback produces zero uncaught errors');
    results.push(`clip fallback: ${clip.filename} ${clip.bytes} bytes (${clip.fallbackReason}), zero errors`);
    await ctx.close();
  }

  for (const line of results) console.log('ok v05 ' + line);
  console.log(`ok v05 growth e2e: ${results.length} checks passed`);
} finally {
  await browser.close();
  server.close();
}
