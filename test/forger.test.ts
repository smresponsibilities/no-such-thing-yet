// NSTY-602: 500-phrase forger fuzz + #w= link round-trip (TS mirror of Rust forger.rs).
import assert from 'node:assert';
import fs from 'node:fs';
import {
  FORGE_BOUNDS, FORGE_KEYWORDS, decodeWorldHash, encodeWorldHash, fnv1a32, fmix32, forgePhrase,
  normalizePhrase, parseWorldHash,
} from '../dist/world/forger.js';

const doc = JSON.parse(fs.readFileSync('cases/forger_vectors.json', 'utf8'));
assert.equal(doc.vectors.length, 500, '500 shared golden vectors');
const vec = (phrase: string) => doc.vectors.find((v: any) => v.phrase === phrase);
for (const phrase of ['frozen metallic swamp', 'low-g monsoon canyon', 'volcanic vacuum desert']) {
  const v = vec(phrase);
  assert.ok(v, `vector for "${phrase}"`);
  const got = forgePhrase(phrase);
  assert.equal(got.worldId, v.worldId);
  assert.deepEqual(got.config, v.config);
  assert.deepEqual(got.keywords, v.keywords);
  assert.equal(got.skyToken, v.skyToken);
  assert.equal(got.surfaceToken, v.surfaceToken);
}

// Deterministic integer hashing primitives.
assert.equal(fnv1a32('frozen metallic swamp'), 0x1a843d50);
assert.equal(fmix32(0), 0);
assert.equal(fmix32(1), 0x514e28b7);
assert.equal(normalizePhrase('  Frozen   METALLIC swamp! '), 'frozen metallic swamp');
assert.equal(normalizePhrase('!!!'), 'earth');

// 500-phrase fuzz: bounds, no NaN/Infinity, stable across repeated runs, keyword physics.
for (const v of doc.vectors) {
  const w = forgePhrase(v.phrase);
  assert.deepEqual(w.config, v.config, `golden parity ${v.phrase}`);
  assert.equal(w.worldId, v.worldId);
  const c = w.config;
  const inRange = (x: number, [lo, hi]: [number, number], name: string) => {
    assert.ok(Number.isFinite(x), `${v.phrase}: ${name} finite (got ${x})`);
    assert.ok(x >= lo && x <= hi, `${v.phrase}: ${name}=${x} within [${lo}, ${hi}]`);
  };
  inRange(c.gravity, FORGE_BOUNDS.gravity, 'gravity');
  inRange(c.temperatureC, FORGE_BOUNDS.temperatureC, 'temperatureC');
  inRange(c.oxygen, FORGE_BOUNDS.oxygen, 'oxygen');
  inRange(c.airDensity, FORGE_BOUNDS.airDensity, 'airDensity');
  inRange(c.wind, FORGE_BOUNDS.wind, 'wind');
  const tp = c.terrainProfile!;
  const wx = c.weather!;
  inRange(tp.seed, FORGE_BOUNDS.seed, 'seed');
  inRange(tp.roughness, FORGE_BOUNDS.roughness, 'roughness');
  inRange(tp.waterLevel, FORGE_BOUNDS.waterLevel, 'waterLevel');
  inRange(wx.windGust, FORGE_BOUNDS.windGust, 'windGust');
  inRange(wx.rainRate, FORGE_BOUNDS.rainRate, 'rainRate');
  inRange(wx.ambientLightning, FORGE_BOUNDS.ambientLightning, 'ambientLightning');
  inRange(wx.thermalUpdraft, FORGE_BOUNDS.thermalUpdraft, 'thermalUpdraft');
  assert.ok(['soil', 'sand', 'stone', 'ice', 'grass'].includes(tp.surfaceMaterial), 'valid surface material');
  for (const kw of w.keywords) assert.ok((FORGE_KEYWORDS as readonly string[]).includes(kw), `keyword ${kw}`);
  // Same phrase always gives the exact same config.
  assert.deepEqual(forgePhrase(v.phrase).config, c, `repeatable ${v.phrase}`);
}

// Keyword semantics.
{
  const low = forgePhrase('low-g monsoon canyon');
  assert.ok(low.config.gravity < 200, 'low-g lightens gravity');
  const vac = forgePhrase('volcanic vacuum desert');
  assert.equal(vac.config.oxygen, 0);
  assert.equal(vac.config.airDensity, 0);
  assert.equal(vac.config.wind, 0);
  assert.ok(vac.config.temperatureC >= 60);
  const wet = forgePhrase('ocean swamp');
  assert.ok(wet.config.terrainProfile!.waterLevel >= 2.2, 'ocean raises water level');
  assert.equal(wet.config.terrainProfile!.surfaceMaterial, 'soil');
  const frozen = forgePhrase('frozen');
  assert.ok(frozen.config.temperatureC <= -30);
  assert.ok(frozen.config.temperatureC >= -100);
  assert.equal(frozen.config.terrainProfile!.surfaceMaterial, 'ice');
  const heavy = forgePhrase('heavy');
  assert.ok(heavy.config.gravity > 240);
  const empty = forgePhrase('   ');
  assert.equal(empty.normalizedPhrase, 'earth');
}

// #w= encode/decode round-trip + malformed input rejection.
for (const phrase of ['frozen metallic swamp', 'low-g monsoon canyon', 'volcanic vacuum desert', 'earth', 'burning icy ocean with 123 numbers']) {
  const hash = encodeWorldHash(phrase);
  assert.ok(/^#w=[A-Za-z0-9_-]+$/.test(hash), `url-safe token for "${phrase}"`);
  const parsed = parseWorldHash(hash);
  assert.ok(parsed.ok, `parse ${hash}`);
  if (parsed.ok) {
    assert.equal(normalizePhrase(parsed.phrase), normalizePhrase(phrase));
    assert.deepEqual(parsed.world.config, forgePhrase(phrase).config, 'decoded world config identical');
    assert.equal(parsed.world.worldId, forgePhrase(phrase).worldId);
    assert.equal(encodeWorldHash(parsed.phrase), hash, 'stable hash round-trip');
  }
}
assert.equal(decodeWorldHash('w=abc').ok, false);
assert.equal(decodeWorldHash('#w=').ok, false);
assert.equal(decodeWorldHash('#w=***').ok, false);
assert.equal(decodeWorldHash('#r=abc').ok, false);
// Terrain seed differs across distinct forged worlds (no single flat world).
assert.notEqual(forgePhrase('frozen metallic swamp').config.terrainProfile!.seed, forgePhrase('quiet golden harbor').config.terrainProfile!.seed);

console.log('ok forger: 500 phrases bounded+finite, TS golden parity, keyword physics, #w= round-trip');
