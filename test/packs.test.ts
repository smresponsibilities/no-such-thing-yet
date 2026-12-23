import assert from 'node:assert';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { lintPaths, CODES } from '../tools/lint-packs.mjs';
import { OBJECTS } from '../src/core.ts';

// All repo packs must pass lint.
const repoErrors = lintPaths(['packs']);
assert.deepEqual(repoErrors, [], 'packs/ is clean: ' + JSON.stringify(repoErrors));

// Namespaced starter objects cover all 20 launch objects.
import fs from 'node:fs';
const starter = JSON.parse(fs.readFileSync('packs/core/objects.json', 'utf8'));
assert.equal(starter.length, 50, '50 core objects in packs/core/objects.json (20 original + 30 new)');
for (const id of Object.keys(OBJECTS)) {
  assert.ok(starter.some((o: any) => o.id === id), `pack entry exists for ${id}`);
  assert.ok(starter.some((o: any) => o.id === id && o.license === 'CC0-1.0' && o.schemaVersion === 1));
}

// 4 negative fixtures must fail with exact codes.
const cases: [string, string][] = [
  ['un-namespaced-id.json', CODES.ID_NAMESPACE],
  ['invalid-density.json', CODES.MATERIAL_DENSITY],
  ['missing-schema.json', CODES.SCHEMA_VERSION],
  ['invalid-license.json', CODES.LICENSE],
];
for (const [file, code] of cases) {
  const p = path.join('test/fixtures/packs/negative', file);
  const errs = lintPaths([p]);
  assert.ok(errs.length >= 1, `${file} fails lint`);
  assert.deepEqual([...new Set(errs.map((e: any) => e.code))], [code], `${file} exact code ${code}, got ${JSON.stringify(errs)}`);
  const cli = spawnSync(process.execPath, ['tools/lint-packs.mjs', p], { encoding: 'utf8' });
  assert.notEqual(cli.status, 0, `cli exits non-zero for ${file}`);
  assert.ok(cli.stdout.includes(code), `cli output names ${code} for ${file}`);
}
const okCli = spawnSync(process.execPath, ['tools/lint-packs.mjs'], { encoding: 'utf8' });
assert.equal(okCli.status, 0, 'cli exits 0 on packs/: ' + okCli.stdout + okCli.stderr);
console.log('ok packs: 50 namespaced objects + 4 negative fixtures rejected with exact codes');
