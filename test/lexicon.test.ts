// NSTY-205: 100-case table-driven parser tests + precedence, trie, routing index, suggestions.
// Run after `npm run build`: node test/lexicon.test.ts
import assert from 'node:assert';
import {
  CompressedTrie,
  Lexicon,
  buildRoutingIndex,
  coreEntries,
  createDefaultLexicon,
  GUEST_PACK,
  levenshtein,
  lookupRouting,
  normalizeWord,
  packRank,
  suggestWords,
  withinOneEdit,
} from '../dist/lexicon.js';
import type { LexEntry, ParseResult } from '../dist/lexicon.js';

interface Case {
  name: string;
  input: string;
  check: (r: ParseResult) => void;
}

const cases: Case[] = [];

// --- 46 core single-word nouns (no alias) ---
const entries = coreEntries();
for (const e of entries) {
  if (e.kind !== 'noun' || (e.aliases && e.aliases.length > 0)) continue;
  if (normalizeWord(e.word).includes(' ')) continue;
  cases.push({
    name: `noun:${e.word}`,
    input: e.word,
    check: (r) => {
      assert.equal(r.nouns.length, 1, `${e.word}: one noun`);
      assert.equal(r.nouns[0].canonical, e.word, `${e.word}: canonical`);
      assert.equal(r.nouns[0].packId, 'core', `${e.word}: core pack`);
      assert.equal(r.unknown.length, 0, `${e.word}: no unknown tokens`);
    },
  });
}
assert.equal(cases.length, 43, '43 core single-word nouns without aliases');

// --- 14 alias / native-script / normalization cases ---
const aliasCases: [string, string, string][] = [
  ['चाय', 'chai', 'chai'],
  ['chai', 'chai', 'chai'],
  ['पतंग', 'kite', 'kite'],
  ['patang', 'kite', 'kite'],
  ['दिया', 'lamp', 'lamp'],
  ['diya', 'lamp', 'lamp'],
  ['bike', 'bicycle', 'bicycle'],
  ['BICYCLE', 'bicycle', 'bicycle'],
  ['  Giant   ANVIL ', 'anvil', 'giant anvil'],
  ['CHAI', 'chai', 'chai'],
  ['पतंग ', 'kite', 'kite'],
  ['Diya', 'lamp', 'lamp'],
  ['wood', 'wood', 'wood'],
  ['umbrella', 'umbrella', 'umbrella'],
];
for (const [input, canonical, prompt] of aliasCases) {
  cases.push({
    name: `alias:${input}`,
    input,
    check: (r) => {
      assert.equal(r.nouns[0].canonical, canonical, `${input}: canonical ${canonical}`);
      assert.equal(r.canonicalPrompt, prompt, `${input}: canonicalPrompt ${prompt}`);
    },
  });
}

// --- 14 multi-word noun / mixed phrase cases ---
const multiCases: [string, string[], string][] = [
  ['rubber ball', ['rubber ball'], 'rubber ball'],
  ['iron ball', ['iron ball'], 'iron ball'],
  ['bridge plank', ['bridge plank'], 'bridge plank'],
  ['giant rubber ball', ['rubber ball'], 'giant rubber ball'],
  ['tiny iron ball', ['iron ball'], 'tiny iron ball'],
  ['flaming bridge plank', ['bridge plank'], 'flaming bridge plank'],
  ['heavy rubber ball', ['rubber ball'], 'heavy rubber ball'],
  ['flying iron ball', ['iron ball'], 'flying iron ball'],
  ['giant tiny rubber ball', ['rubber ball'], 'tiny rubber ball'],
  ['flaming fireproof bridge plank', ['bridge plank'], 'fireproof bridge plank'],
  ['chai cup', ['chai'], 'chai cup'],
  ['patang reel', ['kite'], 'patang reel'],
  ['wood crate', ['wood', 'crate'], 'wood crate'],
  ['stone tower', ['stone', 'tower'], 'stone tower'],
  ['rubber ball wood', ['rubber ball', 'wood'], 'rubber ball wood'],
  ['iron ball crate', ['iron ball', 'crate'], 'iron ball crate'],
  ['bridge plank stone', ['bridge plank', 'stone'], 'bridge plank stone'],
];
for (const [input, canon, prompt] of multiCases) {
  cases.push({
    name: `multi:${input}`,
    input,
    check: (r) => {
      assert.deepEqual(r.nouns.map((n) => n.canonical), canon, `${input}: canonical nouns`);
      assert.equal(r.canonicalPrompt, prompt, `${input}: canonicalPrompt`);
    },
  });
}

// --- 13 stacked-adjective and rightmost-wins conflict cases ---
const conflictCases: [string, string[], string][] = [
  ['giant tiny anvil', ['tiny'], 'tiny anvil'],
  ['tiny giant anvil', ['giant'], 'giant anvil'],
  ['giant heavy flaming anvil', ['giant', 'heavy', 'flaming'], 'giant heavy flaming anvil'],
  ['fireproof flammable wood', ['flammable'], 'flammable wood'],
  ['flammable fireproof wood', ['fireproof'], 'fireproof wood'],
  ['giant tiny heavy light flying anvil', ['light', 'flying'], 'light flying anvil'],
  ['giant giant anvil', ['giant'], 'giant anvil'],
  ['flaming fireproof wood', ['fireproof'], 'fireproof wood'],
  ['tiny flying balloon', ['tiny', 'flying'], 'tiny flying balloon'],
  ['heavy giant tiny crate', ['heavy', 'tiny'], 'heavy tiny crate'],
  ['giant tiny lamp', ['tiny'], 'tiny lamp'],
  ['giant flaming heavy crate', ['giant', 'flaming', 'heavy'], 'giant flaming heavy crate'],
  ['tiny light plane', ['tiny', 'light'], 'tiny light plane'],
];
for (const [input, adjs, prompt] of conflictCases) {
  cases.push({
    name: `conflict:${input}`,
    input,
    check: (r) => {
      assert.deepEqual(r.adjectives, adjs, `${input}: resolved adjectives`);
      assert.equal(r.canonicalPrompt, prompt, `${input}: canonicalPrompt`);
    },
  });
}

// --- 13 Levenshtein <= 1 typo suggestion cases ---
const typoCases: [string, string][] = [
  ['anvilx', 'anvil'],
  ['wod', 'wood'],
  ['chaj', 'chai'],
  ['crat', 'crate'],
  ['ston', 'stone'],
  ['ballon', 'balloon'],
  ['rop', 'rope'],
  ['kettl', 'kettle'],
  ['wago', 'wagon'],
  ['bicycl', 'bicycle'],
  ['lanternx', 'lantern'],
  ['snoman', 'snowman'],
  ['umbrell', 'umbrella'],
];
for (const [input, want] of typoCases) {
  cases.push({
    name: `typo:${input}`,
    input,
    check: (r) => {
      assert.ok(r.unknown.includes(input), `${input}: unknown token recorded`);
      const sug = r.suggestions.find((s) => s.token === input)!.suggestions;
      assert.ok(sug.includes(want), `${input}: suggests ${want} (got ${sug.join(',')})`);
      assert.ok(levenshtein(input, want) <= 1, `${input}: edit distance <= 1`);
    },
  });
}

assert.equal(cases.length, 100, 'table-driven parser suite has exactly 100 cases');
for (const c of cases) {
  const lex = createDefaultLexicon();
  c.check(lex.parse(c.input));
}
console.log(`ok lexicon: ${cases.length} table-driven parser cases passed`);

// --- Compressed radix trie: longest prefix + exact lookup ---
{
  const trie = new CompressedTrie();
  const mk = (w: string): LexEntry => ({ word: w, packId: 'core', kind: 'noun' });
  trie.insert('rub', mk('rub'));
  trie.insert('rubber', mk('rubber'));
  trie.insert('rubber ball', mk('rubber ball'));
  assert.equal(trie.lookup('rub')!.length, 1);
  assert.equal(trie.lookup('rubber ball')![0].word, 'rubber ball');
  assert.equal(trie.lookup('rubbery'), undefined);
  const lp = trie.longestPrefix('rubber ball and more', 0)!;
  assert.equal(lp.length, 'rubber ball'.length);
  assert.deepEqual(trie.keys(), ['rub', 'rubber', 'rubber ball']);
}

// --- Levenshtein / suggestion helpers ---
{
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(levenshtein('', 'abc'), 3);
  assert.ok(withinOneEdit('anvil', 'anvilx'));
  assert.ok(withinOneEdit('anvil', 'anvl'));
  assert.ok(!withinOneEdit('anvil', 'anvilll'));
  assert.deepEqual(suggestWords('anvilx', ['anvil', 'anchor', 'wood']), ['anvil']);
}

// --- Pack precedence: Active Country > Active Continent > Core ---
{
  assert.ok(packRank('country:in', { country: 'in' }) > packRank('continent:asia', { continent: 'asia' }));
  assert.ok(packRank('continent:asia', { continent: 'asia' }) > packRank('core'));
  assert.ok(packRank('core') > packRank('country:in'));
  const custom: LexEntry[] = [
    { word: 'chai', kind: 'noun', packId: 'core' },
    { word: 'chai', kind: 'noun', packId: 'continent:asia', canonical: 'masala chai' },
    { word: 'chai', kind: 'noun', packId: 'country:in', canonical: 'cutting chai' },
  ];
  const lex = new Lexicon(custom);
  assert.equal(lex.parse('chai', { country: 'in', continent: 'asia' }).nouns[0].packId, 'country:in');
  assert.equal(lex.parse('chai', { country: 'in', continent: 'asia' }).nouns[0].canonical, 'cutting chai');
  assert.equal(lex.parse('chai', { continent: 'asia' }).nouns[0].packId, 'continent:asia');
  assert.equal(lex.parse('chai', {}).nouns[0].packId, 'core');
  const idx = buildRoutingIndex(custom, { country: 'in', continent: 'asia' });
  assert.equal(lookupRouting(idx, 'chai'), 'country:in');
  const idxDefault = buildRoutingIndex(custom);
  assert.equal(lookupRouting(idxDefault, 'chai'), 'core');
}

// --- Build-time word -> packId routing index for the core lexicon ---
{
  const idx = buildRoutingIndex(coreEntries());
  assert.equal(lookupRouting(idx, 'wood'), 'core');
  assert.equal(lookupRouting(idx, 'चाय'), 'core');
  assert.equal(lookupRouting(idx, 'chai'), 'core');
  assert.equal(lookupRouting(idx, 'patang'), 'core');
  assert.equal(lookupRouting(idx, 'rubber ball'), 'core');
  assert.equal(lookupRouting(idx, 'not-a-word'), undefined);
  const sortedWords = Object.keys(idx.words);
  assert.deepEqual(sortedWords, [...sortedWords].sort(), 'routing index words are sorted');
  assert.ok(Object.values(idx.words).every((i) => i >= 0 && i < idx.packs.length), 'pack indices valid');
  assert.ok(idx.packs.includes('core'));
}

// --- Guest pack source for lazy loading ---
{
  assert.equal(GUEST_PACK.packId, 'guest');
  assert.ok(GUEST_PACK.entries.some((e) => e.word === 'lotus'));
  assert.ok(GUEST_PACK.parts.length >= 1);
}
console.log('ok lexicon: trie, suggestions, precedence, routing index, guest pack');
