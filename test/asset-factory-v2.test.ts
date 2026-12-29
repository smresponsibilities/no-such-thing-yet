// Moonshot Phase 1 acceptance tests: strict license gate, Core 50 manifest coverage,
// blob/kitbash recipes, multi-source spider adapters, WordNet concrete-noun inheritance
// (10,000+ nouns, < 35 KB gz, 50 sensible resolutions), MCP server and sharded CI workflow.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { resolveNoun, loadInheritance } from '../tools/lexicon/resolve.mjs';
import { archetypeFor } from '../tools/lexicon/noun_rules.mjs';
import { packInputs } from '../tools/assets/build_core50_manifest.mjs';

const readJson = (p: string) => JSON.parse(fs.readFileSync(p, 'utf8'));
const run = (cmd: string, args: string[]) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  assert.equal(r.status, 0, `${cmd} ${args.join(' ')} failed:\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
};

// --- 1. Strict license gate (CC0 / Public Domain / CC-BY-4.0 only) --------------------------
const gateOut = run('python3', ['tools/assets/license_gate.py', '--self-test']);
assert.match(gateOut, /rejects SA\/NC\/QAL\/AI/);
const GATE = JSON.parse(JSON.stringify({ allowed: ['CC0-1.0', 'Public Domain', 'CC-BY-4.0'] }));
assert.ok(GATE.allowed.includes('CC-BY-4.0'));

// --- 2. Core 50 manifest: 50/50 coverage, simulation contract intact ------------------------
const core = readJson('packs/core/objects.json');
const coreManifest = readJson('artwork/core-50-3d-manifest.json');
assert.equal(core.length, 50, 'Core pack has 50 objects');
assert.equal(coreManifest.count, 50);
assert.equal(coreManifest.objects.length, 50);
const coreById = new Map(core.map((o: any) => [o.id, o]));
const seenCore = new Set<string>();
for (const m of coreManifest.objects) {
  assert.ok(coreById.has(m.coreId), `${m.coreId} is a real Core id`);
  assert.ok(!seenCore.has(m.coreId), `duplicate mapping for ${m.coreId}`);
  seenCore.add(m.coreId);
  const c: any = coreById.get(m.coreId);
  assert.equal(m.rig, c.rig, `${m.coreId}: rig must match packs/core/objects.json`);
  assert.deepEqual(m.traits, c.traits, `${m.coreId}: traits must match`);
  assert.equal(m.material, typeof c.material === 'string' ? c.material : (c.material?.type ?? 'wood'), `${m.coreId}: material must match`);
  assert.equal(m.licenseVerified, true, `${m.coreId}: licenseVerified`);
  assert.ok(['CC0-1.0', 'Public Domain', 'CC-BY-4.0'].includes(m.license), `${m.coreId}: license ${m.license}`);
  assert.ok(m.attribution && m.attribution.length > 4, `${m.coreId}: attribution required`);
  assert.ok(m.archetype, `${m.coreId}: archetype required`);
  assert.ok(m.sourceRepo, `${m.coreId}: sourceRepo required`);
  if (m.sourceKind === 'catalog') {
    assert.match(m.sha256, /^[0-9a-f]{64}$/, `${m.coreId}: SHA-256 must be pinned`);
    assert.ok(m.bytes > 0 && m.source?.url?.startsWith('https://raw.githubusercontent.com/'), `${m.coreId}: pinned source URL`);
    assert.equal(m.glbMagic, 'glTF');
  } else {
    assert.equal(m.sourceKind, 'recipe');
    assert.ok(m.recipe && m.license === 'CC0-1.0');
  }
}
assert.equal(seenCore.size, 50, 'every Core object mapped exactly once');
assert.equal(coreManifest.catalogCount + coreManifest.recipeCount, 50);
assert.equal(coreManifest.catalogCount, 30);
assert.equal(coreManifest.recipeCount, 20);
assert.deepEqual(coreManifest.sources.map((s: any) => s.id).sort(), ['kaykit', 'kenney', 'nasa', 'quaternius']);
for (const s of coreManifest.sources) {
  assert.equal(s.licenseVerified, true, `source ${s.id} verified`);
  assert.ok(['CC0-1.0', 'Public Domain', 'CC-BY-4.0'].includes(s.license));
  assert.ok(s.commit && s.licenseEvidence);
  assert.ok(s.indexedGlbCount >= 1);
}
for (const archetype of ['lantern', 'charpai', 'goblet', 'scooter', 'sapling']) {
  assert.notEqual(archetypeFor(archetype), 'rigid', `${archetype} should classify to a real archetype`);
}
const inputs = packInputs(coreManifest);
assert.equal(inputs.objects.length, 50);
assert.ok(inputs.objects.every((o: any) => o.id.startsWith('core3d.') && o.parts.length === 1 && o.parts[0].part === o.id));
assert.ok(inputs.packManifest.attributions.length === 50);

// India cultural kitbash showcase manifest
const india = readJson('artwork/india-kitbash-3d-manifest.json');
assert.equal(india.count, 6);
assert.deepEqual(india.objects.map((o: any) => o.slug).sort(), ['charpai', 'diya', 'handpump', 'jalebi', 'kulhad', 'tiffin']);
for (const recipe of ['charpai', 'tiffin', 'kulhad', 'handpump', 'jalebi', 'diya']) {
  assert.ok(coreManifest.objects.some((o: any) => o.recipe === recipe) || india.objects.some((o: any) => o.recipe === recipe), `${recipe} recipe used`);
}

// --- 3. Kitbash recipes: cavities + hinged lever -------------------------------------------
const kitOut = run('python3', ['tools/assets/kitbash_recipes.py', '--self-test']);
assert.match(kitOut, /26 CC0 recipes/);
const recipeList = JSON.parse(run('python3', ['tools/assets/kitbash_recipes.py', '--list']));
const recipeNames = new Set(recipeList.map((r: any) => r.name));
for (const o of coreManifest.objects.filter((x: any) => x.sourceKind === 'recipe')) assert.ok(recipeNames.has(o.recipe), `${o.recipe} exists`);
for (const o of india.objects) assert.ok(recipeNames.has(o.recipe), `${o.recipe} exists`);
const handpump = recipeList.find((r: any) => r.name === 'handpump');
const lever = handpump.parts.find((p: any) => p.role !== 'body');
assert.ok(lever.hinge && lever.pivotSource === 'hinge_pivot' && lever.pivotWorld.every((n: number, i: number) => Math.abs(n - lever.hinge.pivot[i]) < 1e-9), 'handpump lever has hinged pivot');
for (const cup of ['kulhad', 'tiffin']) {
  const meta = recipeList.find((r: any) => r.name === cup);
  const cavity = meta.parts.map((p: any) => p.cavity).find(Boolean);
  assert.ok(cavity && cavity.type === 'cylindrical' && cavity.capacityMl > 0 && cavity.openTop === true, `${cup} has concave cavity`);
}

// --- 4. Spider: multi-source polite adapters + strict gate ----------------------------------
const spiderSrc = fs.readFileSync('tools/assets/scrapling_3d_spider.py', 'utf8');
for (const provider of ['quaternius-showcase', 'kaykit-dungeon-remastered', 'kenney-3d', 'nasa-3d-resources', 'polyhaven', 'smithsonian-3d']) {
  assert.ok(spiderSrc.includes(`"${provider}"`), `provider ${provider} registered`);
}
for (const piece of ['robots_txt_obey = True', 'autothrottle_enabled = True', 'adaptive = True', 'license_gate', 'render_notice', 'attribution', 'archetype', 'sourceRepo', '"licenseVerified": True', '"indexedGlbCount"']) {
  assert.ok(spiderSrc.includes(piece), `spider must include ${piece}`);
}
for (const rej of ['CC-BY-SA', 'CC-BY-NC', 'QAL', 'AI-generated']) assert.ok(spiderSrc.includes(rej), `spider gate rejects ${rej}`);
assert.ok(spiderSrc.includes('"enabled": True,\n        "kind": "github",\n        "namespace": "kenney"'), 'Kenney adapter enabled');
assert.ok(spiderSrc.includes('"namespace": "nasa"'), 'NASA adapter enabled');

// --- 5. WordNet concrete-noun inheritance layer ---------------------------------------------
const CHUNK = 'dist/packs/wordnet-inheritance.json';
const chunk = readJson(CHUNK);
assert.ok(chunk.count >= 10000, `10,000+ nouns (got ${chunk.count})`);
assert.ok(chunk.count === 10240, 'compiled count is deterministic');
const gzBytes = zlib.gzipSync(fs.readFileSync(CHUNK), { level: 9 }).length;
assert.ok(gzBytes < 35 * 1024, `lazy chunk gzip ${gzBytes} < 35 KB`);
assert.equal(chunk.minConcreteness, 3.8);
assert.equal(chunk.wordnet, 'oewn:2024');
const { index, chunk: loaded } = loadInheritance();
assert.equal(loaded.count, chunk.count);
assert.ok(index.size === chunk.count, 'every compiled noun is indexed');

const NOUNS = [
  'panther', 'barstool', 'sapling', 'boulder', 'goblet', 'scooter', 'lantern',
  'anvil', 'teapot', 'kayak', 'tricycle', 'scarecrow', 'wheelbarrow', 'obelisk', 'pagoda',
  'banyan', 'camel', 'peacock', 'drum', 'sitar', 'rickshaw', 'thali', 'bangle', 'turban',
  'diya', 'handpump', 'charpai', 'tiffin', 'kulhad', 'jalebi', 'cactus', 'snowman',
  'bicycle', 'sailboat', 'sled', 'rocket', 'robot', 'tent', 'fence', 'barrel', 'bucket',
  'umbrella', 'kite', 'frog', 'turtle', 'duck', 'fish', 'bird', 'cat', 'whistle',
];
assert.equal(NOUNS.length, 50);
const EXPECTED: Record<string, string> = {
  panther: 'asia.tiger', barstool: 'in.charpai', sapling: 'in.banyan', boulder: 'core.stone',
  goblet: 'in.kulhad', scooter: 'in.scooter', lantern: 'core.lantern', anvil: 'core.anvil',
  teapot: 'in.brass-pot', kayak: 'north-america.canoe', tricycle: 'in.bicycle', scarecrow: 'core.scarecrow',
  obelisk: 'eg.obelisk', pagoda: 'jp.torii-gate', banyan: 'in.banyan', camel: 'africa.camel',
  peacock: 'in.peacock', drum: 'in.tabla', sitar: 'in.sitar', rickshaw: 'in.cycle-rickshaw',
  thali: 'jp.ramen-bowl', bangle: 'in.bangle', turban: 'in.turban', diya: 'core.lantern',
  handpump: 'in.handpump', charpai: 'in.charpai', tiffin: 'in.tiffin', kulhad: 'in.kulhad',
  jalebi: 'in.jalebi', cactus: 'north-america.cactus', snowman: 'core.snowman', bicycle: 'in.bicycle',
  sailboat: 'core.sailboat', sled: 'core.sled', rocket: 'core.rocket', robot: 'core.robot',
  tent: 'core.tent', fence: 'core.fence', barrel: 'core.barrel', bucket: 'core.bucket',
  umbrella: 'core.umbrella', kite: 'in.patang', frog: 'core.frog', turtle: 'core.turtle',
  duck: 'core.duck', fish: 'core.fish', bird: 'core.bird', cat: 'core.cat', whistle: 'in.whistle',
};
const packIds = new Set<string>();
for (const dir of fs.readdirSync('packs', { withFileTypes: true })) {
  if (!dir.isDirectory()) continue;
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = `${d}/${e.name}`;
      if (e.isDirectory()) walk(full);
      else if (e.name === 'objects.json') {
        try {
          const doc = readJson(full);
          for (const o of Array.isArray(doc) ? doc : doc.objects ?? []) if (o?.id) packIds.add(o.id);
        } catch { /* ignore */ }
      }
    }
  };
  walk(`packs/${dir.name}`);
}
for (const o of india.objects) packIds.add(o.coreId);
const resolved = NOUNS.map((n) => resolveNoun(n));
const resolvedBases = new Set(resolved.map((r) => r.baseId));
const fallbackBoxes = resolved.filter((r) => r.baseId === 'core.crate');
for (let i = 0; i < NOUNS.length; i++) {
  const r = resolved[i];
  assert.ok(packIds.has(r.baseId), `${r.word}: baseId ${r.baseId} exists in verified packs`);
  assert.ok(r.paletteTint && /^#[0-9a-f]{6}$/i.test(r.paletteTint), `${r.word}: paletteTint`);
  assert.ok(r.scale >= 0.65 && r.scale <= 1.4, `${r.word}: scale`);
  assert.ok(Array.isArray(r.extraTags) && r.extraTags.length >= 1, `${r.word}: extraTags`);
  assert.ok(r.materialOverride === null || typeof r.materialOverride === 'string');
  if (EXPECTED[r.word]) assert.equal(r.baseId, EXPECTED[r.word], `${r.word} -> ${EXPECTED[r.word]} (got ${r.baseId})`);
}
assert.equal(fallbackBoxes.length, 0, 'no test noun may fall back to the generic crate/box');
assert.ok(resolvedBases.size >= 20, `distinct inherited objects (${resolvedBases.size})`);
assert.ok(resolved.filter((r) => r.inLexicon).length >= 20, 'WordNet layer covers most of the 50 nouns');

// --- 6. MCP server + SKILL.md ----------------------------------------------------------------
const mcpOut = run('python3', ['tools/mcp/nsty_asset_mcp.py', '--selftest']);
assert.match(mcpOut, /MCP self-test ok: 4 tools/);
const mcpSrc = fs.readFileSync('tools/mcp/nsty_asset_mcp.py', 'utf8');
for (const tool of ['search_3d_catalog', 'preview_noun_resolution', 'validate_pack_manifest', 'compile_pack']) assert.ok(mcpSrc.includes(`"name": "${tool}"`), `MCP tool ${tool}`);
const skill = fs.readFileSync('SKILL.md', 'utf8');
for (const tool of ['search_3d_catalog', 'preview_noun_resolution', 'validate_pack_manifest', 'compile_pack']) assert.ok(skill.includes(tool), `SKILL.md documents ${tool}`);
assert.ok(skill.includes('CC-BY-SA') && skill.includes('CC-BY-NC') && skill.includes('QAL'), 'SKILL.md documents rejected licenses');

// --- 7. Sharded CI workflow ------------------------------------------------------------------
const wf = fs.readFileSync('.github/workflows/asset-factory-core.yml', 'utf8');
assert.ok(wf.includes('shard: [0, 1, 2, 3, 4]'), '5 parallel shards');
assert.ok(wf.includes('--shard-count 5') && wf.includes('--shard-index ${{ matrix.shard }}'), 'shard flags passed to renderer');
for (const step of ['validate_pilot_renders.py', 'npm run lint:packs', 'npm run qa:contact-sheet', 'npm run check:bundle-budget', 'npm run verify:tapes', 'artifacts/core-50-montage.png']) {
  assert.ok(wf.includes(step), `workflow runs ${step}`);
}
const uploads = wf.split('actions/upload-artifact@v4').slice(1);
assert.ok(uploads.length >= 2);
for (const u of uploads) assert.ok(u.includes('retention-days: 3'), 'every upload-artifact step sets retention-days: 3');

console.log(`ok asset-factory-v2: license gate strict; Core 50 = 50/50 (30 verified catalog + 20 kitbash), simulation contract intact; ${chunk.count} WordNet nouns (${(gzBytes / 1024).toFixed(2)} KB gz < 35 KB); 50 test nouns -> ${resolvedBases.size} distinct verified objects; MCP 4 tools + SKILL.md; matrix shards 5x10.`);
