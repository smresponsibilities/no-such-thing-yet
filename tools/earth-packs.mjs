#!/usr/bin/env node
// NSTY-403.1: zero-code Earth pack discovery.
// Layout: packs/earth/<continent>/ (continent pack) and packs/earth/<continent>/<iso2>/ (country pack).
// Each pack folder: manifest.json, objects.json, aliases.json, situations.json, optional sprites/.
import fs from 'node:fs';
import path from 'node:path';

export const CONTINENTS = ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania', 'antarctica'];
export const CONTINENT_NAMES = {
  africa: 'Africa',
  asia: 'Asia',
  europe: 'Europe',
  north_america: 'North America',
  south_america: 'South America',
  oceania: 'Oceania',
  antarctica: 'Antarctica',
};
export const EARTH_DIR = 'packs/earth';
const ISO2_RE = /^[a-z]{2}$/;

function readJsonSafe(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function readPackDir(root, kind, continent, iso2, dir) {
  const manifestFile = path.join(dir, 'manifest.json');
  const objectsFile = path.join(dir, 'objects.json');
  if (!fs.existsSync(manifestFile) || !fs.existsSync(objectsFile)) return null;
  const manifest = readJsonSafe(manifestFile, null);
  const objects = readJsonSafe(objectsFile, []);
  const aliasesDoc = readJsonSafe(path.join(dir, 'aliases.json'), { aliases: {} });
  const situationsDoc = readJsonSafe(path.join(dir, 'situations.json'), { schemaVersion: 1, situations: [] });
  const rel = path.relative(root, dir).split(path.sep).join('/');
  const packId = kind === 'country' ? `country:${iso2}` : `continent:${continent}`;
  return {
    kind,
    continent,
    continentName: CONTINENT_NAMES[continent] ?? continent,
    iso2: iso2 ?? null,
    packId,
    id: manifest?.id ?? packId,
    dir: rel,
    manifest,
    objects: Array.isArray(objects) ? objects : [],
    aliases: aliasesDoc && typeof aliasesDoc === 'object' ? aliasesDoc : { aliases: {} },
    situations: Array.isArray(situationsDoc?.situations) ? situationsDoc.situations : [],
    situationsDoc,
    files: {
      manifest: `${rel}/manifest.json`,
      objects: `${rel}/objects.json`,
      aliases: `${rel}/aliases.json`,
      situations: `${rel}/situations.json`,
    },
  };
}

/** Discover every continent and country pack under packs/earth, sorted deterministically. */
export function discoverEarthPacks(root = '.') {
  const earthRoot = path.join(root, EARTH_DIR);
  const packs = [];
  if (!fs.existsSync(earthRoot)) return packs;
  for (const continent of CONTINENTS) {
    const cdir = path.join(earthRoot, continent);
    if (!fs.existsSync(cdir) || !fs.statSync(cdir).isDirectory()) continue;
    const continentPack = readPackDir(root, 'continent', continent, null, cdir);
    if (continentPack) packs.push(continentPack);
    for (const entry of fs.readdirSync(cdir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory()) continue;
      const iso2 = entry.name.toLowerCase();
      if (!ISO2_RE.test(iso2)) continue;
      const countryPack = readPackDir(root, 'country', continent, iso2, path.join(cdir, entry.name));
      if (countryPack) packs.push(countryPack);
    }
  }
  return packs;
}

/** Primary word for an object: manifest name if present, else the id suffix with hyphens as spaces. */
export function primaryWord(obj) {
  if (obj && typeof obj.name === 'string' && obj.name.trim()) return obj.name.trim().toLowerCase();
  const suffix = String(obj?.id ?? '').split('.').slice(1).join('.');
  return suffix.replace(/[-_]+/g, ' ').trim().toLowerCase();
}

/** Build lazy lexicon entries + word -> objectId alias map for one pack. */
export function packEntries(pack) {
  const aliasMap = pack.aliases?.aliases && typeof pack.aliases.aliases === 'object' ? pack.aliases.aliases : {};
  const byObject = new Map();
  for (const [word, objectId] of Object.entries(aliasMap)) {
    const key = String(word).normalize('NFC').toLowerCase().trim();
    if (!key) continue;
    if (!byObject.has(objectId)) byObject.set(objectId, []);
    byObject.get(objectId).push(key);
  }
  const entries = [];
  const aliases = {};
  for (const obj of pack.objects) {
    const word = primaryWord(obj);
    if (!word) continue;
    const extra = [...new Set((byObject.get(obj.id) ?? []).filter((a) => a !== word))];
    entries.push({
      word,
      aliases: extra,
      packId: pack.packId,
      kind: 'noun',
      canonical: word,
      objectId: obj.id,
    });
    for (const form of [word, ...extra]) aliases[form] = obj.id;
  }
  return { entries, aliases };
}

export function packLanguageList(pack) {
  const langs = new Set();
  const manifestLangs = pack.manifest?.languages;
  if (Array.isArray(manifestLangs)) for (const l of manifestLangs) if (typeof l === 'string') langs.add(l);
  // Detect native scripts in aliases when languages metadata is absent.
  for (const word of Object.keys(pack.aliases?.aliases ?? {})) {
    if (/[\u0900-\u097F]/.test(word)) { langs.add('hi'); break; }
  }
  if (langs.size === 0) langs.add('en');
  return [...langs].sort();
}

/** Build dist/packs/earth-registry.json from discovered packs + the 195 ISO-2 country table. */
export function buildEarthRegistry(root, packs, atlasCountries = null) {
  const isoDoc = readJsonSafe(path.join(root, 'assets/earth/iso2-continents.json'), { countries: {} });
  const isoCountries = isoDoc.countries ?? {};
  const byCountry = new Map(packs.filter((p) => p.kind === 'country').map((p) => [p.iso2, p]));
  const byContinent = new Map(packs.filter((p) => p.kind === 'continent').map((p) => [p.continent, p]));

  const packInfo = (pack) => {
    const base = pack.kind === 'country'
      ? `earth/${pack.continent}/${pack.iso2}`
      : `earth/${pack.continent}`;
    return {
      packId: pack.packId,
      name: pack.manifest?.name ?? pack.continentName,
      objects: pack.objects.length,
      bundle: `${base}/pack.json`,
      atlas: `${base}/atlas.json`,
      atlasImage: `${base}/atlas.png`,
      worldConfig: pack.manifest?.worldConfig ?? {},
      contributors: pack.manifest?.contributors ?? [],
      license: pack.manifest?.license ?? 'CC0-1.0',
      languages: packLanguageList(pack),
    };
  };

  const continents = {};
  for (const continent of CONTINENTS) {
    const cp = byContinent.get(continent);
    const countriesIn = Object.values(isoCountries).filter((c) => c.continent === continent);
    const playableIn = countriesIn.filter((c) => byCountry.has(c.iso2));
    continents[continent] = {
      continent,
      name: CONTINENT_NAMES[continent],
      status: cp ? 'continent-seeded' : 'unmapped',
      packId: cp ? cp.packId : null,
      objects: cp ? cp.objects.length : 0,
      playableCountries: playableIn.length,
      seeds: Array.isArray(cp?.manifest?.seeds) ? cp.manifest.seeds.map((s) => String(s).toLowerCase()) : [],
      ...(cp ? packInfo(cp) : {}),
    };
  }

  const countries = {};
  for (const [iso2, meta] of Object.entries(isoCountries).sort((a, b) => a[0].localeCompare(b[0]))) {
    const cp = byCountry.get(iso2);
    const cont = continents[meta.continent];
    const seeded = !cp && cont?.status !== 'unmapped' && (cont?.seeds ?? []).includes(iso2);
    const status = cp ? 'playable' : seeded ? 'continent-seeded' : 'unmapped';
    countries[iso2] = {
      iso2,
      name: meta.name,
      continent: meta.continent,
      status,
      objects: cp ? cp.objects.length : status === 'continent-seeded' ? cont?.objects ?? 0 : 0,
      packId: cp ? cp.packId : null,
      continentPackId: cont?.packId ?? null,
      ...(cp ? packInfo(cp) : {}),
    };
  }

  const languages = new Set();
  for (const p of packs) for (const l of packLanguageList(p)) languages.add(l);
  if (languages.size === 0) languages.add('en');

  const playable = Object.values(countries).filter((c) => c.status === 'playable').length;
  const seededCount = Object.values(countries).filter((c) => c.status === 'continent-seeded').length;
  const usesContinentDefaults = packs.filter((p) => p.kind === 'continent') && Object.values(countries).some((c) => c.status === 'unmapped' && c.continentPackId);
  void usesContinentDefaults;

  const total = Object.keys(isoCountries).length;
  return {
    schemaVersion: 1,
    generatedBy: 'tools/pack-compiler.mjs',
    continentsTotal: CONTINENTS.length,
    countriesTotal: total,
    // Strict ISO-2 country packs only (e.g. 5 / 195). Continent-seeded countries are separate.
    countriesMapped: playable,
    continentSeeded: seededCount,
    unmappedCountries: total - playable - seededCount,
    playableCountries: playable,
    totalObjects: packs.reduce((n, p) => n + p.objects.length, 0),
    languages: [...languages].sort(),
    atlas: 'earth-atlas.json',
    regions: { continents, countries },
    countriesAtlas: atlasCountries,
  };
}

/** Collect all starter situations with their pack worldConfig (for dist/packs/situations.json). */
export function collectSituations(packs) {
  const out = [];
  for (const pack of packs) {
    for (const sit of pack.situations) {
      out.push({
        ...sit,
        packId: pack.packId,
        packKind: pack.kind,
        continent: pack.continent,
        iso2: pack.iso2,
        packBundle: pack.kind === 'country' ? `earth/${pack.continent}/${pack.iso2}/pack.json` : `earth/${pack.continent}/pack.json`,
        worldConfig: pack.manifest?.worldConfig ?? {},
      });
    }
  }
  return out;
}

export { readJsonSafe };
