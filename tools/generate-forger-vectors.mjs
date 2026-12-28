// NSTY-602: writes the shared 500-phrase golden vector table for TS + Rust forger parity.
import fs from 'node:fs';
import { forgePhrase } from '../dist/world/forger.js';

const fixed = [
  'frozen metallic swamp', 'low-g monsoon canyon', 'volcanic vacuum desert', 'earth', 'heavy stormy ocean',
  'burning icy desert', 'windy metallic canyon', 'low-g ocean swamp', 'frozen vacuum', 'heavy burning volcanic',
];
const adj = ['frozen', 'icy', 'volcanic', 'burning', 'low-g', 'heavy', 'vacuum', 'stormy', 'windy', 'monsoon', 'ocean', 'swamp', 'desert', 'canyon', 'metallic', 'quiet', 'ancient', 'crystal', 'rusty', 'hollow', 'golden', 'silent', 'fractal', 'distant', 'restless', 'molten', 'shattered', 'misty', 'electric', 'dusty'];
const nouns = ['swamp', 'canyon', 'desert', 'ocean', 'moon', 'planet', 'world', 'island', 'tundra', 'forest', 'ridge', 'basin', 'plateau', 'harbor', 'glacier', 'crater', 'atoll', 'steppe', 'marsh', 'reef', 'dune', 'valley', 'spire', 'abyss', 'delta', 'plain'];
const verbs = ['forged', 'drifting', 'sleeping', 'singing', 'falling', 'rising', 'bending', 'glowing', 'hidden', 'broken'];
let state = 0x602c0de;
function rnd() { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state; }
const vectors = [];
for (const phrase of fixed) vectors.push(phrase);
while (vectors.length < 500) {
  const mode = rnd() % 4;
  let p = '';
  if (mode === 0) p = `${adj[rnd() % adj.length]} ${nouns[rnd() % nouns.length]}`;
  else if (mode === 1) p = `${adj[rnd() % adj.length]} ${adj[rnd() % adj.length]} ${nouns[rnd() % nouns.length]}`;
  else if (mode === 2) p = `${verbs[rnd() % verbs.length]} ${adj[rnd() % adj.length]} ${nouns[rnd() % nouns.length]}`;
  else p = `${adj[rnd() % adj.length]}-${nouns[rnd() % nouns.length]} ${adj[rnd() % adj.length]} ${nouns[rnd() % nouns.length]} #${rnd() % 1000}`;
  if (!vectors.includes(p)) vectors.push(p);
}
const out = {
  schemaVersion: 1,
  generatedBy: 'tools/generate-forger-vectors.mjs',
  algorithm: 'fnv1a32 + fmix32 integer streams',
  vectors: vectors.map((phrase) => {
    const f = forgePhrase(phrase);
    return { phrase, worldId: f.worldId, keywords: f.keywords, skyToken: f.skyToken, surfaceToken: f.surfaceToken, config: f.config };
  }),
};
fs.writeFileSync('cases/forger_vectors.json', JSON.stringify(out, null, 1) + '\n');
console.log(`wrote cases/forger_vectors.json (${out.vectors.length} vectors, ${fs.statSync('cases/forger_vectors.json').size} bytes)`);
