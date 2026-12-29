#!/usr/bin/env node
// Build-time Open English WordNet concrete-noun inheritance compiler.
//
// Sources (downloaded once into .cache/wordnet/ when missing):
//   * Open English WordNet 2024 (CC-BY-4.0, https://github.com/globalwordnet/english-wordnet)
//   * Brysbaert et al. (2014) concreteness ratings (Conc.M)
//
// Pipeline (fully deterministic):
//   1. Keep every rated word with Conc.M >= 3.8.
//   2. Keep OEWN noun lemmas (partOfSpeech=n).
//   3. Inherit concreteness across OEWN noun synsets (synonyms), regular plural noun forms,
//      and direct hyponyms of concrete noun synsets (a concrete kind is also concrete).
//   4. Select the 10,240 highest-priority nouns (10,000+), map each to a verified pack object
//      (Core / Continent / Country / Planet / India kitbash) through noun_rules.mjs.
//   5. Emit a lazy, gzip-tight chunk at dist/packs/wordnet-inheritance.json (< 35 KB gz).
//
// Usage: node tools/lexicon/build_wordnet_inheritance.mjs [--limit 10240]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { profileFor, normalizeNoun, BASE_ARCHETYPE, ARCHETYPE_DEFAULTS } from './noun_rules.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CACHE = path.join(ROOT, '.cache/wordnet');
const OEWN_URL = 'https://github.com/globalwordnet/english-wordnet/releases/download/2024-edition/english-wordnet-2024.xml.gz';
const CONC_URL = 'https://raw.githubusercontent.com/nykolai-d/concreteness-score-of-word/master/Concreteness_ratings_Brysbaert_et_al_BRM.xlsx%20-%20Sheet1.csv';
const OEWN_FILE = path.join(CACHE, 'english-wordnet-2024.xml.gz');
const CONC_FILE = path.join(CACHE, 'concreteness.csv');
const OUT_FILE = path.join(ROOT, 'dist/packs/wordnet-inheritance.json');
const REPORT_FILE = path.join(ROOT, 'artifacts/wordnet-inheritance-report.json');
const MIN_CONC = 3.8;
const DEFAULT_LIMIT = 10240;
const GZIP_TARGET = 35 * 1024;

async function ensureSource(file, url) {
  if (fs.existsSync(file) && fs.statSync(file).size > 1000) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  console.log(`downloading ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': 'nsty-wordnet-compiler/1.0' } });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
}

export function packObjectIds(root = ROOT) {
  const ids = new Set();
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.name === 'objects.json') {
        try {
          const doc = JSON.parse(fs.readFileSync(full, 'utf8'));
          for (const o of Array.isArray(doc) ? doc : doc.objects ?? []) if (o && typeof o.id === 'string') ids.add(o.id);
        } catch { /* skip non-pack JSON */ }
      }
    }
  };
  walk(path.join(root, 'packs'));
  // India cultural kitbash objects live in the showcase manifest (rendered from recipes).
  const showcase = path.join(root, 'artwork/india-kitbash-3d-manifest.json');
  if (fs.existsSync(showcase)) {
    const doc = JSON.parse(fs.readFileSync(showcase, 'utf8'));
    for (const o of doc.objects ?? []) if (o.coreId) ids.add(o.coreId);
  }
  return ids;
}

export async function compileWordnet({ limit = DEFAULT_LIMIT } = {}) {
  await ensureSource(OEWN_FILE, OEWN_URL);
  await ensureSource(CONC_FILE, CONC_URL);
  const xml = zlib.gunzipSync(fs.readFileSync(OEWN_FILE)).toString('utf8');

  // --- OEWN noun lemmas, synsets, hypernym graph -------------------------------------------
  const nounLemmas = new Set();
  const synLemmas = new Map();
  const lemmaSyns = new Map();
  for (const m of xml.matchAll(/<LexicalEntry\b[\s\S]*?<\/LexicalEntry>/g)) {
    const chunk = m[0];
    const lemma = /<Lemma\b[^>]*writtenForm="([^"]+)"[^>]*partOfSpeech="n"/.exec(chunk);
    if (!lemma) continue;
    const w = lemma[1].toLowerCase().replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    if (!/^[a-z][a-z-]*$/.test(w)) continue;
    nounLemmas.add(w);
    for (const s of chunk.matchAll(/<Sense\b[^>]*synset="([^"]+)"/g)) {
      const syn = s[1];
      if (!synLemmas.has(syn)) synLemmas.set(syn, new Set());
      synLemmas.get(syn).add(w);
      if (!lemmaSyns.has(w)) lemmaSyns.set(w, new Set());
      lemmaSyns.get(w).add(syn);
    }
  }
  const hypernyms = new Map();
  const hyponyms = new Map();
  for (const m of xml.matchAll(/<Synset\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/Synset>/g)) {
    const id = m[1];
    for (const r of m[2].matchAll(/<SynsetRelation\b[^>]*relType="hypernym"[^>]*target="([^"]+)"/g)) {
      const target = r[1];
      if (!hypernyms.has(id)) hypernyms.set(id, new Set());
      hypernyms.get(id).add(target);
      if (!hyponyms.has(target)) hyponyms.set(target, new Set());
      hyponyms.get(target).add(id);
    }
  }

  // --- Concreteness ratings ----------------------------------------------------------------
  const lines = fs.readFileSync(CONC_FILE, 'utf8').split(/\r?\n/).slice(1).filter(Boolean);
  const rated = new Map();
  for (const line of lines) {
    const cols = line.split(',');
    const w = String(cols[0] || '').toLowerCase();
    const c = Number.parseFloat(cols[2]);
    if (!Number.isFinite(c) || c < MIN_CONC || !/^[a-z][a-z-]*$/.test(w)) continue;
    rated.set(w, Math.max(c, rated.get(w) ?? 0));
  }

  // --- Inheritance tiers -------------------------------------------------------------------
  // tier 0: rated noun seed, 1: OEWN synonym, 2: plural noun form, 3: direct hyponym of a concrete synset
  const got = new Map(); // word -> {conc, tier, source}
  const synScore = new Map(); // synset -> {conc, seed}
  const addWord = (w, conc, tier, source) => {
    if (got.has(w)) return false;
    got.set(w, { conc, tier, source });
    return true;
  };
  for (const [w, c] of [...rated].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!nounLemmas.has(w)) continue;
    for (const s of lemmaSyns.get(w) ?? []) {
      const cur = synScore.get(s);
      if (!cur || c > cur.conc) synScore.set(s, { conc: c, seed: w });
    }
  }
  for (const [w, c] of [...rated].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!nounLemmas.has(w)) continue;
    addWord(w, c, 0, w);
    for (const s of lemmaSyns.get(w) ?? []) {
      for (const l of [...(synLemmas.get(s) ?? [])].sort()) addWord(l, c, 1, w);
    }
  }
  const tierCounts = [0, 1, 2, 3].map(() => 0);
  for (const rec of got.values()) tierCounts[rec.tier]++;
  for (const [w, rec] of [...got].sort((a, b) => a[0].localeCompare(b[0]))) {
    const forms = [w + 's', w + 'es', w.endsWith('y') ? w.slice(0, -1) + 'ies' : null, w.endsWith('f') ? w.slice(0, -1) + 'ves' : null].filter(Boolean);
    for (const f of forms) if (nounLemmas.has(f) && addWord(f, rec.conc, 2, rec.source)) tierCounts[2]++;
  }
  const hyponymAdds = [];
  for (const [syn, info] of synScore) {
    for (const h of hyponyms.get(syn) ?? []) {
      for (const l of synLemmas.get(h) ?? []) {
        if (got.has(l)) continue;
        if (addWord(l, info.conc, 3, info.seed)) hyponymAdds.push([l, info.conc, info.seed, h]);
      }
    }
  }
  const prioritized = [...got.entries()].sort((a, b) => {
    if (a[1].tier !== b[1].tier) return a[1].tier - b[1].tier;
    if (a[1].tier === 3) {
      if (b[1].conc !== a[1].conc) return b[1].conc - a[1].conc;
      return a[0].localeCompare(b[0]);
    }
    return a[0].localeCompare(b[0]);
  });
  const selected = prioritized.slice(0, Math.max(limit, 10000));
  for (const [, rec] of selected) tierCounts[rec.tier] = (tierCounts[rec.tier] ?? 0) + 1;
  const tier0 = new Set(selected.filter(([, r]) => r.tier === 0).map(([w]) => w));

  // --- Ancestor text for profile mapping ----------------------------------------------------
  const ancestorText = (word) => {
    const seen = new Set();
    const queue = [];
    for (const s of lemmaSyns.get(word) ?? []) { queue.push([s, 0]); seen.add(s); }
    const words = [];
    while (queue.length && seen.size < 80) {
      const [syn, depth] = queue.shift();
      for (const l of synLemmas.get(syn) ?? []) if (l !== word) words.push(l);
      if (depth >= 7) continue;
      for (const h of hypernyms.get(syn) ?? []) {
        if (!seen.has(h)) { seen.add(h); queue.push([h, depth + 1]); }
      }
    }
    return words.join(' ').slice(0, 700);
  };

  // --- Profiles + grouped words -------------------------------------------------------------
  const packIds = packObjectIds();
  const profiles = [];
  const profileIndex = new Map();
  const groupMap = new Map();
  let missingBase = 0;
  for (const [word, rec] of selected) {
    const p = profileFor(word, ancestorText(word));
    if (!packIds.has(p.baseId)) { missingBase++; p.baseId = ARCHETYPE_DEFAULTS[p.archetype] ?? 'core.crate'; }
    const key = `${p.baseId}|${p.paletteTint}|${p.scale}|${p.materialOverride}|${p.extraTags.join('+')}`;
    let idx = profileIndex.get(key);
    if (idx === undefined) {
      idx = profiles.length;
      profiles.push(p);
      profileIndex.set(key, idx);
      groupMap.set(idx, []);
    }
    groupMap.get(idx).push(word);
  }
  const sortedProfiles = profiles
    .map((p, i) => ({ p, words: (groupMap.get(i) ?? []).sort() }))
    .sort((a, b) => b.words.length - a.words.length || a.p.baseId.localeCompare(b.p.baseId));
  // Front-code each sorted group ("prefixLen:suffix") to keep the lazy chunk under 35 KB gz.
  const frontCode = (words) => {
    let prev = '';
    const out = [];
    for (const w of words) {
      let i = 0;
      while (i < prev.length && i < w.length && prev[i] === w[i]) i++;
      out.push(`${i}:${w.slice(i)}`);
      prev = w;
    }
    return out.join(' ');
  };
  const bases = [...new Set(sortedProfiles.map((x) => x.p.baseId))].sort();
  const tints = [...new Set(sortedProfiles.map((x) => x.p.paletteTint))].sort();
  const materials = [...new Set(sortedProfiles.map((x) => x.p.materialOverride))].sort((a, b) => String(a).localeCompare(String(b)));
  const tagSets = [];
  const tagKey = new Map();
  for (const x of sortedProfiles) {
    const k = x.p.extraTags.join('+');
    if (!tagKey.has(k)) { tagKey.set(k, tagSets.length); tagSets.push(x.p.extraTags); }
  }
  const chunk = {
    schemaVersion: 2,
    wordnet: 'oewn:2024',
    concretenessSource: 'Brysbaert et al. (2014) Conc.M >= 3.8; nouns inherited via OEWN synsets/plurals/direct hyponyms',
    minConcreteness: MIN_CONC,
    count: selected.length,
    bases,
    tints,
    materials,
    tagSets,
    profiles: sortedProfiles.map((x) => [bases.indexOf(x.p.baseId), tints.indexOf(x.p.paletteTint), Math.round(x.p.scale * 100), materials.indexOf(x.p.materialOverride), tagKey.get(x.p.extraTags.join('+'))]),
    groups: sortedProfiles.map((x, i) => [i, frontCode(x.words)]),
  };
  const json = JSON.stringify(chunk);
  const gzip = zlib.gzipSync(Buffer.from(json), { level: 9 });
  return {
    chunk, json, gzipBytes: gzip.length, gzipTarget: GZIP_TARGET,
    stats: {
      ratedWords: rated.size, nounLemmas: nounLemmas.size, synsets: synLemmas.size,
      inheritedTotal: got.size, selected: selected.length, tierCounts, tier0: tier0.size,
      profiles: sortedProfiles.length, bases: bases.length, missingBase,
      topWords: selected.slice(0, 30).map(([w, r]) => `${w}:${r.tier}`),
    },
  };
}

async function main() {
  const limitIdx = process.argv.indexOf('--limit');
  const limit = limitIdx >= 0 ? Number(process.argv[limitIdx + 1]) : DEFAULT_LIMIT;
  const { chunk, json, gzipBytes, gzipTarget, stats } = await compileWordnet({ limit });
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, json + '\n');
  const report = {
    schemaVersion: 1,
    generatedBy: 'tools/lexicon/build_wordnet_inheritance.mjs',
    out: path.relative(ROOT, OUT_FILE),
    rawBytes: json.length,
    gzipBytes,
    gzipTargetBytes: gzipTarget,
    withinGzipTarget: gzipBytes < gzipTarget,
    count: chunk.count,
    profiles: chunk.profiles.length,
    ...stats,
  };
  fs.mkdirSync(path.dirname(REPORT_FILE), { recursive: true });
  fs.writeFileSync(REPORT_FILE, JSON.stringify(report, null, 2) + '\n');
  console.log(`wordnet inheritance: ${chunk.count} nouns (${stats.tier0} rated seeds, tiers ${stats.tierCounts.join('/')}), ${chunk.profiles.length} profiles, ${json.length} raw bytes, ${gzipBytes} gz (${(gzipBytes / 1024).toFixed(2)} KB / ${(gzipTarget / 1024).toFixed(0)} KB target) -> ${path.relative(ROOT, OUT_FILE)}`);
  if (chunk.count < 10000) throw new Error(`expected 10,000+ nouns, got ${chunk.count}`);
  if (gzipBytes >= gzipTarget) throw new Error(`lazy chunk ${gzipBytes} bytes exceeds ${gzipTarget} gz target`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((e) => { console.error(`build_wordnet_inheritance FAILED: ${e.stack || e.message}`); process.exit(1); });
}
