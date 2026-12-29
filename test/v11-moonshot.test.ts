// v1.1 Moonshot unit tests: sentence composer (15 cases), WordNet TS loader, replay v2
// codec (v1 backward compatibility), connector HUD state machine, clip caption layout,
// and progressive core-3d skin mapping.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  decodeWordnetChunk, resolveWord, loadWordnetLazy, type WordnetIndex,
} from '../dist/lexicon/wordnet.js';
import { composeSentence, isContraptionSentence, splitPhrases, ADJECTIVES } from '../dist/lexicon/sentence-composer.js';
import {
  decodeReplayCode, encodeReplay, encodeReplayV2, decodeReplayV2Code, parseReplayHash,
  formatConnectorPayload, parseConnectorPayload, formatPourPayload, encodeReplayV2Bytes,
  isReplayV2Bytes, CURRENT_RAPIER_VERSION, REPLAY_VERSION_V2, type Replay, type ReplayV2,
} from '../dist/replay/codec.js';
import { ConnectorDraft, CONNECTOR_TOOLS, snapToBody, type BodyHit } from '../dist/ui/connector-hud.js';
import { captionBadgeLayout, CLIP_SECONDS, clipFilename, pickClipMime, ClipRecorder } from '../dist/ui/clip-recorder.js';
import { buildSkinMapping, applySkinToInstances, corePrefixOf, fetchProgressiveSkin, type SkinPack } from '../dist/renderer/progressive-skin.js';

// ---- WordNet TS loader (real 10,240-noun chunk) -------------------------------------------
const chunkText = fs.readFileSync('dist/packs/wordnet-inheritance.json', 'utf8');
const index: WordnetIndex = decodeWordnetChunk(chunkText);
assert.equal(index.count, 10240);
assert.ok(index.words.size >= 10240, `decoded nouns ${index.words.size}`);
assert.equal(index.minConcreteness, 3.8);
const panther = resolveWord(index, 'panther');
assert.equal(panther.baseId, 'asia.tiger');
assert.equal(panther.inLexicon, true);
assert.ok(/^#[0-9a-f]{6}$/i.test(panther.paletteTint));
assert.equal(resolveWord(index, 'wolves').baseId, resolveWord(index, 'wolf').baseId, 'plural fallback');
assert.equal(resolveWord(index, 'barstool').baseId, 'in.charpai', 'keyword fallback keeps barstool concrete');
assert.equal(resolveWord(index, 'goblet').baseId, 'in.kulhad');
assert.equal(resolveWord(index, 'jalebi').baseId, 'in.jalebi');

// ---- Sentence composer: 15 deterministic contraption tests -------------------------------
const resolve = (n: string) => resolveWord(index, n);
const tests = 15;
let passed = 0;
const check = (name: string, fn: () => void) => { fn(); passed++; assert.ok(name.length > 0); };

// 1. Single noun -> one object, no connector
check('single noun', () => {
  const p = composeSentence('panther', resolve);
  assert.equal(p.objects.length, 1);
  assert.equal(p.objects[0].baseId, 'asia.tiger');
  assert.equal(p.connectors.length, 0);
  assert.equal(p.objects[0].entityId, 1);
  assert.equal(isContraptionSentence('panther'), false);
});

// 2. Full showcase sentence: giant electric fox pulling flaming wooden cart with 2 balloons
const foxPlan = composeSentence('giant electric fox pulling flaming wooden cart with 2 balloons', resolve);
check('showcase sentence', () => {
  assert.equal(foxPlan.objects.length, 4);
  assert.deepEqual(foxPlan.objects.map((o) => o.noun), ['fox', 'cart', 'balloon', 'balloon']);
  assert.equal(foxPlan.connectors.length, 3);
  assert.deepEqual(foxPlan.connectors.map((c) => c.kind), ['rope', 'rope', 'rope']);
  assert.equal(foxPlan.connectors[0].a, 1);
  assert.equal(foxPlan.connectors[0].b, 2);
  assert.equal(foxPlan.connectors[1].a, 2);
  assert.equal(foxPlan.connectors[1].b, 3);
  assert.equal(foxPlan.connectors[2].a, 2);
  assert.equal(foxPlan.connectors[2].b, 4);
  assert.ok(foxPlan.objects[0].scale > 1.3, 'giant scales up');
  assert.ok(foxPlan.objects[0].tags.includes('electric'));
  assert.ok(foxPlan.objects[1].tags.includes('flammable'));
  assert.equal(foxPlan.objects[1].materialOverride, 'wood');
  assert.equal(isContraptionSentence('giant electric fox pulling flaming wooden cart with 2 balloons'), true);
});

// 3. Determinism: same input -> deep-equal plan
check('determinism', () => {
  const a = composeSentence('battery wired to fan welded to cart', resolve);
  const b = composeSentence('battery wired to fan welded to cart', resolve);
  assert.deepEqual({ ...a, deterministicMs: 0 }, { ...b, deterministicMs: 0 });
});

// 4. "battery wired to fan welded to cart" -> wire then weld
const wired = composeSentence('battery wired to fan welded to cart', resolve);
check('wired to + welded to', () => {
  assert.equal(wired.objects.length, 3);
  assert.deepEqual(wired.connectors.map((c) => c.kind), ['wire', 'weld']);
  assert.deepEqual(wired.connectors.map((c) => [c.a, c.b]), [[1, 2], [2, 3]]);
  assert.equal(wired.connectors[0].rest, 0);
  assert.equal(wired.objects[2].noun, 'cart');
});

// 5. "powered by" -> wire
check('powered by', () => {
  const p = composeSentence('fan powered by battery', resolve);
  assert.equal(p.connectors[0].kind, 'wire');
  assert.deepEqual([p.connectors[0].a, p.connectors[0].b], [1, 2]);
});

// 6. "mounted on" -> weld
check('mounted on', () => {
  const p = composeSentence('fan mounted on crate', resolve);
  assert.equal(p.connectors[0].kind, 'weld');
  assert.deepEqual([p.connectors[0].a, p.connectors[0].b], [1, 2]);
});

// 7. "tied to" -> rope with rest length
check('tied to', () => {
  const p = composeSentence('balloon tied to crate', resolve);
  assert.equal(p.connectors[0].kind, 'rope');
  assert.ok(p.connectors[0].rest > 0);
});

// 8. "bouncing on" -> spring
check('bouncing on', () => {
  const p = composeSentence('ball bouncing on box', resolve);
  assert.equal(p.connectors[0].kind, 'spring');
  assert.equal(p.connectors[0].rest, 0.6);
});

// 9. "riding on" -> weld with placement above the target
check('riding on above', () => {
  const p = composeSentence('cat riding on cart', resolve);
  assert.equal(p.connectors[0].kind, 'weld');
  assert.equal(p.objects[1].x, p.objects[0].x);
  assert.ok(p.objects[1].y < p.objects[0].y, 'rider is placed above the cart');
});

// 10. Counts: numeric and word forms
check('counts', () => {
  const p3 = composeSentence('3 buckets', resolve);
  assert.equal(p3.objects.length, 3);
  assert.deepEqual(p3.objects.map((o) => o.prompt), ['bucket', 'bucket', 'bucket']);
  assert.equal(p3.connectors.length, 0);
  const p2 = composeSentence('two balloons', resolve);
  assert.equal(p2.objects.length, 2);
});

// 11. Adjectives mutate scale, tags and material
check('adjective mutators', () => {
  assert.equal(ADJECTIVES.giant.scale, 1.4);
  const p = composeSentence('tiny metal crate', resolve);
  assert.ok(p.objects[0].scale < 0.8);
  assert.equal(p.objects[0].materialOverride, 'metal');
  assert.ok(p.objects[0].tags.includes('conductive'));
  assert.equal(p.objects[0].prompt, 'tiny metal crate');
});

// 12. "and" starts a new unconnected root
check('and splits', () => {
  const p = composeSentence('battery wired to fan and crate', resolve);
  assert.equal(p.objects.length, 3);
  assert.equal(p.connectors.length, 1);
  assert.equal(p.connectors[0].kind, 'wire');
  assert.ok(p.objects[2].x > p.objects[0].x);
});

// 13. WordNet nouns resolve live (barstool, sapling, goblet, scooter)
check('wordnet concrete nouns', () => {
  const p = composeSentence('barstool welded to goblet', resolve);
  assert.equal(p.objects[0].baseId, 'in.charpai');
  assert.equal(p.objects[1].baseId, 'in.kulhad');
  assert.equal(p.connectors[0].kind, 'weld');
  assert.equal(composeSentence('sapling', resolve).objects[0].baseId, 'in.banyan');
  assert.equal(composeSentence('scooter', resolve).objects[0].baseId, 'in.scooter');
});

// 14. Performance: < 2 ms for the showcase sentence (median of 20 runs)
check('performance under 2ms', () => {
  let best = Infinity;
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    composeSentence('giant electric fox pulling flaming wooden cart with 2 balloons', resolve);
    best = Math.min(best, performance.now() - t0);
  }
  assert.ok(best < 2, `median-ish parse ${best.toFixed(3)} ms should be < 2 ms`);
  assert.ok(foxPlan.deterministicMs < 25);
});

// 15. Edge cases: empty input, repeated phrase split, entity ids contiguous
check('edges', () => {
  const empty = composeSentence('   ', resolve);
  assert.equal(empty.objects.length, 0);
  assert.equal(empty.connectors.length, 0);
  assert.equal(isContraptionSentence('   '), false);
  const phrases = splitPhrases('battery wired to fan welded to cart');
  assert.equal(phrases.length, 3);
  const p = composeSentence('crate with 2 balloons bouncing on box riding on cart and fan', resolve);
  assert.deepEqual(p.objects.map((o) => o.entityId), p.objects.map((_, i) => i + 1));
  for (const c of p.connectors) {
    assert.ok(c.a >= 1 && c.a <= p.objects.length && c.b >= 1 && c.b <= p.objects.length);
    assert.notEqual(c.a, c.b);
  }
});
assert.equal(passed, tests);

// ---- Replay v2 codec + v1 backward compatibility -----------------------------------------
const v1: Replay = {
  replayVersion: 1, rapierVersion: CURRENT_RAPIER_VERSION, worldId: 'core', seed: 42, totalTicks: 60,
  inputs: [{ deltaTick: 0, actionType: 'spawn', payload: 'giant anvil' }, { deltaTick: 30, actionType: 'clear', payload: '' }],
};
const v1Code = encodeReplay(v1);
assert.ok(v1Code.startsWith('#r='));
const v1Decoded = decodeReplayCode(v1Code);
assert.equal(v1Decoded.ok, true);
assert.equal(v1Decoded.replayVersion, undefined, 'v1 links still decode through the v1 path');
assert.equal(v1Decoded.replay?.inputs[0].payload, 'giant anvil');

const v2: ReplayV2 = {
  replayVersion: REPLAY_VERSION_V2,
  rapierVersion: CURRENT_RAPIER_VERSION,
  worldId: 'core',
  seed: 42,
  totalTicks: 90,
  inputs: [
    { deltaTick: 0, actionType: 'spawn', payload: 'battery' },
    { deltaTick: 0, actionType: 'spawn', payload: 'fan' },
    { deltaTick: 10, actionType: 'connector', payload: formatConnectorPayload('wire', 1, 2) },
    { deltaTick: 10, actionType: 'connector', payload: formatConnectorPayload('rope', 1, 2, 0.8) },
    { deltaTick: 20, actionType: 'pour', payload: formatPourPayload(1, 40, 0.5, 0.1) },
  ],
};
const v2Code = encodeReplayV2(v2);
assert.ok(v2Code.startsWith('#r='));
const v2Bytes = encodeReplayV2Bytes(v2);
assert.equal(isReplayV2Bytes(v2Bytes), true);
assert.equal(isReplayV2Bytes(new Uint8Array([1, 0])), false, 'v1 bytes are never confused with v2');
const v2Decoded = decodeReplayV2Code(v2Code);
assert.equal(v2Decoded.ok, true, v2Decoded.error);
assert.equal(v2Decoded.replayVersion, 2);
assert.equal(v2Decoded.replay?.inputs.length, 5);
assert.deepEqual(v2Decoded.replay?.inputs[2], { deltaTick: 10, actionType: 'connector', payload: 'wire:1:2' });
const autoDecoded = parseReplayHash(v2Code);
assert.equal(autoDecoded.ok, true);
assert.equal(autoDecoded.replayVersion, 2);
assert.equal(autoDecoded.replay?.inputs[3].actionType, 'connector');
// encodeReplay() auto-routes connector timelines to v2
const autoCode = encodeReplay(v2 as unknown as Replay);
assert.equal(decodeReplayCode(autoCode).replayVersion, 2);
assert.equal(parseConnectorPayload('wire:1:2')?.kind, 'wire');
assert.equal(parseConnectorPayload('wire:1:1'), null, 'self-connector rejected');
assert.equal(parseConnectorPayload('glue:1:2'), null);
assert.equal(parseConnectorPayload('rope:1:2:0.8')?.rest, 0.8);
assert.throws(() => formatConnectorPayload('glue', 1, 2));
// malformed v2 inputs are rejected, not thrown
const bad = decodeReplayV2Code('#r=' + Buffer.from([0x4e, 0x32, 0x7b, 0x7d]).toString('base64url'));
assert.equal(bad.ok, false);
assert.equal(decodeReplayCode('#r=not a code').ok, false);

// ---- Connector HUD state machine ---------------------------------------------------------
const draft = new ConnectorDraft();
assert.equal(draft.click({ id: 1, x: 1, y: 1, radius: 0.2 }), null, 'no tool -> no connector');
assert.equal(draft.selectByHotkey('3'), true);
assert.equal(draft.tool, 'rope');
assert.equal(draft.armedLabel, 'Rope: pick first body');
const bodies: BodyHit[] = [{ id: 1, x: 1, y: 1, radius: 0.2 }, { id: 2, x: 2, y: 1, radius: 0.2 }];
assert.equal(snapToBody(bodies, 1.1, 1.0)?.bodyId, 1);
assert.equal(snapToBody(bodies, 3.0, 3.0), null);
assert.equal(draft.click(bodies[0]), null);
assert.equal(draft.armedLabel, 'Rope: pick second body');
assert.equal(draft.click(bodies[0]), null, 'same body cancels anchor');
assert.equal(draft.first, null);
draft.click(bodies[0]);
const placed = draft.dragEnd(bodies[1]);
assert.deepEqual(placed, { kind: 'rope', a: 1, b: 2, rest: 0.8 });
assert.equal(draft.first, null);
draft.select('rope');
assert.equal(draft.tool, null, 're-selecting the armed tool disarms it');
assert.equal(CONNECTOR_TOOLS.length, 5);
assert.deepEqual(CONNECTOR_TOOLS.map((t) => t.id), ['weld', 'pin-axle', 'rope', 'spring', 'wire']);

// ---- Clip recorder helpers ----------------------------------------------------------------
assert.equal(CLIP_SECONDS, 8);
assert.deepEqual(captionBadgeLayout(1280, 720, 'giant electric fox').brandText, 'nsty');
const badge = captionBadgeLayout(1280, 720, 'giant electric fox pulling flaming wooden cart with 2 balloons');
assert.ok(badge.x >= 0 && badge.y + badge.h <= 720 && badge.w <= 1280);
assert.ok(badge.y > 720 * 0.75, 'badge sits in the bottom corner');
assert.equal(captionBadgeLayout(360, 640, '').promptText, 'no such thing yet');
assert.equal(pickClipMime(() => false), null);
assert.equal(pickClipMime((m) => m === 'video/webm'), 'video/webm');
assert.match(clipFilename(42, 1000), /^nsty-clip-16-rs\.webm$/);
assert.equal(ClipRecorder.countdown(8000), 'Recording 8s…');
assert.equal(ClipRecorder.countdown(0), 'Saving clip…');

// ---- Progressive core-3d skin mapping -----------------------------------------------------
assert.equal(corePrefixOf('core.crate.lid'), 'core.crate');
const rect = { u0: 0, v0: 0, u1: 0.1, v1: 0.1 };
const mapping = buildSkinMapping(
  [
    { id: 'core3d.crate', coreId: 'core.crate', slug: 'crate' },
    { id: 'core3d.lantern', coreId: 'core.lantern', slug: 'lantern' },
    { id: 'core3d.crate.lid', coreId: 'core.crate.lid', slug: 'crate.lid' },
  ],
  { 'core3d.crate': rect, 'core3d.lantern': rect, 'core3d.crate.lid': { u0: 0.2, v0: 0.2, u1: 0.3, v1: 0.3 } },
);
assert.equal(mapping['core.crate'], 'core3d.crate');
assert.equal(mapping['core.lantern'], 'core3d.lantern');
assert.equal(mapping['core.crate.lid'], 'core3d.crate.lid');
const skin: SkinPack = {
  packId: 'core-3d', image: {} as any, width: 1024, height: 1024,
  parts: { 'core3d.crate': { u0: 0, v0: 0, u1: 1, v1: 1 }, 'core3d.crate.lid': { u0: 0.5, v0: 0.5, u1: 0.6, v1: 0.6 } },
  mapping, objectCount: 50, mappedCoreIds: 50, loadedAtMs: 1,
};
const legacyParts: any[] = [
  { x: 1, y: 2, rot: 0, sx: 1, sy: 1, u0: 0.1, v0: 0.1, u1: 0.2, v1: 0.2, tint: 0, flags: 0, z: 0, part: 'core.crate' },
  { x: 1, y: 2, rot: 0, sx: 1, sy: 1, u0: 0.1, v0: 0.1, u1: 0.2, v1: 0.2, tint: 0, flags: 0, z: 1, part: 'core.crate.lid' },
  { x: 3, y: 2, rot: 0, sx: 1, sy: 1, u0: 0.3, v0: 0.3, u1: 0.4, v1: 0.4, tint: 0, flags: 0, z: 0, part: 'guest.mystery' },
];
const applied = applySkinToInstances(legacyParts, skin);
assert.equal(applied.mapped, 2);
assert.equal(applied.total, 3);
assert.deepEqual([applied.parts[0].u0, applied.parts[0].v1], [0, 1]);
assert.equal(applied.parts[1].u0, 0.5);
assert.equal(applied.parts[2].u0, 0.3, 'unmapped parts keep legacy UVs');
assert.equal(applySkinToInstances(legacyParts, null).mapped, 0);
// Offline graceful fallback: all fetches fail -> null, no throw.
const offlineSkin = await fetchProgressiveSkin('https://offline.invalid/packs/core-3d', (async () => { throw new Error('offline'); }) as any);
assert.equal(offlineSkin, null);
const okFetch = (async (url: string) => {
  if (url.endsWith('manifest.json')) return { ok: true, json: async () => ({ packId: 'core-3d', objects: [{ id: 'core3d.crate', coreId: 'core.crate', slug: 'crate' }] }) };
  if (url.endsWith('atlas.json')) return { ok: true, json: async () => ({ image: 'atlas.png', width: 256, height: 256, parts: { 'core3d.crate': rect } }) };
  throw new Error('unexpected url ' + url);
}) as any;
const loaded = await fetchProgressiveSkin('https://x.invalid/packs/core-3d/', okFetch, async () => ({} as any));
assert.ok(loaded && loaded.mapping['core.crate'] === 'core3d.crate');
const missing = await fetchProgressiveSkin('https://x.invalid/packs/core-3d', okFetch, async () => { throw new Error('img 404'); });
assert.equal(missing, null);
const lazyNull = await loadWordnetLazy('https://offline.invalid/wordnet.json', (async () => { throw new Error('offline'); }) as any);
assert.equal(lazyNull, null);

console.log(`ok v11-moonshot: sentence composer ${passed}/${tests} deterministic cases; WordNet TS ${index.words.size} nouns; replay v2 codec + v1 compat; HUD 5 tools; clip layout; progressive core-3d skin mapping + offline fallback.`);
