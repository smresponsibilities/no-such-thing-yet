#!/usr/bin/env node
// NSTY-205: benchmark and log the exact gzipped size of a synthetic 10,000-alias routing index.
// Run after `npm run build`: node tools/bench-lexicon.mjs
// The synthetic entries are generated here and never enter production bundles.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { buildRoutingIndex, lookupRouting, Lexicon } from '../dist/lexicon.js';

const ALIAS_COUNT = 10000;

function syntheticEntries() {
  const entries = [];
  // 2,000 base nouns in 4 regional packs, each with 4 aliases + native script + romanized forms = 10,000 aliases.
  const packs = ['core', 'continent:asia', 'country:in', 'country:jp'];
  let aliasesLeft = ALIAS_COUNT;
  for (let w = 0; w < 2500 && aliasesLeft > 0; w++) {
    const word = `word${String(w).padStart(4, '0')}`;
    const packId = packs[w % packs.length];
    const aliases = [];
    for (let a = 0; a < 4 && aliasesLeft > 0; a++) {
      // Mix romanized and Devanagari-like native script aliases so compression is realistic.
      aliases.push(a % 2 === 0 ? `${word}_ro_${a}` : `${word}_देव_${a}`);
      aliasesLeft--;
    }
    entries.push({ word, packId, kind: 'noun', aliases });
  }
  return entries;
}

const entries = syntheticEntries();
const t0 = performance.now();
const index = buildRoutingIndex(entries);
const buildMs = performance.now() - t0;
const lex = new Lexicon(entries);
const parseStart = performance.now();
for (let i = 0; i < 1000; i++) {
  lex.parse(`giant ${entries[i % entries.length].word}`);
}
const parseUs = ((performance.now() - parseStart) * 1000) / 1000;
const json = JSON.stringify(index);
const gz = zlib.gzipSync(Buffer.from(json), { level: 9 });
const words = Object.keys(index.words).length;
const spot = lookupRouting(index, entries[123].aliases[0]);
const result = {
  aliases: ALIAS_COUNT,
  indexedWords: words,
  packs: index.packs.length,
  rawBytes: Buffer.byteLength(json),
  gzipBytes: gz.length,
  gzipKB: Math.round((gz.length / 1024) * 100) / 100,
  buildMs: Math.round(buildMs * 100) / 100,
  parseUsAvg: Math.round(parseUs * 100) / 100,
  spotLookup: spot,
};
fs.mkdirSync('artifacts', { recursive: true });
fs.writeFileSync('artifacts/lexicon-bench.json', JSON.stringify(result, null, 2) + '\n');
console.log(
  `lexicon bench: ${ALIAS_COUNT} aliases -> ${words} routed words; routing index ${result.gzipBytes} bytes gzipped (${result.gzipKB} KB), ${result.rawBytes} bytes raw; build ${result.buildMs} ms; parse ${result.parseUsAvg} us/word`,
);
if (words < ALIAS_COUNT) throw new Error(`expected ${ALIAS_COUNT} routed words, got ${words}`);
if (!spot) throw new Error('spot lookup failed');
