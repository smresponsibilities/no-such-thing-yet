// NSTY-304: zero-framework in-browser pack builder for /forge/.
// Uses the existing 120-part manifest/atlas and the real Rust/WASM sim.
// No runtime AI, no network calls except local static assets. noindex page.
const RIGS = ['rigid', 'biped', 'quadruped', 'wheeled_2', 'wheeled_4', 'winged', 'rope_chain'];
const TRAITS = ['flammable', 'heavy', 'buoyant', 'magnetic', 'heat', 'liquid', 'metallic', 'creature', 'explosive'];
const MATERIALS = ['wood', 'iron', 'steel', 'stone', 'rubber', 'organic', 'fabric', 'glass', 'liquid'];
const PALETTE = {
  wood_primary: '#b07a4b', wood_dark: '#7a4f2b', metal_light: '#c9d1d9', metal_dark: '#5c6670',
  accent_warm: '#e8613c', accent_cool: '#3da5d9', fabric_green: '#5a9e5a', flame_core: '#ffd166',
  flame_outer: '#f3722c', ice_tint: '#a9dcff', organic_tan: '#d9b382', rubber_dark: '#2b2d42',
  glass_clear: '#d6f5f2', stone_gray: '#8d99ae', foliage_green: '#3d7a3d', foliage_dark: '#285a28',
  water_primary: '#4ea8de', water_dark: '#2a6f97', fur_primary: '#c98b5a', fur_dark: '#7f5539',
  beak_yellow: '#f2c14e', meat_pink: '#e5989b', shadow_purple: '#6d597a', snow_white: '#f7f7f7',
};
const PALETTE_TOKENS = Object.keys(PALETTE);
const ID_RE = /^[a-z0-9-]+\.[a-z0-9 -]+$/;
const FALLBACK_DENY = ['mario', 'pokemon', 'pikachu', 'minecraft', 'fortnite', 'nintendo', 'disney', 'marvel', 'lego', 'fuck', 'shit'];

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const els = {
  country: $('forge-country'), id: $('forge-id'), name: $('forge-name'), rig: $('forge-rig'), material: $('forge-material'),
  aliases: $('forge-aliases'), traits: $('traits'), parts: $('parts'), addPart: $('add-part'), exportBtn: $('export-pack'),
  exportStatus: $('export-status'), errors: $('errors'), engineStatus: $('engine-status'), status: $('status'),
  canvas: $('forge-canvas'), testDrop: $('test-drop'), testFire: $('test-fire'), testWater: $('test-water'),
  toggleCollider: $('toggle-collider'),
};

const state = {
  manifest: null,
  partMap: new Map(),
  atlas: null,
  atlasImg: null,
  colliders: null,
  denylist: [...FALLBACK_DENY],
  wasmMod: null,
  handle: null,
  engine: null,
  frameCount: 0,
  running: false,
  colliderOverlay: false,
  lastPackJson: null,
  lastFrameParts: 0,
};

function slugify(s) {
  return String(s || 'object').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'object';
}

function currentId() {
  const ns = slugify(els.country.value || 'draft').replace(/-/g, '');
  const name = slugify(els.name.value || 'object');
  return `${ns}.${name}`;
}
function refreshId() {
  els.id.value = currentId();
}

function addOption(select, value, label) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = label;
  select.appendChild(o);
}

function selectedTraits() {
  return [...els.traits.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
}

function refreshTraitBudget() {
  const checked = els.traits.querySelectorAll('input[type=checkbox]:checked').length;
  for (const c of els.traits.querySelectorAll('input[type=checkbox]')) {
    c.disabled = !c.checked && checked >= 5;
  }
}

function updateSocketOptions(row) {
  const partId = row.querySelector('.part-select').value;
  const sel = row.querySelector('.socket-select');
  const prev = sel.value;
  sel.innerHTML = '';
  addOption(sel, '', '(no socket)');
  const def = state.partMap.get(partId);
  for (const s of Object.keys(def?.sockets ?? {})) addOption(sel, s, s);
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
  else if (sel.options.length > 1) sel.value = sel.options[1].value;
}

function makeSlider(labelText, cls, min, max, step, value) {
  const label = document.createElement('label');
  label.textContent = labelText;
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;gap:4px;align-items:center';
  const range = document.createElement('input');
  range.type = 'range';
  range.className = cls;
  range.min = String(min); range.max = String(max); range.step = String(step); range.value = String(value);
  const num = document.createElement('input');
  num.type = 'number';
  num.className = cls + '-num';
  num.min = String(min); num.max = String(max); num.step = String(step); num.value = String(value);
  num.style.cssText = 'width:58px;padding:1px 3px;font-size:11px';
  range.addEventListener('input', () => { num.value = range.value; });
  num.addEventListener('input', () => { if (num.value !== '') range.value = num.value; });
  wrap.append(range, num);
  label.appendChild(wrap);
  return label;
}

function addPartRow(defaults = {}) {
  const row = document.createElement('div');
  row.className = 'part-row';
  const idx = els.parts.querySelectorAll('.part-row').length;
  const defPart = defaults.part || (idx === 0 ? 'core.hull-cart' : idx <= 2 ? 'core.wheel-wood' : 'core.prop-bolt');
  const grid = document.createElement('div');
  grid.className = 'grid';
  const mkSel = (cls, labelText) => {
    const wrap = document.createElement('div');
    const label = document.createElement('label');
    label.textContent = labelText;
    const sel = document.createElement('select');
    sel.className = cls;
    wrap.append(label, sel);
    return { wrap, sel };
  };
  const partSel = mkSel('part-select', 'Part');
  for (const p of state.manifest.parts) addOption(partSel.sel, p.id, `${p.category} · ${p.id.replace('core.', '')}`);
  partSel.sel.value = defPart;
  const socketSel = mkSel('socket-select', 'Anchor socket');
  const colorSel = mkSel('color-select', 'Palette token');
  for (const t of PALETTE_TOKENS) addOption(colorSel.sel, t, t);
  colorSel.sel.value = defaults.color || (idx <= 0 ? 'wood_primary' : 'wood_dark');
  grid.append(partSel.wrap, socketSel.wrap, colorSel.wrap);

  const sliders = document.createElement('div');
  sliders.className = 'sliders';
  const defPos = defaults.pos || (idx === 0 ? [0, 0] : idx === 1 ? [-12, 14] : idx === 2 ? [12, 14] : [0, 8]);
  sliders.append(
    makeSlider('pos x (cm)', 'pos-x', -60, 60, 1, defPos[0]),
    makeSlider('pos y (cm)', 'pos-y', -60, 60, 1, defPos[1]),
    makeSlider('rot (deg)', 'rot', -180, 180, 5, defaults.rot ?? 0),
    makeSlider('scale', 'scale', 0.25, 2, 0.05, defaults.scale ?? 1),
    makeSlider('z layer', 'z', 0, 5, 1, defaults.z ?? idx),
  );
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove-part secondary';
  remove.textContent = 'Remove part';
  remove.style.marginTop = '6px';
  remove.addEventListener('click', () => { row.remove(); });
  partSel.sel.addEventListener('change', () => updateSocketOptions(row));
  row.append(grid, sliders, remove);
  els.parts.appendChild(row);
  updateSocketOptions(row);
  if (defaults.socket) row.querySelector('.socket-select').value = defaults.socket;
  return row;
}

function readParts() {
  return [...els.parts.querySelectorAll('.part-row')].map((row) => {
    const num = (cls) => Number(row.querySelector('.' + cls).value);
    const part = row.querySelector('.part-select').value;
    const socket = row.querySelector('.socket-select').value;
    const color = row.querySelector('.color-select').value;
    const out = {
      part,
      pos: [num('pos-x'), num('pos-y')],
      rot: num('rot'),
      scale: Math.round(num('scale') * 100) / 100,
      z: num('z'),
      color,
      material: null,
      joint: null,
    };
    if (socket) out.socket = socket;
    return out;
  });
}

function buildPack() {
  const traits = selectedTraits();
  const aliases = els.aliases.value.split(',').map((s) => s.trim()).filter(Boolean);
  // Enforce at most 4 parts on export by dropping extras only if present.
  const parts = readParts();
  const obj = {
    schemaVersion: 1,
    id: currentId(),
    license: 'CC0-1.0',
    rig: els.rig.value || 'rigid',
    traits,
    material: els.material.value || 'wood',
    parts,
  };
  const name = els.name.value.trim();
  if (name) obj.name = name;
  if (aliases.length) obj.aliases = aliases;
  return obj;
}

function denylistHit(text) {
  if (!text) return null;
  const lower = String(text).toLowerCase();
  const norm = lower.replace(/[-_]+/g, ' ');
  for (const term of state.denylist) {
    if (!term) continue;
    const t = term.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const body = t.split(' ').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]+');
    if (new RegExp(`(?:^|[^a-z0-9])${body}(?:[^a-z0-9]|$)`, 'i').test(lower) || new RegExp(`(?:^|[^a-z0-9])${body}(?:[^a-z0-9]|$)`, 'i').test(norm)) return t;
  }
  return null;
}

/** Browser-side Schema v1 + denylist + physics budget validation. */
function validatePack(obj = buildPack()) {
  const errors = [];
  const err = (code, message) => errors.push({ code, message });
  if (obj.schemaVersion !== 1) err('SCHEMA_VERSION', 'schemaVersion must be 1');
  if (!ID_RE.test(obj.id)) err('ID_NAMESPACE', `id must be namespaced like "${obj.id}"`);
  if (obj.license !== 'CC0-1.0') err('LICENSE', 'license must be CC0-1.0');
  if (!RIGS.includes(obj.rig)) err('RIG_UNKNOWN', `rig "${obj.rig}" is not a known template`);
  if (!MATERIALS.includes(obj.material)) err('MATERIAL_TOKEN', `unknown material "${obj.material}"`);
  if (obj.traits.length > 5) err('TOO_MANY_TRAITS', `traits (${obj.traits.length}) exceed budget of 5`);
  for (const t of obj.traits) if (!TRAITS.includes(t)) err('TRAIT_UNKNOWN', `unknown trait "${t}"`);
  if (obj.parts.length < 1) err('PART_INVALID', 'add at least one part');
  if (obj.parts.length > 4) err('TOO_MANY_SUBBODIES', `parts (${obj.parts.length}) exceed budget of 4`);
  const hitId = denylistHit(obj.id.replace(/\./g, ' '));
  if (hitId) err('TRADEMARK_DENYLIST', `id contains denied term "${hitId}"`);
  if (obj.name) { const h = denylistHit(obj.name); if (h) err('TRADEMARK_DENYLIST', `name contains denied term "${h}"`); }
  for (const a of obj.aliases || []) { const h = denylistHit(a); if (h) err('TRADEMARK_DENYLIST', `alias "${a}" contains denied term "${h}"`); }
  const seenAliases = new Set();
  for (const a of obj.aliases || []) {
    const k = a.toLowerCase();
    if (seenAliases.has(k)) err('DUPLICATE_ALIAS', `duplicate alias "${a}"`);
    seenAliases.add(k);
  }
  obj.parts.forEach((p, i) => {
    const def = state.partMap.get(p.part);
    if (!def) err('PART_UNKNOWN', `parts[${i}] unknown kit part "${p.part}"`);
    if (!PALETTE_TOKENS.includes(p.color)) err('COLOR_TOKEN', `parts[${i}] color "${p.color}" is not a semantic palette token`);
    if (p.socket && def && !Object.prototype.hasOwnProperty.call(def.sockets, p.socket)) err('SOCKET_UNKNOWN', `parts[${i}] socket "${p.socket}" is not defined on ${p.part}`);
    if (!(p.scale > 0) || p.scale > 4) err('PART_OPTIONAL', `parts[${i}] scale must be > 0 and <= 4`);
    if (!Number.isFinite(p.pos[0]) || !Number.isFinite(p.pos[1])) err('PART_INVALID', `parts[${i}] pos must be finite numbers`);
  });
  return errors;
}

function renderErrors(errors) {
  els.errors.innerHTML = '';
  for (const e of errors) {
    const li = document.createElement('li');
    li.textContent = `${e.code}: ${e.message}`;
    els.errors.appendChild(li);
  }
}

function worldToCanvas() {
  const c = els.canvas;
  return c.width / 8; // 8m wide world
}

function drawFrame(parts) {
  const c = els.canvas;
  const ctx = c.getContext('2d');
  const px = worldToCanvas();
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#bfe3ff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(78,168,222,0.28)';
  ctx.fillRect(0, 3.9 * px, c.width, c.height - 3.9 * px);
  ctx.strokeStyle = 'rgba(27,27,27,0.35)';
  ctx.beginPath(); ctx.moveTo(0, 4.5 * px); ctx.lineTo(c.width, 4.5 * px); ctx.stroke();
  const atlas = state.atlas;
  const img = state.atlasImg;
  let validParts = 0;
  for (let i = 0; i + 11 < parts.length; i += 12) {
    const x = parts[i], y = parts[i + 1], rot = parts[i + 2], sx = parts[i + 3], sy = parts[i + 4];
    const u0 = parts[i + 5], v0 = parts[i + 6], u1 = parts[i + 7], v1 = parts[i + 8];
    const flags = new Uint32Array(new Float32Array([parts[i + 10]]).buffer)[0];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    validParts++;
    ctx.save();
    ctx.translate(x * px, y * px);
    ctx.rotate(rot);
    const w = sx * px, h = sy * px;
    if (atlas && img && img.complete && img.naturalWidth) {
      const sw = (u1 - u0) * atlas.width, sh = (v1 - v0) * atlas.height;
      const srcX = u0 * atlas.width, srcY = v0 * atlas.height;
      try { ctx.drawImage(img, srcX, srcY, sw, sh, -w / 2, -h / 2, w, h); } catch { /* atlas tile optional */ }
    } else {
      ctx.fillStyle = '#d9b382';
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.strokeStyle = '#1b1b1b';
      ctx.strokeRect(-w / 2, -h / 2, w, h);
    }
    if (flags & 1) { ctx.strokeStyle = '#ffb347'; ctx.lineWidth = 3; ctx.strokeRect(-w / 2, -h / 2, w, h); }
    ctx.restore();
  }
  // Collider overlay: draw convex hulls for the composed object's parts on the spawned body.
  if (state.colliderOverlay && state.colliders) {
    const pack = buildPack();
    const count = Math.min(pack.parts.length, Math.floor(parts.length / 12));
    for (let i = 0; i < count; i++) {
      const px0 = parts[i * 12], py0 = parts[i * 12 + 1], rot = parts[i * 12 + 2];
      const p = pack.parts[i];
      const scale = p.scale || 1;
      const pieces = state.colliders[p.part]?.pieces;
      if (!pieces) continue;
      ctx.save();
      ctx.translate(px0 * px, py0 * px);
      ctx.rotate(rot);
      ctx.strokeStyle = '#d62828';
      ctx.lineWidth = 1.5;
      for (const piece of pieces) {
        ctx.beginPath();
        piece.vertices.forEach((v, vi) => {
          const vx = (v[0] / 64) * 0.44 * scale * px;
          const vy = (v[1] / 64) * 0.44 * scale * px;
          if (vi === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
        });
        ctx.closePath();
        ctx.stroke();
      }
      ctx.fillStyle = '#d62828';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
  state.lastFrameParts = validParts;
}

function clearCanvas() {
  const ctx = els.canvas.getContext('2d');
  ctx.fillStyle = '#bfe3ff';
  ctx.fillRect(0, 0, els.canvas.width, els.canvas.height);
}

function ensureHandle() {
  if (!state.wasmMod) return null;
  if (!state.handle) state.handle = new state.wasmMod.SimHandle(42, '');
  return state.handle;
}

function resetWorld() {
  if (state.handle) { try { state.handle.free?.(); } catch { /* ignore */ } state.handle = null; }
  state.frameCount = 0;
  lastTs = 0;
  stepAcc = 0;
  delete els.status.dataset.bodies;
  delete els.status.dataset.frame;
  const h = ensureHandle();
  if (h) {
    const pack = buildPack();
    try { h.register_objects_json(JSON.stringify([pack])); } catch { /* invalid draft still gets fallback body */ }
  }
  return h;
}

async function runTest(kind) {
  if (state.engine !== 'wasm') { els.status.textContent = 'WASM engine is not ready.'; return; }
  let h;
  if (kind === 'drop') {
    h = resetWorld();
    if (!h) return;
    try { h.spawn_object_at(currentId(), 4.0, 0.9); } catch (e) { els.status.textContent = 'Spawn failed: ' + e; return; }
    els.status.textContent = `Test Drop: spawned ${currentId()} at 4.0 m (real WASM step).`;
    startAnimation();
  } else {
    h = ensureHandle();
    if (!h) { els.status.textContent = 'Click Test Drop first to create a world.'; return; }
    if (kind === 'fire') { h.request_spawn_at('fire', 5.3, 3.8); els.status.textContent = 'Fire dropped at 5.3 m.'; }
    if (kind === 'water') { h.request_spawn_at('water', 2.4, 3.6); els.status.textContent = 'Water dropped at 2.4 m.'; }
    startAnimation();
  }
}

let lastTs = 0;
let stepAcc = 0;
function startAnimation() {
  // Drop, Fire and Water may be clicked repeatedly. They share one RAF chain.
  if (state.running) return;
  state.running = true;
  requestAnimationFrame(animate);
}
function animate(ts) {
  if (!state.running) return;
  if (!lastTs) lastTs = ts || 0;
  const dtMs = Math.min(100, (ts || 0) - lastTs);
  lastTs = ts || 0;
  stepAcc += dtMs;
  const h = state.handle;
  if (h) {
    let steps = 0;
    while (stepAcc >= 1000 / 60 && steps < 3) { h.step(); stepAcc -= 1000 / 60; steps++; }
    if (steps > 0) {
      state.frameCount += steps;
      const f = h.frame();
      drawFrame(f);
      const lastPublished = Number(els.status.dataset.frame || 0);
      if (!lastPublished || state.frameCount - lastPublished >= 15) {
        try {
          const st = JSON.parse(h.stats_json());
          els.status.dataset.bodies = String(st.bodies);
          els.status.dataset.frame = String(state.frameCount);
        } catch { /* optional */ }
      }
    }
  }
  requestAnimationFrame(animate);
}

async function exportPack() {
  const pack = buildPack();
  const errors = validatePack(pack);
  renderErrors(errors);
  if (errors.length) {
    els.exportStatus.textContent = `Invalid: ${errors.length} error(s) — fix before export.`;
    state.lastPackJson = null;
    return { ok: false, errors, pack };
  }
  const json = JSON.stringify([pack], null, 2) + '\n';
  state.lastPackJson = json;
  window.__forgeExportJson = json;
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${pack.id}.pack.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  els.exportStatus.textContent = `Exported ${pack.id}.pack.json (${json.length} bytes). Save it under packs/${slugify(els.country.value)}/ and open a PR.`;
  return { ok: true, errors: [], pack, json };
}

function mountControls() {
  for (const r of RIGS) addOption(els.rig, r, r);
  for (const m of MATERIALS) addOption(els.material, m, m);
  els.material.value = 'wood';
  els.rig.value = 'rigid';
  for (const t of TRAITS) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.name = 'trait'; cb.value = t;
    cb.addEventListener('change', refreshTraitBudget);
    label.append(cb, document.createTextNode(t));
    els.traits.appendChild(label);
  }
  els.country.value = (params.get('country') || 'in').toLowerCase().slice(0, 2);
  els.name.addEventListener('input', refreshId);
  els.country.addEventListener('input', refreshId);
  refreshId();
  els.addPart.addEventListener('click', () => addPartRow());
  els.exportBtn.addEventListener('click', () => { void exportPack(); });
  els.testDrop.addEventListener('click', () => { void runTest('drop'); });
  els.testFire.addEventListener('click', () => { void runTest('fire'); });
  els.testWater.addEventListener('click', () => { void runTest('water'); });
  els.toggleCollider.addEventListener('click', () => {
    state.colliderOverlay = !state.colliderOverlay;
    els.toggleCollider.setAttribute('aria-pressed', String(state.colliderOverlay));
    els.toggleCollider.textContent = `Collider overlay: ${state.colliderOverlay ? 'on' : 'off'}`;
  });
}

async function loadAssets() {
  const [manifest, atlas, colliders, deny] = await Promise.all([
    fetch('../parts/manifest.json').then((r) => r.json()),
    fetch('../dist/packs/core.atlas.json').then((r) => r.json()).catch(() => null),
    fetch('../dist/packs/core.colliders.json').then((r) => r.json()).catch(() => null),
    fetch('../tools/denylist.json').then((r) => r.json()).catch(() => null),
  ]);
  state.manifest = manifest;
  state.partMap = new Map(manifest.parts.map((p) => [p.id, p]));
  state.atlas = atlas;
  state.colliders = colliders?.parts ?? null;
  if (deny) {
    state.denylist = [...new Set([...FALLBACK_DENY, ...(deny.trademarks ?? []), ...(deny.brands ?? []), ...(deny.profanity ?? [])].map((s) => String(s).toLowerCase()))];
  }
  const img = new Image();
  img.onload = () => { state.atlasImg = img; };
  img.onerror = () => { state.atlasImg = null; };
  img.src = '../dist/packs/core.atlas.png';
  state.atlasImg = img;
}

async function initEngine() {
  try {
    const mod = await import('../dist/wasm/nsty_sim.js');
    await (mod.default ?? (async () => undefined))();
    const SimHandle = mod.SimHandle ?? mod.default?.SimHandle;
    if (!SimHandle) throw new Error('SimHandle missing');
    state.wasmMod = { SimHandle };
    state.engine = 'wasm';
    state.handle = new SimHandle(42, '');
    els.engineStatus.textContent = 'engine: wasm';
  } catch (e) {
    state.engine = 'unavailable';
    els.engineStatus.textContent = 'engine: WASM not built';
    els.status.textContent = 'Run `npm run build:wasm` to enable the live WASM Test Drop.';
  }
}

window.__forge = {
  validate: () => validatePack(),
  getPack: () => buildPack(),
  exportPack: () => exportPack(),
  getExportJson: () => window.__forgeExportJson || null,
  state: () => ({ engine: state.engine, frameCount: state.frameCount, lastFrameParts: state.lastFrameParts, running: state.running }),
  stepToCanvas: () => {
    const h = state.handle;
    if (!h) return 0;
    h.step();
    state.frameCount++;
    drawFrame(h.frame());
    return state.frameCount;
  },
};

async function main() {
  mountControls();
  await loadAssets();
  addPartRow();
  await initEngine();
  clearCanvas();
}
void main();
