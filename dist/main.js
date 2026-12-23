import { World, OBJECTS } from './core.js';
import { FrameBridge, BrowserWorkerTransport } from './worker/bridge.js';
import { WebGL2Renderer } from './renderer/webgl2-instanced.js';
import { Canvas2DRenderer } from './renderer/canvas2d-fallback.js';
import { AtlasCache, GuestScratchAtlas, rendererMemoryStats } from './renderer/atlas-cache.js';
import { FoleySynth } from './audio/foley-synth.js';
import { createDefaultLexicon } from './lexicon.js';
import { PackLoader } from './region-packs.js';
const canvas = document.getElementById('game');
const input = document.getElementById('prompt');
const status = document.getElementById('status');
const params = new URLSearchParams(location.search);
const benchMode = params.get('bench');
// NSTY-403: optional region activation. Both params stay absent from the default boot path.
const countryParam = (params.get('country') || '').trim().toLowerCase();
const continentParam = (params.get('continent') || '').trim().toLowerCase();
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
    let latestGrid = null;
    let gridRevision = 0;
    let latestStats = null;
    let drawCalls = 0;
    let rendererKind = 'canvas2d';
    let glRenderer = null;
    let c2dRenderer = null;
    let glError = 0;
    const atlasCache = new AtlasCache({ maxAtlases: 4, maxVramBytes: 64 * 1024 * 1024 });
    const guestScratch = new GuestScratchAtlas();
    guestScratch.alloc(64, 64); // keep one guest glyph cell resident for off-region items
    const lexicon = createDefaultLexicon();
    let lexiconCtx = {};
    // Lazy pack loader: fetch a region/guest pack only when asked, stamp guest parts into the scratch atlas.
    const packLoader = new PackLoader(lexicon, guestScratch, (url) => fetch(url), import.meta.url);
    const loadPack = (packId) => packLoader.load(packId);
    let activeRegion = null;
    // ?country=<iso2> / ?continent=<name>: resolve the lazy pack bundle + WorldConfig before worker init.
    async function resolveRegion() {
        if (!countryParam && !continentParam)
            return null;
        let prefix = '';
        const country = countryParam || null;
        let continent = continentParam || null;
        if (country) {
            const regRes = await fetch(new URL('./packs/earth-registry.json', import.meta.url).href).catch(() => null);
            const reg = regRes && regRes.ok ? await regRes.json().catch(() => null) : null;
            const meta = reg?.regions?.countries?.[country];
            if (meta?.status === 'playable' && typeof meta.bundle === 'string') {
                prefix = meta.bundle.replace(/\/pack\.json$/, '');
                continent = meta.continent ?? continent;
            }
            else {
                continent = continent ?? meta?.continent ?? null;
                if (continent)
                    prefix = `earth/${continent}`;
            }
        }
        else if (continent) {
            prefix = `earth/${continent}`;
        }
        if (!prefix)
            return null;
        try {
            const info = await packLoader.load(prefix);
            const bundle = info.bundle;
            if (!bundle)
                return null;
            activeRegion = { packId: prefix, bundle, country, continent: bundle.continent ?? continent };
            lexiconCtx = {
                country: activeRegion.country ?? undefined,
                continent: activeRegion.continent ?? undefined,
            };
            return activeRegion;
        }
        catch {
            return null;
        }
    }
    const bootRegion = await resolveRegion();
    const bootConfig = bootRegion?.bundle?.worldConfig ?? undefined;
    window.__nstyLexicon = {
        parse: (text, ctx) => lexicon.parse(text, ctx ?? lexiconCtx),
        loadPack,
        loadedPacks: () => packLoader.loadedPacks(),
        guestScratch: () => ({ used: guestScratch.used, bytes: guestScratch.usedBytes }),
        activePack: () => (activeRegion ? {
            packId: activeRegion.packId,
            country: activeRegion.country,
            continent: activeRegion.continent,
            worldConfig: activeRegion.bundle?.worldConfig ?? null,
            situations: activeRegion.bundle?.situations ?? [],
        } : null),
        packAtlas: (packId) => packLoader.packAtlas(packId ?? activeRegion?.packId ?? ''),
    };
    const audio = new FoleySynth();
    let framesRendered = 0;
    let paused = false;
    let lastRenderMs = 0;
    const stepSamples = [];
    const renderSamples = [];
    const atlasState = { loaded: false, width: 0, height: 0, uploads: 0, parts: 0, error: '' };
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
            // Load the compiled core atlas + UV manifest (served next to dist/main.js).
            const img = new Image();
            img.onload = () => {
                try {
                    const w = img.naturalWidth || 0, h = img.naturalHeight || 0;
                    if (!w || !h) {
                        atlasState.error = 'empty atlas image';
                        return;
                    }
                    glRenderer?.uploadAtlas(img, w, h);
                    atlasState.loaded = true;
                    atlasState.width = w;
                    atlasState.height = h;
                    atlasState.uploads = glRenderer?.atlasUploads ?? 0;
                }
                catch (e) {
                    atlasState.error = String(e);
                    switchToCanvas2D('atlas upload failed');
                }
            };
            img.onerror = () => { atlasState.error = 'atlas image failed to load'; };
            img.src = new URL('./packs/core.atlas.png', import.meta.url).href;
            fetch(new URL('./packs/core.atlas.json', import.meta.url).href)
                .then((r) => (r.ok ? r.json() : null))
                .then((doc) => { if (doc && doc.parts)
                atlasState.parts = Object.keys(doc.parts).length; })
                .catch(() => { });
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
    function render(parts, grid = latestGrid, rev = gridRevision) {
        const t = performance.now() / 1000;
        const r0 = benchMode ? performance.now() : 0;
        if (rendererKind === 'webgl2' && glRenderer) {
            atlasCache.beginFrame();
            atlasCache.use('core');
            glRenderer.renderBatches([{ instances: parts, partCount: parts.length }], t, grid, rev);
            drawCalls = glRenderer.drawCalls;
            const err = glRenderer.gl.getError();
            if (err !== 0)
                glError = err;
            framesRendered++;
        }
        else if (c2dRenderer) {
            c2dRenderer.render(parts, grid);
            drawCalls = c2dRenderer.drawCalls;
            framesRendered++;
        }
        if (benchMode) {
            lastRenderMs = performance.now() - r0;
            renderSamples.push(lastRenderMs);
            while (renderSamples.length > 240)
                renderSamples.shift();
        }
    }
    const seed = 42;
    const worker = new Worker(new URL('./worker/sim-worker.js', import.meta.url), { type: 'module' });
    const bridge = new FrameBridge(new BrowserWorkerTransport(worker), {
        seed,
        config: bootConfig,
        onReady: (adapter) => {
            const name = bootRegion?.bundle?.manifest?.name;
            status.textContent = `v0.1 engine ready (${adapter}${rendererKind === 'webgl2' ? ' + webgl2' : ' + canvas2d'})${name ? ` · ${name} pack` : ''}`;
        },
        onFrame: (parts, meta) => {
            latestParts = parts;
            latestStats = meta.stats;
            gridRevision = meta.gridRevision ?? gridRevision;
            // Copy the grid pixels only when the cellular grid is active; the buffer returns to the worker after onFrame.
            latestGrid = meta.grid ? meta.grid.slice() : null;
            if (benchMode && typeof meta.stats.stepMsP50 === 'number') {
                stepSamples.push(meta.stats.stepMsP50);
                while (stepSamples.length > 240)
                    stepSamples.shift();
            }
            render(parts, meta.grid ?? null, gridRevision);
        },
    });
    bridge.onError((m) => { status.dataset.error = m; });
    bridge.start();
    if (bootRegion)
        bridge.registerPack(JSON.stringify(bootRegion.bundle));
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
        const parsed = lexicon.parse(v, lexiconCtx);
        const prompt = parsed.canonicalPrompt || v;
        bridge.spawn(prompt);
        status.textContent = 'Queued ' + prompt;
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
        const flags = { flaming: 0, frozen: 0, wet: 0, electrified: 0, metallic: 0, ghostly: 0, giant: 0 };
        for (const p of latestParts) {
            if (p.flags & 1)
                flags.flaming++;
            if (p.flags & 2)
                flags.frozen++;
            if (p.flags & 4)
                flags.wet++;
            if (p.flags & 8)
                flags.electrified++;
            if (p.flags & 16)
                flags.metallic++;
            if (p.flags & 32)
                flags.ghostly++;
            if (p.flags & 64)
                flags.giant++;
        }
        return {
            engine: 'wasm',
            adapter: bridge.currentAdapter,
            renderer: rendererKind,
            drawCalls,
            panicked: false,
            tick: dbg.stats?.tick ?? 0,
            activeBodies: dbg.stats?.bodies ?? 0,
            parts: latestParts.length,
            flags,
            atlas: {
                loaded: atlasState.loaded,
                width: atlasState.width,
                height: atlasState.height,
                uploads: glRenderer?.atlasUploads ?? atlasState.uploads,
                parts: atlasState.parts,
                error: atlasState.error,
            },
            stats: dbg.stats,
            framesRendered,
            eventQueue: { backlog: dbg.stats?.eventBacklog ?? 0, pendingMain: dbg.pendingEvents, dropped: dbg.stats?.eventDropped ?? 0 },
            audio: audio.stats,
            memory: mem,
            grid: {
                cells: latestStats?.gridCells ?? 0,
                revision: gridRevision,
                uploads: glRenderer?.gridUploads ?? c2dRenderer?.gridUploads ?? 0,
            },
            glError,
            contextLost: glRenderer?.contextLost ?? false,
            latestMeta: bridge.latestMeta,
            region: {
                packId: activeRegion?.packId ?? null,
                country: activeRegion?.country ?? null,
                continent: activeRegion?.continent ?? null,
                atlas: activeRegion ? packLoader.packAtlas(activeRegion.packId) : null,
            },
        };
    };
    window.__nstyBridge = bridge;
    // NSTY-404: optional Situation Picker for the active region pack (free sandbox stays default).
    const situationList = Array.isArray(bootRegion?.bundle?.situations) ? bootRegion.bundle.situations : [];
    const sitPanel = document.getElementById('situations');
    const sitSelect = document.getElementById('situation-select');
    const sitStatus = document.getElementById('situation-status');
    const sitCheck = document.getElementById('situation-check');
    if (situationList.length && sitPanel && sitSelect && sitStatus && sitCheck) {
        for (const s of situationList) {
            const o = document.createElement('option');
            o.value = s.id;
            o.textContent = s.name;
            sitSelect.appendChild(o);
        }
        sitPanel.hidden = false;
        sitCheck.addEventListener('click', async () => {
            const sit = situationList.find((s) => s.id === sitSelect.value);
            if (!sit)
                return;
            const res = await bridge.evaluateSituation(JSON.stringify(sit));
            sitStatus.dataset.status = res.status;
            sitStatus.textContent = `${res.status}: ` + (res.predicates ?? []).map((p) => `${p.type} ${p.ok ? 'ok' : 'not yet'}`).join(', ');
        });
    }
    window.__nstySituation = {
        list: () => situationList.map((s) => ({ id: s.id, name: s.name, description: s.description ?? '' })),
        evaluate: (sitOrId) => {
            const sit = typeof sitOrId === 'string' ? situationList.find((s) => s.id === sitOrId) : sitOrId;
            return sit ? bridge.evaluateSituation(JSON.stringify(sit)) : Promise.resolve({ status: 'unknown', won: false, predicates: [] });
        },
        select: (id) => { if (sitSelect) {
            sitSelect.value = id;
            sitSelect.dispatchEvent(new Event('change'));
        } },
    };
    // v0.3 QA hooks: latest part transforms (world meters, y down) and grid RGBA for alignment checks.
    window.__nstyFrame = () => latestParts.map((p) => ({ x: p.x, y: p.y, sx: p.sx, sy: p.sy }));
    window.__nstyGrid = () => (latestGrid ? Array.from(latestGrid) : null);
    window.__nstyFillWater = () => bridge.fillWaterBasin();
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
        // On-screen HUD: read live numbers directly on iPhone Safari / Android without DevTools.
        const hud = document.createElement('pre');
        hud.id = 'bench-hud';
        hud.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;margin:0;padding:6px 8px;background:rgba(10,14,20,0.78);color:#eaf6ff;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;border-radius:6px;pointer-events:none;white-space:pre;max-width:min(92vw,380px)';
        document.body.appendChild(hud);
        let benchResult = null;
        const drawHud = () => {
            const s = bridge.debugStats.stats;
            const stepP50 = benchResult ? benchResult.stepMs.p50 : pct(stepSamples, 50);
            const stepP95 = benchResult ? benchResult.stepMs.p95 : pct(stepSamples, 95);
            const renderP50 = benchResult ? benchResult.renderMs.p50 : pct(renderSamples, 50);
            const renderP95 = benchResult ? benchResult.renderMs.p95 : pct(renderSamples, 95);
            hud.textContent = [
                `v0.1 bench: ${scenario}`,
                `adapter: ${bridge.currentAdapter ?? '...'}  renderer: ${rendererKind}`,
                `bodies: ${s?.bodies ?? 0}  parts: ${latestParts.length}  drawCalls: ${drawCalls}`,
                `step ms   p50: ${stepP50.toFixed(2)}  p95: ${stepP95.toFixed(2)}`,
                `render ms p50: ${renderP50.toFixed(2)}  p95: ${renderP95.toFixed(2)}`,
                `grid cells: ${latestStats?.gridCells ?? 0}`,
                `NaN quarantined: ${s?.quarantined ?? 0}`,
            ].join('\n');
        };
        drawHud();
        const hudTimer = setInterval(drawHud, 200);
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
            else if (scenario === 'grid') {
                // The worker fills the 256x144 fluid/fire/ice/heat grid before stepping.
                await sleep(20);
            }
            else {
                // bodies: 300 awake rigid bodies; parts: fill to body cap then render 2000 instanced parts.
                for (let i = 0; i < 320; i++)
                    bridge.spawn(['wood', 'stone', 'rubber ball', 'anvil', 'crate', 'cat'][i % 6]);
                await waitTicks(70);
            }
            const bench = await bridge.runBench(scenario, scenario === 'chaos' ? 300 : scenario === 'grid' ? 180 : 240);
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
                gridCells: latestStats?.gridCells ?? 0,
                gridUploads: glRenderer?.gridUploads ?? c2dRenderer?.gridUploads ?? 0,
                engine: bridge.currentAdapter,
                renderer: rendererKind,
            };
            benchResult = result;
            window.__nstyBenchResult = result;
            window.__nstyBenchDone = true;
            drawHud();
            clearInterval(hudTimer);
            clearInterval(ticker);
        })();
    }
    void ticker;
}
