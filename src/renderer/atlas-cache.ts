// NSTY-104: 4-atlas LRU cache + 512x512 guest sprite scratch atlas.

export interface AtlasResource {
  id: string;
  width: number;
  height: number;
  /** RGBA bytes if already decoded, or an image for texImage2D */
  pixels?: Uint8Array;
  image?: unknown;
}

export interface CacheOptions {
  maxAtlases?: number;
  maxVramBytes?: number;
  loader?: (id: string) => AtlasResource | undefined;
}
const RGBA_BYTES = 4;

interface Entry {
  res: AtlasResource;
  lastUsed: number;
  pinned: boolean;
  bytes: number;
  lastFrame: number;
}

/**
 * LRU cache for full pack atlases (core + active region + 2 recent = 4).
 * Atlases used by the current frame are pinned so they are never evicted mid-frame.
 */
export class AtlasCache {
  readonly maxAtlases: number;
  readonly maxVramBytes: number;
  private entries = new Map<string, Entry>();
  private frame = 0;
  private tick = 0;
  private loader?: (id: string) => AtlasResource | undefined;
  evictions = 0;
  loads = 0;

  constructor(opts: CacheOptions = {}) {
    this.maxAtlases = opts.maxAtlases ?? 4;
    this.maxVramBytes = opts.maxVramBytes ?? 64 * 1024 * 1024;
    this.loader = opts.loader;
  }

  beginFrame(): void {
    this.frame++;
    for (const e of this.entries.values()) e.pinned = false;
  }

  /** Request an atlas for the current frame. Returns the resident resource or undefined if missing. */
  use(id: string): AtlasResource | undefined {
    let e = this.entries.get(id);
    if (!e) {
      const res = this.loader?.(id);
      if (!res) return undefined;
      const bytes = res.width * res.height * RGBA_BYTES;
      if (this.entries.size >= this.maxAtlases) this.evictOne();
      e = { res, lastUsed: ++this.tick, pinned: true, bytes, lastFrame: this.frame };
      this.entries.set(id, e);
      this.loads++;
    }
    e.lastUsed = ++this.tick;
    e.pinned = true;
    e.lastFrame = this.frame;
    // Enforce VRAM ceiling: evict oldest unpinned until under limit.
    while (this.vramBytes > this.maxVramBytes && this.entries.size > 1) {
      if (!this.evictOne()) break;
    }
    return e.res;
  }

  private evictOne(): boolean {
    let victim: string | null = null;
    let oldest = Infinity;
    for (const [id, e] of this.entries) {
      if (e.pinned) continue;
      if (e.lastUsed < oldest) {
        oldest = e.lastUsed;
        victim = id;
      }
    }
    if (victim === null) return false;
    this.entries.delete(victim);
    this.evictions++;
    return true;
  }

  get residentCount(): number {
    return this.entries.size;
  }
  get vramBytes(): number {
    let n = 0;
    for (const e of this.entries.values()) n += e.bytes;
    return n;
  }
  residentIds(): string[] {
    return [...this.entries.keys()];
  }
  has(id: string): boolean {
    return this.entries.has(id);
  }
  clear(): void {
    this.entries.clear();
  }
}

export interface ScratchAllocation {
  x: number;
  y: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Dynamic 512x512 guest sprite scratch atlas (texture sub-image glyph-cache allocator).
 * Off-region / unknown items are stamped here so they never evict core pack atlases.
 */
export class GuestScratchAtlas {
  readonly width = 512;
  readonly height = 512;
  private x = 0;
  private y = 0;
  private shelfH = 0;
  private usedTiles = 0;
  resets = 0;

  constructor(private padding = 2) {}

  get usedBytes(): number {
    return this.width * this.height * RGBA_BYTES;
  }
  get used(): number {
    return this.usedTiles;
  }

  /** Allocate a w x h sprite cell. Returns null when full (caller should clear()/reset the scratch atlas). */
  alloc(w: number, h: number): ScratchAllocation | null {
    const cw = w + this.padding * 2;
    const ch = h + this.padding * 2;
    if (cw > this.width || ch > this.height) return null;
    if (this.x + cw > this.width) {
      this.x = 0;
      this.y += this.shelfH;
      this.shelfH = 0;
    }
    if (this.y + ch > this.height) return null;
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

  clear(): void {
    this.x = 0;
    this.y = 0;
    this.shelfH = 0;
    this.usedTiles = 0;
    this.resets++;
  }
}

export interface RendererMemoryStats {
  residentAtlases: number;
  atlasVramBytes: number;
  guestScratchBytes: number;
  totalVramBytes: number;
}

export function rendererMemoryStats(cache: AtlasCache, scratch: GuestScratchAtlas): RendererMemoryStats {
  return {
    residentAtlases: cache.residentCount,
    atlasVramBytes: cache.vramBytes,
    guestScratchBytes: scratch.usedBytes,
    totalVramBytes: cache.vramBytes + scratch.usedBytes,
  };
}
