// NSTY-205: compressed multilingual trie, stacked adjective resolver, and routing index.
// Deterministic, dependency-free, and small enough to ship in the main bundle.
/** Compressed radix trie (path-compressed). Insert and lookup are deterministic. */
export class CompressedTrie {
    root = { children: new Map() };
    insert(key, entry) {
        this.insertAt(this.root, key, entry);
    }
    insertAt(node, key, entry) {
        if (key === '') {
            (node.entries ??= []).push(entry);
            return;
        }
        const child = node.children.get(key[0]);
        if (!child) {
            node.children.set(key[0], {
                edge: key,
                node: { children: new Map(), entries: [entry] },
            });
            return;
        }
        let i = 0;
        const limit = Math.min(key.length, child.edge.length);
        while (i < limit && key[i] === child.edge[i])
            i++;
        if (i < child.edge.length) {
            // Split the compressed edge.
            const mid = { children: new Map() };
            const rest = child.edge.slice(i);
            mid.children.set(rest[0], { edge: rest, node: child.node });
            child.edge = child.edge.slice(0, i);
            child.node = mid;
        }
        const next = key.slice(i);
        if (next === '') {
            (child.node.entries ??= []).push(entry);
        }
        else {
            this.insertAt(child.node, next, entry);
        }
    }
    /** Exact lookup of a normalized key. */
    lookup(key) {
        let node = this.root;
        let pos = 0;
        while (node && pos < key.length) {
            const child = node.children.get(key[pos]);
            if (!child || !key.startsWith(child.edge, pos))
                return undefined;
            pos += child.edge.length;
            node = child.node;
        }
        return node && pos === key.length ? node.entries : undefined;
    }
    /** Longest prefix match (returns matched length and terminal entries). */
    longestPrefix(text, start = 0) {
        let node = this.root;
        let pos = start;
        let best = null;
        while (node && pos < text.length) {
            const child = node.children.get(text[pos]);
            if (!child || !text.startsWith(child.edge, pos))
                break;
            pos += child.edge.length;
            node = child.node;
            if (node.entries)
                best = { length: pos - start, entries: node.entries };
        }
        return best;
    }
    /** All keys in deterministic sorted order. */
    keys(prefix = '', node = this.root) {
        const out = [];
        if (node.entries && prefix !== '')
            out.push(prefix);
        const childKeys = [...node.children.keys()].sort();
        for (const k of childKeys) {
            const c = node.children.get(k);
            out.push(...this.keys(prefix + c.edge, c.node));
        }
        return out;
    }
}
export function normalizeWord(s) {
    return s.normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
}
/** Pack precedence: Active Country > Active Continent > Core. */
export function packRank(packId, ctx = {}) {
    if (ctx.country && packId === `country:${ctx.country}`)
        return 4;
    if (ctx.continent && packId === `continent:${ctx.continent}`)
        return 3;
    if (packId === 'core')
        return 2;
    if (packId.startsWith('country:') || packId.startsWith('continent:'))
        return 0;
    return 1;
}
function pickEntry(entries, ctx) {
    let best = entries[0];
    let bestRank = packRank(best.packId, ctx);
    for (let i = 1; i < entries.length; i++) {
        const r = packRank(entries[i].packId, ctx);
        if (r > bestRank) {
            best = entries[i];
            bestRank = r;
        }
    }
    return best;
}
/** True when Levenshtein(a, b) <= 1. */
export function withinOneEdit(a, b) {
    if (a === b)
        return true;
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > 1)
        return false;
    if (la > lb)
        return withinOneEdit(b, a);
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < la && j < lb) {
        if (a[i] === b[j]) {
            i++;
            j++;
        }
        else {
            edits++;
            if (edits > 1)
                return false;
            if (la === lb)
                i++;
            j++;
        }
    }
    if (j < lb || i < la)
        edits++;
    return edits <= 1;
}
/** Levenshtein distance (used by tests and tooling). */
export function levenshtein(a, b) {
    const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        let prev = dp[0];
        dp[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const tmp = dp[j];
            dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = tmp;
        }
    }
    return dp[b.length];
}
/** Deterministic Levenshtein <= 1 suggestions, sorted by distance then length then name. */
export function suggestWords(word, keys, limit = 5) {
    const w = normalizeWord(word);
    const hits = keys.filter((k) => k !== w && withinOneEdit(w, k));
    hits.sort((a, b) => levenshtein(w, a) - levenshtein(w, b) || a.length - b.length || a.localeCompare(b));
    return hits.slice(0, limit);
}
const ADJECTIVE_GROUPS = {
    giant: 'size',
    tiny: 'size',
    heavy: 'weight',
    light: 'weight',
    flying: 'flight',
    flaming: 'fire',
    fireproof: 'fire',
    flammable: 'fire',
};
const CORE_ADJECTIVES = ['giant', 'tiny', 'flaming', 'heavy', 'flying', 'fireproof', 'flammable', 'light'];
const CORE_NOUNS = [
    ['wood'], ['crate'], ['stone'], ['rubber ball'], ['anvil'], ['iron ball'], ['balloon'], ['rope'],
    ['ladder'], ['bridge plank'], ['magnet'], ['fire'], ['water'], ['ice'], ['rain'], ['chai', ['चाय']],
    ['tree'], ['fan'], ['cat'], ['duck'], ['kettle'], ['cart'], ['wagon'], ['bicycle', ['bike']],
    ['boat'], ['sailboat'], ['sled'], ['plane'], ['rocket'], ['robot'], ['scarecrow'], ['house'],
    ['tower'], ['tent'], ['fence'], ['bridge'], ['sign'], ['barrel'], ['bucket'], ['lantern'],
    ['lamp', ['diya', 'दिया']], ['campfire'], ['flag'], ['umbrella'], ['kite', ['patang', 'पतंग']],
    ['bird'], ['fish'], ['turtle'], ['frog'], ['snowman'],
];
export function coreEntries() {
    const out = [];
    for (const a of CORE_ADJECTIVES) {
        out.push({ word: a, packId: 'core', kind: 'adjective', group: ADJECTIVE_GROUPS[a] });
    }
    for (const [word, aliases] of CORE_NOUNS) {
        out.push({ word, packId: 'core', kind: 'noun', aliases });
    }
    return out;
}
/** Source for the build-time lazy guest pack (written to dist/packs/guest.pack.json). */
export const GUEST_PACK = {
    packId: 'guest',
    entries: [{ word: 'lotus', kind: 'noun', packId: 'guest', canonical: 'lotus' }],
    parts: [{ part: 'guest.lotus', w: 64, h: 64 }],
};
/** Build-time word -> packId routing index (compact: sorted words map to a pack table index). */
export function buildRoutingIndex(entries, ctx = {}) {
    const best = new Map();
    for (const e of entries) {
        const forms = [e.word, ...(e.aliases ?? [])];
        for (const f of forms) {
            const key = normalizeWord(f);
            if (!key)
                continue;
            const rank = packRank(e.packId, ctx);
            const cur = best.get(key);
            if (!cur || rank > cur.rank)
                best.set(key, { packId: e.packId, rank });
        }
    }
    const packSet = new Set();
    for (const v of best.values())
        packSet.add(v.packId);
    const packs = [...packSet].sort();
    const words = {};
    for (const key of [...best.keys()].sort()) {
        words[key] = packs.indexOf(best.get(key).packId);
    }
    return { packs, words };
}
export function lookupRouting(index, word) {
    const i = index.words[normalizeWord(word)];
    return i === undefined ? undefined : index.packs[i];
}
export class Lexicon {
    nouns = new CompressedTrie();
    adjectives = new CompressedTrie();
    nounKeys = [];
    adjectiveKeys = [];
    constructor(entries = coreEntries()) {
        this.addEntries(entries);
    }
    addEntries(entries) {
        for (const e of entries) {
            const trie = e.kind === 'noun' ? this.nouns : this.adjectives;
            const forms = [e.word, ...(e.aliases ?? [])];
            for (const f of forms) {
                const key = normalizeWord(f);
                if (!key)
                    continue;
                trie.insert(key, e);
            }
        }
        this.nounKeys = this.nouns.keys().sort();
        this.adjectiveKeys = this.adjectives.keys().sort();
    }
    /** Parse a prompt: multi-word nouns (longest match, up to 3 tokens), up to 3 stacked adjectives. */
    parse(text, ctx = {}) {
        const normalized = normalizeWord(text);
        const rawTokens = normalized.split(' ').filter(Boolean);
        const rawAdjectives = [];
        const adjectiveEntries = [];
        const nouns = [];
        const unknown = [];
        const suggestions = [];
        let i = 0;
        while (i < rawTokens.length) {
            // Adjective? Only single-token adjectives are matched.
            const adjHits = this.adjectives.lookup(rawTokens[i]);
            if (adjHits) {
                const e = pickEntry(adjHits, ctx);
                rawAdjectives.push(rawTokens[i]);
                adjectiveEntries.push(e);
                i++;
                continue;
            }
            // Longest-match multi-word noun: try up to 3 tokens, longest first.
            let matched = false;
            const maxSpan = Math.min(3, rawTokens.length - i);
            for (let span = maxSpan; span >= 1; span--) {
                const key = rawTokens.slice(i, i + span).join(' ');
                const nounHits = this.nouns.lookup(key);
                if (nounHits) {
                    const e = pickEntry(nounHits, ctx);
                    nouns.push({
                        matched: key,
                        canonical: normalizeWord(e.canonical ?? e.word),
                        packId: e.packId,
                        tokens: rawTokens.slice(i, i + span),
                    });
                    i += span;
                    matched = true;
                    break;
                }
            }
            if (matched)
                continue;
            const token = rawTokens[i];
            unknown.push(token);
            suggestions.push({ token, suggestions: suggestWords(token, [...this.nounKeys, ...this.adjectiveKeys]) });
            i++;
        }
        // Up to 3 stacked adjectives: keep the last 3 (rightmost wins).
        let stacked = adjectiveEntries;
        let stackedRaw = rawAdjectives;
        if (stacked.length > 3) {
            stacked = stacked.slice(stacked.length - 3);
            stackedRaw = rawAdjectives.slice(rawAdjectives.length - 3);
        }
        // Deterministic rightmost-wins conflict resolution within each adjective group.
        const resolvedEntries = [];
        for (const e of stacked) {
            const group = e.group ?? ADJECTIVE_GROUPS[normalizeWord(e.word)];
            if (group) {
                for (let k = resolvedEntries.length - 1; k >= 0; k--) {
                    const gk = resolvedEntries[k].group ?? ADJECTIVE_GROUPS[normalizeWord(resolvedEntries[k].word)];
                    if (gk === group)
                        resolvedEntries.splice(k, 1);
                }
            }
            resolvedEntries.push(e);
        }
        const adjectives = resolvedEntries.map((e) => normalizeWord(e.word));
        let aliasChanged = false;
        for (const n of nouns) {
            if (n.matched !== n.canonical)
                aliasChanged = true;
        }
        const adjectiveChanged = stackedRaw.join(' ') !== adjectives.join(' ') || stackedRaw.length !== rawAdjectives.length;
        let canonicalPrompt = normalized;
        if (unknown.length === 0 && nouns.length > 0 && (aliasChanged || adjectiveChanged)) {
            canonicalPrompt = [...adjectives, ...nouns.map((n) => n.canonical)].join(' ');
        }
        const packIds = [...new Set([...adjectiveEntries.map((e) => e.packId), ...nouns.map((n) => n.packId)])];
        return {
            raw: text,
            adjectives,
            rawAdjectives: stackedRaw,
            nouns,
            unknown,
            suggestions,
            packIds,
            canonicalPrompt,
        };
    }
}
export function createDefaultLexicon() {
    return new Lexicon(coreEntries());
}
