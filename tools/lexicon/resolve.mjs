#!/usr/bin/env node
// Lazy concrete-noun resolver over dist/packs/wordnet-inheritance.json.
//
// Any of the 10,240 compiled OEWN nouns resolves from the compact chunk. Other concrete
// nouns (including India loanwords such as jalebi/kulhad that are not in English WordNet)
// fall back to the same deterministic keyword -> verified pack object rules, so they never
// become generic boxes.
//
// CLI: node tools/lexicon/resolve.mjs panther barstool sapling boulder goblet scooter lantern
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profileFor, normalizeNoun, BASE_ARCHETYPE, archetypeFor } from './noun_rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const CHUNK_PATH = path.join(ROOT, 'dist/packs/wordnet-inheritance.json');

let _index = null;
let _chunk = null;

function expandFrontCoded(fc) {
  const out = [];
  let prev = '';
  for (const token of fc.split(' ')) {
    const sep = token.indexOf(':');
    if (sep < 0) continue;
    const prefixLen = Number(token.slice(0, sep));
    const word = prev.slice(0, prefixLen) + token.slice(sep + 1);
    out.push(word);
    prev = word;
  }
  return out;
}

export function loadInheritance(chunkPath = CHUNK_PATH) {
  if (_index && chunkPath === CHUNK_PATH) return { chunk: _chunk, index: _index };
  const chunk = JSON.parse(fs.readFileSync(chunkPath, 'utf8'));
  const index = new Map();
  if (Array.isArray(chunk.groups) && Array.isArray(chunk.profiles)) {
    for (const [profileIdx, fc] of chunk.groups) {
      const [baseIdx, tintIdx, scale100, matIdx, tagIdx] = chunk.profiles[profileIdx];
      const baseId = chunk.bases[baseIdx];
      const profile = {
        baseId,
        archetype: BASE_ARCHETYPE[baseId] ?? archetypeFor(baseId),
        paletteTint: chunk.tints[tintIdx],
        scale: scale100 / 100,
        extraTags: chunk.tagSets[tagIdx] ?? [],
        materialOverride: chunk.materials[matIdx] ?? null,
      };
      for (const word of expandFrontCoded(fc)) index.set(word, profile);
    }
  } else {
    // Legacy verbose format (schemaVersion 1) stays readable.
    for (const g of chunk.groups ?? []) {
      const p = chunk.profiles[g.profile];
      for (const word of String(g.words).split(' ')) index.set(word, p);
    }
  }
  if (chunkPath === CHUNK_PATH) { _chunk = chunk; _index = index; }
  return { chunk, index };
}

function candidates(word) {
  const out = [word];
  if (word.endsWith('ies') && word.length > 4) out.push(word.slice(0, -3) + 'y');
  if (word.endsWith('es') && word.length > 3) out.push(word.slice(0, -2));
  if (word.endsWith('s') && word.length > 2) out.push(word.slice(0, -1));
  if (word.endsWith('ves') && word.length > 4) out.push(word.slice(0, -3) + 'f');
  return out;
}

/** Resolve a noun to a compact inherited visual record. */
export function resolveNoun(input, { index = null, chunk = null } = {}) {
  const word = normalizeNoun(input);
  if (!word) throw new Error('resolveNoun: empty word');
  let idx = index;
  let ch = chunk;
  if (!idx) ({ index: idx, chunk: ch } = loadInheritance());
  for (const cand of candidates(word)) {
    const p = idx.get(cand);
    if (p) {
      return {
        word,
        matched: cand,
        baseId: p.baseId,
        archetype: p.archetype ?? null,
        paletteTint: p.paletteTint,
        scale: p.scale,
        extraTags: [...(p.extraTags ?? [])],
        materialOverride: p.materialOverride ?? null,
        inLexicon: true,
        source: 'wordnet-inheritance',
        minConcreteness: ch?.minConcreteness ?? 3.8,
      };
    }
  }
  const p = profileFor(word);
  return {
    word,
    matched: null,
    baseId: p.baseId,
    archetype: p.archetype,
    paletteTint: p.paletteTint,
    scale: p.scale,
    extraTags: p.extraTags,
    materialOverride: p.materialOverride,
    inLexicon: false,
    source: 'keyword-fallback',
    minConcreteness: ch?.minConcreteness ?? 3.8,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const words = process.argv.slice(2);
  if (!words.length) {
    console.error('usage: node tools/lexicon/resolve.mjs <noun> [noun ...]');
    process.exit(2);
  }
  const { chunk, index } = loadInheritance();
  const results = words.map((w) => resolveNoun(w, { chunk, index }));
  console.log(JSON.stringify(results, null, 2));
}
