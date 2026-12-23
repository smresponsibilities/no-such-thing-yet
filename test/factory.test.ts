// NSTY-303: offline draft-pack tests (3 mocked batches) + zero-AI-SDK static dependency check.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildPromptSchema, loadVocabulary, validateCandidate, draftPack, mockCandidates } from '../tools/draft-pack.mjs';
import { CODES } from '../tools/lint-packs.mjs';

// Closed vocabulary schema is complete.
const vocab = loadVocabulary();
assert.equal(vocab.parts.length, 120, 'closed vocabulary lists all 120 parts');
assert.equal(vocab.palette.length, 24, 'closed vocabulary lists 24 palette tokens');
assert.equal(vocab.traits.length, 9, 'closed vocabulary lists valid traits');
assert.ok(vocab.rigs.includes('wheeled_2') && vocab.rigs.includes('rigid'), 'rig templates listed');
assert.ok(vocab.parts.every((p: any) => p.id.startsWith('core.') && p.sockets.length >= 1), 'every part lists anchor sockets');
const prompt = buildPromptSchema();
assert.ok(prompt.system.includes('ONLY') && prompt.user.length > 0 && prompt.schema.type === 'array', 'system/user prompt schema is built');
assert.ok(JSON.stringify(prompt.schema).includes('core.wheel-wood') && JSON.stringify(prompt.schema).includes('wood_primary'), 'schema embeds closed part/palette enums');

// Batch 1: valid draft object is accepted and normalized.
const valid = validateCandidate({
  pack: 'draft',
  name: 'Clay Lantern',
  traits: ['flammable'],
  material: 'organic',
  parts: [
    { part: 'core.container-jar', pos: [0, 0], color: 'accent_warm', socket: 'socket_base' },
    { part: 'core.flame-small', pos: [0, -18], color: 'flame_core', socket: 'socket_flame', scale: 0.6 },
  ],
});
assert.equal(valid.accepted, true, 'valid candidate accepted: ' + JSON.stringify(valid.errors));
assert.equal(valid.normalized.id, 'draft.clay-lantern', 'id normalized to namespaced slug');
assert.equal(valid.normalized.schemaVersion, 1);
assert.equal(valid.normalized.license, 'CC0-1.0');
assert.equal(valid.normalized.parts.length, 2);

// Batch 2: hallucinated part id is rejected with PART_UNKNOWN.
const hallucinated = validateCandidate({
  pack: 'draft',
  name: 'Quantum Flux Box',
  parts: [{ part: 'core.quantum-flux-capacitor', pos: [0, 0], color: 'metal_dark' }],
});
assert.equal(hallucinated.accepted, false, 'hallucinated part rejected');
assert.ok(hallucinated.errors.some((e: any) => e.code === CODES.PART_UNKNOWN), 'hallucinated part reports PART_UNKNOWN: ' + JSON.stringify(hallucinated.errors));

// Batch 3: trademarked noun is rejected with TRADEMARK_DENYLIST.
const trademarked = validateCandidate({
  pack: 'draft',
  name: 'Mario Kart',
  aliases: ['mario kart'],
  parts: [{ part: 'core.hull-cart', pos: [0, 0], color: 'accent_warm' }],
});
assert.equal(trademarked.accepted, false, 'trademarked candidate rejected');
assert.ok(trademarked.errors.some((e: any) => e.code === CODES.TRADEMARK_DENYLIST), 'trademark reports TRADEMARK_DENYLIST: ' + JSON.stringify(trademarked.errors));

// CLI --mock: valid accepted, bad quarantined into rejection report.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nsty-draft-'));
try {
  const out = path.join(tmp, 'draft-pack.json');
  const rej = path.join(tmp, 'rejections.json');
  const cli = spawnSync(process.execPath, ['tools/draft-pack.mjs', '--mock', '--out', out, '--rejections', rej], { encoding: 'utf8' });
  assert.notEqual(cli.status, 0, 'mock run reports quarantined rejects via non-zero exit');
  assert.ok(cli.stdout.includes('1 accepted') && cli.stdout.includes('2 quarantined'), 'mock summary: ' + cli.stdout);
  assert.ok(cli.stdout.includes(CODES.PART_UNKNOWN) && cli.stdout.includes(CODES.TRADEMARK_DENYLIST), 'diagnostics name both rejection codes');
  const accepted = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(accepted.length, 1, 'only the valid mock object is emitted');
  assert.equal(accepted[0].id, 'draft.clay-lantern');
  const rejected = JSON.parse(fs.readFileSync(rej, 'utf8'));
  assert.equal(rejected.rejected.length, 2, 'two rejected entries quarantined');
  assert.deepEqual(rejected.rejected.map((r: any) => r.errors[0].code).sort(), [CODES.PART_UNKNOWN, CODES.TRADEMARK_DENYLIST].sort());
  // Accepted draft still passes lint:packs (clean human-review-ready pack JSON).
  const lint = spawnSync(process.execPath, ['tools/lint-packs.mjs', out], { encoding: 'utf8' });
  assert.equal(lint.status, 0, 'accepted draft passes lint:packs: ' + lint.stdout);
  // All 3 mock candidates route correctly through draftPack.
  const mock = draftPack({ candidates: mockCandidates(), outPath: null, rejectPath: null });
  assert.equal(mock.accepted.length, 1);
  assert.equal(mock.rejected.length, 2);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

// Static dependency test: zero AI/LLM SDK packages in runtime dependencies or dist/.
const AI_SDK_RE = /(^|\/)(openai|@anthropic-ai|anthropic|@google\/generative-ai|@google\/genai|generative-ai|huggingface|@huggingface|langchain|@langchain|cohere|ollama|replicate|ai-sdk|\bai\b|mistral|groq|together-ai|perplexity)/i;
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
assert.equal(pkg.dependencies, undefined, 'package.json has no runtime dependencies');
for (const [name] of Object.entries(pkg.devDependencies ?? {})) {
  assert.ok(!AI_SDK_RE.test(name), `devDependency ${name} is not an AI/LLM SDK`);
}
const walk = (dir: string, out: string[] = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (/\.(ts|js|mjs)$/.test(e.name)) out.push(full);
  }
  return out;
};
const runtimeFiles = [...walk('src'), ...walk('dist')];
for (const f of runtimeFiles) {
  const src = fs.readFileSync(f, 'utf8');
  assert.ok(!/from\s+['"](openai|@anthropic-ai|anthropic|@google\/generative-ai|@google\/genai|huggingface|@huggingface|langchain|@langchain|cohere|ollama|replicate|ai)['"]/.test(src), `${f} does not import an AI SDK`);
  assert.ok(!/tools\/draft-pack/.test(src), `${f} never imports the build-time draft-pack tool`);
  assert.ok(!/api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com/.test(src), `${f} has no AI API endpoint`);
}
// dist-itch / forge assets are separate from the build-time tool.
const draftSrc = fs.readFileSync('tools/draft-pack.mjs', 'utf8');
assert.ok(!/from\s+['"](openai|anthropic|@google\/generative-ai|huggingface|langchain|cohere|ollama)/.test(draftSrc), 'draft-pack has zero AI SDK imports');
console.log(`ok factory: closed vocabulary (120 parts/24 tokens/9 traits), 3 mock batches route correctly, zero AI SDKs in runtime deps/src/dist (${runtimeFiles.length} files scanned)`);
