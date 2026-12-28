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
export const PLANETS_DIR = 'packs/planets';
export const PLANETS = ['moon', 'mars', 'waterworld', 'gas_giant'];
export const PLANET_NAMES = {
  moon: 'Moon',
  mars: 'Mars',
  waterworld: 'Waterworld',
  gas_giant: 'Gas Giant',
};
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

/** NSTY-601: discover every planet pack under packs/planets/<planet>, sorted deterministically. */
export function discoverPlanetPacks(root = '.') {
  const planetsRoot = path.join(root, PLANETS_DIR);
  const packs = [];
  if (!fs.existsSync(planetsRoot)) return packs;
  for (const planet of PLANETS) {
    const dir = path.join(planetsRoot, planet);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    const manifestFile = path.join(dir, 'manifest.json');
    const objectsFile = path.join(dir, 'objects.json');
    if (!fs.existsSync(manifestFile) || !fs.existsSync(objectsFile)) continue;
    const manifest = readJsonSafe(manifestFile, null);
    const objects = readJsonSafe(objectsFile, []);
    const aliasesDoc = readJsonSafe(path.join(dir, 'aliases.json'), { aliases: {} });
    const situationsDoc = readJsonSafe(path.join(dir, 'situations.json'), { schemaVersion: 1, situations: [] });
    const rel = path.relative(root, dir).split(path.sep).join('/');
    const packId = `planet:${planet}`;
    packs.push({
      kind: 'planet',
      planet,
      planetName: PLANET_NAMES[planet] ?? planet,
      continent: null,
      iso2: null,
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
    });
  }
  return packs;
}

/** Planet situation entries for dist/packs/situations.json (lazy packBundle). */
export function collectPlanetSituations(packs) {
  const out = [];
  for (const pack of packs) {
    for (const sit of pack.situations) {
      out.push({
        ...sit,
        packId: pack.packId,
        packKind: 'planet',
        planet: pack.planet,
        continent: null,
        iso2: null,
        packBundle: `planets/${pack.planet}/pack.json`,
        worldConfig: pack.manifest?.worldConfig ?? {},
      });
    }
  }
  return out;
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
    // Every non-country-pack polygon inherits its parent continent pack when that continent exists.
    const seeded = !cp && cont?.status !== 'unmapped';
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

/**
 * NSTY-504: build-time Earth Coverage data (contributor leaderboard + per-country credits).
 * Reads only local pack manifests — zero runtime GitHub API calls.
 */
export function buildEarthCoverage(root, packs) {
  const isoDoc = readJsonSafe(path.join(root, 'assets/earth/iso2-continents.json'), { countries: {} });
  const isoCountries = isoDoc.countries ?? {};
  const coreDoc = readJsonSafe(path.join(root, 'packs/core/objects.json'), []);
  const coreObjects = Array.isArray(coreDoc) ? coreDoc.length : Array.isArray(coreDoc?.objects) ? coreDoc.objects.length : 0;
  const normHandle = (h) => String(h).trim().toLowerCase();
  const handles = (list) => [...new Set((Array.isArray(list) ? list : []).map(normHandle).filter(Boolean))].sort();
  const packLangs = (pack) => { try { return packLanguageList(pack); } catch { return ['en']; } };
  const byCountry = new Map(packs.filter((p) => p.kind === 'country').map((p) => [p.iso2, p]));
  const byContinent = new Map(packs.filter((p) => p.kind === 'continent').map((p) => [p.continent, p]));

  const countries = {};
  const continents = {};
  for (const continent of CONTINENTS) {
    const cp = byContinent.get(continent);
    const cpHandles = handles(cp?.manifest?.contributors);
    const cpLangs = cp ? packLangs(cp) : [];
    const seeds = new Set(Array.isArray(cp?.manifest?.seeds) ? cp.manifest.seeds.map((s) => String(s).toLowerCase()) : []);
    let playable = 0, seeded = 0, unmapped = 0;
    const contHandles = new Set(cpHandles);
    const contLangs = new Set(cpLangs);
    const continentCountries = {};
    const entries = Object.entries(isoCountries)
      .filter(([, meta]) => meta.continent === continent)
      .sort((a, b) => a[0].localeCompare(b[0]));
    for (const [iso2, meta] of entries) {
      const pp = byCountry.get(iso2);
      // Full parent-continent inheritance: all 190 non-country-pack polygons get continent biome playability.
      const isSeeded = !pp && !!cp;
      const status = pp ? 'playable' : isSeeded ? 'continent-seeded' : 'unmapped';
      if (pp) playable++; else if (isSeeded) seeded++; else unmapped++;
      const cHandles = pp ? handles(pp.manifest?.contributors) : isSeeded ? cpHandles : [];
      const cLangs = pp ? packLangs(pp) : isSeeded ? cpLangs : [];
      for (const h of cHandles) contHandles.add(h);
      for (const l of cLangs) contLangs.add(l);
      const entry = {
        iso2,
        name: meta.name,
        continent,
        status,
        objects: pp ? pp.objects.length : isSeeded ? cp?.objects.length ?? 0 : 0,
        contributors: cHandles,
        languages: cLangs,
        packId: pp ? pp.packId : null,
        continentPackId: cp ? cp.packId : null,
        forgeUrl: `/forge/?country=${iso2}`,
      };
      countries[iso2] = entry;
      continentCountries[iso2] = entry;
    }
    const continentObjects = (cp?.objects.length ?? 0)
      + packs.filter((p) => p.kind === 'country' && p.continent === continent).reduce((n, p) => n + p.objects.length, 0);
    continents[continent] = {
      continent,
      name: CONTINENT_NAMES[continent] ?? continent,
      status: cp ? 'continent-seeded' : 'unmapped',
      packId: cp ? cp.packId : null,
      objects: continentObjects,
      countriesMapped: playable,
      continentSeeded: seeded,
      unmappedCountries: unmapped,
      contributors: [...contHandles].sort(),
      languages: [...contLangs].sort(),
      countries: continentCountries,
    };
  }

  // Contributor leaderboard: deduplicated handles across every continent + country pack.
  const agg = new Map();
  for (const pack of packs) {
    for (const h of handles(pack.manifest?.contributors)) {
      if (!agg.has(h)) agg.set(h, { handle: h, countries: 0, seededCountries: 0, objects: 0, languages: new Set(), continents: new Set() });
      const e = agg.get(h);
      e.objects += pack.objects.length;
      e.continents.add(pack.continent);
      for (const l of packLangs(pack)) e.languages.add(l);
      if (pack.kind === 'country') e.countries += 1;
      if (pack.kind === 'continent') {
        e.seededCountries += Object.values(countries).filter((c) => c.continent === pack.continent && c.status === 'continent-seeded').length;
      }
    }
  }
  const contributorLeaderboard = [...agg.values()]
    .map((e) => ({ ...e, languages: [...e.languages].sort(), continents: [...e.continents].sort() }))
    .sort((a, b) => b.objects - a.objects || a.handle.localeCompare(b.handle));

  const allCountries = Object.values(countries);
  const countryPackCount = packs.filter((p) => p.kind === 'country').length;
  const languages = [...new Set(packs.flatMap((p) => packLangs(p)))].sort();
  if (languages.length === 0) languages.push('en');
  const earthObjects = packs.reduce((n, p) => n + p.objects.length, 0);
  return {
    schemaVersion: 1,
    generatedBy: 'tools/pack-compiler.mjs',
    source: 'build-time pack manifests (zero runtime GitHub API calls)',
    countriesTotal: Object.keys(isoCountries).length,
    // Strict ISO-2 country pack count (e.g. 5 / 195); continent-seeded coverage is tracked separately.
    countriesMapped: countryPackCount,
    continentSeeded: allCountries.filter((c) => c.status === 'continent-seeded').length,
    unmappedCountries: allCountries.filter((c) => c.status === 'unmapped').length,
    playableCountries: countryPackCount,
    continentsWithPacks: packs.filter((p) => p.kind === 'continent').length,
    coreObjects,
    earthObjects,
    totalObjects: coreObjects + earthObjects,
    activeLanguages: languages,
    languages,
    continents,
    countries,
    contributorLeaderboard,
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
