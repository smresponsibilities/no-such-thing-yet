// NSTY-401/403.1: Earth Atlas budget + zero-code country pack auto-discovery tests.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

// --- 1. Vector Earth Atlas asset: < 40 KB gzipped, 7 continents + 195 ISO-2 country polygons ---
const atlasFile = 'dist/packs/earth-atlas.json';
assert.ok(fs.existsSync(atlasFile), 'dist/packs/earth-atlas.json built');
const atlasRaw = fs.readFileSync(atlasFile);
const atlasGz = zlib.gzipSync(atlasRaw, { level: 9 }).length;
assert.ok(atlasGz < 40 * 1024, `Earth atlas must be < 40 KB gzipped, got ${atlasGz} bytes`);
const atlas = JSON.parse(atlasRaw.toString('utf8'));
assert.equal(atlas.countries.length, 195, '195 ISO-2 country polygons');
for (const [iso2, continent, rings] of atlas.countries) {
  assert.ok(/^[a-z]{2}$/.test(iso2), `valid ISO-2 code ${iso2}`);
  assert.equal(typeof continent, 'string');
  assert.ok(Array.isArray(rings) && rings.length >= 1, `${iso2}: at least one polygon ring`);
  for (const ring of rings) {
    assert.ok(Array.isArray(ring) && ring.length >= 6 && ring.length % 2 === 0, `${iso2}: polygon ring has >= 3 points`);
    assert.ok(ring.every((n: number) => Number.isInteger(n) && n >= 0 && n <= atlas.width), `${iso2}: quantized coords in range`);
  }
}
const isoDoc = JSON.parse(fs.readFileSync('assets/earth/iso2-continents.json', 'utf8'));
assert.equal(Object.keys(isoDoc.countries).length, 195, 'ISO-2 table covers 195 countries');
const continentsPresent = new Set(Object.values(isoDoc.countries).map((c: any) => c.continent));
for (const c of ['africa', 'asia', 'europe', 'north_america', 'south_america', 'oceania']) {
  assert.ok(continentsPresent.has(c), `continent ${c} has countries`);
}
// Antarctica is the 7th continent: a continent-level landmass polygon (not one of the 195 countries).
assert.ok(Array.isArray(atlas.continents?.antarctica) && atlas.continents.antarctica.length >= 1, 'Antarctica landmass polygon present');
assert.equal(continentsPresent.has('antarctica'), false, 'Antarctica stays a continent-level region, not a country');

// --- 2. Registry from the current tree ---
const registry = JSON.parse(fs.readFileSync('dist/packs/earth-registry.json', 'utf8'));
assert.equal(registry.countriesTotal, 195, 'registry lists 195 ISO-2 countries');
assert.equal(registry.countriesMapped, 5, 'countriesMapped counts only strict ISO-2 country packs');
assert.equal(registry.playableCountries, 5, 'playableCountries matches countriesMapped');
assert.equal(registry.continentSeeded, 190, 'all 190 non-country-pack countries inherit their parent continent pack');
assert.equal(registry.unmappedCountries, 0, 'no ISO-2 polygon is left without a continent biome');
assert.equal(registry.countriesMapped + registry.continentSeeded + registry.unmappedCountries, 195, 'mapped + seeded + unmapped = 195');
assert.equal(Object.keys(registry.regions.continents).length, 7, 'registry lists 7 continents');
const coveredContinents = new Set<string>();
for (const [iso2, meta] of Object.entries<any>(isoDoc.countries)) {
  const entry = registry.regions.countries[iso2];
  assert.ok(entry, `registry has ${iso2}`);
  assert.equal(entry.continent, meta.continent, `${iso2}: mapped to its parent continent ${meta.continent}`);
  assert.ok(['playable', 'continent-seeded'].includes(entry.status), `${iso2}: has continent biome playability (${entry.status})`);
  assert.ok(registry.regions.continents[meta.continent].packId, `${meta.continent}: continent pack is live`);
  assert.equal(entry.continentPackId, registry.regions.continents[meta.continent].packId);
  coveredContinents.add(meta.continent);
}
assert.equal(coveredContinents.size, 6, 'all six country-bearing continents covered by the 195 polygons');
assert.equal(registry.regions.continents.antarctica.status, 'continent-seeded', 'Antarctica is the 7th covered continent');
assert.equal(registry.regions.countries.au.continent, 'oceania', 'Australia maps to oceania');
assert.equal(registry.regions.countries.au.status, 'continent-seeded', 'Australia inherits the oceania biome');

// --- 3. Temp-workspace test: drop a synthetic packs/earth/europe/is/ folder, run build:packs, zero engine changes ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-earth-'));
try {
  for (const dir of ['packs', 'parts', 'assets', 'tools']) {
    fs.cpSync(dir, path.join(tmp, dir), { recursive: true });
  }
  fs.mkdirSync(path.join(tmp, 'dist'), { recursive: true });
  fs.copyFileSync('dist/lexicon.js', path.join(tmp, 'dist', 'lexicon.js'));
  fs.copyFileSync('package.json', path.join(tmp, 'package.json'));
  fs.mkdirSync(path.join(tmp, 'dist', 'packs'), { recursive: true });
  // Seed the pre-existing registry so we can prove Iceland flips from unmapped to playable.
  fs.copyFileSync('dist/packs/earth-registry.json', path.join(tmp, 'dist', 'packs', 'earth-registry.json'));
  const before = JSON.parse(fs.readFileSync(path.join(tmp, 'dist', 'packs', 'earth-registry.json'), 'utf8'));
  if (before.regions.countries.is.status === 'playable') {
    throw new Error('fixture assumption failed: Iceland is already playable in the source tree');
  }
  assert.equal(before.regions.countries.is.status, 'continent-seeded', 'Iceland starts continent-seeded by europe');
  const isDir = path.join(tmp, 'packs', 'earth', 'europe', 'is');
  fs.mkdirSync(isDir, { recursive: true });
  const wc = { gravity: 900, temperatureC: 4, wind: 0, airDensity: 1, oxygen: 1,
    terrainProfile: { seed: 9, roughness: 0.4, waterLevel: 0, surfaceMaterial: 'ice' },
    weather: { rainRate: 0, windGust: 0.4, ambientLightning: 0, thermalUpdraft: 0 } };
  fs.writeFileSync(path.join(isDir, 'manifest.json'), JSON.stringify({
    id: 'country:is', name: 'Iceland', continent: 'europe', iso2: 'is',
    license: 'CC0-1.0', contributors: ['synthetic-test'], languages: ['en', 'is'], worldConfig: wc,
  }, null, 2));
  fs.writeFileSync(path.join(isDir, 'objects.json'), JSON.stringify([
    { schemaVersion: 1, id: 'is.geyser', name: 'Geyser', license: 'CC0-1.0', rig: 'rigid', traits: ['heat'],
      material: 'stone',
      parts: [
        { part: 'core.structure-well', pos: [0, 0], rot: 0, scale: 1, z: 0, color: 'stone_gray', socket: 'socket_base' },
        { part: 'core.flame-big', pos: [0, -10], rot: 0, scale: 0.6, z: 1, color: 'water_primary', socket: 'socket_flame' },
      ] },
  ], null, 2));
  fs.writeFileSync(path.join(isDir, 'aliases.json'), JSON.stringify({
    aliases: { geyser: 'is.geyser', hver: 'is.geyser', 'hot spring': 'is.geyser' },
  }, null, 2));
  fs.writeFileSync(path.join(isDir, 'situations.json'), JSON.stringify({ schemaVersion: 1, situations: [] }, null, 2));

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const build = spawnSync(npm, ['run', 'build:packs'], { cwd: tmp, shell: process.platform === 'win32', encoding: 'utf8' });
  assert.equal(build.status, 0, `build:packs failed in temp workspace: ${build.stdout}\n${build.stderr}`);

  const after = JSON.parse(fs.readFileSync(path.join(tmp, 'dist', 'packs', 'earth-registry.json'), 'utf8'));
  assert.equal(after.regions.countries.is.status, 'playable', 'Iceland flips to Playable automatically');
  assert.equal(after.regions.countries.is.packId, 'country:is');
  assert.equal(after.countriesMapped, 6, 'countriesMapped becomes 6 with the synthetic Iceland country pack');
  assert.equal(after.continentSeeded, 189, 'Iceland moves from continent-seeded to playable');
  assert.equal(after.unmappedCountries, 0, 'still zero unmapped polygons');
  assert.equal(after.countriesMapped + after.continentSeeded + after.unmappedCountries, 195, 'coverage totals stay 195');
  // Atlas compiled into dist/packs/earth/europe/is/.
  const atlasJson = path.join(tmp, 'dist', 'packs', 'earth', 'europe', 'is', 'atlas.json');
  const atlasPng = path.join(tmp, 'dist', 'packs', 'earth', 'europe', 'is', 'atlas.png');
  const bundleFile = path.join(tmp, 'dist', 'packs', 'earth', 'europe', 'is', 'pack.json');
  assert.ok(fs.existsSync(atlasJson) && fs.existsSync(atlasPng) && fs.existsSync(bundleFile), 'Iceland atlas + bundle compiled');
  const png = fs.readFileSync(atlasPng);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'compiled pack atlas is a valid PNG');
  const aJson = JSON.parse(fs.readFileSync(atlasJson, 'utf8'));
  assert.ok(aJson.parts['core.structure-well'] && aJson.parts['core.flame-big'], 'pack atlas includes both kit parts');
  // Aliases route through the regenerated lexicon routing index with zero engine code changes.
  const bundle = JSON.parse(fs.readFileSync(bundleFile, 'utf8'));
  assert.equal(bundle.aliases.hver, 'is.geyser');
  assert.equal(bundle.worldConfig.terrainProfile.surfaceMaterial, 'ice');
  const routing = JSON.parse(fs.readFileSync(path.join(tmp, 'dist', 'packs', 'lexicon.routing.json'), 'utf8'));
  for (const word of ['geyser', 'hver', 'hot spring']) {
    const idx = routing.words[word];
    assert.notEqual(idx, undefined, `routing index has ${word}`);
    assert.equal(routing.packs[idx], 'country:is', `${word} routes to country:is`);
  }
  // Lint validates the newly dropped pack with no extra configuration.
  const lint = spawnSync(process.execPath, ['tools/lint-packs.mjs'], { cwd: tmp, encoding: 'utf8' });
  assert.equal(lint.status, 0, `lint-packs must accept the dropped Iceland pack: ${lint.stdout}\n${lint.stderr}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(
  `ok earth: atlas ${atlasGz} bytes gz (< 40960) with 195 ISO-2 polygons + 7 continents; Iceland temp-workspace discovery, atlas, aliases and lint passed`,
);
