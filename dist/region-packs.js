function nowMs() {
    return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
/**
 * Pack ids:
 * - `guest` -> `packs/guest.pack.json` (guest scratch pack with raw part cells)
 * - `earth/<continent>/<iso2>` or `earth/<continent>` -> `packs/<id>/pack.json` + lazy atlas
 */
export class PackLoader {
    lexicon;
    scratch;
    fetchFn;
    baseUrl;
    loaded = new Map();
    atlases = new Map();
    constructor(lexicon, scratch, fetchFn, baseUrl) {
        this.lexicon = lexicon;
        this.scratch = scratch;
        this.fetchFn = fetchFn;
        this.baseUrl = baseUrl;
    }
    loadedPacks() {
        return [...this.loaded.keys()];
    }
    get(packId) {
        return this.loaded.get(packId);
    }
    packAtlas(packId) {
        return this.atlases.get(packId) ?? null;
    }
    bundle(packId) {
        return this.loaded.get(packId)?.bundle ?? null;
    }
    url(rel) {
        return new URL(rel, this.baseUrl).href;
    }
    async load(packId) {
        const cached = this.loaded.get(packId);
        if (cached)
            return { ...cached, cached: true };
        const t0 = nowMs();
        const earth = packId.includes('/');
        const packUrl = this.url(earth ? `packs/${packId}/pack.json` : `packs/${packId}.pack.json`);
        const res = await this.fetchFn(packUrl);
        if (!res.ok)
            throw new Error(`pack ${packId} failed to load: ${res.status}`);
        const doc = await res.json();
        let atlas = null;
        let parts = 0;
        if (earth) {
            atlas = await this.loadAtlas(packId);
            this.atlases.set(packId, atlas);
            parts = atlas.parts;
        }
        else {
            const scratchParts = Array.isArray(doc.parts) ? doc.parts : [];
            parts = scratchParts.length;
            for (const p of scratchParts) {
                let a = this.scratch.alloc(p.w ?? 64, p.h ?? 64);
                if (!a) {
                    this.scratch.clear();
                    this.scratch.alloc(64, 64);
                    a = this.scratch.alloc(p.w ?? 64, p.h ?? 64);
                }
            }
        }
        const entries = (doc.entries ?? []).map((e) => ({ ...e, packId: e.packId ?? packId }));
        this.lexicon.addEntries(entries);
        const rec = {
            packId,
            ms: Math.round((nowMs() - t0) * 100) / 100,
            parts,
            entries: entries.length,
            cached: false,
            atlas,
            bundle: earth ? doc : undefined,
        };
        this.loaded.set(packId, rec);
        return rec;
    }
    async loadAtlas(packId) {
        const info = { loaded: false, packId, width: 0, height: 0, parts: 0, bytes: 0, error: '' };
        try {
            const [aj, ap] = await Promise.all([
                this.fetchFn(this.url(`packs/${packId}/atlas.json`)),
                this.fetchFn(this.url(`packs/${packId}/atlas.png`)),
            ]);
            if (!aj.ok)
                throw new Error(`atlas.json ${aj.status}`);
            if (!ap.ok)
                throw new Error(`atlas.png ${ap.status}`);
            const doc = await aj.json();
            const buf = await ap.arrayBuffer();
            info.width = doc.width ?? 0;
            info.height = doc.height ?? 0;
            info.parts = Object.keys(doc.parts ?? {}).length;
            info.bytes = buf.byteLength;
            info.loaded = true;
        }
        catch (e) {
            info.error = String(e);
        }
        return info;
    }
}
