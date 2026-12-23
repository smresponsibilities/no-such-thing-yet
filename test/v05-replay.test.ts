// NSTY-502: deterministic `#r=` replay codec tests (<500-char 20-spawn session, golden mirror, mismatch + malformed resilience).
import assert from 'node:assert';
import {
  REPLAY_VERSION,
  CURRENT_RAPIER_VERSION,
  MISMATCH_BANNER,
  encodeReplayBytes,
  bytesToBase64Url,
  base64UrlToBytes,
  encodeReplay,
  decodeReplayCode,
  parseReplayHash,
  type Replay,
} from '../dist/replay/codec.js';

const RAPIER = CURRENT_RAPIER_VERSION;

function goldenReplay(): Replay {
  return {
    replayVersion: 1,
    rapierVersion: '0.22',
    worldId: 'core',
    seed: 42,
    totalTicks: 120,
    inputs: [
      { deltaTick: 0, actionType: 'spawn', payload: 'wood' },
      { deltaTick: 60, actionType: 'spawn', payload: 'fire' },
    ],
  };
}

// 1. Golden vector shared byte-for-byte with crates/sim-core/src/replay.rs.
{
  const bytes = encodeReplayBytes(goldenReplay());
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(hex, '0104302e323204636f72652a7802000104776f6f643c010466697265');
  const decoded = decodeReplayCode(encodeReplay(goldenReplay()));
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.replay, goldenReplay());
  assert.equal(decoded.compatible, true);
  assert.deepEqual(decoded.warnings, []);
}

// 2. A typical 20-spawn India session encodes to <500 chars and round-trips losslessly.
{
  // Realistic 20-spawn session: mostly 1–2 word prompts, one long compound, one native script prompt.
  const prompts = [
    'wood', 'stone', 'crate', 'anvil', 'rubber ball', 'magnet', 'rope', 'ice', 'fire', 'water',
    'चाय', 'diya', 'kite', 'cat', 'balloon', 'giant anvil', 'flaming balloon', 'wood crate', 'cricket bat', 'samosa',
  ];
  const replay: Replay = {
    replayVersion: REPLAY_VERSION,
    rapierVersion: RAPIER,
    worldId: 'earth/asia/in',
    seed: 42,
    totalTicks: 20 * 30 + 12,
    inputs: prompts.map((payload, i) => ({ deltaTick: i === 0 ? 5 : 30, actionType: 'spawn' as const, payload })),
  };
  const hash = encodeReplay(replay);
  assert.ok(hash.startsWith('#r='));
  assert.ok(/^#r=[A-Za-z0-9_-]+$/.test(hash), 'share hash is URL-safe base64url');
  assert.ok(hash.length < 500, `20-spawn replay should be <500 chars, got ${hash.length}`);
  const decoded = parseReplayHash(hash);
  assert.equal(decoded.ok, true, decoded.error);
  assert.deepEqual(decoded.replay, replay);
  assert.equal(decoded.compatible, true);
  assert.equal(decoded.codeChars, hash.length);
  const encodedAgain = encodeReplay(decoded.replay!);
  assert.equal(encodedAgain, hash, 'encode(decode(hash)) is stable');
  // Base64url round-trip helper sanity.
  const raw = encodeReplayBytes(replay);
  assert.deepEqual(base64UrlToBytes(bytesToBase64Url(raw)), raw);
}

// 3. Version / Rapier mismatch detection produces the exact banner warning.
for (const [label, patch] of [
  ['older replay version', { replayVersion: 0 }],
  ['older rapier version', { rapierVersion: '0.21' }],
] as const) {
  const replay = { ...goldenReplay(), ...patch };
  const decoded = decodeReplayCode(encodeReplay(replay), { version: REPLAY_VERSION, rapierVersion: RAPIER });
  assert.equal(decoded.ok, true, `${label}: still decodes`);
  assert.equal(decoded.compatible, false, `${label}: flagged incompatible`);
  assert.deepEqual(decoded.warnings, [MISMATCH_BANNER]);
  assert.equal(decoded.warnings[0], 'Recorded on an older simulation version — playback may differ');
  // Current build decodes it with the original payload intact.
  assert.equal(decoded.replay?.inputs.length, 2);
}

// Physics law compatibility is independent of the envelope and Rapier version.
{
  const old = encodeReplayBytes(goldenReplay());
  const oldDecoded = decodeReplayCode(bytesToBase64Url(old));
  assert.equal(oldDecoded.physicsRules, 1, 'legacy bytes bind to v1 physics without rewriting the link');
  const explicit = new Uint8Array([2, 1, ...old.subarray(1)]);
  const newDecoded = decodeReplayCode(bytesToBase64Url(explicit));
  assert.equal(newDecoded.ok, true);
  assert.equal(newDecoded.compatible, true);
  assert.equal(newDecoded.physicsRules, 1);
  assert.deepEqual(encodeReplayBytes(newDecoded.replay!), explicit, 'explicit version survives re-share');
  assert.deepEqual(encodeReplayBytes(oldDecoded.replay!), old, 'legacy bytes survive re-share');
  for (const bytes of [[2, 0, ...old.subarray(1)], [2, 3, ...old.subarray(1)], [2, 0x81, 0, ...old.subarray(1)], [2], [9, ...old.subarray(1)]]) {
    const result = decodeReplayCode(bytesToBase64Url(new Uint8Array(bytes)));
    assert.ok(!result.ok && !result.replay, 'unknown, overlong or absent rules never fall back to legacy');
  }
  const rule2 = { ...goldenReplay(), replayVersion: 2, physicsRules: 2 };
  assert.deepEqual(encodeReplayBytes(rule2), new Uint8Array([2, 2, ...old.subarray(1)]));
  assert.equal(decodeReplayCode(encodeReplay(rule2)).physicsRules, 2);
  assert.throws(() => encodeReplayBytes({ ...goldenReplay(), replayVersion: 2 }));
  assert.throws(() => encodeReplayBytes({ ...goldenReplay(), physicsRules: 2 } as Replay));
}

// Native and browser replay gates count Unicode scalars, not UTF-16 halves.
{
  const text = 'wood ' + 'a'.repeat(192) + '🐈🐕';
  assert.equal(text.length, 201);
  assert.equal(Array.from(text).length, 199);
  for (const [replayVersion, physicsRules] of [[1, undefined], [2, 1], [2, 2]]) {
    const replay = {
      ...goldenReplay(), replayVersion: replayVersion!, physicsRules,
      inputs: [{ deltaTick: 2, actionType: 'spawn' as const, payload: text }],
    };
    const decoded = decodeReplayCode(encodeReplay(replay));
    assert.equal(decoded.replay?.inputs[0].payload, text);
    replay.inputs[0].payload += 'ab';
    assert.equal(decodeReplayCode(encodeReplay(replay)).ok, false, '201 scalars remain too many');
  }
}

// 4. Malformed / oversized hashes are rejected safely (never throw).
{
  const good = encodeReplay(goldenReplay());
  const goodCode = good.slice(3);
  const raw = encodeReplayBytes(goldenReplay());
  const cases: [string, string][] = [
    ['empty code', ''],
    ['wrong prefix / non-replay hash', '#foo=bar'],
    ['invalid base64url chars', '#r=not+valid/base64='],
    ['oversized code (>4096 chars)', '#r=' + 'A'.repeat(5000)],
    ['truncated payload', '#r=' + bytesToBase64Url(raw.subarray(0, raw.length - 3))],
    ['trailing bytes', '#r=' + bytesToBase64Url(new Uint8Array([...raw, 0]))],
    ['bad version (>255)', '#r=' + bytesToBase64Url(new Uint8Array([0x80, 0x02, ...raw.subarray(1)]))],
    ['invalid action type', '#r=' + bytesToBase64Url((() => { const b = raw.slice(); b[15] = 9; return b; })())],
    ['bad UTF-8 payload', '#r=' + bytesToBase64Url((() => { const b = raw.slice(); b[17] = 0xff; return b; })())],
    ['unknown world', '#r=' + bytesToBase64Url((() => { const b = raw.slice(); b[7] = 0x78; return b; })())],
  ];
  for (const [label, hash] of cases) {
    let result: ReturnType<typeof parseReplayHash>;
    assert.doesNotThrow(() => { result = parseReplayHash(hash); }, label);
    const r = result!;
    assert.equal(r.ok, false, `${label}: rejected`);
    assert.equal(r.compatible, false);
    assert.equal(typeof r.error, 'string');
    assert.ok(r.replay === undefined, `${label}: no replay produced`);
  }
  // Valid hash still works after all the malformed probes.
  assert.equal(decodeReplayCode(goodCode).ok, true);
}

console.log('ok v05-replay: golden mirror, <500-char 20-spawn URL, mismatch banner, malformed/oversized rejection');
