// NSTY-401: lightweight interactive vector Earth Atlas selector.
// Loads only the lazy atlas assets (never part of the main boot budget).
const REGISTRY_URL = new URL('../dist/packs/earth-registry.json', import.meta.url).href;
const ATLAS_URL = new URL('../dist/packs/earth-atlas.json', import.meta.url).href;
// NSTY-504: build-time coverage board + contributor attribution (static JSON, no GitHub API calls).
const COVERAGE_URL = new URL('../dist/packs/earth-coverage.json', import.meta.url).href;
// NSTY-601: lazy planet registry (never part of the main boot payload).
const PLANETS_URL = new URL('../dist/packs/planets-registry.json', import.meta.url).href;
const STATUS_LABEL = {
  playable: 'Playable (Country Pack)',
  'continent-seeded': 'Continent-Seeded',
  unmapped: 'Unmapped — Claim on GitHub!',
};
const CONTINENT_ORDER = ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania', 'antarctica'];
const CONTINENT_NAMES = {
  africa: 'Africa', asia: 'Asia', europe: 'Europe', north_america: 'North America',
  south_america: 'South America', oceania: 'Oceania', antarctica: 'Antarctica',
};

const svg = document.getElementById('map');
const viewport = document.getElementById('viewport');
const info = document.getElementById('info');
const continentBar = document.getElementById('continent-bar');
const statsEl = document.getElementById('atlas-stats');

const state = {
  selected: null,
  selectedContinent: null,
  lastAction: null,
  zoom: 1,
  tx: 0,
  ty: 0,
  countries: {},
  continents: {},
  coverage: null,
  loaded: false,
};

const ready = (async () => {
  const [registry, atlas, coverage] = await Promise.all([
    fetch(REGISTRY_URL).then((r) => { if (!r.ok) throw new Error(`registry ${r.status}`); return r.json(); }),
    fetch(ATLAS_URL).then((r) => { if (!r.ok) throw new Error(`atlas ${r.status}`); return r.json(); }),
    fetch(COVERAGE_URL).then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  state.countries = registry.regions.countries;
  state.continents = registry.regions.continents;
  state.coverage = coverage;
  renderAtlas(atlas, registry);
  renderContinentBar();
  renderCoverage();
  statsEl.textContent =
    `Country Packs: ${registry.countriesMapped} / ${registry.countriesTotal} · ` +
    `Continent-Seeded: ${registry.continentSeeded} · Unmapped: ${registry.unmappedCountries} · ` +
    `${registry.totalObjects} earth objects · ${registry.languages.join(', ')}`;
  state.loaded = true;
  return true;
})();

function renderCoverage() {
  const cov = state.coverage;
  if (!cov) return;
  const fill = document.getElementById('coverage-fill');
  const progress = document.getElementById('coverage-progress');
  const stats = document.getElementById('coverage-stats');
  const meta = document.getElementById('coverage-meta');
  const total = cov.countriesTotal ?? 195;
  const pct = total > 0 ? Math.max(0, Math.min(100, (cov.countriesMapped / total) * 100)) : 0;
  if (fill) fill.style.width = `${pct.toFixed(2)}%`;
  if (progress) {
    progress.setAttribute('aria-valuemax', String(total));
    progress.setAttribute('aria-valuenow', String(cov.countriesMapped));
    progress.setAttribute('aria-valuetext', `${cov.countriesMapped} of ${total} countries mapped`);
  }
  if (stats) stats.textContent = `Countries Mapped: ${cov.countriesMapped} / ${total}`;
  if (meta) {
    meta.textContent =
      `Total Objects: ${cov.totalObjects} · Active Languages: ${(cov.activeLanguages ?? cov.languages ?? []).join(', ')}` +
      ` · Continent-Seeded: ${cov.continentSeeded} · Unmapped: ${cov.unmappedCountries}`;
  }
  const continentsEl = document.getElementById('coverage-continents');
  if (continentsEl) {
    continentsEl.replaceChildren();
    for (const continent of CONTINENT_ORDER) {
      const c = cov.continents?.[continent];
      if (!c) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.coverageContinent = continent;
      const credits = c.contributors?.length ? ' · by ' + c.contributors.map((h) => '@' + h).join(', ') : '';
      btn.innerHTML = `${CONTINENT_NAMES[continent]}<small>${c.countriesMapped} playable · ${c.continentSeeded} seeded · ${c.unmappedCountries} unmapped · ${c.objects} objects${credits}</small>`;
      btn.addEventListener('click', (ev) => { ev.stopPropagation(); selectContinent(continent); });
      continentsEl.appendChild(btn);
    }
  }
  const contribEl = document.getElementById('coverage-contributors');
  if (contribEl) {
    contribEl.replaceChildren();
    const board = cov.contributorLeaderboard ?? [];
    if (!board.length) {
      const span = document.createElement('span');
      span.textContent = 'Be the first contributor!';
      contribEl.appendChild(span);
    }
    for (const entry of board) {
      const span = document.createElement('span');
      span.dataset.handle = entry.handle;
      span.title = `${entry.objects} objects · ${entry.countries} country pack(s) · ${entry.seededCountries} seeded countries`;
      span.textContent = `@${entry.handle} · ${entry.objects}`;
      contribEl.appendChild(span);
    }
  }
  const progressEl = document.getElementById('coverage-progress');
  if (progressEl) progressEl.dataset.mapped = String(cov.countriesMapped);
}

function ringsToPath(rings) {
  let d = '';
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i += 2) {
      d += `${i === 0 ? 'M' : 'L'}${ring[i]} ${ring[i + 1]}`;
    }
    d += 'Z';
  }
  return d;
}

function renderAtlas(atlas, registry) {
  const ns = 'http://www.w3.org/2000/svg';
  const frag = document.createDocumentFragment();
  // Antarctica landmass (continent-level, not one of the 195 countries).
  for (const ring of atlas.continents?.antarctica ?? []) {
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', ringsToPath([ring]));
    p.setAttribute('class', 'landmass');
    frag.appendChild(p);
  }
  for (const [iso2, continent, rings] of atlas.countries) {
    const meta = state.countries[iso2] ?? registry.regions.countries[iso2] ?? { status: 'unmapped', name: iso2.toUpperCase(), continent };
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', ringsToPath(rings));
    p.setAttribute('class', `country status-${meta.status}`);
    p.setAttribute('data-iso2', iso2);
    p.setAttribute('data-continent', continent);
    p.setAttribute('data-name', meta.name);
    p.setAttribute('role', 'button');
    p.setAttribute('aria-label', `${meta.name}: ${STATUS_LABEL[meta.status] ?? meta.status}`);
    const title = document.createElementNS(ns, 'title');
    title.textContent = `${meta.name} — ${STATUS_LABEL[meta.status] ?? meta.status}`;
    p.appendChild(title);
    frag.appendChild(p);
  }
  viewport.replaceChildren(frag);
  applyTransform();
}

function renderContinentBar() {
  continentBar.replaceChildren();
  for (const continent of CONTINENT_ORDER) {
    const c = state.continents[continent] ?? { status: 'unmapped', objects: 0 };
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = `continent-${continent}`;
    btn.dataset.continent = continent;
    btn.setAttribute('aria-pressed', state.selectedContinent === continent ? 'true' : 'false');
    const playable = c.playableCountries ?? 0;
    btn.innerHTML = `${CONTINENT_NAMES[continent]}<small>${c.status === 'unmapped' ? 'Unmapped' : `${c.objects} objects · ${playable} playable`}</small>`;
    btn.addEventListener('click', (ev) => { ev.stopPropagation(); selectContinent(continent); });
    continentBar.appendChild(btn);
  }
}

function updatePressed() {
  for (const btn of continentBar.querySelectorAll('button')) {
    btn.setAttribute('aria-pressed', btn.dataset.continent === state.selectedContinent ? 'true' : 'false');
  }
  for (const p of viewport.querySelectorAll('path.country')) {
    p.classList.toggle('selected', p.dataset.iso2 === state.selected?.iso2);
  }
}

function playCountryUrl(iso2) {
  const meta = state.countries[iso2];
  if (!meta) return `../index.html?engine=wasm&country=${encodeURIComponent(iso2)}`;
  if (meta.status === 'playable') return `../index.html?engine=wasm&country=${encodeURIComponent(iso2)}`;
  if (meta.status === 'continent-seeded') return `../index.html?engine=wasm&continent=${encodeURIComponent(meta.continent)}&country=${encodeURIComponent(iso2)}`;
  return `../index.html?engine=wasm&continent=${encodeURIComponent(meta.continent)}`;
}
function continentPlayUrl(continent) {
  return `../index.html?engine=wasm&continent=${encodeURIComponent(continent)}`;
}

function showInfo({ title, statusClass, statusText, lines, primary, secondary, credits }) {
  info.replaceChildren();
  const st = document.createElement('div');
  st.className = `status ${statusClass}`;
  st.textContent = statusText;
  info.appendChild(st);
  const h = document.createElement('h3');
  h.textContent = title;
  info.appendChild(h);
  for (const line of lines) {
    const p = document.createElement('p');
    p.textContent = line;
    info.appendChild(p);
  }
  if (credits && credits.length) {
    const div = document.createElement('div');
    div.className = 'credits';
    div.textContent = `Contributors: ${credits.map((h) => '@' + h).join(', ')}`;
    info.appendChild(div);
  }
  const mk = (label, href, cls) => {
    const a = document.createElement('a');
    a.className = `btn${cls ? ' ' + cls : ''}`;
    a.textContent = label;
    a.href = href;
    return a;
  };
  if (primary) info.appendChild(mk(primary.label, primary.href, ''));
  if (secondary) info.appendChild(mk(secondary.label, secondary.href, 'secondary'));
}

/** Select a country. Playable countries navigate straight into the game with their pack + terrain. */
function select(iso2, { navigate = true } = {}) {
  const meta = state.countries[iso2];
  if (!meta) return null;
  state.selected = { type: 'country', iso2, ...meta };
  state.lastAction = { type: 'country', iso2 };
  updatePressed();
  const cont = state.continents[meta.continent] ?? {};
  if (meta.status === 'playable') {
    const href = playCountryUrl(iso2);
    state.lastAction = { type: 'navigate', iso2, href };
    const credits = state.coverage?.countries?.[iso2]?.contributors ?? meta.contributors ?? [];
    showInfo({
      title: meta.name,
      statusClass: 'playable',
      statusText: STATUS_LABEL.playable,
      lines: [`${meta.objects} native objects · ${(meta.languages ?? ['en']).join(', ')}`, 'Opening the country pack and its terrain…'],
      credits,
      primary: { label: `Play ${meta.name}`, href },
    });
    if (navigate) setTimeout(() => { location.href = href; }, 0);
    return state.lastAction;
  }
  if (meta.status === 'continent-seeded') {
    const href = playCountryUrl(iso2);
    state.lastAction = { type: 'navigate', iso2, href };
    const credits = state.coverage?.countries?.[iso2]?.contributors ?? [];
    showInfo({
      title: meta.name,
      statusClass: 'continent-seeded',
      statusText: STATUS_LABEL['continent-seeded'],
      lines: [`Seeded by the ${CONTINENT_NAMES[meta.continent]} continent pack.`, 'Opens with continent terrain and native objects.'],
      credits,
      primary: { label: `Play with ${CONTINENT_NAMES[meta.continent]} Defaults`, href },
      secondary: { label: `Claim ${meta.name} in the Forge (/forge/?country=${iso2})`, href: `../forge/?country=${encodeURIComponent(iso2)}` },
    });
    if (navigate) setTimeout(() => { location.href = href; }, 0);
    return state.lastAction;
  }
  // Unmapped: offer continent defaults + the Forge claim link (never navigate away automatically).
  const hasContinent = cont.status !== 'unmapped';
  const forgeHref = `../forge/?country=${encodeURIComponent(iso2)}`;
  showInfo({
    title: meta.name,
    statusClass: 'unmapped',
    statusText: STATUS_LABEL.unmapped,
    lines: [
      hasContinent
        ? `No ${meta.name} country pack yet. You can still play with ${CONTINENT_NAMES[meta.continent]} continent defaults.`
        : `No ${meta.name} pack or continent pack yet. Claim it in the Forge on GitHub.`,
      'Every country pack is CC0-1.0 and needs no engine code — drop a folder in packs/earth/ and open a PR.',
    ],
    primary: hasContinent ? { label: `Play with ${CONTINENT_NAMES[meta.continent]} Defaults`, href: continentPlayUrl(meta.continent) } : null,
    secondary: { label: `Claim on GitHub — open /forge/?country=${iso2}`, href: forgeHref },
  });
  state.lastAction = { type: 'unmapped', iso2, forgeHref, continentPlayHref: hasContinent ? continentPlayUrl(meta.continent) : null };
  return state.lastAction;
}

function selectContinent(continent) {
  if (!CONTINENT_ORDER.includes(continent)) return null;
  const c = state.continents[continent] ?? { status: 'unmapped', objects: 0 };
  state.selectedContinent = continent;
  state.selected = { type: 'continent', continent };
  state.lastAction = { type: 'continent', continent, href: continentPlayUrl(continent) };
  updatePressed();
  const seeded = Object.values(state.countries).filter((x) => x.continent === continent && x.status === 'continent-seeded').length;
  const playable = Object.values(state.countries).filter((x) => x.continent === continent && x.status === 'playable').length;
  const credits = state.coverage?.continents?.[continent]?.contributors ?? [];
  showInfo({
    title: CONTINENT_NAMES[continent],
    statusClass: c.status,
    statusText: c.status === 'unmapped' ? STATUS_LABEL.unmapped : 'Continent-Seeded',
    lines: c.status === 'unmapped'
      ? ['No continent pack yet. Claim it on GitHub.']
      : [`${c.objects} native objects · ${playable} playable country pack(s) · ${seeded} seeded countries.`, `WorldConfig: ${JSON.stringify(c.worldConfig ?? {})}`],
    credits,
    primary: c.status === 'unmapped' ? null : { label: `Play ${CONTINENT_NAMES[continent]} with continent defaults`, href: continentPlayUrl(continent) },
  });
  return state.lastAction;
}

function applyTransform() {
  viewport.setAttribute('transform', `translate(${state.tx} ${state.ty}) scale(${state.zoom})`);
}
function screenToViewBox(ev) {
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  return {
    x: ((ev.clientX - r.left) / r.width) * vb.width,
    y: ((ev.clientY - r.top) / r.height) * vb.height,
  };
}
function zoomAt(factor, cx = 1800, cy = 900) {
  const k0 = state.zoom;
  const k1 = Math.max(1, Math.min(12, k0 * factor));
  const ratio = k1 / k0;
  state.tx = cx - (cx - state.tx) * ratio;
  state.ty = cy - (cy - state.ty) * ratio;
  state.zoom = k1;
  applyTransform();
}

// Pointer pan / pinch-zoom / tap-to-select (mouse + touch).
const pointers = new Map();
let dragMoved = 0;
let pinchDist = 0;
let downTarget = null;
svg.addEventListener('pointerdown', (ev) => {
  pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
  svg.setPointerCapture?.(ev.pointerId);
  dragMoved = 0;
  downTarget = ev.target;
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
  }
  svg.classList.add('dragging');
});
svg.addEventListener('pointermove', (ev) => {
  const prev = pointers.get(ev.pointerId);
  if (!prev) return;
  const cur = { x: ev.clientX, y: ev.clientY };
  if (pointers.size === 2) {
    pointers.set(ev.pointerId, cur);
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinchDist > 0) zoomAt(dist / pinchDist);
    pinchDist = dist;
    dragMoved += 10;
    return;
  }
  const r = svg.getBoundingClientRect();
  const vb = svg.viewBox.baseVal;
  const dx = ((cur.x - prev.x) / r.width) * vb.width;
  const dy = ((cur.y - prev.y) / r.height) * vb.height;
  pointers.set(ev.pointerId, cur);
  dragMoved += Math.hypot(cur.x - prev.x, cur.y - prev.y);
  state.tx += dx;
  state.ty += dy;
  applyTransform();
});
function endPointer(ev) {
  pointers.delete(ev.pointerId);
  if (pointers.size === 0) svg.classList.remove('dragging');
  if (ev.type === 'pointerup' && dragMoved < 7 && downTarget) {
    const target = downTarget.closest?.('path.country') ?? (downTarget.dataset?.iso2 ? downTarget : null);
    downTarget = null;
    if (target?.dataset?.iso2) select(target.dataset.iso2);
  } else {
    downTarget = null;
  }
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);
svg.addEventListener('wheel', (ev) => {
  ev.preventDefault();
  const p = screenToViewBox(ev);
  zoomAt(ev.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
}, { passive: false });
document.getElementById('zoom-in').addEventListener('click', () => zoomAt(1.35));
document.getElementById('zoom-out').addEventListener('click', () => zoomAt(1 / 1.35));
document.getElementById('zoom-reset').addEventListener('click', () => { state.zoom = 1; state.tx = 0; state.ty = 0; applyTransform(); });


// ---- NSTY-601: Planets / Worlds tab + modal (lazy registry; same WorldConfig swap path) ----
const worldsModal = document.getElementById('worlds-modal');
const planetsList = document.getElementById('planets-list');
const planetsStatus = document.getElementById('planets-status');
const worlds = { loaded: false, registry: null, activeTab: 'planets', error: '' };

async function loadPlanets() {
  if (worlds.loaded) return worlds.registry;
  try {
    const res = await fetch(PLANETS_URL);
    if (!res.ok) throw new Error(`planets registry ${res.status}`);
    worlds.registry = await res.json();
    worlds.loaded = true;
  } catch (e) {
    worlds.error = String(e);
    if (planetsStatus) planetsStatus.textContent = 'Planet registry failed to load: ' + worlds.error;
  }
  return worlds.registry;
}

function renderPlanets(reg) {
  if (!planetsList) return;
  planetsList.replaceChildren();
  const planets = reg?.planets ?? {};
  for (const slug of Object.keys(planets)) {
    const p = planets[slug];
    const wc = p.worldConfig ?? {};
    const card = document.createElement('div');
    card.className = 'planet-card';
    card.dataset.planet = slug;
    card.style.cssText = 'border:1px solid var(--line);border-radius:10px;padding:10px;background:#132030;display:flex;flex-direction:column;gap:6px';
    const h = document.createElement('h3');
    h.textContent = p.name ?? slug;
    h.style.cssText = 'margin:0;font-size:15px';
    card.appendChild(h);
    const meta = document.createElement('div');
    meta.style.cssText = 'font-size:11px;color:var(--muted);line-height:1.5';
    const gm = typeof wc.gravity === 'number' ? (wc.gravity / 100).toFixed(2) : '?';
    meta.textContent = `${p.objects ?? 0} objects · gravity ${gm} m/s² · ${wc.temperatureC ?? '?'} C · O2 ${wc.oxygen ?? '?'} · air ${wc.airDensity ?? '?'}`;
    card.appendChild(meta);
    const a = document.createElement('a');
    a.id = `planet-${slug}`;
    a.className = 'btn';
    a.href = `../index.html?engine=wasm&planet=${encodeURIComponent(slug)}`;
    a.textContent = `Play ${p.name ?? slug}`;
    a.style.cssText = 'display:block;text-align:center;padding:7px 8px;border-radius:8px;background:#2e9e5b;color:#04150b;text-decoration:none;font-weight:600;font-size:13px';
    a.addEventListener('click', () => { state.lastAction = { type: 'planet', planet: slug, href: a.href }; });
    card.appendChild(a);
    planetsList.appendChild(card);
  }
  if (planetsStatus) {
    planetsStatus.textContent = `${reg?.planetsTotal ?? 0} planet pack(s) · ${reg?.totalObjects ?? 0} objects · lazy-loaded WorldConfig bundles`;
  }
}

function setWorldsTab(tab) {
  worlds.activeTab = tab === 'forge' ? 'forge' : 'planets';
  const isPlanets = worlds.activeTab === 'planets';
  const tabPlanets = document.getElementById('worlds-tab-planets');
  const tabForge = document.getElementById('worlds-tab-forge');
  const panelPlanets = document.getElementById('worlds-panel-planets');
  const panelForge = document.getElementById('worlds-panel-forge');
  if (tabPlanets) {
    tabPlanets.setAttribute('aria-selected', String(isPlanets));
    tabPlanets.style.borderColor = isPlanets ? '#9fd3ff' : 'var(--line)';
    tabPlanets.style.background = isPlanets ? '#24405a' : '#1d2c3b';
  }
  if (tabForge) {
    tabForge.setAttribute('aria-selected', String(!isPlanets));
    tabForge.style.borderColor = !isPlanets ? '#9fd3ff' : 'var(--line)';
    tabForge.style.background = !isPlanets ? '#24405a' : '#1d2c3b';
  }
  if (panelPlanets) panelPlanets.hidden = !isPlanets;
  if (panelForge) panelForge.hidden = isPlanets;
}

async function openWorlds(tab = 'planets') {
  setWorldsTab(tab);
  if (worldsModal && !worldsModal.open) {
    if (typeof worldsModal.showModal === 'function') worldsModal.showModal();
    else worldsModal.setAttribute('open', '');
  }
  const reg = await loadPlanets();
  if (reg) renderPlanets(reg);
  document.getElementById('tab-worlds')?.setAttribute('aria-selected', 'true');
  return reg;
}
function closeWorlds() {
  if (!worldsModal) return;
  if (typeof worldsModal.close === 'function') worldsModal.close();
  else worldsModal.removeAttribute('open');
  document.getElementById('tab-worlds')?.setAttribute('aria-selected', 'false');
}

document.getElementById('open-worlds')?.addEventListener('click', () => { void openWorlds('planets'); });
document.getElementById('tab-worlds')?.addEventListener('click', () => { void openWorlds('planets'); });
document.getElementById('tab-earth')?.addEventListener('click', () => { closeWorlds(); });
document.getElementById('close-worlds')?.addEventListener('click', () => closeWorlds());
document.getElementById('worlds-tab-planets')?.addEventListener('click', () => setWorldsTab('planets'));
document.getElementById('worlds-tab-forge')?.addEventListener('click', () => setWorldsTab('forge'));
window.__nstyWorlds = {
  open: openWorlds,
  close: closeWorlds,
  tab: (t) => setWorldsTab(t),
  planets: () => worlds.registry,
  listPlanets: () => Object.values(worlds.registry?.planets ?? {}).map((p) => ({ planet: p.planet, name: p.name, objects: p.objects, worldConfig: p.worldConfig })),
};

window.__earthAtlas = {
  state,
  ready,
  registry: () => ({ countries: state.countries, continents: state.continents }),
  coverage: () => state.coverage,
  coverageFor: (iso2) => state.coverage?.countries?.[iso2] ?? null,
  select: (iso2) => select(iso2, { navigate: false }),
  selectContinent,
  playCountryUrl,
  list: () => Object.values(state.countries).map((c) => ({ iso2: c.iso2, name: c.name, status: c.status, continent: c.continent })),
};

// ---- NSTY-602: Forge a World (lazy module import; same deterministic TS/Rust hashing) ----
const forgeInput = document.getElementById('forge-phrase');
const forgeReadout = document.getElementById('forge-readout');
const forgeStatus = document.getElementById('forge-status');
const forgePlay = document.getElementById('forge-play');
const forgeCopy = document.getElementById('forge-copy');
const forgeState = { phrase: '', world: null, hash: '', url: '', module: null, pending: 0 };

async function loadForgeModule() {
  if (!forgeState.module) forgeState.module = await import('../dist/world/forger.js');
  return forgeState.module;
}

function playWorldBaseUrl() {
  const base = new URL('../index.html', import.meta.url);
  return base.origin + base.pathname + '?engine=wasm';
}

function renderForgeReadout(world) {
  if (!forgeReadout || !world) return;
  const c = world.config;
  const g = (c.gravity / 100).toFixed(2);
  forgeReadout.textContent = [
    `Gravity     ${g} m/s² (${(c.gravity / 981).toFixed(2)} g)`,
    `Temp        ${c.temperatureC} °C`,
    `O2          ${(c.oxygen * 100).toFixed(0)}%   Air Density ${c.airDensity.toFixed(2)}`,
    `Wind        ${(c.wind / 100).toFixed(1)} m/s · gust ${c.weather.windGust.toFixed(1)} · updraft ${c.weather.thermalUpdraft.toFixed(1)}`,
    `Rain        ${c.weather.rainRate.toFixed(1)} · lightning ${c.weather.ambientLightning.toFixed(1)}`,
    `Terrain     seed ${c.terrainProfile.seed} · roughness ${c.terrainProfile.roughness.toFixed(2)} · water ${c.terrainProfile.waterLevel.toFixed(1)} · ${c.terrainProfile.surfaceMaterial}`,
    `Palette     sky:${world.skyToken} · surface:${world.surfaceToken}`,
    `World ID    ${world.worldId}${world.keywords.length ? ' · ' + world.keywords.join(', ') : ''}`,
  ].join('\n');
}

async function updateForge() {
  if (!forgeInput) return;
  const phrase = forgeInput.value;
  const seq = ++forgeState.pending;
  if (!phrase.trim()) {
    forgeState.world = null;
    forgeState.hash = '';
    forgeState.url = '';
    if (forgeReadout) forgeReadout.textContent = 'Gravity … · Temp … · O2 … · Air Density …';
    if (forgeStatus) forgeStatus.textContent = '';
    return;
  }
  try {
    const m = await loadForgeModule();
    if (seq !== forgeState.pending) return;
    const world = m.forgePhrase(phrase);
    const hash = m.encodeWorldHash(phrase);
    forgeState.world = world;
    forgeState.phrase = phrase;
    forgeState.hash = hash;
    forgeState.url = playWorldBaseUrl() + hash;
    (window as any).__nstyLastWorldUrl = forgeState.url;
    renderForgeReadout(world);
    if (forgeStatus) forgeStatus.textContent = `Link ready: ${hash} · same phrase always gives the same world`;
  } catch (e) {
    if (forgeStatus) forgeStatus.textContent = 'Forge failed: ' + (e instanceof Error ? e.message : String(e));
  }
}

forgeInput?.addEventListener('input', () => { void updateForge(); });
forgePlay?.addEventListener('click', async () => {
  await updateForge();
  if (forgeState.url) location.href = forgeState.url;
});
forgeCopy?.addEventListener('click', async () => {
  await updateForge();
  if (!forgeState.url) return;
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(forgeState.url);
    else {
      const ta = document.createElement('textarea');
      ta.value = forgeState.url; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    if (forgeStatus) forgeStatus.textContent = `Copied world link · ${forgeState.hash}`;
  } catch {
    if (forgeStatus) forgeStatus.textContent = `World link: ${forgeState.url}`;
  }
});
window.__nstyWorlds = Object.assign(window.__nstyWorlds, {
  forge: (phrase) => { if (forgeInput) forgeInput.value = phrase; return updateForge(); },
  forgeState: () => ({ phrase: forgeState.phrase, hash: forgeState.hash, url: forgeState.url, world: forgeState.world }),
});
window.__nstyWorldForge = {
  set: (phrase) => { if (forgeInput) forgeInput.value = phrase; return updateForge(); },
  state: () => ({ phrase: forgeState.phrase, hash: forgeState.hash, url: forgeState.url, world: forgeState.world }),
};
