#!/usr/bin/env node
// Build-time lexicon artifacts: word -> packId routing index + lazy guest pack JSON.
// Run after `npm run build` (or via `npm run build:packs`).
// NSTY-403.1: auto-merges aliases from every discovered packs/earth/** pack.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { coreEntries, buildRoutingIndex, GUEST_PACK, normalizeWord } from '../dist/lexicon.js';
import { discoverEarthPacks, discoverPlanetPacks, packEntries } from './earth-packs.mjs';

const outDir = process.argv[2] || 'dist/packs';
fs.mkdirSync(outDir, { recursive: true });

function packPriority(packId) {
  if (packId.startsWith('country:')) return 4;
  if (packId.startsWith('continent:')) return 3;
  if (packId === 'core') return 2;
  return 1;
}

const coreIdx = buildRoutingIndex(coreEntries());
const best = new Map();
for (const [word, idx] of Object.entries(coreIdx.words)) {
  best.set(word, { packId: coreIdx.packs[idx], rank: packPriority(coreIdx.packs[idx]) });
}
let earthWords = 0;
for (const pack of [...discoverEarthPacks('.'), ...discoverPlanetPacks('.')]) {
  const { entries } = packEntries(pack);
  for (const e of entries) {
    for (const form of [e.word, ...(e.aliases ?? [])]) {
      const key = normalizeWord(form);
      if (!key) continue;
      const rank = packPriority(e.packId);
      const cur = best.get(key);
      if (!cur || rank >= cur.rank) {
        if (!cur) earthWords++;
        best.set(key, { packId: e.packId, rank });
      }
    }
  }
}
const packSet = new Set([...best.values()].map((v) => v.packId));
const packs = [...packSet].sort();
const words = {};
for (const key of [...best.keys()].sort()) words[key] = packs.indexOf(best.get(key).packId);
const index = { packs, words };

const json = JSON.stringify(index);
const outFile = path.join(outDir, 'lexicon.routing.json');
fs.writeFileSync(outFile, json + '\n');
const guestFile = path.join(outDir, 'guest.pack.json');
fs.writeFileSync(guestFile, JSON.stringify(GUEST_PACK, null, 2) + '\n');
const gz = zlib.gzipSync(Buffer.from(json + '\n'), { level: 9 });
console.log(
  `lexicon routing index: ${Object.keys(index.words).length} words (${earthWords} earth), ${json.length} bytes raw, ${gz.length} bytes gzipped -> ${outFile}`,
);
console.log(`guest pack -> ${guestFile}`);
