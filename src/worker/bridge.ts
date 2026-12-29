import {
  FrameMessage,
  MainToWorker,
  PartInstance,
  QueuedSimEvent,
  WorkerToMain,
  WorkerStats,
  WorldConfigMsg,
  SituationResult,
  GRID_BYTES,
  GRID_OFFSET,
  floatsToParts,
} from './protocol.js';

export interface WorkerTransport {
  postMessage(msg: MainToWorker, transfer?: Transferable[]): void;
  setHandler(handler: (msg: WorkerToMain) => void): void;
}

/** Wrap a real Worker as a transport. Uses module workers; no SharedArrayBuffer needed. */
export class BrowserWorkerTransport implements WorkerTransport {
  private handler: ((msg: WorkerToMain) => void) | null = null;
  constructor(private worker: Worker) {
    worker.addEventListener('message', (ev: MessageEvent) => {
      this.handler?.(ev.data as WorkerToMain);
    });
    worker.addEventListener('error', (ev) => {
      this.handler?.({ type: 'error', message: String(ev.message ?? 'worker error') });
    });
  }
  postMessage(msg: MainToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(msg, transfer);
  }
  setHandler(handler: (msg: WorkerToMain) => void): void {
    this.handler = handler;
  }
  terminate(): void {
    this.worker.terminate();
  }
}

export interface BridgeOptions {
  seed?: number;
  config?: WorldConfigMsg;
  onFrame?: (parts: PartInstance[], meta: FrameMeta) => void;
  onEvents?: (events: QueuedSimEvent[]) => void;
  onReady?: (adapter: 'wasm' | 'mock') => void;
}

export interface FrameMeta {
  seq: number;
  slot: number;
  partCount: number;
  stats: WorkerStats;
  /** View into the transferred frame buffer (valid during onFrame only). */
  grid?: Uint8Array;
  gridRevision?: number;
  gridCells?: number;
  /** Newly arrived simulation events for visual FX (non-draining). */
  events?: QueuedSimEvent[];
}

interface Latest {
  slot: number;
  seq: number;
  buffer: ArrayBuffer;
  partCount: number;
  stats: WorkerStats;
  ackedBuffer: boolean;
  gridRevision: number;
  gridCells: number;
}

/**
 * Main-thread bridge. Owns the receive side of the triple-buffer ring and the
 * drain acknowledgement of the discrete event queue.
 *
 * - A new frame releases (acks) the previous frame's slot buffer back to the worker.
 * - Events are copied into `pendingEvents` and deduplicated by seq.
 * - The worker event ring is only cleared when the main thread calls drainEvents()
 *   (or explicitly acknowledges), so coalesced ticks never lose events.
 */
export class FrameBridge {
  private latest: Latest | null = null;
  private pendingEvents: QueuedSimEvent[] = [];
  private seenEventSeq = 0;
  private ackedEventSeq = 0;
  private receivedEventSeq = 0;
  private ready = false;
  private adapter: 'wasm' | 'mock' | null = null;
  private lastStats: WorkerStats | null = null;
  private benchResolver: ((result: any) => void) | null = null;
  private situationResolver: ((result: SituationResult) => void) | null = null;
  private snapshotResolver: ((result: any) => void) | null = null;
  private snapshotRequestId = 0;
  private v11RequestId = 0;
  private v11Results = new Map<number, string>();
  private errorHandler: ((msg: string) => void) | null = null;

  constructor(private transport: WorkerTransport, private options: BridgeOptions = {}) {
    transport.setHandler((msg) => this.onMessage(msg));
  }

  start(): void {
    this.transport.postMessage({ type: 'init', seed: this.options.seed ?? 42, config: this.options.config });
  }

  private onMessage(msg: WorkerToMain): void {
    if (msg.type === 'ready') {
      this.ready = true;
      this.adapter = msg.adapter;
      this.options.onReady?.(msg.adapter);
      return;
    }
    if (msg.type === 'bench-result') {
      this.benchResolver?.(msg.result);
      this.benchResolver = null;
      return;
    }
    if (msg.type === 'situation-result') {
      this.situationResolver?.(msg.result);
      this.situationResolver = null;
      return;
    }
    if (msg.type === 'snapshot-result') {
      if (msg.requestId === this.snapshotRequestId) {
        let parsed: any = {};
        try { parsed = JSON.parse(msg.snapshot); } catch { /* keep empty snapshot */ }
        this.snapshotResolver?.(parsed);
        this.snapshotResolver = null;
      }
      return;
    }
    if (msg.type === 'v11-result') {
      this.v11Results.set(msg.requestId, msg.json);
      return;
    }
    if (msg.type === 'error') {
      this.errorHandler?.(msg.message);
      return;
    }
    if (msg.type !== 'frame') return;
    // Release the previous frame buffer back to the worker (slow main: stale frames coalesce).
    if (this.latest) this.ackLatest();
    this.latest = {
      slot: msg.slot,
      seq: msg.seq,
      buffer: msg.buffer,
      partCount: msg.partCount,
      stats: msg.stats,
      ackedBuffer: false,
      gridRevision: msg.gridRevision,
      gridCells: msg.gridCells,
    };
    this.lastStats = msg.stats;
    // Copy newly seen discrete events. The worker keeps them queued until acked.
    let maxSeq = this.seenEventSeq;
    const newEvents: QueuedSimEvent[] = [];
    for (const e of msg.events) {
      if (e.seq > this.seenEventSeq) {
        this.pendingEvents.push(e);
        newEvents.push(e);
        if (e.seq > maxSeq) maxSeq = e.seq;
      }
    }
    this.seenEventSeq = maxSeq;
    this.receivedEventSeq = Math.max(this.receivedEventSeq, msg.eventHighWater);
    const parts = this.latest ? floatsToParts(new Float32Array(msg.buffer, 0, msg.partCount * 12), msg.partCount) : [];
    const grid = msg.gridCells > 0 ? new Uint8Array(msg.buffer, GRID_OFFSET, GRID_BYTES) : undefined;
    this.options.onFrame?.(parts, {
      seq: msg.seq,
      slot: msg.slot,
      partCount: msg.partCount,
      stats: msg.stats,
      grid,
      gridRevision: msg.gridRevision,
      gridCells: msg.gridCells,
      events: newEvents,
    });
  }

  /** Return the current frame's buffer to the worker. */
  private ackLatest(): void {
    const l = this.latest;
    if (!l || l.ackedBuffer) return;
    l.ackedBuffer = true;
    this.transport.postMessage({ type: 'ack', slot: l.slot, frameSeq: l.seq, buffer: l.buffer }, [l.buffer]);
  }

  /**
   * Drain all discrete events received so far and acknowledge them to the worker.
   * This is the ONLY place the worker clears its append-only event ring.
   */
  drainEvents(): QueuedSimEvent[] {
    const out = this.pendingEvents;
    this.pendingEvents = [];
    if (this.seenEventSeq > this.ackedEventSeq) {
      this.ackedEventSeq = this.seenEventSeq;
      this.transport.postMessage({ type: 'ack-events', eventSeq: this.ackedEventSeq });
    }
    // Also release the held frame buffer so the worker can keep publishing.
    if (this.latest) this.ackLatest();
    this.options.onEvents?.(out);
    return out;
  }

  /** Release the latest buffer back to the worker but keep events pending. */
  releaseFrame(): void {
    if (this.latest) this.ackLatest();
  }

  get isReady(): boolean {
    return this.ready;
  }
  get currentAdapter(): 'wasm' | 'mock' | null {
    return this.adapter;
  }
  get latestMeta(): FrameMeta | null {
    if (!this.latest) return null;
    return {
      seq: this.latest.seq,
      slot: this.latest.slot,
      partCount: this.latest.partCount,
      stats: this.latest.stats,
      gridRevision: this.latest.gridRevision,
      gridCells: this.latest.gridCells,
    };
  }
  get debugStats(): { stats: WorkerStats | null; pendingEvents: number; seenEventSeq: number; ackedEventSeq: number } {
    return { stats: this.lastStats, pendingEvents: this.pendingEvents.length, seenEventSeq: this.seenEventSeq, ackedEventSeq: this.ackedEventSeq };
  }

  spawn(prompt: string, x?: number, y?: number): void {
    this.transport.postMessage({ type: 'spawn', prompt, x, y });
  }
  setConfig(config: WorldConfigMsg): void {
    this.transport.postMessage({ type: 'config', config });
  }
  /** NSTY-403: lazily register a country/continent pack bundle with the simulation. */
  registerPack(json: string): void {
    this.transport.postMessage({ type: 'register-pack', json });
  }
  /** NSTY-404: evaluate a situation's physics win predicates in the worker. */
  evaluateSituation(json: string): Promise<SituationResult> {
    return new Promise((resolve) => {
      this.situationResolver = resolve;
      this.transport.postMessage({ type: 'evaluate-situation', json });
    });
  }
  step(frames: number): void {
    this.transport.postMessage({ type: 'step', frames });
  }
  clear(seed?: number): void {
    this.transport.postMessage({ type: 'clear', seed });
  }
  fillWaterBasin(): void {
    this.transport.postMessage({ type: 'fill-water' });
  }
  injectNan(bodyId: number): void {
    this.transport.postMessage({ type: 'inject-nan', bodyId });
  }
  /** NSTY v1.1: contraption connector / fracture / pour commands. */
  addConnector(kind: string, a: number, b: number, rest?: number): void {
    this.transport.postMessage({ type: 'v11', action: 'connector', kind, a, b, rest });
  }
  setBreakable(body: number, threshold: number): void {
    this.transport.postMessage({ type: 'v11', action: 'breakable', body, threshold });
  }
  fractureBody(body: number, ix: number, iy: number): void {
    this.transport.postMessage({ type: 'v11', action: 'fracture', body, ix, iy });
  }
  spillContainer(body: number, cells: number, dx: number, dy: number): void {
    this.transport.postMessage({ type: 'v11', action: 'pour', body, cells, dx, dy });
  }
  /** NSTY v1.1: live IK / connector / container state snapshot (JSON). */
  v11State(): Promise<any> {
    return new Promise((resolve) => {
      this.v11RequestId += 1;
      const id = this.v11RequestId;
      const poll = () => {
        const hit = this.v11Results.get(id);
        if (hit !== undefined) {
          this.v11Results.delete(id);
          try { resolve(JSON.parse(hit)); } catch { resolve({}); }
          return;
        }
        setTimeout(poll, 8);
      };
      this.transport.postMessage({ type: 'v11', action: 'state', requestId: id });
      setTimeout(poll, 8);
    });
  }
  /** NSTY-502: ask the worker for the deterministic snapshot (queued after prior steps/spawns). */
  snapshot(): Promise<any> {
    return new Promise((resolve) => {
      this.snapshotRequestId += 1;
      this.snapshotResolver = resolve;
      this.transport.postMessage({ type: 'snapshot', requestId: this.snapshotRequestId });
    });
  }
  runBench(mode: string, frames: number): Promise<any> {
    return new Promise((resolve) => {
      this.benchResolver = resolve;
      this.transport.postMessage({ type: 'start-bench', mode, frames });
    });
  }
  onError(handler: (msg: string) => void): void {
    this.errorHandler = handler;
  }
}
