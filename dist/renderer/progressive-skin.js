// Progressive Core-3D visual skin upgrade layer.
// The initial boot stays on the legacy core atlas (< 450 KB gz). After the first
// interactive paint, this module lazily fetches dist/packs/core-3d/ (atlas.png,
// atlas.json + manifest.json) in the background and hot-swaps rendered sprites
// from legacy shapes to the studio cel-shaded 3D renders, mapped by Core id.
// The simulation is never reset. Offline / missing pack = silent fallback.
/** Normalise a legacy part id to its Core object prefix ("core.crate.lid" -> "core.crate"). */
export function corePrefixOf(partId) {
    const first = partId.split('.');
    return first.length >= 2 ? `${first[0]}.${first[1]}` : partId;
}
/**
 * Build legacy-part -> skin-part mapping from the compiled pack manifest + atlas.
 * Object ids look like "core3d.<slug>" and atlas parts are keyed by object id
 * (optionally with ".body"/child suffixes). Matches by manifest coreId first,
 * then by the slug suffix of the Core id.
 */
export function buildSkinMapping(objects, parts) {
    const atlasKeys = Object.keys(parts);
    const mapping = {};
    const byCoreId = new Map();
    const bySlug = new Map();
    for (const o of objects) {
        if (o.coreId)
            byCoreId.set(o.coreId, o);
        const slug = o.slug ?? (o.coreId ? o.coreId.split('.').slice(1).join('.') : o.id.split('.').slice(1).join('.'));
        if (slug)
            bySlug.set(slug, o);
    }
    const pickAtlasKey = (object) => {
        const id = object.id;
        if (parts[id])
            return id;
        if (parts[`${id}.body`])
            return `${id}.body`;
        const first = atlasKeys.find((k) => k.startsWith(id + '.'));
        if (first)
            return first;
        // Some compilers key parts by "packId.slug.body" or "packId.slug".
        const slug = id.split('.').slice(1).join('.');
        if (slug) {
            const alt = atlasKeys.find((k) => k === `${slug}` || k.endsWith(`.${slug}`) || k.endsWith(`.${slug}.body`) || k.startsWith(`${slug}.`));
            if (alt)
                return alt;
        }
        return null;
    };
    const legacyCandidates = new Set();
    for (const o of objects) {
        const coreId = o.coreId ?? (o.id.startsWith('core.') ? o.id : null);
        if (coreId)
            legacyCandidates.add(coreId);
        for (const p of o.parts ?? []) {
            const pid = p.part ?? p.id;
            if (pid)
                legacyCandidates.add(pid);
        }
    }
    for (const legacy of legacyCandidates) {
        const corePrefix = corePrefixOf(legacy);
        const direct = byCoreId.get(legacy);
        const coreBase = direct ? legacy : corePrefix;
        const slug = coreBase.split('.').slice(1).join('.');
        const obj = direct ?? byCoreId.get(corePrefix) ?? bySlug.get(slug);
        if (!obj)
            continue;
        const objSlug = obj.slug ?? obj.id.split('.').slice(1).join('.');
        const base = pickAtlasKey(obj);
        if (!base)
            continue;
        const suffix = legacy.startsWith(coreBase + '.') ? legacy.slice(coreBase.length) : '';
        const exact = atlasKeys.find((k) => k === legacy || k === `core3d.${slug}` || k === `core.${slug}` ||
            k === `${base}${suffix}` || (suffix && k === `core3d.${objSlug}${suffix}`));
        const key = !suffix ? base : (exact ?? atlasKeys.find((k) => k.startsWith(base + '.') && k.endsWith(suffix)) ?? base);
        mapping[legacy] = key;
    }
    return mapping;
}
/**
 * Translate part instances from legacy UVs to skin UVs. Returns a new array;
 * parts without a skin mapping are kept untouched (graceful partial fallback).
 */
export function applySkinToInstances(parts, skin) {
    if (!skin || Object.keys(skin.mapping).length === 0)
        return { parts, mapped: 0, total: parts.length };
    let mapped = 0;
    const out = new Array(parts.length);
    for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        // Match by "core.slug" first; fall back to full id and prefix.
        const hasPartId = typeof p.part === 'string';
        const rawId = hasPartId ? p.part : '';
        const key = rawId && skin.mapping[rawId]
            ? skin.mapping[rawId]
            : rawId && skin.mapping[corePrefixOf(rawId)]
                ? skin.mapping[corePrefixOf(rawId)]
                : rawId && skin.parts[rawId]
                    ? rawId
                    : '';
        if (key && skin.parts[key]) {
            const r = skin.parts[key];
            out[i] = { ...p, u0: r.u0, v0: r.v0, u1: r.u1, v1: r.v1 };
            mapped++;
        }
        else {
            out[i] = p;
        }
    }
    return { parts: out, mapped, total: parts.length };
}
function loadImageEl(url, crossOrigin = 'anonymous') {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = crossOrigin;
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('skin atlas image failed to load'));
        img.src = url;
    });
}
async function fetchJson(url, fetchFn) {
    const res = await fetchFn(url);
    if (!res.ok)
        throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
}
/**
 * Fetch the lazy core-3d skin pack. Returns null (never throws) when any file is
 * missing, offline, or malformed so the legacy sprites keep rendering.
 */
export async function fetchProgressiveSkin(baseUrl, fetchFn = fetch, loadImage = (u) => loadImageEl(u)) {
    try {
        const base = baseUrl.replace(/\/+$/, '');
        const manifest = await fetchJson(`${base}/manifest.json`, fetchFn);
        const atlasDoc = await fetchJson(`${base}/atlas.json`, fetchFn);
        if (!atlasDoc || !atlasDoc.parts || typeof atlasDoc.parts !== 'object')
            return null;
        const imageName = atlasDoc.image || 'atlas.png';
        const image = await loadImage(`${base}/${imageName}`);
        const objects = Array.isArray(manifest?.objects) ? manifest.objects : [];
        const width = atlasDoc.width || 1024;
        const height = atlasDoc.height || 1024;
        const parts = {};
        for (const [k, r] of Object.entries(atlasDoc.parts)) {
            const v = r;
            if (v && typeof v.u0 === 'number')
                parts[k] = { u0: v.u0, v0: v.v0, u1: v.u1, v1: v.v1 };
        }
        const mapping = buildSkinMapping(objects, parts);
        if (Object.keys(mapping).length === 0)
            return null;
        return {
            packId: manifest?.packId ?? manifest?.id ?? 'core-3d',
            image,
            width,
            height,
            parts,
            mapping,
            objectCount: objects.length,
            mappedCoreIds: Object.keys(mapping).length,
            loadedAtMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
        };
    }
    catch {
        return null;
    }
}
/**
 * Schedule the lazy skin fetch after first interactive paint. Returns a cancel
 * function. Never blocks input or the boot bundle.
 */
export function scheduleProgressiveSkinUpgrade(opts) {
    let cancelled = false;
    const status = { state: 'idle', packId: 'core-3d', objects: 0, coreIds: 0, parts: 0, error: '' };
    const emit = (s) => {
        if (status.state === s.state && status.objects === s.objects && status.error === s.error)
            return;
        Object.assign(status, s);
        opts.onStatus?.({ ...status });
    };
    const run = async () => {
        if (cancelled)
            return;
        emit({ ...status, state: 'loading' });
        const skin = await fetchProgressiveSkin(opts.baseUrl, opts.fetchFn ?? fetch, opts.loadImage);
        if (cancelled)
            return;
        if (!skin) {
            emit({ ...status, state: 'fallback', error: 'core-3d pack unavailable; legacy sprites kept' });
            return;
        }
        emit({ ...status, state: 'ready', packId: skin.packId, objects: skin.objectCount, coreIds: skin.mappedCoreIds, parts: Object.keys(skin.parts).length, error: '' });
        opts.onReady(skin);
    };
    const idleMs = opts.idleMs ?? 600;
    let timer = null;
    if (typeof requestIdleCallback === 'function') {
        const id = requestIdleCallback(() => { timer = setTimeout(() => void run(), idleMs); }, { timeout: 2000 });
        return () => { cancelled = true; cancelIdleCallback(id); if (timer)
            clearTimeout(timer); };
    }
    timer = setTimeout(() => void run(), idleMs);
    return () => { cancelled = true; if (timer)
        clearTimeout(timer); };
}
