// NSTY-301: v0.3 pack governance gates + 8 negative fixtures with exact error codes.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lintPaths, lintPathsDetailed, CODES, denylistHit } from '../tools/lint-packs.mjs';

// Real repo packs stay clean.
assert.deepEqual(lintPaths(['packs']), [], 'packs/ passes all v0.3 governance gates');
assert.equal(lintPaths(['packs/example.json']).length, 0, 'packs/example.json passes');

// Cross-pack alias shadowing is reported as a warning, not a failure.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-alias-'));
  const mk = (id: string, alias: string) => JSON.stringify({
    schemaVersion: 1, id, license: 'CC0-1.0', rig: 'rigid', traits: [], material: 'wood', aliases: [alias],
    parts: [{ part: 'core.prop-bolt', pos: [0, 0], color: 'wood_primary', joint: null }],
  });
  fs.writeFileSync(path.join(dir, 'a.json'), mk('core.alpha', 'sharedword'));
  fs.writeFileSync(path.join(dir, 'b.json'), mk('core.beta', 'sharedword'));
  const r = lintPathsDetailed([dir]);
  assert.deepEqual(r.errors, [], 'cross-pack alias shadowing does not fail lint');
  assert.ok(r.warnings.some((w: string) => w.includes('cross-pack shadowing') && w.includes('sharedword')), 'warnings report shadowing: ' + JSON.stringify(r.warnings));
  fs.rmSync(dir, { recursive: true, force: true });
}

// Denylist unit checks.
assert.equal(denylistHit('Mario Kart'), 'mario', 'denylist matches whole word case-insensitively');
assert.equal(denylistHit('core.wood'), null, 'clean id has no denylist hit');
assert.equal(denylistHit('core.marshmallow'), null, 'substring inside a clean word is not a hit');

// 8 negative fixtures must fail with exact expected codes.
const fixtures: [string, string][] = [
  ['trademark-denylist.json', CODES.TRADEMARK_DENYLIST],
  ['duplicate-alias.json', CODES.DUPLICATE_ALIAS],
  ['svg-too-large.json', CODES.SVG_TOO_LARGE],
  ['too-many-traits.json', CODES.TOO_MANY_TRAITS],
  ['too-many-subbodies.json', CODES.TOO_MANY_SUBBODIES],
  ['spawn-cycle.json', CODES.SPAWN_CYCLE],
  ['missing-license.json', CODES.MISSING_LICENSE],
  ['off-palette-color.json', CODES.OFF_PALETTE_COLOR],
];
for (const [file, code] of fixtures) {
  const p = path.join('tests/fixtures/bad-packs', file);
  assert.ok(fs.existsSync(p), `fixture exists: ${p}`);
  const errs = lintPaths([p]);
  assert.ok(errs.length >= 1, `${file} fails lint`);
  assert.deepEqual([...new Set(errs.map((e: any) => e.code))], [code], `${file} exact code ${code}, got ${JSON.stringify(errs)}`);
  assert.ok(errs.every((e: any) => typeof e.file === 'string' && typeof e.where === 'string' && e.where.length > 0), `${file} diagnostic carries file + objectId`);
  const cli = spawnSync(process.execPath, ['tools/lint-packs.mjs', p], { encoding: 'utf8' });
  assert.notEqual(cli.status, 0, `cli exits non-zero for ${file}`);
  assert.ok(cli.stdout.includes(code), `cli output names ${code} for ${file}`);
  assert.ok(cli.stdout.includes(p), `cli output names the file for ${file}`);
}
const cliOk = spawnSync(process.execPath, ['tools/lint-packs.mjs'], { encoding: 'utf8' });
assert.equal(cliOk.status, 0, 'cli exits 0 on packs/: ' + cliOk.stdout + cliOk.stderr);
console.log(`ok governance: 8/8 negative fixtures rejected with exact codes; real packs pass; cross-pack shadowing warned`);
