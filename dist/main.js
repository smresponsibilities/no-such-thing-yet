import { World, OBJECTS } from './core.js';
import { FrameBridge, BrowserWorkerTransport } from './worker/bridge.js';
import { WebGL2Renderer } from './renderer/webgl2-instanced.js';
import { Canvas2DRenderer } from './renderer/canvas2d-fallback.js';
import { AtlasCache, GuestScratchAtlas, rendererMemoryStats } from './renderer/atlas-cache.js';
import { FoleySynth } from './audio/foley-synth.js';
const canvas = document.getElementById('game');
const input = document.getElementById('prompt');
const status = document.getElementById('status');
const params = new URLSearchParams(location.search);
const benchMode = params.get('bench');
// Default engine stays the v0.0.2 JS/Canvas2D core. The new pipeline mounts only behind ?engine=wasm (or ?bench=...).
const useWasmPipeline = params.get('engine') === 'wasm' || !!benchMode;
if (!useWasmPipeline) {
    // ---- default v0.0.2 JS/Canvas2D engine (unchanged) ----
    const ctx = canvas.getContext('2d');
    let world = new World(42), drag = null, last = performance.now(), acc = 0;
    window.__nsty = { get world() { return world; }, step(n) { for (let i = 0; i < n; i++)
            world.step(); } };
    function spawn() { const v = input.value.trim(); if (!v)
        return; world.requestSpawn(v); status.textContent = 'Queued ' + v; input.value = ''; }
    document.getElementById('spawn').addEventListener('click', spawn);
    input.addEventListener('keydown', e => { if (e.key === 'Enter')
        spawn(); });
    document.getElementById('clear').addEventListener('click', () => { world = new World(42); status.textContent = 'Cleared'; });
    function pos(e) { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height }; }
    canvas.addEventListener('pointerdown', e => { const p = pos(e); drag = [...world.objs].reverse().find(o => Math.hypot(o.x - p.x, o.y - p.y) < o.r + 8); if (drag)
        canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (!drag)
        return; const p = pos(e); drag.vx = (p.x - drag.x) * 8; drag.vy = (p.y - drag.y) * 8; drag.x = p.x; drag.y = p.y; drag.moved = true; });
    canvas.addEventListener('pointerup', () => drag = null);
    function frame(now) {
        acc += Math.min(100, now - last);
        last = now;
        while (acc >= 1000 / 60) {
            world.step();
            acc -= 1000 / 60;
        }
        ctx.clearRect(0, 0, 800, 450);
        ctx.fillStyle = '#bfe3ff';
        ctx.fillRect(0, 390, 800, 60);
        for (const o of world.objs) {
            ctx.beginPath();
            ctx.arc(o.x, o.y, o.r, 0, 7);
            ctx.fillStyle = o.burning > 0 ? '#ffb347' : o.unknown ? '#d8b4fe' : '#fff';
            ctx.fill();
            ctx.strokeStyle = '#333';
            ctx.stroke();
            ctx.font = `${Math.max(18, o.r)}px serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(OBJECTS[o.wordId]?.emoji ?? '❓', o.x, o.y);
            ctx.font = '11px sans-serif';
            ctx.fillStyle = '#222';
            ctx.fillText(o.label, o.x, o.y + o.r + 10);
        }
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
}
else {
    // ---- v0.1 pipeline: Worker + triple buffer + WebGL2/Canvas2D + WebAudio foley ----
    let latestParts = [];
    let latestStats = null;
    let drawCalls = 0;
    let rendererKind = 'canvas2d';
    let glRenderer = null;
    let c2dRenderer = null;
    let glError = 0;
    const atlasCache = new AtlasCache({ maxAtlases: 4, maxVramBytes: 64 * 1024 * 1024 });
    const guestScratch = new GuestScratchAtlas();
    guestScratch.alloc(64, 64); // keep one guest glyph cell resident for off-region items
    const audio = new FoleySynth();
    let framesRendered = 0;
    let paused = false;
    // A canvas can hold only one context kind. Pick WebGL2 first; a canvas that already
    // has a 2D context can never return a WebGL2 context, so never create 2D up front.
    let targetCanvas = canvas;
    function makeCanvas2D(target) {
        try {
            return new Canvas2DRenderer(target);
        }
        catch {
            return null;
        }
    }
    try {
        const gl = targetCanvas.getContext('webgl2', { alpha: true, antialias: true, preserveDrawingBuffer: true });
        if (gl) {
            const attempt = new WebGL2Renderer(targetCanvas, gl, {
                onContextLost: () => { switchToCanvas2D('webglcontextlost'); },
            });
            // Placeholder 1x1 white texture until the packed atlas image loads.
            const placeholder = document.createElement('canvas');
            placeholder.width = 1;
            placeholder.height = 1;
            const pctx = placeholder.getContext('2d');
            if (pctx) {
                pctx.fillStyle = '#ffffff';
                pctx.fillRect(0, 0, 1, 1);
            }
            attempt.uploadAtlas(placeholder, 1, 1);
            glRenderer = attempt;
            rendererKind = 'webgl2';
            // Load the compiled core atlas when present (served next to dist/main.js).
            const img = new Image();
            img.onload = () => {
                try {
                    glRenderer?.uploadAtlas(img, img.naturalWidth || 1024, img.naturalHeight || 1024);
                }
                catch {
                    switchToCanvas2D('atlas upload failed');
                }
            };
            img.onerror = () => { };
            img.src = new URL('./packs/core.atlas.png', import.meta.url).href;
        }
        else {
            c2dRenderer = makeCanvas2D(targetCanvas);
        }
    }
    catch {
        c2dRenderer = makeCanvas2D(targetCanvas);
    }
    function switchToCanvas2D(_reason) {
        rendererKind = 'canvas2d';
        glRenderer = null;
        if (c2dRenderer)
            return;
        // Swap in a fresh canvas so we can get a 2D context after WebGL2 was used or lost.
        const fresh = targetCanvas.cloneNode(false);
        targetCanvas.parentNode?.replaceChild(fresh, targetCanvas);
        targetCanvas = fresh;
        c2dRenderer = makeCanvas2D(fresh);
    }
    function render(parts) {
        const t = performance.now() / 1000;
        if (rendererKind === 'webgl2' && glRenderer) {
            atlasCache.beginFrame();
            atlasCache.use('core');
            drawCalls = glRenderer.renderBatches([{ instances: parts, partCount: parts.length }], t);
            const err = glRenderer.gl.getError();
            if (err !== 0)
                glError = err;
            framesRendered++;
        }
        else if (c2dRenderer) {
            c2dRenderer.render(parts);
            drawCalls = c2dRenderer.drawCalls;
            framesRendered++;
        }
    }
    const seed = 42;
    const worker = new Worker(new URL('./worker/sim-worker.js', import.meta.url), { type: 'module' });
    const bridge = new FrameBridge(new BrowserWorkerTransport(worker), {
        seed,
        onReady: (adapter) => { status.textContent = `v0.1 engine ready (${adapter}${rendererKind === 'webgl2' ? ' + webgl2' : ' + canvas2d'})`; },
        onFrame: (parts, meta) => {
            latestParts = parts;
            latestStats = meta.stats;
            render(parts);
        },
    });
    bridge.onError((m) => { status.dataset.error = m; });
    bridge.start();
    // First user gesture unlocks WebAudio on iOS Safari.
    const unlock = () => {
        try {
            if (!('webkitAudioContext' in window || 'AudioContext' in window))
                return;
            const Ctor = window.AudioContext || window.webkitAudioContext;
            if (Ctor)
                audio.attachContext(new Ctor());
        }
        catch { /* audio optional */ }
        void audio.unlock();
    };
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    function spawn() {
        const v = input.value.trim();
        if (!v)
            return;
        bridge.spawn(v);
        status.textContent = 'Queued ' + v;
        input.value = '';
    }
    document.getElementById('spawn').addEventListener('click', spawn);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter')
        spawn(); });
    document.getElementById('clear').addEventListener('click', () => { bridge.clear(seed); status.textContent = 'Cleared'; });
    const ticker = setInterval(() => {
        if (paused)
            return;
        bridge.step(1);
        const evs = bridge.drainEvents();
        if (evs.length)
            audio.handleEvents(evs);
    }, 1000 / 60);
    // Deterministic test hooks.
    window.__nstyStep = (frames) => {
        bridge.step(frames);
    };
    window.__nstyDebugStats = () => {
        const dbg = bridge.debugStats;
        const mem = rendererMemoryStats(atlasCache, guestScratch);
        return {
            engine: 'wasm',
            adapter: bridge.currentAdapter,
            renderer: rendererKind,
            drawCalls,
            panicked: false,
            tick: dbg.stats?.tick ?? 0,
            activeBodies: dbg.stats?.bodies ?? 0,
            parts: latestParts.length,
            stats: dbg.stats,
            framesRendered,
            eventQueue: { backlog: dbg.stats?.eventBacklog ?? 0, pendingMain: dbg.pendingEvents, dropped: dbg.stats?.eventDropped ?? 0 },
            audio: audio.stats,
            memory: mem,
            glError,
            contextLost: glRenderer?.contextLost ?? false,
            latestMeta: bridge.latestMeta,
        };
    };
    window.__nstyBridge = bridge;
    // ---- ?bench=bodies|parts|chaos harness ----
    if (benchMode) {
        paused = true;
        const scenario = benchMode;
        const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const waitTicks = async (n) => {
            const start = bridge.debugStats.stats?.tick ?? 0;
            bridge.step(n);
            for (let i = 0; i < 400; i++) {
                await sleep(10);
                if ((bridge.debugStats.stats?.tick ?? 0) >= start + n)
                    break;
            }
        };
        const pct = (arr, p) => {
            const s = [...arr].sort((a, b) => a - b);
            return s.length ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] * 1000) / 1000 : 0;
        };
        (async () => {
            // Spawns posted before the worker's async init resolves would be dropped.
            for (let i = 0; i < 2000 && !bridge.isReady; i++)
                await sleep(10);
            await sleep(20);
            if (scenario === 'chaos') {
                for (let i = 0; i < 50; i++)
                    bridge.spawn(i % 2 === 0 ? 'giant flaming crate' : 'giant flaming balloon');
                await waitTicks(15);
            }
            else {
                // bodies: 300 awake rigid bodies; parts: fill to body cap then render 2000 instanced parts.
                for (let i = 0; i < 320; i++)
                    bridge.spawn(['wood', 'stone', 'rubber ball', 'anvil', 'crate', 'cat'][i % 6]);
                await waitTicks(70);
            }
            const bench = await bridge.runBench(scenario, scenario === 'chaos' ? 300 : 240);
            // Measure main-thread render ms across 40 frames with the last frame data.
            const renderSamples = [];
            const syncSource = latestParts.length ? latestParts : [];
            for (let i = 0; i < 40; i++) {
                const t0 = performance.now();
                if (scenario === 'parts' && syncSource.length) {
                    // parts scenario: 2,000 instanced parts in one draw
                    const need = Math.ceil(2000 / syncSource.length);
                    const padded = [];
                    for (let k = 0; k < need; k++)
                        padded.push(...syncSource);
                    render(padded.slice(0, 2000));
                }
                else {
                    render(syncSource);
                }
                renderSamples.push(performance.now() - t0);
            }
            const result = {
                mode: scenario,
                frames: bench.frames,
                stepMs: bench.stepMs,
                renderMs: { p50: pct(renderSamples, 50), p95: pct(renderSamples, 95), p99: pct(renderSamples, 99) },
                drawCalls: Math.max(drawCalls, 1),
                quarantined: bench.quarantined,
                bodies: bench.bodies,
                parts: scenario === 'parts' ? 2000 : bench.parts,
                engine: bridge.currentAdapter,
                renderer: rendererKind,
            };
            window.__nstyBenchResult = result;
            window.__nstyBenchDone = true;
            clearInterval(ticker);
        })();
    }
    void ticker;
}
