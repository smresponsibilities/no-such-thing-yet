// Deterministic JS mock adapter for the ?engine=wasm pipeline.
// Used only when the compiled WASM module is unavailable (e.g. local dev before
// `npm run build:wasm`). Mirrors the sim-core guardrails and protocol so the
// worker/renderer/audio pipeline stays testable without WASM.
import { RawSimEvent, WorldConfigMsg, STATE_FLAGS } from './protocol.js';

export interface MockUvRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface EngineAdapter {
  readonly name: 'wasm' | 'mock';
  requestSpawn(prompt: string): void;
  requestSpawnAt(prompt: string, x: number, y: number): void;
  step(): void;
  frame(): Float32Array;
  drainEvents(): RawSimEvent[];
  grid?(): Uint8Array | null;
  prepareBenchGrid?(): void;
  fillWaterBasin?(): void;
  stats(): { tick: number; bodies: number; parts: number; queuedSpawns: number; quarantined: number; evictions: number; rngDraws: number; gridCells?: number; gridRevision?: number; terrainHash?: string };
  setConfig(cfg: WorldConfigMsg): void;
  /** NSTY-403: merge a lazily loaded pack bundle into the live catalog. */
  registerPack?(json: string): number;
  /** NSTY-404: evaluate a situation's physics win predicates. */
  evaluateSituation?(json: string): { status: string; won: boolean; predicates: { type: string; ok: boolean; detail: string }[] };
  injectNan(bodyId: number): void;
  /** NSTY-603: camera pan + chunk streaming readout. */
  panCamera?(dx: number): number;
  setCameraX?(x: number): number;
  cameraInfo?(): { cameraX: number; streaming: boolean; hibernated: number; activeBodies: number; peakActiveBodies: number; chunks: number };
  /** NSTY-502: deterministic snapshot JSON (tick + step hash) for replay verification. */
  snapshotJson?(): string;
  clear(seed?: number): void;
}

const KNOWN = [
  'wood', 'crate', 'stone', 'rubber ball', 'anvil', 'iron ball', 'balloon', 'rope', 'ladder', 'bridge plank',
  'magnet', 'fire', 'water', 'ice', 'rain', 'chai', 'tree', 'fan', 'cat', 'duck',
  'wheel', 'wagon', 'cart', 'boat', 'sailboat', 'sled', 'plane', 'rocket', 'bike', 'barrel', 'bucket', 'lantern',
  'lamp', 'sign', 'fence', 'house', 'tower', 'bridge', 'scarecrow', 'robot', 'kite', 'bird', 'fish', 'shark',
  'bee', 'butterfly', 'turtle', 'snail', 'frog', 'crab', 'octopus', 'snowman', 'campfire', 'tent', 'flag', 'umbrella',
];
const ADJECTIVES = ['giant', 'tiny', 'flaming', 'heavy', 'flying'];
const WORDS_PER_OBJECT = 6; // approximation of kit parts per object for mock rendering

interface MockBody {
  id: number;
  wordId: string;
  label: string;
  unknown: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  radius: number;
  mass: number;
  burning: number;
  flags: number;
  tint: number;
  offscreen: boolean;
  sleeping: boolean;
  dead: boolean;
}

const PALETTE = [0xb07a4bff, 0x7a4f2bff, 0xc9d1d9ff, 0x5c6670ff, 0xe8613cff, 0x3da5d9ff, 0x5a9e5aff, 0xffd166ff, 0xa9dcffff, 0x8d99aeff];
const W = 8;
const H = 4.5;
const MAX_BODIES = 300;
const MAX_SPAWNS = 6;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h >>> 0;
}

export class MockAdapter implements EngineAdapter {
  readonly name = 'mock' as const;
  private bodies: MockBody[] = [];
  private queue: { prompt: string; x?: number; y?: number }[] = [];
  private events: RawSimEvent[] = [];
  private nextId = 1;
  private tick = 0;
  private rngDraws = 0;
  private quarantined = 0;
  private evictions = 0;
  private seed: number;
  private cfg: WorldConfigMsg;
  private rngState: number;

  /** Real atlas UV rects (from dist/packs/core.atlas.json) so the mock renders actual kit tiles. */
  private tiles: MockUvRect[];

  constructor(seed = 42, config?: Partial<WorldConfigMsg>, tiles: MockUvRect[] = []) {
    this.seed = seed >>> 0;
    this.rngState = (seed ^ 0x9e3779b9) >>> 0;
    this.cfg = { gravity: 900, temperatureC: 20, wind: 0, airDensity: 1, oxygen: 1, ...config };
    this.tiles = tiles;
  }

  private draw(): number {
    this.rngDraws++;
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  requestSpawn(prompt: string): void {
    if (this.queue.length < 600) this.queue.push({ prompt });
  }
  requestSpawnAt(prompt: string, x: number, y: number): void {
    if (this.queue.length < 600) this.queue.push({ prompt, x, y });
  }
  setConfig(cfg: WorldConfigMsg): void {
    this.cfg = { ...cfg };
  }
  injectNan(bodyId: number): void {
    const b = this.bodies.find((x) => x.id === bodyId);
    if (b) b.vx = NaN;
  }
  /** The JS mock does not simulate the cellular grid; return an empty grid buffer. */
  grid(): Uint8Array | null { return null; }
  private cameraX = 4;
  private streaming = false;
  panCamera(dx: number): number { return this.setCameraX(this.cameraX + dx); }
  setCameraX(x: number): number {
    if (Number.isFinite(x)) {
      this.streaming = true;
      this.cameraX = x;
    }
    return this.cameraX;
  }
  cameraInfo() {
    return { cameraX: this.cameraX, streaming: this.streaming, hibernated: 0, activeBodies: this.bodies.length, peakActiveBodies: 0, chunks: this.streaming ? 5 : 0 };
  }
  prepareBenchGrid(): void { /* no-op */ }
  clear(seed?: number): void {
    this.bodies = [];
    this.queue = [];
    this.events = [];
    this.nextId = 1;
    this.tick = 0;
    this.cameraX = 4;
    this.streaming = false;
    if (seed !== undefined) {
      this.seed = seed >>> 0;
      this.rngState = (seed ^ 0x9e3779b9) >>> 0;
    }
  }

  private spawn(prompt: string, x?: number, y?: number): void {
    const words = prompt.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const adjs = words.filter((w) => ADJECTIVES.includes(w));
    const rest = words.filter((w) => !ADJECTIVES.includes(w));
    let key = rest.join(' ');
    if (!KNOWN.includes(key)) key = rest.find((w) => KNOWN.includes(w)) ?? key;
    const known = key !== '' && KNOWN.includes(key);
    const h = hash(key || 'thing');
    let radius = 0.22;
    let mass = 1 + (h % 5);
    if (known) mass = 1 + (h % 4);
    let flags = 0;
    if (adjs.includes('giant')) { radius *= 2; mass *= 3; flags |= STATE_FLAGS.GIANT; }
    if (adjs.includes('tiny')) { radius *= 0.5; mass *= 0.4; }
    if (adjs.includes('heavy')) mass *= 4;
    // Mirror sim-core state flags so the mock render path matches WASM traits.
    if (['anvil', 'iron ball', 'magnet', 'fan', 'kettle', 'bicycle', 'plane', 'robot', 'bucket'].includes(key)) flags |= STATE_FLAGS.METALLIC;
    if (key === 'ice') flags |= STATE_FLAGS.FROZEN;
    if (['water', 'rain', 'chai'].includes(key)) flags |= STATE_FLAGS.WET;
    mass = Math.max(0.05, Math.min(100, mass));
    radius = Math.max(0.05, Math.min(0.9, radius));
    while (this.bodies.length >= MAX_BODIES) this.evict();
    let px = x ?? 1 + this.draw() * (W - 2);
    let py = y ?? radius + 0.2 + this.draw() * 0.8;
    if (x === undefined) {
      for (let i = 0; i < 32; i++) {
        const clash = this.bodies.some((b) => Math.hypot(px - b.x, py - b.y) < b.radius + radius + 0.02);
        if (!clash) break;
        py -= radius * 2 + 0.02;
        if (py < radius) { px = (px + radius * 2 + 0.1) % (W - radius); py = radius + 0.2; }
      }
    }
    const id = this.nextId++;
    const isFire = key === 'fire' || adjs.includes('flaming');
    const burning = isFire ? 999 : 0;
    if (isFire) flags |= STATE_FLAGS.FLAMING;
    const b: MockBody = {
      id, wordId: known ? `core.${key}` : '', label: known ? key : `${key} (unknown)`, unknown: !known,
      x: px, y: py, vx: 0, vy: 0, rot: 0, radius, mass, burning, flags: flags | (known ? 0 : STATE_FLAGS.GHOSTLY),
      tint: PALETTE[h % PALETTE.length], offscreen: false, sleeping: false, dead: false,
    };
    this.bodies.push(b);
    this.events.push({ kind: 'spawn', body: id, word: key });
    if (!known) this.events.push({ kind: 'unmapped_word', word: key, body: id });
  }

  private evict(): void {
    const idx = this.bodies.findIndex((b) => b.offscreen && b.sleeping);
    const i = idx >= 0 ? idx : this.bodies.findIndex((b) => b.sleeping);
    const j = i >= 0 ? i : 0;
    const [b] = this.bodies.splice(j, 1);
    this.evictions++;
    this.events.push({ kind: 'cap_evict', body: b.id });
  }

  step(): void {
    this.tick++;
    for (let i = 0; i < MAX_SPAWNS && this.queue.length; i++) {
      const req = this.queue.shift()!;
      this.spawn(req.prompt, req.x, req.y);
    }
    // NaN quarantine
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i];
      if (!Number.isFinite(b.x + b.y + b.vx + b.vy + b.rot)) {
        this.bodies.splice(i, 1);
        this.quarantined++;
        this.events.push({ kind: 'quarantine', body: b.id, reason: 'non-finite body transform' });
      }
    }
    const g = this.cfg.gravity / 100;
    const dt = 1 / 60;
    for (const b of this.bodies) {
      b.vy += g * dt;
      if (b.wordId === 'core.balloon' && b.y > 1.2) b.vy -= 8 * dt * this.cfg.airDensity;
      if (b.wordId === 'core.balloon' && b.y > H - 0.5) b.vy *= 0.5;
      b.x += (b.vx + (this.cfg.wind / 100) * dt * this.cfg.airDensity) * dt * 60;
      b.y += b.vy * dt;
      b.vx *= 0.995;
      if (b.y > H - b.radius) {
        const impact = Math.abs(b.vy);
        b.y = H - b.radius;
        b.vy *= -0.25;
        if (impact > 0.6) {
          this.events.push({ kind: 'collision', body_a: b.id, body_b: 0, material_a: 'wood', material_b: 'stone', impulse: Math.min(500, impact * b.mass) });
        }
        if (Math.abs(b.vy) < 0.05) { b.vy = 0; b.sleeping = true; }
      }
      if (b.x < b.radius) { b.x = b.radius; b.vx = Math.abs(b.vx) * 0.4; }
      if (b.x > W - b.radius) { b.x = W - b.radius; b.vx = -Math.abs(b.vx) * 0.4; }
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 100) { b.vx = (b.vx / speed) * 100; b.vy = (b.vy / speed) * 100; }
      if (b.y > H + 0.5) b.offscreen = true;
      if (b.burning > 0 && b.burning < 900) b.burning--;
    }
    // simple burning spread: fire ignites nearby flammable when oxygen > 0.2
    if (this.cfg.oxygen > 0.2) {
      for (const o of this.bodies) {
        if (o.burning <= 0) continue;
        for (const p of this.bodies) {
          if (p === o || p.burning > 0) continue;
          if (Math.hypot(p.x - o.x, p.y - o.y) < p.radius + o.radius + 0.25) {
            p.burning = 180;
            p.flags |= STATE_FLAGS.FLAMING;
            this.events.push({ kind: 'ignition', body: p.id });
          }
        }
      }
    }
    this.bodies = this.bodies.filter((b) => !b.dead);
  }

  frame(): Float32Array {
    const out: number[] = [];
    const u32 = new Uint32Array(1);
    for (const b of this.bodies) {
      const baseTile = this.tiles.length ? hash(`${b.wordId}|${b.id}`) % this.tiles.length : 0;
      for (let pi = 0; pi < WORDS_PER_OBJECT; pi++) {
        const s = b.radius * 2 * (0.9 - pi * 0.12);
        let u0: number, v0: number, u1: number, v1: number;
        if (this.tiles.length) {
          const t = this.tiles[(baseTile + pi * 17) % this.tiles.length];
          u0 = t.u0; v0 = t.v0; u1 = t.u1; v1 = t.v1;
        } else {
          u0 = (pi % 8) / 8; v0 = 0; u1 = u0 + 0.125; v1 = 0.125;
        }
        out.push(b.x, b.y, b.rot, s, s, u0, v0, u1, v1);
        u32[0] = b.tint;
        out.push(u32[0]);
        // push raw f32 bits via index later; push placeholder then fix
        out.push(0, pi);
        // store flags bits as float bits
        const f32 = new Float32Array(1);
        u32[0] = b.flags | (b.burning > 0 ? STATE_FLAGS.FLAMING : 0);
        // overwrite flags slot below using DataView semantics: rebuilding with Bits view
        out[out.length - 2] = 0;
        const idx = out.length - 2;
        out[idx] = u32[0];
        void f32;
      }
    }
    // Re-pack properly: slots 9 and 10 carry raw u32 bit patterns viewed as f32.
    const parts = out.length / 12;
    const floats = new Float32Array(parts * 12);
    const bits = new Uint32Array(floats.buffer);
    for (let i = 0; i < out.length; i++) {
      if (i % 12 === 9 || i % 12 === 10) bits[i] = out[i] >>> 0;
      else floats[i] = out[i];
    }
    return floats;
  }

  drainEvents(): RawSimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  stats() {
    return {
      tick: this.tick,
      bodies: this.bodies.length,
      parts: this.bodies.length * WORDS_PER_OBJECT,
      queuedSpawns: this.queue.length,
      quarantined: this.quarantined,
      evictions: this.evictions,
      rngDraws: this.rngDraws,
    };
  }

  snapshotJson(): string {
    // Deterministic FNV-1a over the integer-quantized body state (mock fallback only).
    let h = 2166136261;
    const mix = (v: number) => {
      h = Math.imul(h ^ (v | 0), 16777619) >>> 0;
    };
    mix(this.tick);
    mix(this.seed);
    mix(this.bodies.length);
    for (const b of this.bodies) {
      mix(b.id);
      mix(Math.round(b.x * 1000));
      mix(Math.round(b.y * 1000));
      mix(Math.round(b.vx * 1000));
      mix(Math.round(b.vy * 1000));
      mix(b.flags);
    }
    return JSON.stringify({
      replayVersion: 1,
      rapierVersion: '0.22',
      tick: this.tick,
      stepHash: h.toString(16).padStart(16, '0'),
    });
  }
}
