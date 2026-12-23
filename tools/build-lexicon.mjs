#!/usr/bin/env node
// Build-time lexicon artifacts: word -> packId routing index + lazy guest pack JSON.
// Run after `npm run build` (or via `npm run build:packs`).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { coreEntries, buildRoutingIndex, GUEST_PACK } from '../dist/lexicon.js';

const outDir = process.argv[2] || 'dist/packs';
fs.mkdirSync(outDir, { recursive: true });
const index = buildRoutingIndex(coreEntries());
const json = JSON.stringify(index);
const outFile = path.join(outDir, 'lexicon.routing.json');
fs.writeFileSync(outFile, json + '\n');
const guestFile = path.join(outDir, 'guest.pack.json');
fs.writeFileSync(guestFile, JSON.stringify(GUEST_PACK, null, 2) + '\n');
const gz = zlib.gzipSync(Buffer.from(json + '\n'), { level: 9 });
console.log(
  `lexicon routing index: ${Object.keys(index.words).length} words, ${json.length} bytes raw, ${gz.length} bytes gzipped -> ${outFile}`,
);
console.log(`guest pack -> ${guestFile}`);
