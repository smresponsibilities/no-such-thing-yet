// NSTY-504: build-time Earth Coverage board + contributor attribution tests.
import assert from 'node:assert';
import fs from 'node:fs';
import {
  buildEarthCoverage,
  discoverEarthPacks,
} from '../tools/earth-packs.mjs';

// 1. Real build output: exact counts, zero runtime GitHub API, per-country credits.
{
  const coverage = JSON.parse(fs.readFileSync('dist/packs/earth-coverage.json', 'utf8'));
  assert.equal(coverage.schemaVersion, 1);
  assert.equal(coverage.countriesTotal, 195);
  assert.equal(coverage.countriesMapped, 5, 'strict ISO-2 country packs');
  assert.equal(coverage.continentSeeded, 190);
  assert.equal(coverage.unmappedCountries, 0);
  assert.equal(coverage.countriesMapped + coverage.continentSeeded + coverage.unmappedCountries, 195);
  assert.equal(coverage.totalObjects, 202, '50 core + 152 earth objects');
  assert.equal(coverage.coreObjects, 50);
  assert.equal(coverage.earthObjects, 152);
  assert.deepEqual(coverage.activeLanguages, ['ar', 'en', 'hi', 'ja', 'pt']);
  assert.equal(Object.keys(coverage.continents).length, 7);
  // Australia is in oceania and continent-seeded (never counted as a mapped country pack).
  assert.equal(coverage.countries.au.continent, 'oceania');
  assert.equal(coverage.countries.au.status, 'continent-seeded');
  assert.deepEqual(coverage.countries.au.contributors, ['nsty-v0.4-pack-generator']);
  assert.equal(coverage.countries.au.forgeUrl, '/forge/?country=au');
  assert.equal(coverage.countries.au.continentPackId, 'continent:oceania');
  assert.equal(coverage.continents.oceania.countriesMapped, 0);
  assert.equal(coverage.continents.oceania.unmappedCountries, 0);
  // India is playable with its own pack credits (deduplicated handles).
  assert.equal(coverage.countries.in.status, 'playable');
  assert.equal(coverage.countries.in.objects, 42);
  assert.deepEqual(coverage.countries.in.contributors, ['nsty-v0.4-pack-generator']);
  assert.equal(coverage.countries.in.forgeUrl, '/forge/?country=in');
  // Every mapped country carries at least one deduplicated contributor handle.
  for (const c of Object.values<any>(coverage.countries)) {
    assert.equal(new Set(c.contributors).size, c.contributors.length, `deduped handles for ${c.iso2}`);
    assert.equal(c.forgeUrl, `/forge/?country=${c.iso2}`);
    assert.ok(c.contributors.length >= 1, `${c.iso2} has contributors`);
  }
  // Contributor leaderboard is deduped and covers all 7 continents + 5 country packs.
  const board = coverage.contributorLeaderboard;
  assert.equal(new Set(board.map((b: any) => b.handle)).size, board.length, 'leaderboard handles deduped');
  assert.ok(board.length >= 1);
  const top = board[0];
  assert.equal(top.handle, 'nsty-v0.4-pack-generator');
  assert.equal(top.countries, 5);
  assert.equal(top.seededCountries, 190);
  assert.equal(top.objects, 152);
  assert.deepEqual(top.continents, ['africa', 'antarctica', 'asia', 'europe', 'north_america', 'oceania', 'south_america']);
  assert.deepEqual(top.languages, ['ar', 'en', 'hi', 'ja', 'pt']);
}

// 2. Mock country manifests: exact counts + case-insensitive handle dedupe.
{
  const mkPack = (kind: string, continent: string, iso2: string | null, objects: number, contributors: string[], languages: string[], seeds: string[] = []) => ({
    kind,
    continent,
    iso2,
    packId: kind === 'country' ? `country:${iso2}` : `continent:${continent}`,
    manifest: { contributors, languages, seeds },
    objects: Array.from({ length: objects }, (_, i) => ({ id: `${kind}.${continent}.${iso2 ?? 'c'}.${i}` })),
    aliases: { aliases: {} },
    situations: [],
  });
  const packs = [
    mkPack('continent', 'asia', null, 2, ['Alice', 'alice', 'Bob'], ['en', 'hi'], ['pk', 'bd']),
    mkPack('country', 'asia', 'in', 3, ['alice', 'Carol'], ['hi', 'en']),
    mkPack('country', 'asia', 'jp', 1, ['Bob'], ['ja']),
    mkPack('continent', 'europe', null, 1, ['Dana'], ['en', 'de'], []),
  ];
  const cov = buildEarthCoverage('.', packs as any);
  assert.equal(cov.countriesMapped, 2, 'only in + jp are country packs');
  // Every non-country-pack polygon in asia (47) and europe (45) inherits its continent pack.
  assert.equal(cov.continentSeeded, 45 + 45, 'all non-country-pack polygons in pack-backed continents are seeded');
  assert.equal(cov.unmappedCountries, 195 - 2 - 90);
  assert.equal(cov.countriesTotal, 195);
  assert.equal(cov.coreObjects, 50);
  assert.equal(cov.earthObjects, 7);
  assert.equal(cov.totalObjects, 57);
  assert.deepEqual(cov.activeLanguages, ['de', 'en', 'hi', 'ja']);
  // Per-country credits: playable -> country pack handles; seeded -> continent pack handles; unmapped -> none.
  assert.deepEqual(cov.countries.in.contributors, ['alice', 'carol']);
  assert.equal(cov.countries.in.objects, 3);
  assert.deepEqual(cov.countries.pk.contributors, ['alice', 'bob']);
  assert.equal(cov.countries.pk.objects, 2);
  assert.equal(cov.countries.pk.status, 'continent-seeded');
  assert.equal(cov.countries.fr.status, 'continent-seeded', 'France inherits europe without declaring a seed');
  assert.deepEqual(cov.countries.au.contributors, []);
  assert.equal(cov.countries.au.continent, 'oceania');
  assert.equal(cov.countries.au.status, 'unmapped');
  // Continent breakdown: asia contributors deduped case-insensitively across continent + country packs.
  assert.deepEqual(cov.continents.asia.contributors, ['alice', 'bob', 'carol']);
  assert.equal(cov.continents.asia.countriesMapped, 2);
  assert.equal(cov.continents.asia.continentSeeded, 45);
  assert.equal(cov.continents.asia.unmappedCountries, 0);
  assert.equal(cov.continents.asia.objects, 6, '2 continent + 3 in + 1 jp');
  assert.deepEqual(cov.continents.europe.contributors, ['dana']);
  assert.equal(cov.continents.europe.objects, 1);
  // Leaderboard: deduped handles sorted by objects desc then handle asc.
  const board = cov.contributorLeaderboard;
  assert.deepEqual(board.map((b: any) => b.handle), ['alice', 'bob', 'carol', 'dana']);
  const alice = board.find((b: any) => b.handle === 'alice');
  assert.equal(alice.countries, 1);
  assert.equal(alice.seededCountries, 45);
  assert.equal(alice.objects, 5, 'asia 2 + in 3');
  assert.deepEqual(alice.languages, ['en', 'hi']);
  const bob = board.find((b: any) => b.handle === 'bob');
  assert.equal(bob.countries, 1, 'jp');
  assert.equal(bob.objects, 3, 'asia 2 + jp 1');
  assert.deepEqual(bob.continents, ['asia']);
  const dana = board.find((b: any) => b.handle === 'dana');
  assert.deepEqual(dana.continents, ['europe']);
  assert.deepEqual(dana.languages, ['de', 'en']);
}

// 3. Zero runtime GitHub API calls: coverage is build-time JSON; the Earth UI only fetches local files.
{
  const uiFiles = ['earth/earth-atlas.js', 'earth/index.html', 'earth/coverage.js'].filter((f) => fs.existsSync(f));
  const dataFiles = ['dist/packs/earth-coverage.json', 'dist/packs/earth-registry.json'];
  const apiPattern = /api\.github\.com|githubusercontent\.com|github\.com\/repos|fetch\(\s*['"`]https?:\/\//;
  for (const f of [...uiFiles, ...dataFiles]) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!apiPattern.test(text), `${f} makes no runtime GitHub/external API calls`);
  }
  const atlasJs = fs.readFileSync('earth/earth-atlas.js', 'utf8');
  const fetchUrls = [...atlasJs.matchAll(/fetch\(([^)]+)\)/g)].map((m) => m[1]);
  assert.ok(fetchUrls.length >= 3, 'atlas fetches registry, atlas and coverage JSON');
  for (const arg of fetchUrls) {
    assert.ok(/^[A-Z_]+$/.test(arg.trim()) || arg.includes('URL'), `atlas fetches only local URL constants (${arg.trim()})`);
  }
  assert.ok(atlasJs.includes('COVERAGE_URL'), 'coverage is loaded from the build-time JSON file');
  // Discovered packs still match the coverage source data.
  const packs = discoverEarthPacks('.');
  assert.equal(packs.length, 12, '7 continent + 5 country packs');
  assert.equal(packs.reduce((n: number, p: any) => n + p.objects.length, 0), 152);
}

console.log('ok v05-coverage: 5/195 country packs + 190 continent-seeded, 202 objects, deduped contributors, zero runtime GitHub API');
