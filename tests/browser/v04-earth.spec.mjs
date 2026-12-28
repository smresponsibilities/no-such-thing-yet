// v0.4 Earth / India browser E2E spec (Playwright, Chromium).
// Covers: Earth Atlas desktop + mobile touch (7 continents, India, unmapped -> /forge/?country=...),
// lazy India pack + atlas load, "giant flaming auto rickshaw" + "चाय", and 1 India situation to won.
// Run locally: `npm run test:browser:v04` (needs dist/wasm + dist/packs built).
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

const CONTINENTS = ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania', 'antarctica'];
const CONTINENT_TITLES = {
  africa: 'Africa', asia: 'Asia', europe: 'Europe', north_america: 'North America',
  south_america: 'South America', oceania: 'Oceania', antarctica: 'Antarctica',
};

async function waitAtlasReady(page) {
  await page.waitForFunction(() => window.__earthAtlas && window.__earthAtlas.state.loaded === true, null, { timeout: 20000 });
}
async function waitWasmReady(page) {
  await page.waitForFunction(() => window.__nstyDebugStats && window.__nstyDebugStats().adapter !== null, null, { timeout: 30000 });
}
async function waitRegionReady(page, packId) {
  await page.waitForFunction((id) => {
    const s = window.__nstyDebugStats();
    return s.adapter === 'wasm' && s.region && s.region.packId === id && s.region.atlas && s.region.atlas.loaded && s.atlas && s.atlas.loaded;
  }, packId, { timeout: 30000 });
}

const { server, port } = await serve();
const base = `http://127.0.0.1:${port}`;
const CHROME_ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'];
fs.mkdirSync('artifacts', { recursive: true });
const results = [];
const browser = await chromium.launch(process.platform === 'win32' ? { channel: 'chromium', args: CHROME_ARGS } : { args: CHROME_ARGS });

try {
  // ================= 1. Desktop: Earth Atlas -> India pack -> situation -> screenshots =================
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    const errors = [];
    watch(page, errors);
    const packRequests = [];
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.pathname.startsWith('/dist/packs/')) packRequests.push(u.pathname);
    });
    await page.goto(`${base}/earth/index.html`, { waitUntil: 'load' });
    await waitAtlasReady(page);

    // Legend + status classes + polygon counts.
    const legend = await page.locator('.legend').innerText();
    for (const label of ['Playable (Country Pack)', 'Continent-Seeded', 'Unmapped — Claim on GitHub!']) {
      assert.ok(legend.includes(label), `legend lists "${label}"`);
    }
    const atlasInfo = await page.evaluate(() => ({
      countries: document.querySelectorAll('path.country').length,
      landmasses: document.querySelectorAll('path.landmass').length,
      playable: document.querySelectorAll('path.country.status-playable').length,
      seeded: document.querySelectorAll('path.country.status-continent-seeded').length,
      unmapped: document.querySelectorAll('path.country.status-unmapped').length,
      buttons: [...document.querySelectorAll('#continent-bar button')].map((b) => b.dataset.continent),
      stats: document.getElementById('atlas-stats').textContent,
    }));
    assert.equal(atlasInfo.countries, 195, '195 ISO-2 country polygons drawn');
    assert.ok(atlasInfo.landmasses >= 1, 'Antarctica landmass polygon drawn');
    assert.equal(atlasInfo.playable, 5, '5 playable country paths (in, jp, br, us, eg)');
    assert.equal(atlasInfo.seeded, 190, '190 continent-seeded country polygons');
    assert.equal(atlasInfo.unmapped, 0, 'zero unmapped polygons: all 195 map to a continent');
    assert.deepEqual(atlasInfo.buttons, CONTINENTS, '7 continent buttons in order');
    assert.ok(atlasInfo.stats.includes('Country Packs: 5 / 195'), `atlas stats show Country Packs: 5 / 195 (${atlasInfo.stats})`);
    assert.ok(/Continent-Seeded: \d+/.test(atlasInfo.stats), `atlas stats show the continent-seeded count (${atlasInfo.stats})`);

    // Click all 7 continents.
    for (const c of CONTINENTS) {
      const btn = page.locator(`#continent-bar button[data-continent="${c}"]`);
      await btn.click();
      const state = await page.evaluate(() => ({
        selectedContinents: window.__earthAtlas.state.selectedContinent,
        lastAction: window.__earthAtlas.state.lastAction,
        title: document.querySelector('#info h3').textContent,
        pressed: document.querySelector('#continent-bar button[aria-pressed="true"]')?.dataset.continent,
      }));
      assert.equal(state.selectedContinents, c, `${c}: selected continent`);
      assert.equal(state.lastAction.type, 'continent');
      assert.equal(state.lastAction.continent, c);
      assert.equal(state.pressed, c, `${c}: button pressed state`);
      assert.equal(state.title, CONTINENT_TITLES[c], `${c}: info panel title`);
      assert.ok(state.lastAction.href.includes(`index.html?engine=wasm&continent=${c}`), `${c}: play link uses continent param`);
    }
    results.push('desktop atlas: 195 polygons, 5 playable, 7 continent clicks');

    // Mouse wheel zoom + drag pan + reset.
    const svgBox = await page.locator('#map').boundingBox();
    const cx = svgBox.x + svgBox.width / 2;
    const cy = svgBox.y + svgBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -240);
    await page.waitForTimeout(50);
    const zoomed = await page.evaluate(() => ({ zoom: window.__earthAtlas.state.zoom, transform: document.getElementById('viewport').getAttribute('transform') }));
    assert.ok(zoomed.zoom > 1.05, `wheel zoom increases scale (${zoomed.zoom})`);
    assert.ok(/scale\(/.test(zoomed.transform), 'viewport transform applied');
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 70, cy + 40, { steps: 5 });
    await page.mouse.up();
    const panned = await page.evaluate(() => ({ tx: window.__earthAtlas.state.tx, ty: window.__earthAtlas.state.ty }));
    assert.ok(Math.abs(panned.tx) > 1 || Math.abs(panned.ty) > 1, `mouse drag pans the map (tx=${panned.tx.toFixed(1)}, ty=${panned.ty.toFixed(1)})`);
    await page.locator('#zoom-reset').click();
    const reset = await page.evaluate(() => ({ zoom: window.__earthAtlas.state.zoom, tx: window.__earthAtlas.state.tx, ty: window.__earthAtlas.state.ty }));
    assert.deepEqual(reset, { zoom: 1, tx: 0, ty: 0 }, 'zoom reset restores the default view');

    // Click a continent-seeded country (au): continent defaults play link + forge claim CTA.
    const au = await page.evaluate(() => window.__earthAtlas.select('au'));
    const auInfo = await page.evaluate(() => ({
      lastAction: window.__earthAtlas.state.lastAction,
      status: document.querySelector('#info .status')?.textContent,
      links: [...document.querySelectorAll('#info a.btn')].map((a) => ({ text: a.textContent, href: a.getAttribute('href') })),
    }));
    assert.equal(au.type, 'navigate', 'au inherits oceania biome playability');
    assert.equal(au.iso2, 'au');
    assert.equal(auInfo.status, 'Continent-Seeded');
    assert.ok(au.href.includes('index.html?engine=wasm&continent=oceania'), `au plays with oceania defaults (${au.href})`);
    assert.ok(auInfo.links.some((l) => l.href.includes('/forge/?country=au')), 'info panel renders the /forge/?country=au link');
    assert.ok(auInfo.links.some((l) => l.href.includes('index.html?engine=wasm&continent=oceania')), 'au offers continent defaults');
    results.push('desktop atlas: mouse zoom/pan/reset + au -> oceania defaults + /forge/?country=au');

    // Screenshot the Earth Atlas before leaving (re-select the continent view for a clean atlas shot).
    await page.evaluate(() => window.__earthAtlas.select('au'));
    await page.waitForTimeout(80);
    await page.screenshot({ path: 'artifacts/v04-earth-atlas.png' });
    results.push('artifact: artifacts/v04-earth-atlas.png');

    // Click playable India (in): navigates straight into the game with ?country=in.
    await page.locator('path.country[data-iso2="in"]').click({ force: true });
    await page.waitForURL(/\/index\.html\?engine=wasm&country=in$/, { timeout: 10000 });
    await waitWasmReady(page);
    await waitRegionReady(page, 'earth/asia/in');

    const region = await page.evaluate(() => {
      const pack = window.__nstyLexicon.activePack();
      const atlas = window.__nstyLexicon.packAtlas('earth/asia/in');
      const stats = window.__nstyDebugStats();
      return {
        packId: pack?.packId, country: pack?.country, continent: pack?.continent,
        seed: pack?.worldConfig?.terrainProfile?.seed,
        rainRate: pack?.worldConfig?.weather?.rainRate,
        situations: pack?.situations?.length ?? 0,
        atlas, atlasInfo: stats.region?.atlas,
        loaded: window.__nstyLexicon.loadedPacks(),
        lexEdges: window.__nstyLexicon.edge || null,
        pak: window.__nstyLexicon.parse('चाय'),
      };
    });
    assert.equal(region.packId, 'earth/asia/in', 'active region is the India bundle');
    assert.equal(region.country, 'in');
    assert.equal(region.continent, 'asia');
    assert.equal(region.seed, 1101, 'India terrain seed active from WorldConfig');
    assert.equal(region.rainRate, 2, 'India monsoon rainRate active');
    assert.equal(region.situations, 5, 'India pack ships 5 situations');
    assert.ok(region.atlas && region.atlas.loaded, 'India pack atlas lazy-loaded');
    assert.equal(region.atlas.width, 1024);
    assert.equal(region.atlas.height, 512);
    assert.ok(region.atlas.parts >= 50, `India atlas lists kit parts (${region.atlas.parts})`);
    assert.ok(region.atlas.bytes > 0, 'India atlas PNG fetched');
    assert.ok(region.loaded.includes('earth/asia/in'), 'loadedPacks records the India bundle');
    assert.ok(packRequests.some((p) => p === '/dist/packs/earth/asia/in/pack.json'), 'India pack.json fetched lazily');
    assert.ok(packRequests.some((p) => p === '/dist/packs/earth/asia/in/atlas.png'), 'India atlas.png fetched lazily');
    assert.ok(packRequests.some((p) => p === '/dist/packs/earth-registry.json'), 'earth-registry fetched for country lookup');
    assert.equal(region.pak.nouns[0].packId, 'country:in', 'चाय resolves to the India pack in-country');
    assert.equal(region.pak.nouns[0].canonical, 'masala chai');
    results.push(`india pack: lazy bundle + atlas ${region.atlas.width}x${region.atlas.height} (${region.atlas.parts} parts, ${region.atlas.bytes} bytes)`);

    // Situation picker visible with 5 India situations.
    const sitUi = await page.evaluate(() => ({
      hidden: document.getElementById('situations').hidden,
      options: [...document.querySelectorAll('#situation-select option')].map((o) => o.value),
    }));
    assert.equal(sitUi.hidden, false, 'Situation Picker visible for India pack');
    assert.equal(sitUi.options.length, 5, '5 India situations in the picker');

    // Spawn via the prompt UI: "giant flaming auto rickshaw" then "चाय".
    await page.locator('#prompt').fill('giant flaming auto rickshaw');
    await page.locator('#spawn').click();
    await page.locator('#prompt').fill('चाय');
    await page.locator('#spawn').click();
    const afterUi = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      lex: window.__nstyLexicon.parse('giant flaming auto rickshaw'),
      tick: window.__nstyDebugStats().tick,
    }));
    assert.equal(afterUi.lex.nouns[0].packId, 'country:in');
    assert.equal(afterUi.lex.canonicalPrompt, 'giant flaming auto rickshaw');
    assert.ok(/masala chai/.test(afterUi.status), `spawn status shows the canonical chai prompt (${afterUi.status})`);
    await page.evaluate(() => window.__nstyStep(40));
    await page.waitForFunction((t0) => {
      const s = window.__nstyDebugStats();
      return s.tick >= t0 + 40 && s.parts > 0;
    }, afterUi.tick, { timeout: 30000 });
    const spawned = await page.evaluate(() => {
      const s = window.__nstyDebugStats();
      return { tick: s.tick, bodies: s.activeBodies, parts: s.parts, region: s.region };
    });
    assert.ok(spawned.bodies >= 2, `auto rickshaw + chai bodies exist (${spawned.bodies})`);
    assert.ok(spawned.parts > 0, 'parts rendered after spawns');
    results.push(`india spawn: giant flaming auto rickshaw + चाय -> ${spawned.bodies} bodies, ${spawned.parts} parts`);

    // Play 1 India situation to won: in.deliver-hot-chai (spawn chai in the customer zone, step, check picker).
    const before = await page.evaluate(() => window.__nstyDebugStats().tick);
    await page.evaluate(() => {
      window.__nstyBridge.spawn('chai', 6.8, 4.0);
      window.__nstyStep(25);
    });
    await page.waitForFunction((t0) => window.__nstyDebugStats().tick >= t0 + 25, before, { timeout: 30000 });
    await page.evaluate(() => window.__nstySituation.select('in.deliver-hot-chai'));
    assert.equal(await page.locator('#situation-select').inputValue(), 'in.deliver-hot-chai');
    await page.locator('#situation-check').click();
    await page.waitForFunction(() => document.getElementById('situation-status').dataset.status === 'won', null, { timeout: 15000 });
    const sitStatus = await page.locator('#situation-status').innerText();
    const sitEval = await page.evaluate(() => window.__nstySituation.evaluate('in.deliver-hot-chai'));
    assert.equal(sitEval.status, 'won', 'situation evaluate returns won');
    assert.equal(sitEval.won, true);
    assert.ok(/won/i.test(sitStatus), `picker status reads won (${sitStatus})`);
    assert.ok(sitEval.predicates.some((p) => p.type === 'entity_in_zone' && p.ok), 'entity_in_zone predicate satisfied');
    results.push('india situation: in.deliver-hot-chai won via deterministic stepping');

    await page.waitForTimeout(200);
    await page.screenshot({ path: 'artifacts/v04-earth-india.png' });
    results.push('artifact: artifacts/v04-earth-india.png');
    assert.deepEqual(errors, [], 'zero console errors / failed requests during the desktop flow');
    await page.close();
  }

  // ================= 2. Mobile touch: tap + pinch-zoom + pan + India tap =================
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const errors = [];
    watch(page, errors);
    await page.goto(`${base}/earth/index.html`, { waitUntil: 'load' });
    await waitAtlasReady(page);

    // Tap a continent button.
    await page.locator('#continent-bar button[data-continent="africa"]').tap();
    const tapped = await page.evaluate(() => ({ c: window.__earthAtlas.state.selectedContinent, title: document.querySelector('#info h3').textContent }));
    assert.equal(tapped.c, 'africa', 'touch tap selects a continent');
    assert.equal(tapped.title, 'Africa');

    // Tap zoom in / reset buttons.
    await page.locator('#zoom-in').tap();
    const z1 = await page.evaluate(() => window.__earthAtlas.state.zoom);
    assert.ok(z1 > 1.05, `touch tap zooms in (${z1})`);
    await page.locator('#zoom-reset').tap();
    assert.equal(await page.evaluate(() => window.__earthAtlas.state.zoom), 1, 'touch reset restores zoom 1');

    // Real touch pan + pinch via CDP touch events.
    const cdp = await context.newCDPSession(page);
    const box = await page.locator('#map').boundingBox();
    const bx = box.x + box.width / 2;
    const by = box.y + box.height / 2;
    const touch = (points) => points.map(([x, y], i) => ({ x, y, id: i + 1 }));
    // One-finger pan.
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch([[bx, by]]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch([[bx + 36, by + 28]]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const pan = await page.evaluate(() => ({ tx: window.__earthAtlas.state.tx, ty: window.__earthAtlas.state.ty }));
    assert.ok(Math.abs(pan.tx) > 1 || Math.abs(pan.ty) > 1, `touch drag pans (tx=${pan.tx.toFixed(1)}, ty=${pan.ty.toFixed(1)})`);
    await page.locator('#zoom-reset').tap();
    // Two-finger pinch out.
    const pinA = [bx - 40, by];
    const pinB = [bx + 40, by];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touch([pinA, pinB]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch([[bx - 90, by], [bx + 90, by]]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touch([[bx - 120, by], [bx + 120, by]]) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const pinch = await page.evaluate(() => window.__earthAtlas.state.zoom);
    assert.ok(pinch > 1.05, `two-finger pinch zooms (${pinch.toFixed(2)})`);
    await page.locator('#zoom-reset').tap();
    await page.waitForTimeout(80);
    if ((await page.evaluate(() => window.__earthAtlas.state.zoom)) !== 1) {
      // Synthetic CDP touches can swallow the first tap on some runners; retry, then force-reset.
      await page.locator('#zoom-reset').tap();
      await page.waitForTimeout(80);
    }
    if ((await page.evaluate(() => window.__earthAtlas.state.zoom)) !== 1) {
      await page.evaluate(() => document.getElementById('zoom-reset').click());
    }
    assert.equal(await page.evaluate(() => window.__earthAtlas.state.zoom), 1, 'zoom reset after pinch restores zoom 1');

    // Tap India on the map -> navigates to the India pack. Sample the rendered bounding box for a
    // point that actually hit-tests to the India path (mobile scroll/font layout varies by runner).
    await page.locator('#map').scrollIntoViewIfNeeded();
    await page.waitForTimeout(60);
    const inPoint = await page.evaluate(() => {
      const p = document.querySelector('path.country[data-iso2="in"]');
      if (!p) return null;
      const r = p.getBoundingClientRect();
      for (const fy of [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75]) {
        for (const fx of [0.5, 0.4, 0.6, 0.3, 0.7, 0.25, 0.75]) {
          const x = r.x + r.width * fx;
          const y = r.y + r.height * fy;
          if (x > 0 && y > 0 && x < innerWidth && y < innerHeight && document.elementFromPoint(x, y) === p) return { x, y };
        }
      }
      return null;
    });
    if (!inPoint) {
      const diag = await page.evaluate(() => ({
        zoom: window.__earthAtlas.state.zoom,
        tx: window.__earthAtlas.state.tx,
        ty: window.__earthAtlas.state.ty,
        scrollY,
        inner: [innerWidth, innerHeight],
        map: (() => { const r = document.getElementById('map').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
        india: (() => { const p = document.querySelector('path.country[data-iso2="in"]'); if (!p) return null; const r = p.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })(),
      }));
      assert.fail('found a visible touch point inside the India polygon: ' + JSON.stringify(diag));
    }
    await page.touchscreen.tap(inPoint.x, inPoint.y);
    await page.waitForURL(/\/index\.html\?engine=wasm&country=in$/, { timeout: 10000 });
    await waitWasmReady(page);
    await waitRegionReady(page, 'earth/asia/in');
    const mobileRegion = await page.evaluate(() => ({
      packId: window.__nstyLexicon.activePack()?.packId,
      atlas: window.__nstyLexicon.packAtlas('earth/asia/in'),
      width: window.innerWidth,
    }));
    assert.equal(mobileRegion.packId, 'earth/asia/in', 'mobile tap loads the India pack');
    assert.ok(mobileRegion.atlas && mobileRegion.atlas.loaded, 'mobile lazy atlas load');
    assert.ok(mobileRegion.width <= 390, 'mobile viewport is narrow (touch layout)');
    assert.deepEqual(errors, [], 'zero console errors during the mobile touch flow');
    results.push(`mobile touch: tap continent, tap zoom, touch pan/pinch (zoom ${pinch.toFixed(2)}), tap India -> pack loaded`);
    await context.close();
  }

  for (const line of results) console.log('ok v04 ' + line);
  console.log(`ok v04 earth e2e: ${results.length} checks passed`);
} finally {
  await browser.close();
  server.close();
}
