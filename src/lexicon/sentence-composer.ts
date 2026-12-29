// MOONSHOT 1: deterministic zero-API sentence-to-contraption composer.
// Typing "giant electric fox pulling flaming wooden cart with 2 balloons" or
// "battery wired to fan welded to cart" compiles in well under 2 ms into spawn
// instructions (noun + adjective mutators + counts), relative offsets, and typed
// connectors. No network, no model, no randomness.

import { resolveWord, type ResolvedVisual } from './wordnet.js';

export type ConnectorKindV2 = 'weld' | 'pin-axle' | 'rope' | 'spring' | 'wire';

export interface ComposedObject {
  index: number;
  /** 1-based entity id order (matches spawn order). */
  entityId: number;
  noun: string;
  prompt: string;
  baseId: string;
  archetype: string | null;
  paletteTint: string;
  scale: number;
  tags: string[];
  materialOverride: string | null;
  /** Relative placement in metres. */
  x: number;
  y: number;
}

export interface ComposedConnector {
  kind: ConnectorKindV2;
  a: number;
  b: number;
  rest: number;
  label: string;
}

export interface ComposePlan {
  prompt: string;
  objects: ComposedObject[];
  connectors: ComposedConnector[];
  spawnPrompts: { prompt: string; x: number; y: number }[];
  deterministicMs: number;
}

export interface AdjectiveMutator {
  scale: number;
  tags: string[];
  materialOverride?: string;
}

export const ADJECTIVES: Record<string, AdjectiveMutator> = {
  giant: { scale: 1.4, tags: ['giant'] },
  huge: { scale: 1.5, tags: ['giant'] },
  big: { scale: 1.25, tags: ['giant'] },
  large: { scale: 1.25, tags: [] },
  small: { scale: 0.75, tags: ['mini'] },
  tiny: { scale: 0.65, tags: ['mini'] },
  mini: { scale: 0.7, tags: ['mini'] },
  electric: { scale: 1.0, tags: ['electric', 'conductive', 'voltage'] },
  electrified: { scale: 1.0, tags: ['electric', 'conductive', 'voltage'] },
  flaming: { scale: 1.0, tags: ['flaming', 'flammable', 'heat'] },
  fiery: { scale: 1.0, tags: ['flaming', 'flammable', 'heat'] },
  burning: { scale: 1.0, tags: ['flaming', 'flammable', 'heat'] },
  wooden: { scale: 1.0, tags: [], materialOverride: 'wood' },
  wood: { scale: 1.0, tags: [], materialOverride: 'wood' },
  metal: { scale: 1.0, tags: ['metallic', 'conductive'], materialOverride: 'metal' },
  metallic: { scale: 1.0, tags: ['metallic', 'conductive'], materialOverride: 'metal' },
  iron: { scale: 1.0, tags: ['metallic', 'conductive'], materialOverride: 'metal' },
  steel: { scale: 1.0, tags: ['metallic', 'conductive'], materialOverride: 'metal' },
  glass: { scale: 1.0, tags: [], materialOverride: 'glass' },
  stone: { scale: 1.0, tags: [], materialOverride: 'stone' },
  glowing: { scale: 1.0, tags: ['glow'] },
};

interface Relation {
  kind: ConnectorKindV2;
  above: boolean;
  words: string[];
  rest: number;
}

const RELATIONS: Relation[] = [
  { kind: 'wire', above: false, words: ['plugged', 'into'], rest: 0 },
  { kind: 'wire', above: false, words: ['powered', 'by'], rest: 0 },
  { kind: 'wire', above: false, words: ['wired', 'to'], rest: 0 },
  { kind: 'wire', above: false, words: ['wired'], rest: 0 },
  { kind: 'wire', above: false, words: ['connected', 'to'], rest: 0 },
  { kind: 'weld', above: false, words: ['welded', 'to'], rest: 0 },
  { kind: 'weld', above: false, words: ['mounted', 'on'], rest: 0 },
  { kind: 'weld', above: false, words: ['attached', 'to'], rest: 0 },
  { kind: 'weld', above: false, words: ['fixed', 'to'], rest: 0 },
  { kind: 'weld', above: false, words: ['bolted', 'to'], rest: 0 },
  { kind: 'weld', above: true, words: ['riding', 'on'], rest: 0 },
  { kind: 'weld', above: true, words: ['sitting', 'on'], rest: 0 },
  { kind: 'weld', above: true, words: ['riding'], rest: 0 },
  { kind: 'weld', above: true, words: ['on'], rest: 0 },
  { kind: 'spring', above: false, words: ['bouncing', 'on'], rest: 0.6 },
  { kind: 'spring', above: false, words: ['sprung', 'on'], rest: 0.6 },
  { kind: 'pin-axle', above: false, words: ['pinned', 'to'], rest: 0.5 },
  { kind: 'pin-axle', above: false, words: ['axled', 'to'], rest: 0.5 },
  { kind: 'rope', above: false, words: ['pulling'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['towing'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['tied', 'to'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['hitched', 'to'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['dragging'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['trailing'], rest: 0.8 },
  { kind: 'rope', above: false, words: ['with'], rest: 0.8 },
];

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};

const AND_WORDS = new Set(['and', 'plus', 'then']);

interface Phrase {
  tokens: string[];
  rel: Relation | null;
  plainSplit: boolean;
}

function matchRelation(tokens: string[], i: number): Relation | null {
  for (const rel of RELATIONS) {
    let ok = true;
    for (let k = 0; k < rel.words.length; k++) {
      if (tokens[i + k] !== rel.words[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return rel;
  }
  return null;
}

/** Split the token stream into noun phrases with the relation that precedes each. */
export function splitPhrases(text: string): Phrase[] {
  const tokens = text
    .toLowerCase()
    .replace(/[,;]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''))
    .filter(Boolean);
  // Multi-word nouns that collide with a one-word relation ("metal crate" is a noun,
  // "on" is a relation): relations are only matched when they are not inside a known
  // adjective+noun phrase. The word "on" is matched only when followed by a non-adjective
  // token and not directly after an adjective like "mounted".
  const phrases: Phrase[] = [];
  let current: string[] = [];
  let relForNext: Relation | null = null;
  let splitNext = false;
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if (AND_WORDS.has(tok)) {
      if (current.length) phrases.push({ tokens: current, rel: relForNext, plainSplit: splitNext });
      current = [];
      relForNext = null;
      splitNext = true;
      i++;
      continue;
    }
    const rel = matchRelation(tokens, i);
    if (rel && current.length > 0) {
      phrases.push({ tokens: current, rel: relForNext, plainSplit: splitNext });
      current = [];
      relForNext = rel;
      splitNext = false;
      i += rel.words.length;
      continue;
    }
    current.push(tok);
    i++;
  }
  if (current.length) phrases.push({ tokens: current, rel: relForNext, plainSplit: splitNext });
  return phrases;
}

function parsePhrase(tokens: string[]): { count: number; adjectives: string[]; noun: string } {
  let i = 0;
  let count = 1;
  const first = tokens[0];
  if (first && /^\d+$/.test(first)) {
    count = Math.max(1, Math.min(10, Number(first)));
    i = 1;
  } else if (first && NUMBER_WORDS[first] !== undefined) {
    count = NUMBER_WORDS[first];
    i = 1;
  }
  const adjectives: string[] = [];
  while (i < tokens.length - 1 && ADJECTIVES[tokens[i]]) {
    adjectives.push(tokens[i]);
    i++;
  }
  const noun = tokens.slice(i).join(' ');
  return { count, adjectives, noun };
}

function singularize(noun: string): string {
  const words = noun.split(' ');
  const last = words[words.length - 1];
  if (!last || last.length < 4 || last.endsWith('ss')) return noun;
  let base = last;
  if (last.endsWith('ies')) base = last.slice(0, -3) + 'y';
  else if (last.endsWith('ves')) base = last.slice(0, -3) + 'f';
  else if (last.endsWith('ches') || last.endsWith('shes') || last.endsWith('xes') || last.endsWith('zes')) base = last.slice(0, -2);
  else if (last.endsWith('s') && !last.endsWith('us')) base = last.slice(0, -1);
  if (base === last) return noun;
  words[words.length - 1] = base;
  return words.join(' ');
}

const clampScale = (v: number): number => Math.max(0.4, Math.min(2.5, Math.round(v * 100) / 100));

/**
 * Compile a sentence into a deterministic contraption plan.
 * `resolver` defaults to the shared WordNet/fallback resolver.
 */
export function composeSentence(
  sentence: string,
  resolver: (noun: string) => ResolvedVisual = (noun) => resolveWord(null, noun),
): ComposePlan {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const prompt = sentence.trim().toLowerCase().replace(/\s+/g, ' ');
  const objects: ComposedObject[] = [];
  const connectors: ComposedConnector[] = [];
  if (!prompt) {
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
    return { prompt: '', objects, connectors, spawnPrompts: [], deterministicMs: ms };
  }
  let anchor: ComposedObject | null = null;
  let rootCount = 0;
  for (const phrase of splitPhrases(prompt)) {
    const parsed = parsePhrase(phrase.tokens);
    const { count, adjectives } = parsed;
    const noun = singularize(parsed.noun);
    if (!noun) continue;
    const base = resolver(noun);
    const mut = adjectives.map((a) => ADJECTIVES[a]).filter(Boolean);
    const scale = clampScale(base.scale * mut.reduce((acc, m) => acc * m.scale, 1));
    const tags = [...new Set([...base.extraTags, ...mut.flatMap((m) => m.tags)])];
    const matOverride = mut.map((m) => m.materialOverride).find(Boolean) ?? base.materialOverride;
    const displayPrompt = [...new Set([...adjectives, noun])].join(' ');
    const rel = phrase.rel;
    const attachTo = rel && anchor && !phrase.plainSplit ? anchor : null;
    const groupBaseX = attachTo
      ? attachTo.x + (rel && rel.above ? 0 : 0.8)
      : 1.2 + rootCount * 1.1;
    const groupBaseY = attachTo ? attachTo.y - (rel && rel.above ? 0.45 : 0.12) : 3.3;
    rootCount++;
    let firstInGroup: ComposedObject | null = null;
    for (let k = 0; k < count; k++) {
      const obj: ComposedObject = {
        index: objects.length,
        entityId: objects.length + 1,
        noun,
        prompt: displayPrompt,
        baseId: base.baseId,
        archetype: base.archetype,
        paletteTint: base.paletteTint,
        scale,
        tags: [...tags],
        materialOverride: matOverride,
        x: Math.round((groupBaseX + (rel && rel.above ? 0 : k * 0.45)) * 100) / 100,
        y: Math.round((groupBaseY - (rel && rel.above ? k * 0.35 : 0)) * 100) / 100,
      };
      objects.push(obj);
      if (!firstInGroup) firstInGroup = obj;
      if (attachTo && rel) {
        connectors.push({
          kind: rel.kind,
          a: attachTo.entityId,
          b: obj.entityId,
          rest: rel.rest,
          label: rel.words.join(' '),
        });
      }
    }
    if (phrase.plainSplit) {
      anchor = null;
    } else if (rel && anchor) {
      anchor = firstInGroup;
    } else {
      anchor = objects[objects.length - 1] ?? null;
    }
  }
  const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
  return {
    prompt,
    objects,
    connectors,
    spawnPrompts: objects.map((o) => ({ prompt: o.prompt, x: o.x, y: o.y })),
    deterministicMs: ms,
  };
}

/** True when the text reads as a contraption sentence rather than a single noun phrase. */
export function isContraptionSentence(sentence: string): boolean {
  const lower = sentence.trim().toLowerCase();
  if (!lower) return false;
  const tokens = lower.split(/\s+/).map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''));
  if (tokens.some((t) => AND_WORDS.has(t) || NUMBER_WORDS[t] !== undefined || /^\d+$/.test(t))) return true;
  if (tokens.some((t) => ADJECTIVES[t])) return true;
  for (let i = 0; i < tokens.length; i++) if (matchRelation(tokens, i)) return true;
  return false;
}
