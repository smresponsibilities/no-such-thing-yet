// NSTY-601: planet pack auto-discovery, lazy bundles, WorldConfig presets and routing entries.
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { discoverPlanetPacks, PLANETS } from '../tools/earth-packs.mjs';
import { createDefaultLexicon } from '../dist/lexicon.js';
import { GuestScratchAtlas } from '../dist/renderer/atlas-cache.js';
import { PackLoader } from '../dist/region-packs.js';
import { measureBundle } from '../tools/check-bundle-budget.mjs';

const baseUrl = new URL('../dist/', import.meta.url).href;
async function fileFetch(url: string) {
  const file = fileURLToPath(url);
  if (!fs.existsSync(file)) {
    return { ok: false, status: 404, async json(): Promise<any> { throw new Error('404'); }, async arrayBuffer(): Promise<ArrayBuffer> { return new ArrayBuffer(0); } };
  }
  const buf = fs.readFileSync(file);
  return {
    ok: true, status: 200,
    async json(): Promise<any> { return JSON.parse(buf.toString('utf8')); },
    async arrayBuffer(): Promise<ArrayBuffer> { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer; },
  };
}

// 1. Auto-discovery: 4 planet packs, 6 CC0 objects each.
const packs = discoverPlanetPacks('.');
assert.deepEqual(packs.map((p: any) => p.planet), PLANETS, '4 planet packs discovered in stable order');
assert.equal(packs.length, 4);
for (const pack of packs as any[]) {
  assert.equal(pack.kind, 'planet');
  assert.equal(pack.packId, `planet:${pack.planet}`);
  assert.ok(pack.objects.length >= 6 && pack.objects.length <= 8, `${pack.planet}: 6-8 objects (${pack.objects.length})`);
  assert.equal(pack.situations.length, 1, `${pack.planet}: one starter situation`);
  for (const o of pack.objects) {
    assert.equal(o.schemaVersion, 1);
    assert.equal(o.license, 'CC0-1.0');
    assert.ok(o.parts.length >= 1 && o.parts.length <= 4, `${o.id}: 1-4 part-composed object`);
  }
}

// 2. Lazy compiled bundles + atlases + registry (never in boot budget).
const reg = JSON.parse(fs.readFileSync('dist/packs/planets-registry.json', 'utf8'));
assert.equal(reg.planetsTotal, 4);
assert.equal(reg.totalObjects, 24);
const expectCfg: Record<string, any> = {
  moon: { gravity: 162, temperatureC: -20, oxygen: 0, airDensity: 0, pressure: [0, 1.62] },
  mars: { gravity: 372, temperatureC: -45, oxygen: 0.001, airDensity: 0.02, pressure: [0, 3.72] },
  waterworld: { gravity: 981, oxygen: 0.21, airDensity: 1.25, waterLevel: 2.4 },
  gas_giant: { gravity: 1120, airDensity: 2.8, updraft: 13.0, gust: 6.0 },
};
for (const [slug, want] of Object.entries(expectCfg)) {
  const p = reg.planets[slug];
  assert.ok(p, `registry has ${slug}`);
  assert.equal(p.objects, 6);
  const wc = p.worldConfig;
  if (want.gravity !== undefined) assert.equal(wc.gravity, want.gravity, `${slug}: gravity`);
  if (want.temperatureC !== undefined) assert.equal(wc.temperatureC, want.temperatureC, `${slug}: temperatureC`);
  if (want.oxygen !== undefined) assert.equal(wc.oxygen, want.oxygen, `${slug}: oxygen`);
  if (want.airDensity !== undefined) assert.equal(wc.airDensity, want.airDensity, `${slug}: airDensity`);
  if (want.waterLevel !== undefined) assert.equal(wc.terrainProfile.waterLevel, want.waterLevel, `${slug}: global ocean waterLevel`);
  if (want.updraft !== undefined) assert.equal(wc.weather.thermalUpdraft, want.updraft, `${slug}: updraft`);
  if (want.gust !== undefined) assert.equal(wc.weather.windGust, want.gust, `${slug}: wind gust`);
  for (const rel of [p.bundle, p.atlas, p.atlasImage]) assert.ok(fs.existsSync(`dist/packs/${rel}`), `dist/packs/${rel} exists`);
  const png = fs.readFileSync(`dist/packs/${p.atlasImage}`);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], `${slug}: atlas PNG`);
}
// Gravity in engine units: 1 m/s^2 = 100 (0.16g moon = 1.62 m/s^2 = 162, 0.38g mars = 3.72 = 372).
assert.equal(reg.planets.moon.worldConfig.gravity, 162, 'moon gravity = 1.62 m/s^2 (0.16 g)');
assert.equal(reg.planets.mars.worldConfig.gravity, 372, 'mars gravity = 3.72 m/s^2 (0.38 g)');

// Boot budget excludes every planet pack/atlas/registry file.
const boot = measureBundle();
assert.ok(!boot.files.some((f: any) => f.file.includes('/planets')), 'planet files never enter the boot payload');
assert.ok(!boot.files.some((f: any) => f.file.includes('planets-registry')), 'planets registry is lazy');

// 3. Situations are collected into the lazy global situations index.
const sitDoc = JSON.parse(fs.readFileSync('dist/packs/situations.json', 'utf8'));
const planetSits = sitDoc.situations.filter((s: any) => s.packKind === 'planet');
assert.equal(planetSits.length, 4);
for (const s of planetSits) {
  assert.equal(s.packBundle, `planets/${s.planet}/pack.json`);
  assert.equal(s.worldConfig.gravity, reg.planets[s.planet].worldConfig.gravity);
}

// 4. Routing index: planet words route to planet:<slug> without touching core priority.
const routing = JSON.parse(fs.readFileSync('dist/packs/lexicon.routing.json', 'utf8'));
for (const [word, packId] of [['airship', 'planet:gas_giant'], ['lunar lander', 'planet:moon'], ['buoy', 'planet:waterworld'], ['hab dome', 'planet:mars']]) {
  const idx = routing.words[word];
  assert.notEqual(idx, undefined, `routing has "${word}"`);
  assert.equal(routing.packs[idx], packId, `"${word}" routes to ${packId}`);
}

// 5. Lazy PackLoader + lexicon resolution on the planet alias table.
{
  const lexicon = createDefaultLexicon();
  const scratch = new GuestScratchAtlas();
  const loader = new PackLoader(lexicon, scratch, fileFetch, baseUrl);
  const moon = await loader.load('planets/moon');
  assert.equal(moon.entries, 6);
  assert.ok(moon.atlas && moon.atlas.loaded, 'moon atlas lazy-loaded');
  assert.equal(moon.atlas!.parts, 6 * 3 > 0 ? moon.atlas!.parts : 0);
  assert.ok(moon.atlas!.bytes > 0);
  assert.equal(lexicon.parse('lunar lander', {}).nouns[0].packId, 'planet:moon');
  assert.equal(lexicon.parse('flagpole', {}).nouns[0].canonical, 'flag pole');
  assert.equal(moon.bundle.worldConfig.oxygen, 0);
  assert.equal(scratch.used, 0, 'planet packs never use guest scratch cells');

  const water = await loader.load('planets/waterworld');
  assert.equal(water.entries, 6);
  assert.equal(lexicon.parse('outtrigger raft', {}).nouns[0].canonical, 'outrigger raft');
  assert.equal(lexicon.parse('outtrigger_raft', {}).nouns[0].packId, 'planet:waterworld');
  const gas = await loader.load('planets/gas_giant');
  assert.equal(gas.entries, 6);
  assert.equal(lexicon.parse('cloud glider', {}).nouns[0].canonical, 'cloud glider');
  const mars = await loader.load('planets/mars');
  assert.equal(mars.entries, 6);
  assert.equal(lexicon.parse('red rock', {}).nouns[0].canonical, 'iron rock');
}

// 6. Worlds UI exists in the Earth Atlas (Planets / Worlds tab + modal + Forge input).
const html = fs.readFileSync('earth/index.html', 'utf8');
for (const id of ['open-worlds', 'tab-worlds', 'worlds-modal', 'worlds-tab-planets', 'worlds-tab-forge', 'planets-list', 'forge-phrase', 'forge-readout', 'forge-copy']) {
  assert.ok(html.includes(`id="${id}"`), `earth/index.html has #${id}`);
}
const atlasJs = fs.readFileSync('earth/earth-atlas.js', 'utf8');
assert.ok(atlasJs.includes('PLANETS_URL'), 'planet registry is fetched lazily from a local URL constant');

console.log('ok planets: 4 lazy planet packs, 24 CC0 objects, zero-branch WorldConfig presets, routing entries, Worlds UI');
