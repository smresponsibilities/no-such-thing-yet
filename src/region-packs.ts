// NSTY-403: lazy region/country pack loader.
// Fetches a country/continent bundle + its atlas only when asked, merges its lexicon
// entries, and stamps guest packs into the guest scratch atlas. Never part of boot.
import type { Lexicon, LexEntry } from './lexicon.js';
import type { GuestScratchAtlas } from './renderer/atlas-cache.js';

export interface PackAtlasInfo {
  loaded: boolean;
  packId: string;
  width: number;
  height: number;
  parts: number;
  bytes: number;
  error: string;
}

export interface LoadedPackInfo {
  packId: string;
  ms: number;
  parts: number;
  entries: number;
  cached: boolean;
  atlas: PackAtlasInfo | null;
  bundle?: any;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<any>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export type FetchFn = (url: string) => Promise<FetchResponseLike>;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Pack ids:
 * - `guest` -> `packs/guest.pack.json` (guest scratch pack with raw part cells)
 * - `earth/<continent>/<iso2>` or `earth/<continent>` -> `packs/<id>/pack.json` + lazy atlas
 */
export class PackLoader {
  private loaded = new Map<string, LoadedPackInfo>();
  private atlases = new Map<string, PackAtlasInfo>();

  constructor(
    private lexicon: Lexicon,
    private scratch: GuestScratchAtlas,
    private fetchFn: FetchFn,
    private baseUrl: string,
  ) {}

  loadedPacks(): string[] {
    return [...this.loaded.keys()];
  }

  get(packId: string): LoadedPackInfo | undefined {
    return this.loaded.get(packId);
  }

  packAtlas(packId: string): PackAtlasInfo | null {
    return this.atlases.get(packId) ?? null;
  }

  bundle(packId: string): any {
    return this.loaded.get(packId)?.bundle ?? null;
  }

  private url(rel: string): string {
    return new URL(rel, this.baseUrl).href;
  }

  async load(packId: string): Promise<LoadedPackInfo> {
    const cached = this.loaded.get(packId);
    if (cached) return { ...cached, cached: true };
    const t0 = nowMs();
    const earth = packId.includes('/');
    const packUrl = this.url(earth ? `packs/${packId}/pack.json` : `packs/${packId}.pack.json`);
    const res = await this.fetchFn(packUrl);
    if (!res.ok) throw new Error(`pack ${packId} failed to load: ${res.status}`);
    const doc: any = await res.json();
    let atlas: PackAtlasInfo | null = null;
    let parts = 0;
    if (earth) {
      atlas = await this.loadAtlas(packId);
      this.atlases.set(packId, atlas);
      parts = atlas.parts;
    } else {
      const scratchParts: any[] = Array.isArray(doc.parts) ? doc.parts : [];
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
    const entries: LexEntry[] = (doc.entries ?? []).map((e: any) => ({ ...e, packId: e.packId ?? packId }));
    this.lexicon.addEntries(entries);
    const rec: LoadedPackInfo = {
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

  private async loadAtlas(packId: string): Promise<PackAtlasInfo> {
    const info: PackAtlasInfo = { loaded: false, packId, width: 0, height: 0, parts: 0, bytes: 0, error: '' };
    try {
      const [aj, ap] = await Promise.all([
        this.fetchFn(this.url(`packs/${packId}/atlas.json`)),
        this.fetchFn(this.url(`packs/${packId}/atlas.png`)),
      ]);
      if (!aj.ok) throw new Error(`atlas.json ${aj.status}`);
      if (!ap.ok) throw new Error(`atlas.png ${ap.status}`);
      const doc: any = await aj.json();
      const buf = await ap.arrayBuffer();
      info.width = doc.width ?? 0;
      info.height = doc.height ?? 0;
      info.parts = Object.keys(doc.parts ?? {}).length;
      info.bytes = buf.byteLength;
      info.loaded = true;
    } catch (e) {
      info.error = String(e);
    }
    return info;
  }
}
