#!/usr/bin/env node
// Pack governance linter for Schema v1. Usage: node tools/lint-packs.mjs [paths...]
// v0.3 (NSTY-301): adds IP denylist, alias collision checks, SVG hygiene + 16 KB cap,
// physics budgets (traits/sub-bodies/density/scale) and spawn-graph cycle detection.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTE_NAMES, PALETTE } from './generate-parts.mjs';
import { discoverEarthPacks, discoverPlanetPacks, CONTINENTS, PLANETS, primaryWord } from './earth-packs.mjs';

export const CODES = {
  SCHEMA_VERSION: 'SCHEMA_VERSION',
  ID_NAMESPACE: 'ID_NAMESPACE',
  LICENSE: 'LICENSE',
  MISSING_LICENSE: 'MISSING_LICENSE',
  MATERIAL_DENSITY: 'MATERIAL_DENSITY',
  MATERIAL_RESTITUTION: 'MATERIAL_RESTITUTION',
  MATERIAL_FRICTION: 'MATERIAL_FRICTION',
  MATERIAL_TOKEN: 'MATERIAL_TOKEN',
  PART_INVALID: 'PART_INVALID',
  PART_OPTIONAL: 'PART_OPTIONAL',
  PART_UNKNOWN: 'PART_UNKNOWN',
  COLOR_TOKEN: 'COLOR_TOKEN',
  SOCKET_UNKNOWN: 'SOCKET_UNKNOWN',
  TRAITS_INVALID: 'TRAITS_INVALID',
  JSON_PARSE: 'JSON_PARSE',
  TRADEMARK_DENYLIST: 'TRADEMARK_DENYLIST',
  DUPLICATE_ALIAS: 'DUPLICATE_ALIAS',
  SVG_TOO_LARGE: 'SVG_TOO_LARGE',
  SVG_HYGIENE: 'SVG_HYGIENE',
  OFF_PALETTE_COLOR: 'OFF_PALETTE_COLOR',
  TOO_MANY_TRAITS: 'TOO_MANY_TRAITS',
  TOO_MANY_SUBBODIES: 'TOO_MANY_SUBBODIES',
  SPAWN_CYCLE: 'SPAWN_CYCLE',
  SPAWN_INVALID: 'SPAWN_INVALID',
  MANIFEST_INVALID: 'MANIFEST_INVALID',
  SITUATION_INVALID: 'SITUATION_INVALID',
  DUPLICATE_ID: 'DUPLICATE_ID',
};

export const BUDGETS = {
  MAX_TRAITS: 5,
  MAX_SUBBODIES: 4,
  MIN_DENSITY: 0.05,
  MAX_DENSITY: 25,
  MAX_SCALE: 4,
  MAX_SVG_BYTES: 16 * 1024,
};

const LICENSES = new Set(['CC0-1.0']);
const MATERIALS = new Set(['wood', 'iron', 'steel', 'stone', 'rubber', 'organic', 'fabric', 'glass', 'liquid']);
const ID_RE = /^[a-z0-9-]+\.[a-z0-9 -]+$/;
const COLOR_TOKENS = new Set(PALETTE_NAMES);
const INK_HEX = '#1b1b1b';
const ALLOWED_HEX = new Set([...Object.values(PALETTE).map((h) => h.toLowerCase()), INK_HEX]);
let PART_MANIFEST = null;
try { PART_MANIFEST = new Map(JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts.map((p) => [p.id, p])); } catch { PART_MANIFEST = null; }

// --- IP denylist (tools/denylist.json) ---
let DENYLIST = [];
try {
  const doc = JSON.parse(fs.readFileSync(new URL('./denylist.json', import.meta.url), 'utf8'));
  for (const group of ['trademarks', 'brands', 'profanity']) {
    for (const term of doc[group] ?? []) DENYLIST.push(String(term).toLowerCase().trim());
  }
  DENYLIST = [...new Set(DENYLIST.filter(Boolean))];
} catch { DENYLIST = []; }

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DENY_RES = DENYLIST.map((term) => {
  const norm = term.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const body = norm.split(' ').map(escapeRe).join('[\\s_-]+');
  return { term, re: new RegExp(`(?:^|[^a-z0-9])${body}(?:[^a-z0-9]|$)`, 'i') };
});

export function denylistHit(text) {
  if (typeof text !== 'string' || !text) return null;
  const norm = text.replace(/[-_]+/g, ' ').toLowerCase();
  for (const { term, re } of DENY_RES) {
    if (re.test(text.toLowerCase()) || re.test(norm)) return term;
  }
  return null;
}

function checkDenylist(text, where, errs, file, field) {
  const hit = denylistHit(text);
  if (hit) errs.push({ code: CODES.TRADEMARK_DENYLIST, file, where, message: `${field} \"${text}\" contains denied term \"${hit}\"` });
}

function checkSvg(svg, where, errs, file, label = 'svg') {
  if (typeof svg !== 'string') {
    errs.push({ code: CODES.SVG_HYGIENE, file, where, message: `${label} must be an SVG string` });
    return;
  }
  const bytes = Buffer.byteLength(svg, 'utf8');
  if (bytes > BUDGETS.MAX_SVG_BYTES) {
    errs.push({ code: CODES.SVG_TOO_LARGE, file, where, message: `${label} is ${bytes} bytes (max ${BUDGETS.MAX_SVG_BYTES})` });
  }
  if (/<\s*(script|foreignObject|image|iframe|object|embed|use)\b/i.test(svg) || /data:image\//i.test(svg) || /\son[a-z]+\s*=/i.test(svg)) {
    errs.push({ code: CODES.SVG_HYGIENE, file, where, message: `${label} has unsafe content (script/foreignObject/embedded raster/event handler)` });
  }
  for (const m of svg.matchAll(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g)) {
    let h = m[0].toLowerCase();
    if (h.length === 4) h = '#' + h.slice(1).split('').map((c) => c + c).join('');
    if (!ALLOWED_HEX.has(h)) {
      errs.push({ code: CODES.OFF_PALETTE_COLOR, file, where, message: `${label} uses off-palette color ${m[0]} (must be one of the 24 semantic tokens or #1b1b1b ink)` });
    }
  }
}

function checkMaterial(mat, where, errs, file) {
  if (typeof mat === 'string') {
    if (!MATERIALS.has(mat)) errs.push({ code: CODES.MATERIAL_TOKEN, file, where, message: `unknown material token \"${mat}\"` });
    return;
  }
  if (mat && typeof mat === 'object' && !Array.isArray(mat)) {
    if (typeof mat.density !== 'number' || !Number.isFinite(mat.density) || mat.density <= 0)
      errs.push({ code: CODES.MATERIAL_DENSITY, file, where, message: `material.density must be a number > 0, got ${JSON.stringify(mat.density)}` });
    else if (mat.density < BUDGETS.MIN_DENSITY || mat.density > BUDGETS.MAX_DENSITY)
      errs.push({ code: CODES.MATERIAL_DENSITY, file, where, message: `material.density must be in [${BUDGETS.MIN_DENSITY}, ${BUDGETS.MAX_DENSITY}], got ${mat.density}` });
    if (mat.restitution !== undefined && (typeof mat.restitution !== 'number' || mat.restitution < 0 || mat.restitution > 1))
      errs.push({ code: CODES.MATERIAL_RESTITUTION, file, where, message: `material.restitution must be in [0, 1], got ${JSON.stringify(mat.restitution)}` });
    if (mat.friction !== undefined && (typeof mat.friction !== 'number' || mat.friction < 0))
      errs.push({ code: CODES.MATERIAL_FRICTION, file, where, message: `material.friction must be >= 0, got ${JSON.stringify(mat.friction)}` });
    return;
  }
  errs.push({ code: CODES.MATERIAL_TOKEN, file, where, message: 'material must be a token or {density, restitution, friction}' });
}

export function lintObject(obj, file, where, errs, ctx = {}) {
  const label = obj && typeof obj === 'object' && typeof obj.id === 'string' ? obj.id : where;
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    errs.push({ code: CODES.PART_INVALID, file, where, message: 'pack entry must be an object' });
    return;
  }
  if (obj.schemaVersion !== 1) errs.push({ code: CODES.SCHEMA_VERSION, file, where: label, message: `schemaVersion must be 1, got ${JSON.stringify(obj.schemaVersion)}` });
  if (typeof obj.id !== 'string' || !ID_RE.test(obj.id)) errs.push({ code: CODES.ID_NAMESPACE, file, where: label, message: `id must be namespaced like \"core.wood\", got ${JSON.stringify(obj.id)}` });
  if (obj.license === undefined || obj.license === null || obj.license === '') {
    errs.push({ code: CODES.MISSING_LICENSE, file, where: label, message: 'license is required (CC0-1.0)' });
  } else if (typeof obj.license !== 'string' || !LICENSES.has(obj.license)) {
    errs.push({ code: CODES.LICENSE, file, where: label, message: `license must be one of ${[...LICENSES].join(', ')}, got ${JSON.stringify(obj.license)}` });
  }
  if (obj.material !== undefined) checkMaterial(obj.material, label, errs, file);
  if (obj.traits !== undefined && (!Array.isArray(obj.traits) || obj.traits.some((t) => typeof t !== 'string'))) {
    errs.push({ code: CODES.TRAITS_INVALID, file, where: label, message: 'traits must be an array of strings' });
  } else if (Array.isArray(obj.traits) && obj.traits.length > BUDGETS.MAX_TRAITS) {
    errs.push({ code: CODES.TOO_MANY_TRAITS, file, where: label, message: `${obj.traits.length} traits exceeds budget of ${BUDGETS.MAX_TRAITS}` });
  }
  if (obj.svg !== undefined) checkSvg(obj.svg, label, errs, file, 'object svg');

  // --- IP denylist on id, name and aliases ---
  if (typeof obj.id === 'string') checkDenylist(obj.id.replace(/\./g, ' '), label, errs, file, 'id');
  if (typeof obj.name === 'string') checkDenylist(obj.name, label, errs, file, 'name');
  if (obj.aliases !== undefined) {
    if (!Array.isArray(obj.aliases) || obj.aliases.some((a) => typeof a !== 'string' || !a.trim())) {
      errs.push({ code: CODES.PART_OPTIONAL, file, where: label, message: 'aliases must be an array of non-empty strings' });
    } else {
      const local = ctx.aliases ?? new Map();
      const own = new Set();
      for (const alias of obj.aliases) {
        const key = alias.trim().toLowerCase();
        if (own.has(key)) errs.push({ code: CODES.DUPLICATE_ALIAS, file, where: label, message: `duplicate alias \"${alias}\" in object` });
        own.add(key);
        checkDenylist(alias, label, errs, file, 'alias');
        const prev = local.get(key);
        if (prev && prev !== label) errs.push({ code: CODES.DUPLICATE_ALIAS, file, where: label, message: `alias \"${alias}\" collides with ${prev}` });
        else local.set(key, label);
        if (ctx.globalAliases) {
          const g = ctx.globalAliases.get(key);
          if (g && g.file !== file) ctx.warnings?.push(`cross-pack shadowing: alias \"${alias}\" in ${file} (${label}) also used by ${g.file} (${g.id})`);
          else if (!g) ctx.globalAliases.set(key, { file, id: label });
        }
      }
      ctx.aliases = local;
    }
  }

  if (obj.spawns !== undefined) {
    if (!Array.isArray(obj.spawns) || obj.spawns.some((s) => typeof s !== 'string')) {
      errs.push({ code: CODES.SPAWN_INVALID, file, where: label, message: 'spawns must be an array of object ids' });
    } else if (ctx.spawnGraph && typeof obj.id === 'string') {
      ctx.spawnGraph.set(obj.id, { spawns: obj.spawns, file, where: label });
    }
  }

  if (!Array.isArray(obj.parts) || obj.parts.length === 0) {
    errs.push({ code: CODES.PART_INVALID, file, where: label, message: 'parts must be a non-empty array' });
  } else {
    if (obj.parts.length > BUDGETS.MAX_SUBBODIES) {
      errs.push({ code: CODES.TOO_MANY_SUBBODIES, file, where: label, message: `${obj.parts.length} sub-bodies/parts exceeds budget of ${BUDGETS.MAX_SUBBODIES}` });
    }
    obj.parts.forEach((p, i) => {
      const pw = `${label} parts[${i}]`;
      if (!p || typeof p !== 'object' || typeof p.part !== 'string' || !Array.isArray(p.pos) || p.pos.length !== 2 || p.pos.some((n) => typeof n !== 'number'))
        errs.push({ code: CODES.PART_INVALID, file, where: pw, message: 'part needs string part id and pos [x, y]' });
      if (p && p.rot !== undefined && (typeof p.rot !== 'number' || !Number.isFinite(p.rot))) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: 'part.rot must be a finite number' });
      if (p && p.scale !== undefined && (typeof p.scale !== 'number' || !(p.scale > 0) || p.scale > BUDGETS.MAX_SCALE)) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: `part.scale must be > 0 and <= ${BUDGETS.MAX_SCALE}` });
      if (p && p.z !== undefined && (typeof p.z !== 'number' || !Number.isFinite(p.z))) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: 'part.z must be a finite number' });
      if (p && p.material !== undefined && p.material !== null) checkMaterial(p.material, pw, errs, file);
      if (p && p.license !== undefined && !LICENSES.has(p.license)) errs.push({ code: CODES.LICENSE, file, where: pw, message: `part license invalid: ${JSON.stringify(p.license)}` });
      const checkRefs = PART_MANIFEST && !file.split(path.sep).join('/').includes('test/fixtures');
      if (checkRefs && p && typeof p.part === 'string') {
        const def = PART_MANIFEST.get(p.part);
        if (!def) errs.push({ code: CODES.PART_UNKNOWN, file, where: pw, message: `unknown kit part \"${p.part}\" (not in parts/manifest.json)` });
        if (typeof p.color !== 'string' || !COLOR_TOKENS.has(p.color)) errs.push({ code: CODES.COLOR_TOKEN, file, where: pw, message: `part color must be one of the 24 semantic tokens, got ${JSON.stringify(p.color)}` });
        if (p.socket !== undefined && p.socket !== null) {
          if (!def || !Object.prototype.hasOwnProperty.call(def.sockets, p.socket)) errs.push({ code: CODES.SOCKET_UNKNOWN, file, where: pw, message: `socket \"${p.socket}\" is not defined on ${p.part}` });
        }
      }
    });
  }
}

/** Detect spawn/dependency cycles in a { id -> { spawns, file, where } } graph. */
export function findSpawnCycles(graph) {
  const errs = [];
  const state = new Map(); // 0 = unvisited, 1 = visiting, 2 = done
  const stack = [];
  const visit = (id) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      const start = stack.indexOf(id);
      const cycle = stack.slice(start).concat(id);
      const node = graph.get(id);
      if (node) {
        errs.push({ code: CODES.SPAWN_CYCLE, file: node.file, where: node.where, message: `spawn cycle detected: ${cycle.join(' -> ')}` });
      }
      return;
    }
    state.set(id, 1);
    stack.push(id);
    const node = graph.get(id);
    if (node) {
      for (const next of node.spawns) {
        if (graph.has(next)) visit(next);
      }
    }
    stack.pop();
    state.set(id, 2);
  };
  for (const id of [...graph.keys()].sort()) visit(id);
  // If the DFS entered a cycle from outside, the first back-edge reports it once per cycle entry;
  // also flag self-spawns that are not the DFS entry.
  const reported = new Set(errs.map((e) => `${e.file}|${e.where}`));
  for (const [id, node] of graph) {
    if (node.spawns.includes(id) && !reported.has(`${node.file}|${node.where}`)) {
      errs.push({ code: CODES.SPAWN_CYCLE, file: node.file, where: node.where, message: `spawn cycle detected: ${id} -> ${id}` });
    }
  }
  return errs;
}

export function lintValue(value, file, errs, ctx = {}) {
  const localCtx = { ...ctx, aliases: new Map(), spawnGraph: ctx.spawnGraph ?? new Map() };
  if (Array.isArray(value)) value.forEach((o, i) => lintObject(o, file, `[${i}]`, errs, localCtx));
  else lintObject(value, file, '', errs, localCtx);
  errs.push(...findSpawnCycles(localCtx.spawnGraph));
  return localCtx;
}

export function lintFile(file, shared = {}) {
  const errs = [];
  if (file.endsWith('.svg')) {
    let svg;
    try { svg = fs.readFileSync(file, 'utf8'); } catch (e) { return [{ code: CODES.JSON_PARSE, file, where: '', message: String(e.message) }]; }
    checkSvg(svg, '', errs, file, 'svg file');
    return errs;
  }
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return [{ code: CODES.JSON_PARSE, file, where: '', message: String(e.message) }]; }
  lintValue(value, file, errs, shared);
  return errs;
}

export function collectJson(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJson(full, out);
    else if (entry.name.endsWith('.json') || entry.name.endsWith('.svg')) out.push(full);
  }
  return out;
}

export function lintPaths(paths) {
  return lintPathsDetailed(paths).errors;
}

export function lintPathsDetailed(paths) {
  const files = [];
  for (const p of paths) {
    const st = fs.statSync(p);
    if (st.isDirectory()) collectJson(p, files);
    else files.push(p);
  }
  const seen = new Set();
  const errs = [];
  const warnings = [];
  const shared = { globalAliases: new Map(), spawnGraph: new Map(), warnings };
  for (const f of files) {
    if (seen.has(f)) continue;
    seen.add(f);
    if (f.endsWith('.svg')) {
      errs.push(...lintFile(f));
      continue;
    }
    // Earth pack metadata (manifest/aliases/situations) has its own validator below.
    if (isEarthMetaFile(f)) continue;
    let value;
    try { value = JSON.parse(fs.readFileSync(f, 'utf8')); }
    catch (e) { errs.push({ code: CODES.JSON_PARSE, file: f, where: '', message: String(e.message) }); continue; }
    const ctx = { globalAliases: shared.globalAliases, spawnGraph: new Map(), warnings };
    const local = { ...ctx, aliases: new Map() };
    if (Array.isArray(value)) value.forEach((o, i) => lintObject(o, f, `[${i}]`, errs, local));
    else lintObject(value, f, '', errs, local);
    for (const [id, node] of local.spawnGraph) shared.spawnGraph.set(id, node);
    errs.push(...findSpawnCycles(local.spawnGraph));
  }
  // Cross-file spawn cycles.
  const seenErr = new Set(errs.map((e) => `${e.code}|${e.file}|${e.where}|${e.message}`));
  for (const e of findSpawnCycles(shared.spawnGraph)) {
    const key = `${e.code}|${e.file}|${e.where}|${e.message}`;
    if (!seenErr.has(key)) errs.push(e);
  }
  validateEarthPacks(paths, errs, warnings);
  validatePlanetPacks(paths, errs, warnings);
  return { errors: errs, warnings };
}

function isEarthMetaFile(file) {
  const rel = file.split(path.sep).join('/');
  return /(^|\/)packs\/(earth|planets)\/.+\/(manifest|aliases|situations)\.json$/.test(rel);
}

const PREDICATE_TYPES = new Set([
  'entity_in_zone',
  'fire_count_eq',
  'entity_alive',
  'bridge_span_connected',
  'temp_below',
  'water_depth_above',
]);

/** NSTY-403.1: validate every discovered continent/country pack automatically. */
export function validateEarthPacks(paths, errs, warnings = []) {
  const applies = paths.some((p) => {
    const n = p.split(path.sep).join('/').replace(/^\.\//, '').replace(/\/$/, '');
    return n === 'packs' || n.startsWith('packs/earth');
  });
  if (!applies) return;
  const packs = discoverEarthPacks('.');
  if (!packs.length) return;
  const add = (code, file, where, message) => errs.push({ code, file, where, message });
  const seenObjects = new Map();
  const seenPacks = new Set();
  const worldConfigValid = (cfg) => {
    if (!cfg || typeof cfg !== 'object') return false;
    for (const k of ['gravity', 'temperatureC', 'wind', 'airDensity', 'oxygen']) {
      if (typeof cfg[k] !== 'number' || !Number.isFinite(cfg[k])) return false;
    }
    if (cfg.terrainProfile !== undefined) {
      const tp = cfg.terrainProfile;
      if (!tp || typeof tp !== 'object') return false;
      if (tp.seed !== undefined && !Number.isInteger(tp.seed)) return false;
      if (tp.roughness !== undefined && (typeof tp.roughness !== 'number' || tp.roughness < 0)) return false;
      if (tp.waterLevel !== undefined && (typeof tp.waterLevel !== 'number' || tp.waterLevel < 0 || tp.waterLevel > 4.5)) return false;
      if (tp.surfaceMaterial !== undefined && !['soil', 'sand', 'stone', 'ice', 'grass'].includes(tp.surfaceMaterial)) return false;
    }
    if (cfg.weather !== undefined) {
      const w = cfg.weather;
      if (!w || typeof w !== 'object') return false;
      for (const k of ['rainRate', 'windGust', 'ambientLightning', 'thermalUpdraft']) {
        if (w[k] !== undefined && (typeof w[k] !== 'number' || w[k] < 0)) return false;
      }
    }
    return true;
  };
  for (const pack of packs) {
    const file = pack.files.manifest;
    const m = pack.manifest;
    const where = pack.packId;
    if (!CONTINENTS.includes(pack.continent)) add(CODES.MANIFEST_INVALID, file, where, `unknown continent folder "${pack.continent}"`);
    if (!m || typeof m !== 'object') {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.json must be an object');
      continue;
    }
    if (seenPacks.has(pack.packId)) add(CODES.MANIFEST_INVALID, file, where, `duplicate pack id ${pack.packId}`);
    seenPacks.add(pack.packId);
    if (m.id !== pack.packId) add(CODES.MANIFEST_INVALID, file, where, `manifest.id must be "${pack.packId}", got ${JSON.stringify(m.id)}`);
    if (typeof m.name !== 'string' || !m.name.trim()) add(CODES.MANIFEST_INVALID, file, where, 'manifest.name is required');
    if (m.continent !== pack.continent) add(CODES.MANIFEST_INVALID, file, where, `manifest.continent must be "${pack.continent}"`);
    if (pack.kind === 'country') {
      if (m.iso2 !== pack.iso2) add(CODES.MANIFEST_INVALID, file, where, `manifest.iso2 must be "${pack.iso2}"`);
    } else if (m.iso2 !== undefined) {
      add(CODES.MANIFEST_INVALID, file, where, 'continent packs must not set iso2');
    }
    if (m.license !== 'CC0-1.0') add(CODES.MANIFEST_INVALID, file, where, 'manifest.license must be "CC0-1.0"');
    if (!Array.isArray(m.contributors) || m.contributors.length === 0 || m.contributors.some((c) => typeof c !== 'string' || !c.trim())) {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.contributors must be a non-empty array of strings');
    }
    if (!worldConfigValid(m.worldConfig)) add(CODES.MANIFEST_INVALID, file, where, 'manifest.worldConfig is missing or invalid');
    if (m.languages !== undefined && (!Array.isArray(m.languages) || m.languages.some((l) => typeof l !== 'string'))) {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.languages must be an array of strings');
    }
    if (m.seeds !== undefined) {
      if (!Array.isArray(m.seeds) || m.seeds.some((s) => typeof s !== 'string' || !/^[a-z]{2}$/.test(s))) {
        add(CODES.MANIFEST_INVALID, file, where, 'manifest.seeds must be an array of ISO-2 strings');
      } else if (pack.kind !== 'continent') {
        add(CODES.MANIFEST_INVALID, file, where, 'only continent packs may declare seeds');
      }
    }
    checkDenylist(String(m.name ?? ''), where, errs, file, 'name');
    // Objects + ids.
    const ns = pack.kind === 'country' ? pack.iso2 : pack.continent.replace(/_/g, '-');
    const byId = new Map();
    const primaryByWord = new Map();
    for (const obj of pack.objects) {
      const id = obj?.id;
      if (typeof id !== 'string') continue;
      if (!id.startsWith(`${ns}.`)) add(CODES.ID_NAMESPACE, pack.files.objects, id, `object id must use namespace "${ns}."`);
      if (byId.has(id)) add(CODES.DUPLICATE_ID, pack.files.objects, id, `duplicate object id ${id} in pack`);
      byId.set(id, obj);
      if (seenObjects.has(id) && seenObjects.get(id) !== pack.packId) {
        add(CODES.DUPLICATE_ID, pack.files.objects, id, `object id ${id} already defined in ${seenObjects.get(id)}`);
      }
      seenObjects.set(id, pack.packId);
      const word = primaryWord(obj);
      if (primaryByWord.has(word)) add(CODES.DUPLICATE_ALIAS, pack.files.objects, id, `primary word "${word}" collides with ${primaryByWord.get(word)}`);
      primaryByWord.set(word, id);
    }
    // Aliases.
    const aliases = pack.aliases?.aliases;
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) {
      add(CODES.MANIFEST_INVALID, pack.files.aliases, where, 'aliases.json must be { "aliases": { "word": "object.id" } }');
    } else {
      const seenKeys = new Map();
      for (const [word, objectId] of Object.entries(aliases)) {
        if (typeof objectId !== 'string' || !byId.has(objectId)) {
          add(CODES.MANIFEST_INVALID, pack.files.aliases, where, `alias "${word}" points to unknown object ${JSON.stringify(objectId)}`);
          continue;
        }
        const key = String(word).normalize('NFC').toLowerCase().trim();
        if (!key) add(CODES.MANIFEST_INVALID, pack.files.aliases, where, 'alias must be a non-empty string');
        if (seenKeys.has(key) && seenKeys.get(key) !== objectId) {
          add(CODES.DUPLICATE_ALIAS, pack.files.aliases, where, `alias "${word}" collides after normalization`);
        }
        seenKeys.set(key, objectId);
        const owner = primaryByWord.get(key);
        if (owner && owner !== objectId) add(CODES.DUPLICATE_ALIAS, pack.files.aliases, where, `alias "${word}" collides with primary word of ${owner}`);
        checkDenylist(word, where, errs, pack.files.aliases, 'alias');
      }
    }
    // Situations.
    const sitDoc = pack.situationsDoc;
    if (!sitDoc || sitDoc.schemaVersion !== 1 || !Array.isArray(sitDoc.situations)) {
      add(CODES.SITUATION_INVALID, pack.files.situations, where, 'situations.json must be { schemaVersion: 1, situations: [...] }');
    } else {
      const ids = new Set();
      for (const sit of sitDoc.situations) {
        const sid = sit?.id ?? '(missing id)';
        if (typeof sit?.id !== 'string' || !sit.id.startsWith(`${ns}.`)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, `situation id must start with "${ns}."`);
        if (ids.has(sid)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'duplicate situation id');
        ids.add(sid);
        if (typeof sit?.name !== 'string' || !sit.name.trim()) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'situation name is required');
        if (!Array.isArray(sit?.predicates) || sit.predicates.length === 0) {
          add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'situation needs at least one predicate');
        } else {
          for (const pred of sit.predicates) {
            if (!pred || !PREDICATE_TYPES.has(pred.type)) {
              add(CODES.SITUATION_INVALID, pack.files.situations, sid, `unknown predicate type ${JSON.stringify(pred?.type)}`);
              continue;
            }
            if (['entity_in_zone', 'bridge_span_connected', 'temp_below', 'water_depth_above'].includes(pred.type)) {
              const z = pred.zone;
              if (!Array.isArray(z) || z.length !== 4 || z.some((n) => typeof n !== 'number' || !Number.isFinite(n))) add(CODES.SITUATION_INVALID, pack.files.situations, sid, `${pred.type} needs zone [x0,y0,x1,y1]`);
            }
            if (pred.type === 'fire_count_eq' && (typeof pred.value !== 'number' || pred.value < 0)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'fire_count_eq needs a non-negative value');
            if (pred.type === 'entity_alive' && typeof pred.word !== 'string') add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'entity_alive needs a word');
            if (pred.type === 'temp_below' && typeof pred.threshold !== 'number') add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'temp_below needs a numeric threshold');
          }
        }
      }
    }
  }
}

/** NSTY-601: validate every discovered packs/planets/<planet> pack automatically. */
export function validatePlanetPacks(paths, errs, warnings = []) {
  const applies = paths.some((p) => {
    const n = p.split(path.sep).join('/').replace(/^\.\//, '').replace(/\/$/, '');
    return n === 'packs' || n.startsWith('packs/planets');
  });
  if (!applies) return;
  void warnings;
  const packs = discoverPlanetPacks('.');
  if (!packs.length) return;
  const add = (code, file, where, message) => errs.push({ code, file, where, message });
  const worldConfigValid = (cfg) => {
    if (!cfg || typeof cfg !== 'object') return false;
    for (const k of ['gravity', 'temperatureC', 'wind', 'airDensity', 'oxygen']) {
      if (typeof cfg[k] !== 'number' || !Number.isFinite(cfg[k])) return false;
    }
    if (cfg.gravity < 0 || cfg.airDensity < 0 || cfg.oxygen < 0 || cfg.oxygen > 1) return false;
    if (cfg.terrainProfile !== undefined) {
      const tp = cfg.terrainProfile;
      if (!tp || typeof tp !== 'object') return false;
      if (tp.seed !== undefined && !Number.isInteger(tp.seed)) return false;
      if (tp.roughness !== undefined && (typeof tp.roughness !== 'number' || tp.roughness < 0)) return false;
      if (tp.waterLevel !== undefined && (typeof tp.waterLevel !== 'number' || tp.waterLevel < 0 || tp.waterLevel > 4.5)) return false;
      if (tp.surfaceMaterial !== undefined && !['soil', 'sand', 'stone', 'ice', 'grass'].includes(tp.surfaceMaterial)) return false;
    }
    if (cfg.weather !== undefined) {
      const w = cfg.weather;
      if (!w || typeof w !== 'object') return false;
      for (const k of ['rainRate', 'windGust', 'ambientLightning', 'thermalUpdraft']) {
        if (w[k] !== undefined && (typeof w[k] !== 'number' || !Number.isFinite(w[k]) || w[k] < 0)) return false;
      }
    }
    return true;
  };
  const seenObjects = new Map();
  const seenPacks = new Set();
  for (const pack of packs) {
    const file = pack.files.manifest;
    const m = pack.manifest;
    const where = pack.packId;
    if (!PLANETS.includes(pack.planet)) add(CODES.MANIFEST_INVALID, file, where, `unknown planet folder "${pack.planet}"`);
    if (!m || typeof m !== 'object') {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.json must be an object');
      continue;
    }
    if (seenPacks.has(pack.packId)) add(CODES.MANIFEST_INVALID, file, where, `duplicate pack id ${pack.packId}`);
    seenPacks.add(pack.packId);
    if (m.id !== pack.packId) add(CODES.MANIFEST_INVALID, file, where, `manifest.id must be "${pack.packId}", got ${JSON.stringify(m.id)}`);
    if (m.planet !== pack.planet) add(CODES.MANIFEST_INVALID, file, where, `manifest.planet must be "${pack.planet}"`);
    if (typeof m.name !== 'string' || !m.name.trim()) add(CODES.MANIFEST_INVALID, file, where, 'manifest.name is required');
    if (m.license !== 'CC0-1.0') add(CODES.MANIFEST_INVALID, file, where, 'manifest.license must be "CC0-1.0"');
    if (!Array.isArray(m.contributors) || m.contributors.length === 0 || m.contributors.some((c) => typeof c !== 'string' || !c.trim())) {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.contributors must be a non-empty array of strings');
    }
    if (!worldConfigValid(m.worldConfig)) add(CODES.MANIFEST_INVALID, file, where, 'manifest.worldConfig is missing or invalid');
    if (m.languages !== undefined && (!Array.isArray(m.languages) || m.languages.some((l) => typeof l !== 'string'))) {
      add(CODES.MANIFEST_INVALID, file, where, 'manifest.languages must be an array of strings');
    }
    checkDenylist(String(m.name ?? ''), where, errs, file, 'name');
    const ns = pack.planet.replace(/_/g, '');
    const byId = new Map();
    const primaryByWord = new Map();
    if (pack.objects.length < 6 || pack.objects.length > 8) {
      add(CODES.MANIFEST_INVALID, pack.files.objects, where, `planet packs must declare 6-8 objects, got ${pack.objects.length}`);
    }
    for (const obj of pack.objects) {
      const id = obj?.id;
      if (typeof id !== 'string') continue;
      if (!id.startsWith(`${ns}.`)) add(CODES.ID_NAMESPACE, pack.files.objects, id, `object id must use namespace "${ns}."`);
      if (byId.has(id)) add(CODES.DUPLICATE_ID, pack.files.objects, id, `duplicate object id ${id} in pack`);
      byId.set(id, obj);
      if (seenObjects.has(id) && seenObjects.get(id) !== pack.packId) {
        add(CODES.DUPLICATE_ID, pack.files.objects, id, `object id ${id} already defined in ${seenObjects.get(id)}`);
      }
      seenObjects.set(id, pack.packId);
      const word = primaryWord(obj);
      if (primaryByWord.has(word)) add(CODES.DUPLICATE_ALIAS, pack.files.objects, id, `primary word "${word}" collides with ${primaryByWord.get(word)}`);
      primaryByWord.set(word, id);
    }
    const aliases = pack.aliases?.aliases;
    if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases)) {
      add(CODES.MANIFEST_INVALID, pack.files.aliases, where, 'aliases.json must be { "aliases": { "word": "object.id" } }');
    } else {
      const seenKeys = new Map();
      for (const [word, objectId] of Object.entries(aliases)) {
        if (typeof objectId !== 'string' || !byId.has(objectId)) {
          add(CODES.MANIFEST_INVALID, pack.files.aliases, where, `alias "${word}" points to unknown object ${JSON.stringify(objectId)}`);
          continue;
        }
        const key = String(word).normalize('NFC').toLowerCase().trim();
        if (!key) add(CODES.MANIFEST_INVALID, pack.files.aliases, where, 'alias must be a non-empty string');
        if (seenKeys.has(key) && seenKeys.get(key) !== objectId) add(CODES.DUPLICATE_ALIAS, pack.files.aliases, where, `alias "${word}" collides after normalization`);
        seenKeys.set(key, objectId);
        const owner = primaryByWord.get(key);
        if (owner && owner !== objectId) add(CODES.DUPLICATE_ALIAS, pack.files.aliases, where, `alias "${word}" collides with primary word of ${owner}`);
        checkDenylist(word, where, errs, pack.files.aliases, 'alias');
      }
    }
    const sitDoc = pack.situationsDoc;
    if (!sitDoc || sitDoc.schemaVersion !== 1 || !Array.isArray(sitDoc.situations)) {
      add(CODES.SITUATION_INVALID, pack.files.situations, where, 'situations.json must be { schemaVersion: 1, situations: [...] }');
    } else {
      const ids = new Set();
      for (const sit of sitDoc.situations) {
        const sid = sit?.id ?? '(missing id)';
        if (typeof sit?.id !== 'string' || !sit.id.startsWith(`${ns}.`)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, `situation id must start with "${ns}."`);
        if (ids.has(sid)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'duplicate situation id');
        ids.add(sid);
        if (typeof sit?.name !== 'string' || !sit.name.trim()) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'situation name is required');
        if (!Array.isArray(sit?.predicates) || sit.predicates.length === 0) {
          add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'situation needs at least one predicate');
        } else {
          for (const pred of sit.predicates) {
            if (!pred || !PREDICATE_TYPES.has(pred.type)) {
              add(CODES.SITUATION_INVALID, pack.files.situations, sid, `unknown predicate type ${JSON.stringify(pred?.type)}`);
              continue;
            }
            if (['entity_in_zone', 'bridge_span_connected', 'temp_below', 'water_depth_above'].includes(pred.type)) {
              const z = pred.zone;
              if (!Array.isArray(z) || z.length !== 4 || z.some((n) => typeof n !== 'number' || !Number.isFinite(n))) add(CODES.SITUATION_INVALID, pack.files.situations, sid, `${pred.type} needs zone [x0,y0,x1,y1]`);
            }
            if (pred.type === 'fire_count_eq' && (typeof pred.value !== 'number' || pred.value < 0)) add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'fire_count_eq needs a non-negative value');
            if (pred.type === 'entity_alive' && typeof pred.word !== 'string') add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'entity_alive needs a word');
            if (pred.type === 'temp_below' && typeof pred.threshold !== 'number') add(CODES.SITUATION_INVALID, pack.files.situations, sid, 'temp_below needs a numeric threshold');
          }
        }
      }
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const paths = args.filter((a) => !a.startsWith('--'));
  const targets = paths.length ? paths : ['packs'];
  const { errors: errs, warnings } = lintPathsDetailed(targets);
  if (json) console.log(JSON.stringify({ errors: errs, warnings }, null, 2));
  else {
    for (const w of warnings) console.log(`warn: ${w}`);
    for (const e of errs) console.log(`${e.file}: ${e.code}${e.where ? ' ' + e.where : ''} — ${e.message}`);
    console.log(errs.length ? `lint:packs failed: ${errs.length} error(s)` : `lint:packs ok: ${targets.join(', ')}`);
  }
  process.exit(errs.length ? 1 : 0);
}
