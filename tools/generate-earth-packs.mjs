#!/usr/bin/env node
// NSTY-402/403: write the Earth pack folders (continents, flagship India, 4 starter countries).
// Usage: node tools/generate-earth-packs.mjs [--only continents|countries|all] [--situations]
import fs from 'node:fs';
import path from 'node:path';
import { CONTINENT_PACKS } from './earth-data/continents.mjs';
import { INDIA_PACK } from './earth-data/countries-india.mjs';
import { STARTER_PACKS } from './earth-data/countries-starters.mjs';
import { SITUATIONS } from './earth-data/situations.mjs';
import { CONTINENT_NAMES, primaryWord } from './earth-packs.mjs';

const args = process.argv.slice(2);
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? args[onlyIdx + 1] : 'all';
const withSituations = args.includes('--situations');
if (!['continents', 'countries', 'all'].includes(only)) {
  console.error(`unknown --only value: ${only}`);
  process.exit(1);
}
const EARTH = 'packs/earth';

function validateAliases(packKey, objects, aliases) {
  const owner = new Map();
  for (const obj of objects) {
    const word = primaryWord(obj);
    if (owner.has(word)) throw new Error(`${packKey}: primary word "${word}" collides (${owner.get(word)} vs ${obj.id})`);
    owner.set(word, obj.id);
  }
  const out = {};
  for (const [rawWord, objectId] of Object.entries(aliases ?? {})) {
    const key = String(rawWord).normalize('NFC').toLowerCase().trim();
    if (!key) continue;
    const prev = owner.get(key);
    if (prev && prev !== objectId) throw new Error(`${packKey}: alias "${rawWord}" -> ${objectId} collides with ${prev}`);
    owner.set(key, objectId);
    if (key !== primaryWord(objects.find((o) => o.id === objectId))) out[rawWord] = objectId;
  }
  return out;
}

function writePack(dir, pack, situationKey) {
  const aliases = validateAliases(pack.id, pack.objects, pack.aliases);
  const manifest = {
    schemaVersion: 1,
    id: pack.id,
    name: pack.name,
    continent: pack.continent,
    ...(pack.iso2 ? { iso2: pack.iso2 } : {}),
    license: 'CC0-1.0',
    contributors: ['nsty-v0.4-pack-generator'],
    languages: pack.languages ?? ['en'],
    ...(pack.seeds ? { seeds: pack.seeds } : {}),
    worldConfig: pack.worldConfig,
    ...(pack.provenance ? { provenance: pack.provenance } : {}),
    generator: 'tools/generate-earth-packs.mjs',
  };
  const situations = withSituations ? SITUATIONS[situationKey] ?? [] : [];
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(dir, name), JSON.stringify(data, null, 2) + '\n');
  write('manifest.json', manifest);
  write('objects.json', pack.objects);
  write('aliases.json', { aliases });
  write('situations.json', { schemaVersion: 1, situations });
}

let continentObjectCount = 0;
let countryObjectCount = 0;

if (only === 'continents' || only === 'all') {
  for (const cp of CONTINENT_PACKS) {
    writePack(path.join(EARTH, cp.continent), {
      id: `continent:${cp.continent}`,
      name: `${CONTINENT_NAMES[cp.continent]} Continent Pack`,
      continent: cp.continent,
      seeds: cp.seeds,
      languages: cp.languages,
      worldConfig: cp.worldConfig,
      provenance: { source: 'original-nsty-kit', method: 'hand-authored part recipes over the CC0 120-part kit' },
      objects: cp.objects,
      aliases: cp.aliases,
    }, cp.continent);
    continentObjectCount += cp.objects.length;
  }
}

if (only === 'countries' || only === 'all') {
  const packs = [INDIA_PACK, ...STARTER_PACKS];
  for (const p of packs) {
    writePack(path.join(EARTH, p.continent, p.iso2), {
      id: `country:${p.iso2}`,
      name: p.name,
      continent: p.continent,
      iso2: p.iso2,
      languages: p.languages,
      worldConfig: p.worldConfig,
      provenance: p.provenance,
      objects: p.objects,
      aliases: p.aliases,
    }, p.iso2);
    countryObjectCount += p.objects.length;
  }
}

console.log(`generate-earth-packs: wrote ${continentObjectCount} continent objects, ${countryObjectCount} country objects, situations=${withSituations ? 'on' : 'off'}`);
