#!/usr/bin/env node
// NSTY-601: write packs/planets/<planet>/ folders (manifest, objects, aliases, situations).
// Usage: node tools/generate-planet-packs.mjs
import fs from 'node:fs';
import path from 'node:path';
import { PLANET_PACKS } from './earth-data/planets.mjs';
import { primaryWord } from './earth-packs.mjs';

const PLANETS = 'packs/planets';

function validateAliases(packKey, objects, aliases) {
  const owner = new Map();
  for (const obj of objects) {
    const word = primaryWord(obj);
    if (owner.has(word)) throw new Error(`${packKey}: primary word "${word}" collides`);
    owner.set(word, obj.id);
  }
  const out = {};
  for (const [rawWord, objectId] of Object.entries(aliases ?? {})) {
    const key = String(rawWord).normalize('NFC').toLowerCase().trim();
    if (!key) continue;
    const prev = owner.get(key);
    if (prev && prev !== objectId) throw new Error(`${packKey}: alias "${rawWord}" -> ${objectId} collides with ${prev}`);
    owner.set(key, objectId);
    const target = objects.find((o) => o.id === objectId);
    if (!target) throw new Error(`${packKey}: alias "${rawWord}" points to unknown object ${objectId}`);
    if (key !== primaryWord(target)) out[rawWord] = objectId;
  }
  return out;
}

let total = 0;
for (const pack of PLANET_PACKS) {
  const dir = path.join(PLANETS, pack.planet);
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    schemaVersion: 1,
    id: `planet:${pack.planet}`,
    name: pack.name,
    planet: pack.planet,
    kind: 'planet',
    license: 'CC0-1.0',
    contributors: ['nsty-v1.0-pack-generator'],
    languages: ['en'],
    worldConfig: pack.worldConfig,
    provenance: { source: 'original-nsty-kit', method: 'hand-authored part recipes over the CC0 120-part kit; physics emerges from WorldConfig only' },
    generator: 'tools/generate-planet-packs.mjs',
  };
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2) + '\n');
  write('manifest.json', manifest);
  write('objects.json', pack.objects);
  write('aliases.json', { aliases: validateAliases(pack.planet, pack.objects, pack.aliases) });
  write('situations.json', { schemaVersion: 1, situations: [pack.situation] });
  total += pack.objects.length;
}
console.log(`generate-planet-packs: wrote ${PLANET_PACKS.length} planet packs, ${total} objects, ${PLANET_PACKS.length} situations`);
