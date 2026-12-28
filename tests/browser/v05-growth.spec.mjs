// v0.5 growth-flywheel browser E2E spec (Playwright, Chromium).
// Covers: NSTY-502 deterministic #r= replay round-trip + mismatch banner,
// NSTY-503 lazy 8s watermarked clip recorder (WebM video + PNG fallback).
// Run locally: `npm run test:browser:v05` (needs dist/wasm + dist/packs built).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium, webkit } from 'playwright';
import { bytesToBase64Url, decodeReplayCode, encodeReplay, encodeReplayBytes, MISMATCH_BANNER, INVALID_BANNER } from '../../dist/replay/codec.js';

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
const LAUNCH_OPTS = process.platform === 'win32' ? { channel: 'chromium', args: CHROME_ARGS } : { args: CHROME_ARGS };
fs.mkdirSync('artifacts', { recursive: true });
const results = [];
const browser = await chromium.launch(LAUNCH_OPTS);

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
    await pageA.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
    await pageB.goto(`${base}/index.html?engine=wasm&pause=1${recordedHash}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await pageB.waitForFunction(() => window.__nstyReplay && window.__nstyReplay.state().status === 'done', null, { timeout: 30000 });
    const stateB = await pageB.evaluate(() => window.__nstyReplay.state());
    const snapB = await pageB.evaluate(() => window.__nstySnapshot());
    assert.equal(stateB.status, 'done');
    assert.equal(stateB.stepHash, recordedStepHash, 'replayed final stepHash matches the recorded session byte-for-byte');
    assert.equal(snapB.stepHash, recordedStepHash);
    assert.equal(snapB.tick, recordedTick, 'replayed tick matches');
    assert.equal(stateB.inputs, 2, 'both inputs replayed');
    assert.equal(await pageB.locator('#replay-banner').isVisible(), false, 'no banner for a compatible replay');
    // Re-share from the recipient's actual button, not the recording tab's buffer.
    await pageB.click('#copy-replay');
    await pageB.waitForFunction(() => typeof window.__nstyLastReplayUrl === 'string');
    assert.equal(new URL(await pageB.evaluate(() => window.__nstyLastReplayUrl)).hash, recordedHash,
      'a received replay re-shares the original actions, not an empty timeline');
    await pageB.fill('#prompt', 'wood');
    await pageB.click('#spawn');
    await pageB.evaluate(() => window.__nstyStep(2));
    const extended = await pageB.evaluate(() => window.__nstyReplay.build());
    assert.equal(extended.totalTicks, 62);
    assert.deepEqual(extended.inputs, [...decodedA.replay.inputs, { actionType: 'spawn', payload: 'wood', deltaTick: 40 }]);
    assert.deepEqual(errorsB, []);
    results.push('replay B: fresh context reproduced stepHash ' + snapB.stepHash + ' at tick ' + snapB.tick);
    // An invalid-size recording must not masquerade as a valid clipboard receipt.
    await pageB.fill('#prompt', 'x'.repeat(201));
    await pageB.click('#spawn');
    await pageB.click('#copy-replay');
    assert.match(await pageB.locator('#replay-info').innerText(), /exceeds the replay link limit/);
    assert.equal(await pageB.evaluate(() => window.__nstyLastReplayUrl), undefined);
    await pageB.click('#clear');
    await pageB.click('#copy-replay');
    await pageB.waitForFunction(() => !!window.__nstyLastReplayUrl);
    const cleared = decodeReplayCode(new URL(await pageB.evaluate(() => window.__nstyLastReplayUrl)).hash);
    assert.deepEqual(cleared.replay.inputs, []);
    assert.equal(cleared.replay.totalTicks, 0);
    results.push('recipient re-share: same bytes; a subsequent spawn is recorded; oversize refused; Clear starts clean');
    await ctxB.close();

    // Mismatch: re-encode the same session as replayVersion 0 -> exact compatibility banner, playback still runs.
    const mismatched = encodeReplay({ ...decodedA.replay, replayVersion: 0 });
    const ctxC = await browser.newContext();
    const pageC = await ctxC.newPage();
    const errorsC = [];
    watch(pageC, errorsC);
    await pageC.goto(`${base}/index.html?engine=wasm&pause=1${mismatched}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
    await pageD.goto(`${base}/index.html?engine=wasm&pause=1#r=not-a-valid-replay$$$`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitWasmReady(pageD);
    await pageD.waitForFunction(() => document.getElementById('replay-banner') && !document.getElementById('replay-banner').hidden, null, { timeout: 5000 });
    assert.equal(await pageD.locator('#replay-banner').innerText(), INVALID_BANNER);
    assert.equal(await pageD.evaluate(() => window.__nstyReplay.state().status), 'idle', 'malformed hash does not start playback');
    assert.deepEqual(errorsD, []);
    results.push('replay malformed: safe invalid banner, no playback, zero errors');
    await ctxD.close();
  }

  // Format 2 can say exactly which physics it expects even while fresh
  // recordings remain in format 1. No new simulation behaviors here.
  {
    const legacy = decodeReplayCode(recordedHash).replay;
    const replay = { ...legacy, replayVersion: 2, physicsRules: 1 };
    const hash = encodeReplay(replay);
    const ctx = await browser.newContext();
    try {
      const p = await ctx.newPage();
      await p.goto(base + '/index.html?engine=wasm' + hash, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForFunction(() => window.__nstyReplay?.state().status === 'done');
      const proof = await p.evaluate(async () => ({
        engine: window.__nstyBridge.currentAdapter,
        snap: await window.__nstySnapshot(),
        state: window.__nstyReplay.state(),
        copy: window.__nstyReplay.encode(),
      }));
      assert.equal(proof.engine, 'wasm');
      assert.equal(proof.snap.physicsRules, 1);
      assert.equal(proof.state.stepHash, recordedStepHash);
      assert.equal(proof.copy, hash, 'recipient retains explicit envelope on re-share');
      assert.equal(await p.locator('#replay-banner').isVisible(), false);

      const future = encodeReplayBytes(replay);
      future[1] = 3;
      await p.goto(base + '/index.html?engine=wasm&pause=1#r=' + bytesToBase64Url(future), { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitWasmReady(p);
      assert.equal(await p.locator('#replay-banner').innerText(), INVALID_BANNER);
      const rejected = await p.evaluate(async () => {
        const { DEFAULT_WORLD } = await import('/dist/core.js');
        const wasm = await import('/dist/wasm/nsty_sim.js');
        await wasm.default();
        const outcome = { tick: (await window.__nstySnapshot()).tick, constructor: false, config: false, state: 0 };
        const w = new wasm.SimHandle(42, '');
        const invalid = JSON.stringify({ ...DEFAULT_WORLD, physicsRules: 3 });
        try { new wasm.SimHandle(42, invalid); } catch { outcome.constructor = true; }
        try { w.set_config_json(invalid); } catch { outcome.config = true; }
        // A valid but different law must not replace an already-running world either.
        try { w.set_config_json(JSON.stringify({ ...DEFAULT_WORLD, physicsRules: 2 })); throw new Error('rule-change accepted'); }
        catch (e) { if (e instanceof Error && e.message === 'rule-change accepted') throw e; }
        outcome.state = JSON.parse(w.snapshot_json()).physicsRules;
        w.free();
        return outcome;
      });
      assert.deepEqual(rejected, { tick: 0, constructor: true, config: true, state: 1 });

      await p.route('**/nsty_sim.js', r => r.fulfill({ status: 404, body: '' }));
      await p.goto(base + '/index.html?engine=wasm&pause=1&missing-wasm=1' + hash, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForFunction(() => window.__nstyReplay?.state().status === 'error');
      const blocked = await p.evaluate(() => ({ engine: window.__nstyBridge.currentAdapter, ...window.__nstyReplay.state() }));
      assert.equal(blocked.engine, 'mock');
      assert.equal(blocked.inputs, 0);
      assert.match(blocked.error, /real WASM/);
      assert.match(await p.locator('#replay-info').innerText(), /Replay could not complete.*Clear to start a fresh recording/);

      await p.goto(base + '/index.html?engine=wasm&pause=1&legacy=1' + recordedHash, { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForFunction(() => window.__nstyReplay?.state().status === 'error');
      assert.equal(await p.evaluate(() => window.__nstyReplay.state().inputs), 0, 'legacy links must not fake success in the mock either');
      await p.goto(base + '/index.html?engine=wasm&pause=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
      await p.waitForFunction(() => window.__nstyBridge?.currentAdapter === 'mock');
      assert.equal(await p.evaluate(() => window.__nstyReplay.state().status), 'idle');
      await p.goto(base + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
      assert.equal(await p.evaluate(() => !!window.__nsty?.world && window.__nstyBridge === undefined), true);
      results.push('replay rules: implicit and explicit v1 share one hash; explicit re-share and real WASM attest; unknown rules and mock fail closed; JS stays default');
    } finally { await ctx.close(); }
  }

  // Explicit law 2: run the exact named CLI fan tape as a shared replay link,
  // and its water-basin companion as an identical raw WASM fixture. Check both
  // real browser implementations and one intentionally unavailable WASM worker.
  {
    const tapeDir = 'cases/physics-rules-v2/';
    const read = name => JSON.parse(fs.readFileSync(tapeDir + name, 'utf8'));
    const fan = read('fan_boundary_replay.tape.json');
    const shore = read('shoreline_overlap.tape.json');
    const fanGolden = read('expected/fan_boundary_replay.snapshot.json').snapshot;
    const shoreGolden = read('expected/shoreline_overlap.snapshot.json').snapshot;
    const rulesLink = encodeReplay({
      replayVersion: 2, physicsRules: fan.config.physicsRules, rapierVersion: fanGolden.rapierVersion,
      worldId: 'core', seed: fan.seed, totalTicks: fan.steps,
      inputs: fan.spawns.map(({ prompt, tick }) => {
        assert.equal(tick, 0, 'shared fan fixture is deliberately simultaneous');
        return { deltaTick: 0, actionType: 'spawn', payload: prompt };
      }),
    });
    for (const kind of ['chromium', 'webkit']) {
      const driver = kind === 'webkit' ? await webkit.launch() : browser;
      const ctx = await driver.newContext();
      try {
        const p = await ctx.newPage();
        await p.goto(base + '/index.html?engine=wasm&pause=1' + rulesLink, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await p.waitForFunction(() => window.__nstyReplay?.state().status === 'done');
        const receipt = await p.evaluate(async () => ({
          hash: (await window.__nstySnapshot()).stepHash,
          laws: (await window.__nstySnapshot()).physicsRules,
          quarantine: (await window.__nstySnapshot()).quarantineCount,
          link: window.__nstyReplay.encode(),
        }));
        assert.deepEqual(receipt, { hash: fanGolden.stepHash, laws: 2, quarantine: 0, link: rulesLink });
        const shoreline = await p.evaluate(async ({ config, seed, spawns, steps }) => {
          const { default: init, SimHandle } = await import('/dist/wasm/nsty_sim.js');
          const { STATE_FLAGS } = await import('/dist/worker/protocol.js');
          await init();
          const run = fill => {
            const w = new SimHandle(seed, JSON.stringify(config));
            try {
              if (fill) w.fill_water_basin();
              for (const {prompt, x, y} of spawns) w.request_spawn_at(prompt, x / 100, y / 100);
              w.step_many(steps);
              const f = w.frame();
              return {
                snap: JSON.parse(w.snapshot_json()),
                y: f[1], wet: (new Uint32Array(f.buffer, f.byteOffset)[10] & STATE_FLAGS.WET) !== 0,
              };
            } finally { w.free(); }
          };
          return { wet: run(true), dry: run(false) };
        }, shore);
        assert.equal(shoreline.wet.snap.stepHash, shoreGolden.stepHash, 'CLI and WASM must agree on the exact shoreline');
        assert.equal(shoreline.wet.snap.physicsRules, 2);
        assert.equal(shoreline.wet.snap.quarantineCount, 0);
        assert.equal(shoreline.wet.wet, true);
        assert.equal(shoreline.dry.wet, false);
        assert.ok(shoreline.wet.y < shoreline.dry.y && shoreline.dry.y < 2.0);
        await p.locator('#clear').click();
        const cleared = await p.evaluate(async () => ({
          rules: (await window.__nstySnapshot()).physicsRules,
          shape: window.__nstyReplay.build(),
        }));
        assert.equal(cleared.rules, 2, 'clear keeps the negotiated simulation law');
        assert.deepEqual(cleared.shape.inputs, []);
        assert.equal(cleared.shape.physicsRules, 2);

        if (kind === 'chromium') {
          await p.route('**/nsty_sim.js', r => r.fulfill({ status: 404, body: '' }));
          await p.goto(base + '/index.html?engine=wasm' + rulesLink, { waitUntil: 'domcontentloaded', timeout: 60000 });
          await p.waitForFunction(() => window.__nstyReplay?.state().status === 'error');
          const fail = await p.evaluate(() => ({ engine: window.__nstyBridge.currentAdapter, ...window.__nstyReplay.state() }));
          assert.equal(fail.engine, null, 'rule 2 must never instantiate the fallback world');
          assert.equal(fail.inputs, 0);
          assert.match(fail.error, /rules 2 require the real WASM/);
        }
      } finally {
        await ctx.close();
        if (kind === 'webkit') await driver.close();
      }
    }
    results.push('rule 2: real Chromium + WebKit match both CLI goldens, retain rules through Clear, and reject fallback before step 0');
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
    await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
    await page.goto(`${base}/index.html?engine=wasm&pause=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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

  // ================= 4. NSTY-504: Earth Coverage board + contributor attribution =================
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await ctx.newPage();
    const errors = [];
    watch(page, errors);
    const external = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.hostname !== '127.0.0.1') external.push(r.url());
    });
    await page.goto(`${base}/earth/index.html`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(() => window.__earthAtlas && window.__earthAtlas.state.loaded === true && window.__earthAtlas.coverage(), null, { timeout: 20000 });

    // Progress bar + headline stats.
    assert.equal(await page.locator('#coverage-stats').innerText(), 'Countries Mapped: 5 / 195');
    const meta = await page.locator('#coverage-meta').innerText();
    assert.ok(meta.includes('Total Objects: 202'), meta);
    const totalMatch = /Total Objects: (\d+)/.exec(meta);
    assert.ok(totalMatch && Number(totalMatch[1]) >= 202, `Total Objects is 202+ (${meta})`);
    assert.ok(meta.includes('Active Languages: ar, en, hi, ja, pt'), meta);
    const progress = await page.evaluate(() => {
      const p = document.getElementById('coverage-progress');
      const fill = document.getElementById('coverage-fill');
      return { now: p.getAttribute('aria-valuenow'), max: p.getAttribute('aria-valuemax'), width: fill.style.width };
    });
    assert.equal(progress.now, '5');
    assert.equal(progress.max, '195');
    assert.ok(parseFloat(progress.width) > 2 && parseFloat(progress.width) < 3, `progress fill ${progress.width}`);

    // Per-continent breakdown + contributor wall (deduped handles).
    await page.locator('#coverage-breakdown summary').click();
    const continentRows = await page.locator('#coverage-continents button').evaluateAll((els) => els.map((e) => e.innerText));
    assert.equal(continentRows.length, 7, 'all 7 continents listed in the coverage breakdown');
    assert.ok(continentRows.some((t) => t.startsWith('Asia') && t.includes('2 playable') && t.includes('45 seeded') && t.includes('@nsty-v0.4-pack-generator')), JSON.stringify(continentRows));
    const handles = await page.locator('#coverage-contributors span').evaluateAll((els) => els.map((e) => e.dataset.handle));
    assert.ok(handles.includes('nsty-v0.4-pack-generator'), JSON.stringify(handles));
    assert.equal(new Set(handles).size, handles.length, 'contributor wall handles are deduplicated');

    // Clicking a mapped playable country credits its pack contributors.
    await page.evaluate(() => window.__earthAtlas.select('in'));
    const infoIn = await page.locator('#info').innerText();
    assert.ok(infoIn.includes('Contributors: @nsty-v0.4-pack-generator'), infoIn);
    assert.equal(await page.locator('#info .credits').count(), 1);

    // A continent-seeded country is credited to its continent pack.
    await page.evaluate(() => window.__earthAtlas.select('pk'));
    const infoPk = await page.locator('#info').innerText();
    assert.ok(infoPk.includes('Contributors: @nsty-v0.4-pack-generator'), infoPk);

    // A continent-seeded country (Australia -> oceania) offers continent defaults + the Forge claim CTA.
    await page.evaluate(() => window.__earthAtlas.select('au'));
    const forgeHrefs = await page.locator('#info a').evaluateAll((els) => els.map((a) => a.getAttribute('href')));
    assert.ok(forgeHrefs.some((h) => h && h.includes('/forge/?country=au')), JSON.stringify(forgeHrefs));
    assert.ok((await page.locator('#info').innerText()).includes('/forge/?country=au'));
    const cov = await page.evaluate(() => ({
      mapped: window.__earthAtlas.coverage().countriesMapped,
      seeded: window.__earthAtlas.coverage().continentSeeded,
      au: window.__earthAtlas.coverageFor('au'),
    }));
    assert.equal(cov.mapped, 5);
    assert.equal(cov.seeded, 190);
    assert.equal(cov.au.status, 'continent-seeded');
    assert.equal(cov.au.continent, 'oceania');
    assert.equal(cov.au.forgeUrl, '/forge/?country=au');
    assert.deepEqual(external, [], 'Earth Atlas + coverage board make zero external/GitHub API requests');
    assert.deepEqual(errors, []);
    await page.screenshot({ path: 'artifacts/v05-earth-coverage.png' });
    results.push('coverage: Countries Mapped: 5 / 195, Total Objects: 202, 7 continents, contributor credits, Forge CTA, zero external requests');
    await ctx.close();
  }

  // Record actual game canvases from a fixed-tick fall. Read back each render through
  // a separate destination canvas (never replace or redraw the production frame).
  for (const [prompt, output] of [
    ['giant anvil', 'v05-motion-strip'],
    ['wheeled bicycle', 'v05-wheel-strip'],
    ['cat', 'v05-cat-foot-strip'],
    ['duck', 'v05-duck-strip'],
    ['winged plane', 'v05-winged-strip'],
    ['rope', 'v05-rope-strip'],
  ]) {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(base + '/index.html?engine=wasm&pause=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await waitWasmReady(page);
    await page.waitForFunction(() => window.__nstyDebugStats().atlas.loaded);
    await page.fill('#prompt', prompt);
    await page.click('#spawn');
    const strip = await page.evaluate(async () => {
      const c = document.getElementById('game'), sheet = document.createElement('canvas');
      const w = 240, h = 135; sheet.width = w * 6; sheet.height = h * 2;
      const g = sheet.getContext('2d'), thumbnails = [], hashes = [], full = document.createElement('canvas');
      full.width = c.width; full.height = c.height;
      const readback = full.getContext('2d', { willReadFrequently: true });
      for (let t = 1; t <= 72; t++) {
        window.__nstyBridge.drainEvents();
        window.__nstyStep(1);
        const snap = await window.__nstySnapshot();
        if (t % 12) continue;
        if (snap.tick !== t || snap.quarantineCount || window.__nstyDebugStats().glError) throw new Error('Invalid motion sample');
        hashes.push(snap.stepHash);
        const x = (t / 12 - 1) * w;
        g.drawImage(c, x, 0, w, h);
        const bytes = g.getImageData(x, 0, w, h).data;
        // Constant-zoom detail row. Find actual ink against the flat empty arena,
        // rather than guessing the object position from the time or a test seed.
        readback.drawImage(c, 0, 0);
        const raw = readback.getImageData(0, 0, c.width, c.height).data;
        let left = c.width, right = -1, top = c.height, bottom = -1;
        for (let yy = 0; yy < c.height; yy++) for (let xx = 0; xx < c.width; xx++) {
          const i = (yy * c.width + xx) * 4;
          if (Math.abs(raw[i] - raw[0]) + Math.abs(raw[i+1] - raw[1]) + Math.abs(raw[i+2] - raw[2]) < 40) continue;
          left = Math.min(left,xx); right = Math.max(right,xx); top = Math.min(top,yy); bottom = Math.max(bottom,yy);
        }
        if (right <= left || bottom <= top) throw new Error('No visible object in motion strip');
        const cropW = 216, cropH = 122;
        const sx = Math.max(0, Math.min(c.width-cropW, Math.floor((left+right-cropW)/2)));
        const sy = Math.max(0, Math.min(c.height-cropH, Math.floor((top+bottom-cropH)/2)));
        g.imageSmoothingEnabled = false;
        g.drawImage(c, sx, sy, cropW, cropH, x, h, w, h);
        thumbnails.push(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).join('.'));
      }
      return { png: sheet.toDataURL('image/png').split(',')[1], hashes, thumbnails };
    });
    assert.equal(strip.hashes.length, 6);
    assert.ok(strip.hashes.every(v => /^[a-f0-9]{16}$/.test(v)));
    assert.ok(new Set(strip.thumbnails).size >= 3, 'rendered filmstrip must move, not six copies of a blank/identical canvas');
    fs.writeFileSync('artifacts/' + output + '.png', Buffer.from(strip.png, 'base64'));
    results.push('motion: six real canvas frames, 12 ticks apart; ' + new Set(strip.thumbnails).size + ' distinct thumbnails; no quarantine');
    if (prompt !== 'giant anvil') {
      // Sample in a second fresh context in bursts, with no renderer reads between
      // checkpoints. The underlying simulation must not depend on delivered frames.
      const repeated = await browser.newContext();
      const p = await repeated.newPage();
      try {
        await p.goto(base + '/index.html?engine=wasm&pause=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await waitWasmReady(p);
        await p.fill('#prompt', prompt);
        await p.click('#spawn');
        const burstHashes = await p.evaluate(async () => {
          const hashes = [];
          for (let i = 0; i < 6; i++) {
            window.__nstyStep(12);
            const snap = await window.__nstySnapshot();
            hashes.push(snap.stepHash);
            if (snap.tick !== (i+1)*12 || snap.quarantineCount || snap.entityCount !== 1) throw new Error('invalid burst snapshot');
            window.__nstyBridge.drainEvents();
          }
          return hashes;
        });
        assert.deepEqual(burstHashes, strip.hashes, 'coalescing cannot change the rig replay trajectory');
        results.push(prompt + ': six 12-tick coalesced checkpoints match the single-tick session; solver poses checked in Rust');
      } finally { await repeated.close(); }
    }
    await ctx.close();
  }

  // Independent gravity vs atmospheric forces on the actual compiled clients. Compare each
  // engine only to itself (JS uses pixels; Rapier and the fallback use metres).
  {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(base + '/index.html', { waitUntil: 'domcontentloaded', timeout: 60000 });
      const samples = await page.evaluate(async () => {
        const { World, DEFAULT_WORLD } = await import('/dist/core.js');
        const { MockAdapter } = await import('/dist/worker/mock-adapter.js');
        const wasm = await import('/dist/wasm/nsty_sim.js');
        await wasm.default();
        const drop = (engine, gravity, airDensity, noun, wind) => {
          const cfg = { ...DEFAULT_WORLD, gravity, airDensity, wind };
          const js = engine === 'js' ? new World(7, cfg) : null;
          const mock = engine === 'mock' ? new MockAdapter(7, cfg) : null;
          const real = engine === 'wasm' ? new wasm.SimHandle(7, JSON.stringify(cfg)) : null;
          try {
            const stone = js?.spawn(noun, 300, 180);
            mock?.requestSpawnAt(noun, 3, 1.8); real?.request_spawn_at(noun, 3, 1.8);
            for (let k = 0; k < 30; k++) { js?.step(); mock?.step(); real?.step(); }
            const xy = stone ? [stone.x / 100, stone.y / 100] : Array.from((mock ?? real).frame().slice(0, 2));
            return xy;
          } finally { real?.free(); }
        };
        return ['js', 'mock', 'wasm'].map(engine => ({
          engine, normal: drop(engine, 162, 1, 'stone', 0), thin: drop(engine, 162, .25, 'stone', 0),
          vacuum: drop(engine, 162, 0, 'stone', 0), zero: drop(engine, 0, 0, 'stone', 0),
          // Use a single noun to avoid comparing unlike part origins.
          balloonCalm: drop(engine, 0, 0, 'balloon', 0), balloonWind: drop(engine, 0, 0, 'balloon', 900),
          balloonAir: drop(engine, 0, 1, 'balloon', 900),
        }));
      });
      for (const s of samples) {
        for (const v of Object.values(s).filter(Array.isArray)) assert.ok(v.every(Number.isFinite), s.engine);
        assert.deepEqual(s.vacuum, s.normal, s.engine + ': vacuum must not switch gravity off');
        assert.deepEqual(s.thin, s.normal, s.engine + ': changing only air does not change free fall');
        assert.ok(s.vacuum[1] > s.zero[1] + .15, s.engine + ': lunar gravity moves an inert body');
        assert.deepEqual(s.balloonWind, s.balloonCalm, s.engine + ': zero air produces no wind');
        assert.ok(s.balloonAir[1] < s.balloonCalm[1], s.engine + ': balloon lift needs air');
      }
      results.push('world config: JS, fallback and real WASM independently keep gravity in vacuum; atmospheric lift and wind stop');
    } finally { await ctx.close(); }
  }

  for (const line of results) console.log('ok v05 ' + line);
  console.log(`ok v05 growth e2e: ${results.length} checks passed`);
} finally {
  await browser.close();
  server.close();
}
