// NSTY-501: unit tests for the sticky PR pack-preview comment formatter + atlas byte-delta calculator.
import assert from 'node:assert';
import {
  STICKY_MARKER,
  atlasByteDelta,
  formatStickyComment,
  findStickyComment,
  measureAtlasBytesOnDisk,
} from '../tools/pr-preview-lib.mjs';

// 1. Atlas byte delta calculator.
{
  const up = atlasByteDelta(100_000, 104_500);
  assert.equal(up.deltaBytes, 4_500);
  assert.equal(up.deltaPercent, 4.5);
  assert.ok(up.summary.includes('+4.39 KB'), up.summary);
  assert.ok(up.summary.includes('+4.5%'), up.summary);
  const down = atlasByteDelta(100_000, 90_000);
  assert.equal(down.deltaBytes, -10_000);
  assert.equal(down.deltaPercent, -10);
  assert.ok(down.summary.startsWith('-9.77 KB'), down.summary);
  const same = atlasByteDelta(2048, 2048);
  assert.equal(same.deltaBytes, 0);
  assert.ok(same.summary.startsWith('0 B'), same.summary);
  const missing = atlasByteDelta(0, 2048);
  assert.equal(missing.deltaPercent, null);
  assert.ok(missing.summary.includes('base atlas not present'), missing.summary);
  // Disk measurement covers the compiled atlases and only PNG bytes.
  const disk = measureAtlasBytesOnDisk('dist/packs');
  assert.ok(disk.bytes > 0 && disk.entries.every((e) => e.bytes > 0 && /atlas\.png$/.test(e.file)));
}

// 2. Formatter: sticky marker, per-object table, atlas delta, artifact links.
const summaryObjects = [
  {
    id: 'core.anvil', ok: true, errors: [],
    metrics: { comOk: true, hullsOk: true, nanOk: true, maxSpeed: 4.25, arenaOk: true },
  },
  {
    id: 'core.broken-fixture', ok: false,
    errors: [{ code: 'VELOCITY_EXPLOSION', where: 'core.broken-fixture drop', message: 'part speed 250 m/s exceeds 100 m/s in drop arena' }],
    metrics: { comOk: true, hullsOk: true, nanOk: true, maxSpeed: 250, arenaOk: false },
  },
];
{
  const body = formatStickyComment({
    objects: summaryObjects,
    totals: { objects: 2, passed: 1, failed: 1, codes: ['VELOCITY_EXPLOSION'] },
    atlas: atlasByteDelta(100_000, 102_400),
    artifacts: { gifFrames: 45, gifBytes: 180_000 },
    baseRef: 'main',
    headSha: 'abcdef1234567890',
    artifactLinks: { gif: 'https://github.com/o/r/actions/runs/1/artifacts/2', sheet: 'https://github.com/o/r/actions/runs/1/artifacts/3' },
  });
  assert.ok(body.startsWith(STICKY_MARKER + '\n'), 'comment must start with the sticky marker');
  assert.equal(body.split(STICKY_MARKER).length - 1, 1, 'marker appears exactly once');
  assert.ok(body.includes('1 passed · 1 failed'));
  assert.ok(body.includes('| `core.anvil` | ✅ PASS | ✅ ok | ✅ ok | ✅ 0 | 4.25 m/s | ✅ pass |'), body);
  assert.ok(body.includes('| `core.broken-fixture` | ❌ FAIL | ✅ ok | ✅ ok | ✅ 0 | 250.00 m/s | ❌ fail |'), body);
  assert.ok(body.includes('### Failures'));
  assert.ok(body.includes('`VELOCITY_EXPLOSION`'));
  assert.ok(body.includes('part speed 250 m/s exceeds 100 m/s in drop arena'));
  assert.ok(body.includes('**Atlas size vs `main`:** +2.34 KB (+2.4%)'), body);
  assert.ok(body.includes('180.00 KB') || body.includes('175.78 KB'), 'animated preview link shows gif size');
  assert.ok(body.includes('https://github.com/o/r/actions/runs/1/artifacts/2'));
  assert.ok(body.includes('https://github.com/o/r/actions/runs/1/artifacts/3'));
  assert.ok(body.includes('`abcdef1`'));
  // Deterministic: same input -> same body.
  const again = formatStickyComment({
    objects: summaryObjects,
    totals: { objects: 2, passed: 1, failed: 1 },
    atlas: atlasByteDelta(100_000, 102_400),
    artifacts: { gifFrames: 45, gifBytes: 180_000 },
    baseRef: 'main',
    headSha: 'abcdef1234567890',
    artifactLinks: { gif: 'https://github.com/o/r/actions/runs/1/artifacts/2', sheet: 'https://github.com/o/r/actions/runs/1/artifacts/3' },
  });
  assert.equal(body, again);
}

// 3. Passing PR with no failures renders no failures section and falls back to run artifacts link.
{
  const body = formatStickyComment({
    objects: [summaryObjects[0]],
    totals: { objects: 1, passed: 1, failed: 0 },
    atlas: atlasByteDelta(2048, 2048),
    headSha: 'abc',
    runUrl: 'https://github.com/o/r/actions/runs/99',
  });
  assert.ok(body.startsWith(STICKY_MARKER));
  assert.ok(body.includes('1 object · 1 passed'));
  assert.ok(!body.includes('### Failures'));
  assert.ok(body.includes('[run artifacts](https://github.com/o/r/actions/runs/99#artifacts)'));
}

// 4. Sticky lookup: one comment is edited across re-pushes (idempotent), other comments untouched.
{
  const comments = [
    { id: 1, body: 'unrelated reviewer note' },
    { id: 2, body: `${STICKY_MARKER}\n## old body` },
  ];
  const found = findStickyComment(comments);
  assert.equal(found?.id, 2, 'picks the first sticky comment so re-pushes PATCH it');
  assert.equal(findStickyComment([{ id: 9, body: 'nothing here' }]), null);
  assert.equal(findStickyComment(null), null);
  // Simulated re-push: PATCH the found comment in-place keeps exactly one sticky comment.
  const updated = comments.map((c) => (c.id === found!.id ? { ...c, body: formatStickyComment({ objects: [summaryObjects[0]], totals: { objects: 1, passed: 1, failed: 0 } }) } : c));
  assert.equal(updated.filter((c) => c.body.startsWith(STICKY_MARKER)).length, 1);
  assert.equal(updated.length, comments.length, 'no extra comment is created on re-push');
  assert.equal(updated.find((c) => c.id === 2)!.body.split(STICKY_MARKER).length - 1, 1);
  assert.equal(findStickyComment([{ id: 7, body: `${STICKY_MARKER}\n## first` }, { id: 8, body: `${STICKY_MARKER}\n## second` }])?.id, 7);
}

console.log('ok v05-preview: sticky marker, table/failure formatting, idempotent update, atlas byte delta');
