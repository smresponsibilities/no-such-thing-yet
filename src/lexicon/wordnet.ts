// Lazy in-game WordNet concrete-noun index (dist/packs/wordnet-inheritance.json).
// Decodes the compact front-coded schema v2 chunk (10,240 nouns) in the browser and
// resolves any concrete noun to an inherited visual profile. Unknown words fall back
// to deterministic keyword rules so they never become generic boxes.

export interface ResolvedVisual {
  word: string;
  matched: string | null;
  baseId: string;
  archetype: string | null;
  paletteTint: string;
  scale: number;
  extraTags: string[];
  materialOverride: string | null;
  inLexicon: boolean;
  source: 'wordnet-inheritance' | 'keyword-fallback';
}

export interface WordnetIndex {
  words: Map<string, ResolvedVisual>;
  count: number;
  minConcreteness: number;
  wordnet: string;
  profiles: number;
}

interface ChunkV2 {
  schemaVersion?: number;
  count?: number;
  minConcreteness?: number;
  wordnet?: string;
  bases: string[];
  tints: string[];
  materials: string[];
  tagSets: string[][];
  profiles: number[][];
  groups: [number, string][] | { profile: number; words: string }[];
}

const TINTS = ['#f4a261', '#e76f51', '#2a9d8f', '#e9c46a', '#8ab17d', '#6d597a', '#b56576', '#4d908e', '#f28482', '#84a59d', '#ffb703', '#90be6d'];

const FALLBACK_RULES: [RegExp, string, string, string | null][] = [
  [/\b(barstool|chair|stool|bench|sofa|couch|charpai|bed|cot)\b/, 'in.charpai', 'furniture', 'wood'],
  [/\b(sapling|banyan|tree|shrub|bush|plant|fern)\b/, 'in.banyan', 'foliage', 'wood'],
  [/\b(goblet|cup|mug|kulhad|chalice|glass)\b/, 'in.kulhad', 'container', 'clay'],
  [/\b(scooter|moped|motorbike)\b/, 'in.scooter', 'wheeled', 'metal'],
  [/\b(handpump|hand pump|pump|faucet|tap)\b/, 'in.handpump', 'tool', 'metal'],
  [/\b(jalebi|sweets|dessert)\b/, 'in.jalebi', 'food', null],
  [/\b(tiffin|lunchbox|container)\b/, 'in.tiffin', 'container', 'metal'],
  [/\b(thali|platter|plate|tray)\b/, 'jp.ramen-bowl', 'container', 'ceramic'],
  [/\b(sitar|lute|guitar)\b/, 'in.sitar', 'instrument', 'wood'],
  [/\b(diya|lantern|oil lamp)\b/, 'core.lantern', 'structure', 'metal'],
  [/\b(sled|sleigh|toboggan)\b/, 'core.sled', 'wheeled', 'wood'],
  [/\b(robot|android|cyborg)\b/, 'core.robot', 'biped', 'metal'],
  [/\b(snowman)\b/, 'core.snowman', 'biped', 'snow'],
  [/\b(bucket|pail)\b/, 'core.bucket', 'container', 'metal'],
  [/\b(crate|box|cart|wagon|barrel|battery|fan|balloon|bucket)\b/, 'core.crate', 'structure', 'wood'],
];

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function normalizeNoun(input: string): string {
  return input.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, '').replace(/\s+/g, ' ');
}

function expandFrontCoded(fc: string): string[] {
  const out: string[] = [];
  let prev = '';
  for (const token of fc.split(' ')) {
    const sep = token.indexOf(':');
    if (sep < 0) continue;
    const prefixLen = Number(token.slice(0, sep));
    const word = prev.slice(0, prefixLen) + token.slice(sep + 1);
    out.push(word);
    prev = word;
  }
  return out;
}

/** Decode the compiled chunk. Accepts a JSON string or parsed object. */
export function decodeWordnetChunk(input: string | ChunkV2): WordnetIndex {
  const chunk: ChunkV2 = typeof input === 'string' ? (JSON.parse(input) as ChunkV2) : input;
  const words = new Map<string, ResolvedVisual>();
  if (Array.isArray(chunk.groups) && Array.isArray(chunk.profiles) && Array.isArray(chunk.bases)) {
    for (const g of chunk.groups) {
      if (!Array.isArray(g)) continue;
      const [profileIdx, fc] = g as [number, string];
      const p = chunk.profiles[profileIdx];
      if (!p || typeof fc !== 'string') continue;
      const [baseIdx, tintIdx, scale100, matIdx, tagIdx] = p;
      const baseId = chunk.bases[baseIdx];
      const visual: Omit<ResolvedVisual, 'word' | 'matched'> = {
        baseId,
        archetype: null,
        paletteTint: chunk.tints[tintIdx] ?? TINTS[tintIdx % TINTS.length] ?? '#f4a261',
        scale: (scale100 ?? 100) / 100,
        extraTags: [...(chunk.tagSets?.[tagIdx] ?? [])],
        materialOverride: chunk.materials?.[matIdx] ?? null,
        inLexicon: true,
        source: 'wordnet-inheritance',
      };
      for (const word of expandFrontCoded(fc)) words.set(word, { word, matched: word, ...visual });
    }
  }
  return {
    words,
    count: chunk.count ?? words.size,
    minConcreteness: chunk.minConcreteness ?? 3.8,
    wordnet: chunk.wordnet ?? 'oewn:2024',
    profiles: chunk.profiles?.length ?? 0,
  };
}

function candidates(word: string): string[] {
  const out = [word];
  if (word.endsWith('ies') && word.length > 4) out.push(word.slice(0, -3) + 'y');
  if (word.endsWith('es') && word.length > 3) out.push(word.slice(0, -2));
  if (word.endsWith('s') && word.length > 2) out.push(word.slice(0, -1));
  if (word.endsWith('ves') && word.length > 4) out.push(word.slice(0, -3) + 'f');
  return out;
}

function fallbackProfile(word: string): ResolvedVisual {
  let baseId = 'core.crate';
  let archetype = 'structure';
  let materialOverride: string | null = 'wood';
  for (const [re, base, arch, mat] of FALLBACK_RULES) {
    if (re.test(word)) {
      baseId = base;
      archetype = arch;
      materialOverride = mat;
      break;
    }
  }
  const h = hash32(word);
  return {
    word,
    matched: null,
    baseId,
    archetype,
    paletteTint: TINTS[h % TINTS.length],
    scale: [0.8, 1.0, 1.2][h % 3],
    extraTags: [],
    materialOverride,
    inLexicon: false,
    source: 'keyword-fallback',
  };
}

/** Resolve a noun (with the compiled index or the deterministic fallback rules). */
export function resolveWord(index: WordnetIndex | null, input: string): ResolvedVisual {
  const word = normalizeNoun(input);
  if (!word) return fallbackProfile('thing');
  if (index) {
    for (const cand of candidates(word)) {
      const hit = index.words.get(cand);
      if (hit) return { ...hit, word, matched: cand, extraTags: [...hit.extraTags] };
    }
  }
  return fallbackProfile(word);
}

/** Fetch + decode the lazy WordNet chunk. Never throws; returns null when offline. */
export async function loadWordnetLazy(url: string, fetchFn: typeof fetch = fetch): Promise<WordnetIndex | null> {
  try {
    const res = await fetchFn(url);
    if (!res.ok) return null;
    return decodeWordnetChunk(await res.text());
  } catch {
    return null;
  }
}
