#!/usr/bin/env node
// NSTY-303: constrained offline batch pack drafter (build-time only, zero AI SDKs).
// This tool is never imported by src/ or dist/. It only transforms candidate JSON,
// validates against the closed part/trait/palette vocabulary, and quarantines rejects.
// Usage:
//   node tools/draft-pack.mjs --input candidates.json [--out artifacts/draft-pack.json]
//   node tools/draft-pack.mjs --mock
//   node tools/draft-pack.mjs --print-prompt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTE, PALETTE_NAMES } from './generate-parts.mjs';
import { lintObject, CODES } from './lint-packs.mjs';
import { staticCheckObject, QA_CODES } from './contact-sheet-qa.mjs';

const TRAITS = ['flammable', 'heavy', 'buoyant', 'magnetic', 'heat', 'liquid', 'metallic', 'creature', 'explosive'];
const RIGS = ['rigid', 'biped', 'quadruped', 'wheeled_2', 'wheeled_4', 'winged', 'rope_chain'];
const MATERIALS = ['wood', 'iron', 'steel', 'stone', 'rubber', 'organic', 'fabric', 'glass', 'liquid'];
const MAX_TRAITS = 5;
const MAX_PARTS = 4;

let MANIFEST = null;
function manifest() {
  if (!MANIFEST) {
    MANIFEST = JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts;
  }
  return MANIFEST;
}

/** Verified closed vocabulary: 120 parts + anchor sockets, traits, 24 palette tokens, rigs. */
export function loadVocabulary() {
  const parts = manifest().map((p) => ({
    id: p.id,
    category: p.category,
    bounds: p.bounds,
    sockets: Object.keys(p.sockets),
  }));
  return {
    schemaVersion: 1,
    parts,
    partIds: parts.map((p) => p.id),
    traits: TRAITS,
    palette: PALETTE_NAMES,
    paletteHex: PALETTE,
    materials: MATERIALS,
    rigs: RIGS,
    budgets: { maxTraits: MAX_TRAITS, maxParts: MAX_PARTS, maxSvgBytes: 16 * 1024 },
  };
}

/** Strict closed-vocabulary prompt schema for build-time drafting sessions. */
export function buildPromptSchema() {
  const vocab = loadVocabulary();
  const schema = {
    type: 'array',
    minItems: 1,
    maxItems: 12,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'schemaVersion', 'license', 'rig', 'traits', 'material', 'parts'],
      properties: {
        schemaVersion: { const: 1 },
        id: { type: 'string', pattern: '^[a-z0-9-]+\\.[a-z0-9 -]+$' },
        name: { type: 'string' },
        license: { const: 'CC0-1.0' },
        rig: { enum: vocab.rigs },
        traits: { type: 'array', maxItems: MAX_TRAITS, uniqueItems: true, items: { enum: vocab.traits } },
        material: { enum: vocab.materials },
        aliases: { type: 'array', items: { type: 'string' } },
        parts: {
          type: 'array',
          minItems: 1,
          maxItems: MAX_PARTS,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['part', 'pos', 'color'],
            properties: {
              part: { enum: vocab.partIds },
              socket: { type: 'string' },
              pos: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } },
              rot: { type: 'number' },
              scale: { type: 'number', exclusiveMinimum: 0, maximum: 4 },
              z: { type: 'number' },
              color: { enum: vocab.palette },
              material: { enum: vocab.materials },
              joint: { enum: ['weld', 'revolute', 'rope', null] },
            },
          },
        },
      },
    },
  };
  return {
    system: 'You draft physics-sandbox pack objects for "No Such Thing Yet". Output ONLY a JSON array that matches the provided JSON Schema. Use ONLY the listed part ids, sockets, traits, materials, rig ids and 24 palette tokens. Never use trademarks, franchise names, brands or profanity. Every object must be original CC0-1.0. Do not invent part ids, sockets, colors or traits. This is build-time drafting only: runtime has zero AI.',
    user: 'Draft original pack objects from the closed vocabulary below. Return JSON only.',
    schema,
    vocabulary: vocab,
  };
}

const SIGNALS = Object.keys(PALETTE);
export function slugify(s) {
  return String(s || 'object').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'object';
}

/** Normalize one candidate and run lint + QA static checks. */
export function validateCandidate(candidate) {
  const raw = candidate && typeof candidate === 'object' && !Array.isArray(candidate) ? candidate : null;
  if (!raw) return { accepted: false, normalized: null, errors: [{ code: CODES.PART_INVALID, where: '(candidate)', message: 'candidate must be an object' }] };
  const errors = [];
  const packName = slugify(raw.pack || raw.namespace || 'draft');
  let id = raw.id;
  if (typeof id !== 'string' || !id.includes('.')) {
    const base = slugify(raw.name || raw.id || 'object');
    id = `${packName}.${base}`;
  }
  const normalized = {
    schemaVersion: 1,
    id,
    license: raw.license === undefined ? 'CC0-1.0' : raw.license,
    rig: raw.rig || 'rigid',
    traits: Array.isArray(raw.traits) ? raw.traits : [],
    material: raw.material || 'wood',
    parts: Array.isArray(raw.parts)
      ? raw.parts.map((p) => {
          const out = { part: p.part, pos: p.pos, color: p.color ?? 'stone_gray' };
          if (p.socket !== undefined && p.socket !== null) out.socket = p.socket;
          if (p.rot !== undefined) out.rot = p.rot;
          if (p.scale !== undefined) out.scale = p.scale;
          if (p.z !== undefined) out.z = p.z;
          if (p.material !== undefined && p.material !== null) out.material = p.material;
          out.joint = p.joint ?? null;
          return out;
        })
      : raw.parts,
  };
  if (typeof raw.name === 'string') normalized.name = raw.name;
  if (Array.isArray(raw.aliases)) normalized.aliases = raw.aliases;
  if (Array.isArray(raw.spawns)) normalized.spawns = raw.spawns;
  if (raw.svg !== undefined) normalized.svg = raw.svg;

  // Closed-vocabulary guardrails before the general linter.
  if (normalized.rig && !RIGS.includes(normalized.rig)) errors.push({ code: 'RIG_UNKNOWN', where: normalized.id, message: `rig "${normalized.rig}" is not in the closed rig list` });
  if (Array.isArray(normalized.traits)) {
    for (const t of normalized.traits) {
      if (!TRAITS.includes(t)) errors.push({ code: 'TRAIT_UNKNOWN', where: normalized.id, message: `trait "${t}" is not in the closed trait list` });
    }
  }
  const file = 'draft-pack.json';
  lintObject(normalized, file, normalized.id, errors);

  // QA static geometry/physics checks (closed parts, sockets, hulls, COM, gaps, joints).
  if (Array.isArray(normalized.parts) && normalized.parts.length) {
    const qa = staticCheckObject(normalized);
    for (const e of qa.errors) errors.push({ code: e.code, where: e.where, message: e.message });
  }
  const dedup = [];
  const seen = new Set();
  for (const e of errors) {
    const key = `${e.code}|${e.where}|${e.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(e);
  }
  return { accepted: dedup.length === 0, normalized: dedup.length === 0 ? normalized : null, errors: dedup };
}

/** Built-in offline mock candidate batch (valid + hallucinated + trademarked). */
export function mockCandidates() {
  return [
    {
      pack: 'draft',
      name: 'Clay Lantern',
      id: 'draft.clay-lantern',
      license: 'CC0-1.0',
      rig: 'rigid',
      traits: ['flammable'],
      material: 'organic',
      aliases: ['diya'],
      parts: [
        { part: 'core.container-jar', pos: [0, 0], color: 'accent_warm', socket: 'socket_base' },
        { part: 'core.flame-small', pos: [0, -18], color: 'flame_core', socket: 'socket_flame', scale: 0.6 },
        { part: 'core.prop-flag', pos: [0, 14], color: 'wood_dark', scale: 0.5 },
      ],
    },
    {
      pack: 'draft',
      name: 'Quantum Flux Box',
      id: 'draft.quantum-flux',
      license: 'CC0-1.0',
      rig: 'rigid',
      traits: ['magnetic'],
      material: 'iron',
      parts: [{ part: 'core.quantum-flux-capacitor', pos: [0, 0], color: 'metal_dark' }],
    },
    {
      pack: 'draft',
      name: 'Mario Kart',
      id: 'draft.racer',
      license: 'CC0-1.0',
      rig: 'wheeled_4',
      traits: [],
      material: 'wood',
      aliases: ['mario kart'],
      parts: [{ part: 'core.hull-cart', pos: [0, 0], color: 'accent_warm' }],
    },
  ];
}

export function draftPack({ candidates, outPath, rejectPath }) {
  const accepted = [];
  const rejected = [];
  candidates.forEach((c, index) => {
    const r = validateCandidate(c);
    if (r.accepted) accepted.push(r.normalized);
    else rejected.push({ index, id: c?.id ?? c?.name ?? `#${index}`, errors: r.errors });
  });
  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(accepted, null, 2) + '\n');
  }
  if (rejectPath) {
    fs.mkdirSync(path.dirname(rejectPath), { recursive: true });
    fs.writeFileSync(rejectPath, JSON.stringify({ schemaVersion: 1, rejected }, null, 2) + '\n');
  }
  return { accepted, rejected };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  if (args.includes('--print-prompt')) {
    console.log(JSON.stringify(buildPromptSchema(), null, 2));
    process.exit(0);
  }
  const inputIdx = args.indexOf('--input');
  const outIdx = args.indexOf('--out');
  const rejIdx = args.indexOf('--rejections');
  let candidates;
  if (args.includes('--mock')) candidates = mockCandidates();
  else if (inputIdx >= 0) candidates = JSON.parse(fs.readFileSync(args[inputIdx + 1], 'utf8'));
  else {
    console.error('draft-pack: use --input <candidate.json>, --mock, or --print-prompt');
    process.exit(2);
  }
  if (!Array.isArray(candidates)) candidates = [candidates];
  const outPath = outIdx >= 0 ? args[outIdx + 1] : 'artifacts/draft-pack.json';
  const rejectPath = rejIdx >= 0 ? args[rejIdx + 1] : 'artifacts/draft-pack-rejections.json';
  const { accepted, rejected } = draftPack({ candidates, outPath, rejectPath });
  for (const r of rejected) {
    for (const e of r.errors) console.log(`rejected ${r.id}: ${e.code} — ${e.message}`);
  }
  console.log(`draft-pack: ${accepted.length} accepted -> ${outPath}; ${rejected.length} quarantined -> ${rejectPath}`);
  process.exit(rejected.length && !args.includes('--allow-rejects') ? 1 : 0);
}
