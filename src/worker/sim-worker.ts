import {
  PART_BYTES,
  PART_FLOATS,
  RING_SLOTS,
  EVENT_RING_SLOTS,
  GRID_BYTES,
  GRID_OFFSET,
  MAX_PARTS as PROTOCOL_MAX_PARTS,
  FrameMessage,
  MainToWorker,
  WorkerToMain,
  WorkerStats,
  BenchStats,
  WorldConfigMsg,
} from './protocol.js';
import { EventRing, FrameRing } from './ring.js';
import { EngineAdapter, MockAdapter } from './mock-adapter.js';
import { PHYSICS_RULES_V2, supportedPhysicsRules } from '../replay/codec.js';

export const MAX_PARTS = PROTOCOL_MAX_PARTS; // 192 KB part area + 144 KB grid per ring slot

export type PostFn = (msg: WorkerToMain, transfer?: Transferable[]) => void;
export type AdapterFactory = (seed: number, config?: Partial<WorldConfigMsg>) => EngineAdapter | Promise<EngineAdapter>;

/** Load the wasm-pack glue from /dist/wasm/nsty_sim.js when present, else fall back to the mock adapter. */
export async function loadDefaultAdapter(seed: number, config?: Partial<WorldConfigMsg>): Promise<EngineAdapter> {
  // A caller cannot silently get different rules by falling back to the mock.
  if (config?.physicsRules !== undefined && !supportedPhysicsRules(config.physicsRules)) {
    throw new Error('unsupported physics rules');
  }
  try {
    const url = new URL('../wasm/nsty_sim.js', import.meta.url).href;
    // Probe first: a failed module import logs a console error in the browser, which
    // would break the zero-console-errors checks when the WASM bundle is not built.
    if (typeof fetch === 'function') {
      const probe = await fetch(url, { method: 'HEAD' }).catch(() => null);
      if (!probe || !probe.ok) throw new Error('wasm glue not built');
    }
    const mod: any = await import(/* webpackIgnore: true */ url);
    const SimHandle = mod.SimHandle ?? mod.default?.SimHandle;
    if (!SimHandle) throw new Error('SimHandle missing');
    await (mod.default ?? (async () => undefined))();
    const configJson = config ? JSON.stringify(config) : '';
    const handle = new SimHandle(seed >>> 0, configJson);
    return new WasmAdapter(mod, handle, configJson);
  } catch {
    if (config?.physicsRules === PHYSICS_RULES_V2) throw new Error('physics rules 2 require the real WASM engine');
    // Mock fallback: give it the real atlas UV table so local renders show actual kit tiles.
    let tiles: { u0: number; v0: number; u1: number; v1: number }[] = [];
    try {
      const res = await fetch(new URL('../packs/core.atlas.json', import.meta.url).href).catch(() => null);
      if (res && res.ok) {
        const doc: any = await res.json();
        tiles = Object.values(doc.parts ?? {})
          .sort((a: any, b: any) => a.index - b.index)
          .map((p: any) => ({ u0: p.u0, v0: p.v0, u1: p.u1, v1: p.v1 }));
      }
    } catch { /* tiles optional */ }
    return new MockAdapter(seed, config, tiles);
  }
}

/** Adapter around the wasm-bindgen SimHandle. */
class WasmAdapter implements EngineAdapter {
  readonly name = 'wasm' as const;
  private packs: string[] = [];
  constructor(private mod: any, private handle: any, private configJson = '') {}
  requestSpawn(prompt: string): void { this.handle.request_spawn(prompt); }
  requestSpawnAt(prompt: string, x: number, y: number): void { this.handle.request_spawn_at(prompt, x, y); }
  step(): void { this.handle.step(); }
  frame(): Float32Array { return this.handle.frame(); }
  grid(): Uint8Array | null {
    const g = this.handle.grid_rgba?.();
    return g ? new Uint8Array(g) : null;
  }
  prepareBenchGrid(): void { this.handle.fill_grid_bench?.(); }
  fillWaterBasin(): void { this.handle.fill_water_basin?.(); }
  addConnector(kind: string, a: number, b: number, rest?: number): boolean { return !!this.handle.add_connector?.(kind, a, b, rest); }
  setBreakable(body: number, threshold: number): boolean { return !!this.handle.set_breakable?.(body, threshold); }
  fractureBody(body: number, ix: number, iy: number): number { return Number(this.handle.fracture_body?.(body, ix, iy) ?? 0); }
  spillContainer(body: number, cells: number, dx: number, dy: number): number { return Number(this.handle.spill_container?.(body, cells, dx, dy) ?? 0); }
  v11StateJson(): string { try { return this.handle.v11_state_json?.() ?? '{}'; } catch { return '{}'; } }
  drainEvents(): any[] {
    try { return JSON.parse(this.handle.events_json()); } catch { return []; }
  }
  stats() {
    try { return JSON.parse(this.handle.stats_json()); } catch {
      return { tick: 0, bodies: 0, parts: 0, queuedSpawns: 0, quarantined: 0, evictions: 0, rngDraws: 0 };
    }
  }
  setConfig(cfg: WorldConfigMsg): void {
    const json = JSON.stringify(cfg);
    this.handle.set_config_json(json);
    this.configJson = json;
  }
  registerPack(json: string): number {
    const n = this.handle.register_objects_json(json);
    this.packs.push(json);
    return typeof n === 'number' ? n : 0;
  }
  evaluateSituation(json: string) {
    try {
      return JSON.parse(this.handle.evaluate_situation_json(json));
    } catch {
      return { status: 'error', won: false, predicates: [] };
    }
  }
  injectNan(bodyId: number): void { this.handle.inject_nan(bodyId); }
  snapshotJson(): string {
    try { return this.handle.snapshot_json(); } catch { return '{}'; }
  }
  clear(seed?: number): void {
    const s = seed ?? 42;
    this.handle.free?.();
    const SimHandle = this.mod.SimHandle ?? this.mod.default?.SimHandle;
    // Keep the active region WorldConfig + lazily registered packs across a reload.
    this.handle = new SimHandle(s >>> 0, this.configJson);
    for (const json of this.packs) {
      try { this.handle.register_objects_json(json); } catch { /* keep the world usable */ }
    }
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function summarizeMs(samples: number[]): { p50: number; p95: number; p99: number } {
  const s = [...samples].sort((a, b) => a - b);
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return { p50: r(percentile(s, 50)), p95: r(percentile(s, 95)), p99: r(percentile(s, 99)) };
}

/**
 * Worker-side core. Kept DOM-free so Node unit tests can drive it directly.
 */
export class WorkerCore {
  readonly ring: FrameRing;
  readonly eventRing: EventRing;
  private adapter: EngineAdapter | null = null;
  private post: PostFn;
  private factory: AdapterFactory;
  private framesPosted = 0;
  private lastEventsAppended = 0;
  private pendingPacks: string[] = [];

  constructor(post: PostFn, factory: AdapterFactory = loadDefaultAdapter) {
    this.post = post;
    this.factory = factory;
    this.ring = new FrameRing(GRID_OFFSET + GRID_BYTES);
    this.eventRing = new EventRing(EVENT_RING_SLOTS);
  }

  get engine(): EngineAdapter | null {
    return this.adapter;
  }

  async init(seed: number, config?: WorldConfigMsg): Promise<void> {
    this.adapter = await this.factory(seed, config);
    this.flushPacks();
    this.post({ type: 'ready', adapter: this.adapter.name });
  }

  initSync(seed: number, config?: WorldConfigMsg): void {
    const a = this.factory(seed, config);
    if (a instanceof Promise) throw new Error('factory is async; use init()');
    this.adapter = a;
    this.flushPacks();
    this.post({ type: 'ready', adapter: a.name });
  }

  /** Queue or apply a lazily loaded pack bundle. Packs sent before init are applied after it. */
  registerPack(json: string): number {
    if (!this.adapter) {
      this.pendingPacks.push(json);
      return 0;
    }
    return this.adapter.registerPack?.(json) ?? 0;
  }

  private flushPacks(): void {
    for (const json of this.pendingPacks) this.adapter?.registerPack?.(json);
    this.pendingPacks = [];
  }

  handleMessage(msg: MainToWorker): void {
    switch (msg.type) {
      case 'init':
        void this.init(msg.seed, msg.config).catch(e => {
          this.post({ type: 'error', message: e instanceof Error ? e.message : 'engine init failed' });
        });
        break;
      case 'config':
        this.adapter?.setConfig(msg.config);
        break;
      case 'register-pack':
        this.registerPack(msg.json);
        break;
      case 'evaluate-situation': {
        const result = this.adapter?.evaluateSituation?.(msg.json) ?? { status: 'unsupported', won: false, predicates: [] };
        this.post({ type: 'situation-result', result });
        break;
      }
      case 'spawn':
        if (msg.x !== undefined && msg.y !== undefined) this.adapter?.requestSpawnAt(msg.prompt, msg.x, msg.y);
        else this.adapter?.requestSpawn(msg.prompt);
        break;
      case 'step':
        for (let i = 0; i < msg.frames; i++) this.tick();
        break;
      case 'clear':
        this.adapter?.clear(msg.seed);
        break;
      case 'fill-water':
        this.adapter?.fillWaterBasin?.();
        break;
      case 'inject-nan':
        this.adapter?.injectNan(msg.bodyId);
        break;
      case 'v11': {
        let json = '{}';
        if (msg.action === 'connector' && msg.kind && msg.a !== undefined && msg.b !== undefined) {
          this.adapter?.addConnector?.(msg.kind, msg.a, msg.b, msg.rest);
        } else if (msg.action === 'breakable' && msg.body !== undefined && msg.threshold !== undefined) {
          this.adapter?.setBreakable?.(msg.body, msg.threshold);
        } else if (msg.action === 'fracture' && msg.body !== undefined) {
          this.adapter?.fractureBody?.(msg.body, msg.ix ?? 0, msg.iy ?? 0);
        } else if (msg.action === 'pour' && msg.body !== undefined) {
          this.adapter?.spillContainer?.(msg.body, msg.cells ?? 0, msg.dx ?? 0, msg.dy ?? 0);
        }
        json = this.adapter?.v11StateJson?.() ?? '{}';
        this.post({ type: 'v11-result', requestId: msg.requestId ?? 0, json });
        break;
      }
      case 'snapshot': {
        const snapshot = this.adapter?.snapshotJson?.() ?? '{}';
        this.post({ type: 'snapshot-result', requestId: msg.requestId, snapshot });
        break;
      }
      case 'ack': {
        this.ring.reclaim(msg.slot, msg.buffer);
        break;
      }
      case 'ack-events': {
        this.eventRing.acknowledge(msg.eventSeq);
        break;
      }
      case 'start-bench':
        this.runBench(msg.mode, msg.frames);
        break;
      default:
        break;
    }
  }

  private writeFrame(frame: Float32Array): number {
    const buf = this.ring.writeBuffer;
    const srcFloats = Math.min(frame.length, MAX_PARTS * PART_FLOATS);
    const dst = new Float32Array(buf, 0, srcFloats);
    dst.set(frame.subarray(0, srcFloats));
    // Pack the cellular grid RGBA pixels after the part area in the same ring slot.
    const grid = this.adapter?.grid?.();
    const gridDst = new Uint8Array(buf, GRID_OFFSET, GRID_BYTES);
    if (grid && grid.length === GRID_BYTES) gridDst.set(grid);
    else gridDst.fill(0);
    return Math.floor(srcFloats / PART_FLOATS);
  }

  private stats(extra?: Partial<WorkerStats>): WorkerStats {
    const st = this.adapter?.stats();
    return {
      tick: st?.tick ?? 0,
      bodies: st?.bodies ?? 0,
      parts: st?.parts ?? 0,
      drawCalls: 0,
      queuedSpawns: st?.queuedSpawns ?? 0,
      quarantined: st?.quarantined ?? 0,
      evictions: st?.evictions ?? 0,
      rngDraws: st?.rngDraws ?? 0,
      eventBacklog: this.eventRing.backlog,
      eventDropped: this.eventRing.dropped,
      gridCells: st?.gridCells ?? 0,
      gridRevision: st?.gridRevision ?? 0,
      ...extra,
    };
  }

  /** One simulation tick: step, queue discrete events, publish coalesced frame if possible. */
  tick(): FrameMessage | null {
    if (!this.adapter) return null;
    const t0 = performance.now();
    this.adapter.step();
    const stepMs = performance.now() - t0;
    const evs = this.adapter.drainEvents();
    this.eventRing.appendAll(evs);
    this.lastEventsAppended = evs.length;
    const partCount = this.writeFrame(this.adapter.frame());
    return this.publish(partCount, stepMs);
  }

  private publish(partCount: number, stepMs?: number): FrameMessage | null {
    const sent = this.ring.publish();
    if (!sent) return null;
    this.framesPosted++;
    const stats = this.stats(stepMs !== undefined ? { stepMsP50: stepMs } : undefined);
    const msg: FrameMessage = {
      type: 'frame',
      slot: sent.slot,
      seq: sent.seq,
      partCount,
      buffer: sent.buffer,
      gridRevision: stats.gridRevision ?? 0,
      gridCells: stats.gridCells ?? 0,
      events: this.eventRing.unacked(),
      eventHighWater: this.eventRing.currentSeq,
      stats,
    };
    this.post(msg, [sent.buffer]);
    return msg;
  }

  /** Force-publish the current transform snapshot (used after coalesced ticks). */
  flush(): FrameMessage | null {
    if (!this.adapter) return null;
    const partCount = Math.floor(Math.min(this.adapter.frame().length, MAX_PARTS * PART_FLOATS) / PART_FLOATS);
    return this.publish(partCount);
  }

  private runBench(mode: string, frames: number): void {
    if (!this.adapter) return;
    if (mode === 'grid') this.adapter.prepareBenchGrid?.();
    const stepSamples: number[] = [];
    let partCount = 0;
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      this.adapter.step();
      const dt = performance.now() - t0;
      stepSamples.push(dt);
      this.eventRing.appendAll(this.adapter.drainEvents());
      partCount = Math.floor(this.adapter.frame().length / PART_FLOATS);
    }
    const st = this.adapter.stats();
    const result: BenchStats = {
      mode,
      frames,
      stepMs: summarizeMs(stepSamples),
      renderMs: { p50: 0, p95: 0, p99: 0 },
      drawCalls: 0,
      quarantined: st.quarantined,
      bodies: st.bodies,
      parts: Math.min(partCount, MAX_PARTS),
    };
    // Publish one final frame so the main thread can render the bench scene.
    this.writeFrame(this.adapter.frame());
    this.publish(Math.min(partCount, MAX_PARTS));
    this.post({ type: 'bench-result', result });
  }
}

/** Browser worker entry: wire WorkerCore to the DedicatedWorkerGlobalScope. */
export function isWorkerScope(): boolean {
  return typeof self !== 'undefined' && typeof (self as any).postMessage === 'function' && typeof (window as any) === 'undefined';
}

let coreInstance: WorkerCore | null = null;
export function getWorkerCore(): WorkerCore {
  if (!coreInstance) {
    coreInstance = new WorkerCore((msg, transfer) => {
      (self as any).postMessage(msg, transfer ?? []);
    });
  }
  return coreInstance;
}

if (isWorkerScope()) {
  const core = getWorkerCore();
  (self as any).addEventListener('message', (ev: MessageEvent) => {
    core.handleMessage(ev.data as MainToWorker);
  });
  // Expose for tests / debugging inside the worker.
  (self as any).__nstyWorkerCore = core;
}

export { RING_SLOTS, PART_BYTES };
