#!/usr/bin/env node
// Pack governance linter for Schema v1. Usage: node tools/lint-packs.mjs [paths...]
import fs from 'node:fs';
import path from 'node:path';
import { PALETTE_NAMES } from './generate-parts.mjs';

export const CODES = {
  SCHEMA_VERSION: 'SCHEMA_VERSION',
  ID_NAMESPACE: 'ID_NAMESPACE',
  LICENSE: 'LICENSE',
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
};
const LICENSES = new Set(['CC0-1.0']);
const MATERIALS = new Set(['wood', 'iron', 'steel', 'stone', 'rubber', 'organic', 'fabric', 'glass', 'liquid']);
const ID_RE = /^[a-z0-9-]+\.[a-z0-9 -]+$/;
const COLOR_TOKENS = new Set(PALETTE_NAMES);
let PART_MANIFEST = null;
try { PART_MANIFEST = new Map(JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts.map((p) => [p.id, p])); } catch { PART_MANIFEST = null; }

function checkMaterial(mat, where, errs, file) {
  if (typeof mat === 'string') {
    if (!MATERIALS.has(mat)) errs.push({ code: CODES.MATERIAL_TOKEN, file, where, message: `unknown material token "${mat}"` });
    return;
  }
  if (mat && typeof mat === 'object' && !Array.isArray(mat)) {
    if (typeof mat.density !== 'number' || !Number.isFinite(mat.density) || mat.density <= 0)
      errs.push({ code: CODES.MATERIAL_DENSITY, file, where, message: `material.density must be a number > 0, got ${JSON.stringify(mat.density)}` });
    if (mat.restitution !== undefined && (typeof mat.restitution !== 'number' || mat.restitution < 0 || mat.restitution > 1))
      errs.push({ code: CODES.MATERIAL_RESTITUTION, file, where, message: `material.restitution must be in [0, 1], got ${JSON.stringify(mat.restitution)}` });
    if (mat.friction !== undefined && (typeof mat.friction !== 'number' || mat.friction < 0))
      errs.push({ code: CODES.MATERIAL_FRICTION, file, where, message: `material.friction must be >= 0, got ${JSON.stringify(mat.friction)}` });
    return;
  }
  errs.push({ code: CODES.MATERIAL_TOKEN, file, where, message: 'material must be a token or {density, restitution, friction}' });
}

export function lintObject(obj, file, where, errs) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) {
    errs.push({ code: CODES.PART_INVALID, file, where, message: 'pack entry must be an object' });
    return;
  }
  if (obj.schemaVersion !== 1) errs.push({ code: CODES.SCHEMA_VERSION, file, where, message: `schemaVersion must be 1, got ${JSON.stringify(obj.schemaVersion)}` });
  if (typeof obj.id !== 'string' || !ID_RE.test(obj.id)) errs.push({ code: CODES.ID_NAMESPACE, file, where, message: `id must be namespaced like "core.wood", got ${JSON.stringify(obj.id)}` });
  if (typeof obj.license !== 'string' || !LICENSES.has(obj.license)) errs.push({ code: CODES.LICENSE, file, where, message: `license must be one of ${[...LICENSES].join(', ')}, got ${JSON.stringify(obj.license)}` });
  if (obj.material !== undefined) checkMaterial(obj.material, where, errs, file);
  if (obj.traits !== undefined && (!Array.isArray(obj.traits) || obj.traits.some(t => typeof t !== 'string'))) errs.push({ code: CODES.TRAITS_INVALID, file, where, message: 'traits must be an array of strings' });
  if (!Array.isArray(obj.parts) || obj.parts.length === 0) {
    errs.push({ code: CODES.PART_INVALID, file, where, message: 'parts must be a non-empty array' });
  } else {
    obj.parts.forEach((p, i) => {
      const pw = `${where} parts[${i}]`;
      if (!p || typeof p !== 'object' || typeof p.part !== 'string' || !Array.isArray(p.pos) || p.pos.length !== 2 || p.pos.some(n => typeof n !== 'number'))
        errs.push({ code: CODES.PART_INVALID, file, where: pw, message: 'part needs string part id and pos [x, y]' });
      if (p && p.rot !== undefined && (typeof p.rot !== 'number' || !Number.isFinite(p.rot))) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: 'part.rot must be a finite number' });
      if (p && p.scale !== undefined && (typeof p.scale !== 'number' || !(p.scale > 0))) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: 'part.scale must be > 0' });
      if (p && p.z !== undefined && (typeof p.z !== 'number' || !Number.isFinite(p.z))) errs.push({ code: CODES.PART_OPTIONAL, file, where: pw, message: 'part.z must be a finite number' });
      if (p && p.material !== undefined && p.material !== null) checkMaterial(p.material, pw, errs, file);
      if (p && p.license !== undefined && !LICENSES.has(p.license)) errs.push({ code: CODES.LICENSE, file, where: pw, message: `part license invalid: ${JSON.stringify(p.license)}` });
      const checkRefs = PART_MANIFEST && !file.includes('test/fixtures');
      if (checkRefs && p && typeof p.part === 'string') {
        const def = PART_MANIFEST.get(p.part);
        if (!def) errs.push({ code: CODES.PART_UNKNOWN, file, where: pw, message: `unknown kit part "${p.part}" (not in parts/manifest.json)` });
        if (typeof p.color !== 'string' || !COLOR_TOKENS.has(p.color)) errs.push({ code: CODES.COLOR_TOKEN, file, where: pw, message: `part color must be one of the 24 semantic tokens, got ${JSON.stringify(p.color)}` });
        if (p.socket !== undefined && p.socket !== null) {
          if (!def || !Object.prototype.hasOwnProperty.call(def.sockets, p.socket)) errs.push({ code: CODES.SOCKET_UNKNOWN, file, where: pw, message: `socket "${p.socket}" is not defined on ${p.part}` });
        }
      }
    });
  }
}

export function lintValue(value, file, errs) {
  if (Array.isArray(value)) value.forEach((o, i) => lintObject(o, file, `[${i}]`, errs));
  else lintObject(value, file, '', errs);
}

export function lintFile(file) {
  const errs = [];
  let value;
  try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return [{ code: CODES.JSON_PARSE, file, where: '', message: String(e.message) }]; }
  lintValue(value, file, errs);
  return errs;
}

export function collectJson(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectJson(full, out);
    else if (entry.name.endsWith('.json')) out.push(full);
  }
  return out;
}

export function lintPaths(paths) {
  const files = [];
  for (const p of paths) {
    const st = fs.statSync(p);
    if (st.isDirectory()) collectJson(p, files);
    else files.push(p);
  }
  const seen = new Set();
  const errs = [];
  for (const f of files) {
    if (seen.has(f)) continue;
    seen.add(f);
    errs.push(...lintFile(f));
  }
  return errs;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const paths = args.filter(a => !a.startsWith('--'));
  const targets = paths.length ? paths : ['packs'];
  const errs = lintPaths(targets);
  if (json) console.log(JSON.stringify(errs, null, 2));
  else {
    for (const e of errs) console.log(`${e.file}: ${e.code}${e.where ? ' ' + e.where : ''} — ${e.message}`);
    console.log(errs.length ? `lint:packs failed: ${errs.length} error(s)` : `lint:packs ok: ${targets.join(', ')}`);
  }
  process.exit(errs.length ? 1 : 0);
}
