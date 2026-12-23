// NSTY-104: 4-atlas LRU cache + 512x512 guest sprite scratch atlas.
const RGBA_BYTES = 4;
/**
 * LRU cache for full pack atlases (core + active region + 2 recent = 4).
 * Atlases used by the current frame are pinned so they are never evicted mid-frame.
 */
export class AtlasCache {
    maxAtlases;
    maxVramBytes;
    entries = new Map();
    frame = 0;
    tick = 0;
    loader;
    evictions = 0;
    loads = 0;
    constructor(opts = {}) {
        this.maxAtlases = opts.maxAtlases ?? 4;
        this.maxVramBytes = opts.maxVramBytes ?? 64 * 1024 * 1024;
        this.loader = opts.loader;
    }
    beginFrame() {
        this.frame++;
        for (const e of this.entries.values())
            e.pinned = false;
    }
    /** Request an atlas for the current frame. Returns the resident resource or undefined if missing. */
    use(id) {
        let e = this.entries.get(id);
        if (!e) {
            const res = this.loader?.(id);
            if (!res)
                return undefined;
            const bytes = res.width * res.height * RGBA_BYTES;
            if (this.entries.size >= this.maxAtlases)
                this.evictOne();
            e = { res, lastUsed: ++this.tick, pinned: true, bytes, lastFrame: this.frame };
            this.entries.set(id, e);
            this.loads++;
        }
        e.lastUsed = ++this.tick;
        e.pinned = true;
        e.lastFrame = this.frame;
        // Enforce VRAM ceiling: evict oldest unpinned until under limit.
        while (this.vramBytes > this.maxVramBytes && this.entries.size > 1) {
            if (!this.evictOne())
                break;
        }
        return e.res;
    }
    evictOne() {
        let victim = null;
        let oldest = Infinity;
        for (const [id, e] of this.entries) {
            if (e.pinned)
                continue;
            if (e.lastUsed < oldest) {
                oldest = e.lastUsed;
                victim = id;
            }
        }
        if (victim === null)
            return false;
        this.entries.delete(victim);
        this.evictions++;
        return true;
    }
    get residentCount() {
        return this.entries.size;
    }
    get vramBytes() {
        let n = 0;
        for (const e of this.entries.values())
            n += e.bytes;
        return n;
    }
    residentIds() {
        return [...this.entries.keys()];
    }
    has(id) {
        return this.entries.has(id);
    }
    clear() {
        this.entries.clear();
    }
}
/**
 * Dynamic 512x512 guest sprite scratch atlas (texture sub-image glyph-cache allocator).
 * Off-region / unknown items are stamped here so they never evict core pack atlases.
 */
export class GuestScratchAtlas {
    padding;
    width = 512;
    height = 512;
    x = 0;
    y = 0;
    shelfH = 0;
    usedTiles = 0;
    resets = 0;
    constructor(padding = 2) {
        this.padding = padding;
    }
    get usedBytes() {
        return this.width * this.height * RGBA_BYTES;
    }
    get used() {
        return this.usedTiles;
    }
    /** Allocate a w x h sprite cell. Returns null when full (caller should clear()/reset the scratch atlas). */
    alloc(w, h) {
        const cw = w + this.padding * 2;
        const ch = h + this.padding * 2;
        if (cw > this.width || ch > this.height)
            return null;
        if (this.x + cw > this.width) {
            this.x = 0;
            this.y += this.shelfH;
            this.shelfH = 0;
        }
        if (this.y + ch > this.height)
            return null;
        const ax = this.x + this.padding;
        const ay = this.y + this.padding;
        this.x += cw;
        this.shelfH = Math.max(this.shelfH, ch);
        this.usedTiles++;
        return {
            x: ax, y: ay, w, h,
            u0: ax / this.width, v0: ay / this.height,
            u1: (ax + w) / this.width, v1: (ay + h) / this.height,
        };
    }
    clear() {
        this.x = 0;
        this.y = 0;
        this.shelfH = 0;
        this.usedTiles = 0;
        this.resets++;
    }
}
export function rendererMemoryStats(cache, scratch) {
    return {
        residentAtlases: cache.residentCount,
        atlasVramBytes: cache.vramBytes,
        guestScratchBytes: scratch.usedBytes,
        totalVramBytes: cache.vramBytes + scratch.usedBytes,
    };
}
