// NSTY-403.2: multilingual aliases + precedence (Active Country > Active Continent > Core),
// real India/jp/br/us/eg packs, and lazy pack loading into the guest scratch atlas.
// Run after `npm run build` + `npm run build:packs`: node test/multilingual.test.ts
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDefaultLexicon, Lexicon, packRank } from '../dist/lexicon.js';
import type { LexEntry } from '../dist/lexicon.js';
import { GuestScratchAtlas } from '../dist/renderer/atlas-cache.js';
import { PackLoader } from '../dist/region-packs.js';
import { WorkerCore } from '../dist/worker/sim-worker.js';
import { FrameBridge } from '../dist/worker/bridge.js';
import { MockAdapter } from '../dist/worker/mock-adapter.js';

const baseUrl = new URL('../dist/', import.meta.url).href;
async function fileFetch(url: string) {
  const file = fileURLToPath(url);
  if (!fs.existsSync(file)) {
    return {
      ok: false,
      status: 404,
      async json(): Promise<any> { throw new Error('404'); },
      async arrayBuffer(): Promise<ArrayBuffer> { return new ArrayBuffer(0); },
    };
  }
  const buf = fs.readFileSync(file);
  return {
    ok: true,
    status: 200,
    async json(): Promise<any> { return JSON.parse(buf.toString('utf8')); },
    async arrayBuffer(): Promise<ArrayBuffer> {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    },
  };
}

// --- 1. Core-only default: country packs are NOT active unless asked ---
const lexicon = createDefaultLexicon();
const scratch = new GuestScratchAtlas();
const loader = new PackLoader(lexicon, scratch, fileFetch, baseUrl);
{
  assert.equal(lexicon.parse('chai', {}).nouns[0].packId, 'core');
  assert.equal(lexicon.parse('चाय', {}).nouns[0].canonical, 'chai');
  assert.equal(lexicon.parse('lotus', {}).unknown.length, 1, 'lotus unknown before any pack loads');
  assert.equal(lexicon.parse('campfire', {}).nouns[0].packId, 'core');
}

// --- 2. Continent pack precedence: continent > core ---
{
  const info = await loader.load('earth/north_america');
  assert.equal(info.entries, 10);
  assert.ok(info.atlas && info.atlas.loaded, 'continent atlas lazy-loaded');
  assert.equal(info.atlas!.parts, 24, 'north_america atlas contains its 24 kit parts');
  assert.equal(lexicon.parse('campfire', { continent: 'north_america' }).nouns[0].packId, 'continent:north_america');
  assert.equal(lexicon.parse('campfire', {}).nouns[0].packId, 'core', 'core wins when continent is not active');
  assert.equal(lexicon.parse('campfire', { continent: 'europe' }).nouns[0].packId, 'core');
  assert.equal(info.cached, false);
  assert.equal((await loader.load('earth/north_america')).cached, true, 'second load is cached');
}

// --- 3. Flagship India pack: Hinglish + Devanagari aliases, country > continent > core ---
{
  const asia = await loader.load('earth/asia');
  assert.equal(asia.entries, 10);
  assert.equal(lexicon.parse('banyan', { continent: 'asia' }).nouns[0].packId, 'continent:asia');
  const info = await loader.load('earth/asia/in');
  assert.equal(info.entries, 42, 'India pack contributes 42 object entries');
  assert.ok(info.atlas && info.atlas.loaded, 'India atlas lazy-loaded');
  assert.ok(info.atlas!.width > 0 && info.atlas!.height > 0 && info.atlas!.parts > 0 && info.atlas!.bytes > 0);
  assert.equal(info.cached, false);
  const inCtx = { country: 'in', continent: 'asia' };

  // Required Hinglish + Devanagari aliases.
  for (const word of ['chai', 'चाय', 'cutting chai', 'tea']) {
    const r = lexicon.parse(word, inCtx);
    assert.equal(r.nouns[0].packId, 'country:in', `${word}: India wins when active`);
    assert.equal(r.nouns[0].canonical, 'masala chai', `${word}: canonical masala chai`);
  }
  for (const word of ['diya', 'दीया', 'deepak']) {
    const r = lexicon.parse(word, inCtx);
    assert.equal(r.nouns[0].packId, 'country:in', `${word}: India diya`);
    assert.equal(r.nouns[0].canonical, 'diya');
  }
  for (const word of ['patang', 'पतंग']) {
    const r = lexicon.parse(word, inCtx);
    assert.equal(r.nouns[0].packId, 'country:in', `${word}: India patang`);
    assert.equal(r.nouns[0].canonical, 'patang');
  }
  for (const word of ['auto', 'riksha', 'ऑटो']) {
    const r = lexicon.parse(word, inCtx);
    assert.equal(r.nouns[0].packId, 'country:in', `${word}: India auto`);
    assert.equal(r.nouns[0].canonical, 'auto rickshaw');
  }
  const expected: [string, string][] = [
    ['charpai', 'charpai'], ['kulhad', 'kulhad'], ['tiffin', 'tiffin'], ['lathi', 'lathi'],
    ['banyan', 'banyan'], ['monsoon', 'monsoon cloud'], ['jalebi', 'jalebi'], ['samosa', 'samosa'],
    ['tabla', 'tabla'], ['peacock', 'peacock'], ['elephant', 'elephant'], ['cricket_bat', 'cricket bat'],
    ['coconut', 'coconut'], ['marigold', 'marigold'], ['pushpaka_vimana', 'pushpaka vimana'],
    ['handpump', 'handpump'], ['cycle_rickshaw', 'cycle rickshaw'], ['brass_pot', 'brass pot'],
    ['कुल्हड़', 'kulhad'], ['जलेबी', 'jalebi'], ['समोसा', 'samosa'], ['तबला', 'tabla'],
    ['मोर', 'peacock'], ['हाथी', 'elephant'], ['बल्ला', 'cricket bat'], ['नारियल', 'coconut'],
    ['गेंदा', 'marigold'], ['पुष्पक विमान', 'pushpaka vimana'], ['हैंडपंप', 'handpump'],
    ['साइकिल रिक्शा', 'cycle rickshaw'], ['पीतल का घड़ा', 'brass pot'],
  ];
  for (const [word, canonical] of expected) {
    const r = lexicon.parse(word, inCtx);
    assert.equal(r.nouns[0].packId, 'country:in', `${word}: resolves in India`);
    assert.equal(r.nouns[0].canonical, canonical, `${word}: canonical ${canonical}`);
    assert.equal(r.unknown.length, 0, `${word}: no unknown tokens`);
  }

  // Stacked adjectives + country noun.
  const req = lexicon.parse('giant flaming auto rickshaw', inCtx);
  assert.deepEqual(req.adjectives, ['giant', 'flaming']);
  assert.equal(req.nouns[0].packId, 'country:in');
  assert.equal(req.canonicalPrompt, 'giant flaming auto rickshaw');

  // Active Country > Active Continent: banyan + auto rickshaw exist in both asia and India.
  assert.equal(lexicon.parse('banyan', inCtx).nouns[0].packId, 'country:in');
  assert.equal(lexicon.parse('banyan', { continent: 'asia' }).nouns[0].packId, 'continent:asia');
  assert.equal(lexicon.parse('auto rickshaw', inCtx).nouns[0].packId, 'country:in');
  const asiaOnly = lexicon.parse('auto rickshaw', { continent: 'asia' });
  assert.equal(asiaOnly.nouns[0].packId, 'continent:asia');
  assert.equal(asiaOnly.nouns[0].canonical, 'auto rickshaw');
  // Active Continent > Core: north_america campfire still wins inside continent context.
  assert.ok(packRank('country:in', inCtx) > packRank('continent:asia', inCtx));
  assert.ok(packRank('continent:asia', inCtx) > packRank('core', inCtx));

  // Inactive country pack never shadows core: India's alias "kite" only wins when India is active.
  assert.equal(lexicon.parse('kite', {}).nouns[0].packId, 'core');
  assert.equal(lexicon.parse('kite', inCtx).nouns[0].packId, 'country:in');
  assert.equal(lexicon.parse('kite', inCtx).nouns[0].canonical, 'patang');
  // India aliases do not leak into a different country's context.
  assert.equal(lexicon.parse('chai', { country: 'jp' }).nouns[0].packId, 'core');
  // Earth packs reuse the core atlas: loading them must not consume guest scratch cells.
  assert.equal(scratch.used, 0, 'earth packs do not allocate guest scratch atlas cells');
}

// --- 4. Global starter packs: native + Romanized aliases ---
{
  const jp = await loader.load('earth/asia/jp');
  assert.equal(jp.entries, 10);
  const jpCtx = { country: 'jp', continent: 'asia' };
  assert.equal(lexicon.parse('ラーメン', jpCtx).nouns[0].canonical, 'ramen bowl');
  assert.equal(lexicon.parse('ramen', jpCtx).nouns[0].packId, 'country:jp');
  assert.equal(lexicon.parse('鳥居', jpCtx).nouns[0].canonical, 'torii gate');
  assert.equal(lexicon.parse('sword', jpCtx).nouns[0].canonical, 'katana');
  assert.equal(lexicon.parse('ramen', {}).nouns[0].packId, 'country:jp', 'sole loaded pack match resolves even when inactive');

  const br = await loader.load('earth/south_america/br');
  assert.equal(br.entries, 10);
  const brCtx = { country: 'br', continent: 'south_america' };
  for (const word of ['football', 'futebol', 'bola', 'soccer ball']) {
    const r = lexicon.parse(word, brCtx);
    assert.equal(r.nouns[0].packId, 'country:br', `${word}: Brazil`);
    assert.equal(r.nouns[0].canonical, 'football', `${word}: canonical football`);
  }
  assert.equal(lexicon.parse('surdo', brCtx).nouns[0].canonical, 'carnival drum');
  assert.equal(lexicon.parse('coqueiro', brCtx).nouns[0].canonical, 'palm tree');
  // Football disambiguation: synthetic core + continent + country entries -> active country wins.
  {
    const entries: LexEntry[] = [
      { word: 'football', kind: 'noun', packId: 'core', canonical: 'football' },
      { word: 'football', kind: 'noun', packId: 'continent:south_america', canonical: 'football' },
      { word: 'football', kind: 'noun', packId: 'country:br', canonical: 'football' },
    ];
    const lex = new Lexicon(entries);
    assert.equal(lex.parse('football', { country: 'br', continent: 'south_america' }).nouns[0].packId, 'country:br');
    assert.equal(lex.parse('football', { continent: 'south_america' }).nouns[0].packId, 'continent:south_america');
    assert.equal(lex.parse('football', {}).nouns[0].packId, 'core');
    assert.equal(lex.parse('football', { country: 'us' }).nouns[0].packId, 'core');
  }

  const us = await loader.load('earth/north_america/us');
  assert.equal(us.entries, 10);
  const usCtx = { country: 'us', continent: 'north_america' };
  assert.equal(lexicon.parse('hotdog', usCtx).nouns[0].canonical, 'hot dog');
  assert.equal(lexicon.parse('yellow bus', usCtx).nouns[0].canonical, 'school bus');
  assert.equal(lexicon.parse('skateboard', usCtx).nouns[0].packId, 'country:us');

  const eg = await loader.load('earth/africa/eg');
  assert.equal(eg.entries, 10);
  const egCtx = { country: 'eg', continent: 'africa' };
  assert.equal(lexicon.parse('هرم', egCtx).nouns[0].canonical, 'pyramid block');
  assert.equal(lexicon.parse('felucca', egCtx).nouns[0].canonical, 'felucca boat');
  assert.equal(lexicon.parse('papyrus', egCtx).nouns[0].packId, 'country:eg');

  assert.ok(loader.loadedPacks().includes('earth/asia/jp'));
  assert.ok(loader.loadedPacks().includes('earth/africa/eg'));
  assert.equal(scratch.used, 0, 'starter packs never touch guest scratch');
}

// --- 5. Lazy guest scratch pack: fetched on demand, stamps one scratch cell ---
{
  const lex = createDefaultLexicon();
  const guestScratch = new GuestScratchAtlas();
  guestScratch.alloc(64, 64); // main.ts keeps one guest glyph cell resident
  const gl = new PackLoader(lex, guestScratch, fileFetch, baseUrl);
  assert.equal(lex.parse('lotus', {}).unknown.length, 1);
  const first = await gl.load('guest');
  assert.equal(first.cached, false);
  assert.equal(first.parts, 1, 'guest pack declares one scratch part');
  assert.equal(guestScratch.used, 2, 'guest scratch allocated the lazy pack glyph cell');
  const second = await gl.load('guest');
  assert.equal(second.cached, true);
  assert.equal(guestScratch.used, 2, 'cached load does not reallocate');
  const r = lex.parse('giant lotus', {});
  assert.equal(r.nouns[0].packId, 'guest');
  assert.equal(r.nouns[0].canonical, 'lotus');
  assert.ok(gl.loadedPacks().includes('guest'));
}

// --- 6. Worker register-pack ordering: packs posted before init are applied once ready ---
{
  const applied: string[] = [];
  class PackMockAdapter extends MockAdapter {
    override registerPack(json: string): number {
      applied.push(json);
      return 1;
    }
  }
  const indiaBundle = JSON.stringify(JSON.parse(fs.readFileSync('dist/packs/earth/asia/in/pack.json', 'utf8')));
  let resolveFactory!: (a: MockAdapter) => void;
  let handler: ((msg: any) => void) | null = null;
  const core = new WorkerCore(
    (msg) => { if (msg.type === 'ready') handler?.(msg); },
    () => new Promise<MockAdapter>((res) => { resolveFactory = res; }),
  );
  const bridge = new FrameBridge(
    { postMessage: (msg: any) => core.handleMessage(msg), setHandler: (h: any) => (handler = h) } as any,
    { seed: 42 },
  );
  bridge.start();
  bridge.registerPack(indiaBundle);
  assert.equal(applied.length, 0, 'pack waits for the adapter');
  resolveFactory(new PackMockAdapter(42, undefined));
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(applied.length, 1, 'queued pack applied after init');
  assert.equal(applied[0], indiaBundle);
  assert.equal(bridge.isReady, true);
  bridge.registerPack('{"objects":[],"aliases":{}}');
  assert.equal(applied.length, 2, 'later packs register immediately');
}

console.log('ok multilingual: India 42-object Hinglish/Devanagari aliases, country > continent > core precedence, jp/br/us/eg packs, lazy guest scratch pack, worker register-pack queue');
