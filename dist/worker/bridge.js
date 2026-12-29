import { GRID_BYTES, GRID_OFFSET, floatsToParts, } from './protocol.js';
/** Wrap a real Worker as a transport. Uses module workers; no SharedArrayBuffer needed. */
export class BrowserWorkerTransport {
    worker;
    handler = null;
    constructor(worker) {
        this.worker = worker;
        worker.addEventListener('message', (ev) => {
            this.handler?.(ev.data);
        });
        worker.addEventListener('error', (ev) => {
            this.handler?.({ type: 'error', message: String(ev.message ?? 'worker error') });
        });
    }
    postMessage(msg, transfer = []) {
        this.worker.postMessage(msg, transfer);
    }
    setHandler(handler) {
        this.handler = handler;
    }
    terminate() {
        this.worker.terminate();
    }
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
    transport;
    options;
    latest = null;
    pendingEvents = [];
    seenEventSeq = 0;
    ackedEventSeq = 0;
    receivedEventSeq = 0;
    ready = false;
    adapter = null;
    lastStats = null;
    benchResolver = null;
    situationResolver = null;
    snapshotResolver = null;
    snapshotRequestId = 0;
    v11RequestId = 0;
    v11Results = new Map();
    errorHandler = null;
    constructor(transport, options = {}) {
        this.transport = transport;
        this.options = options;
        transport.setHandler((msg) => this.onMessage(msg));
    }
    start() {
        this.transport.postMessage({ type: 'init', seed: this.options.seed ?? 42, config: this.options.config });
    }
    onMessage(msg) {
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
                let parsed = {};
                try {
                    parsed = JSON.parse(msg.snapshot);
                }
                catch { /* keep empty snapshot */ }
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
        if (msg.type !== 'frame')
            return;
        // Release the previous frame buffer back to the worker (slow main: stale frames coalesce).
        if (this.latest)
            this.ackLatest();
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
        const newEvents = [];
        for (const e of msg.events) {
            if (e.seq > this.seenEventSeq) {
                this.pendingEvents.push(e);
                newEvents.push(e);
                if (e.seq > maxSeq)
                    maxSeq = e.seq;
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
    ackLatest() {
        const l = this.latest;
        if (!l || l.ackedBuffer)
            return;
        l.ackedBuffer = true;
        this.transport.postMessage({ type: 'ack', slot: l.slot, frameSeq: l.seq, buffer: l.buffer }, [l.buffer]);
    }
    /**
     * Drain all discrete events received so far and acknowledge them to the worker.
     * This is the ONLY place the worker clears its append-only event ring.
     */
    drainEvents() {
        const out = this.pendingEvents;
        this.pendingEvents = [];
        if (this.seenEventSeq > this.ackedEventSeq) {
            this.ackedEventSeq = this.seenEventSeq;
            this.transport.postMessage({ type: 'ack-events', eventSeq: this.ackedEventSeq });
        }
        // Also release the held frame buffer so the worker can keep publishing.
        if (this.latest)
            this.ackLatest();
        this.options.onEvents?.(out);
        return out;
    }
    /** Release the latest buffer back to the worker but keep events pending. */
    releaseFrame() {
        if (this.latest)
            this.ackLatest();
    }
    get isReady() {
        return this.ready;
    }
    get currentAdapter() {
        return this.adapter;
    }
    get latestMeta() {
        if (!this.latest)
            return null;
        return {
            seq: this.latest.seq,
            slot: this.latest.slot,
            partCount: this.latest.partCount,
            stats: this.latest.stats,
            gridRevision: this.latest.gridRevision,
            gridCells: this.latest.gridCells,
        };
    }
    get debugStats() {
        return { stats: this.lastStats, pendingEvents: this.pendingEvents.length, seenEventSeq: this.seenEventSeq, ackedEventSeq: this.ackedEventSeq };
    }
    spawn(prompt, x, y) {
        this.transport.postMessage({ type: 'spawn', prompt, x, y });
    }
    setConfig(config) {
        this.transport.postMessage({ type: 'config', config });
    }
    /** NSTY-403: lazily register a country/continent pack bundle with the simulation. */
    registerPack(json) {
        this.transport.postMessage({ type: 'register-pack', json });
    }
    /** NSTY-404: evaluate a situation's physics win predicates in the worker. */
    evaluateSituation(json) {
        return new Promise((resolve) => {
            this.situationResolver = resolve;
            this.transport.postMessage({ type: 'evaluate-situation', json });
        });
    }
    step(frames) {
        this.transport.postMessage({ type: 'step', frames });
    }
    clear(seed) {
        this.transport.postMessage({ type: 'clear', seed });
    }
    fillWaterBasin() {
        this.transport.postMessage({ type: 'fill-water' });
    }
    injectNan(bodyId) {
        this.transport.postMessage({ type: 'inject-nan', bodyId });
    }
    /** NSTY v1.1: contraption connector / fracture / pour commands. */
    addConnector(kind, a, b, rest) {
        this.transport.postMessage({ type: 'v11', action: 'connector', kind, a, b, rest });
    }
    setBreakable(body, threshold) {
        this.transport.postMessage({ type: 'v11', action: 'breakable', body, threshold });
    }
    fractureBody(body, ix, iy) {
        this.transport.postMessage({ type: 'v11', action: 'fracture', body, ix, iy });
    }
    spillContainer(body, cells, dx, dy) {
        this.transport.postMessage({ type: 'v11', action: 'pour', body, cells, dx, dy });
    }
    /** NSTY v1.1: live IK / connector / container state snapshot (JSON). */
    v11State() {
        return new Promise((resolve) => {
            this.v11RequestId += 1;
            const id = this.v11RequestId;
            const poll = () => {
                const hit = this.v11Results.get(id);
                if (hit !== undefined) {
                    this.v11Results.delete(id);
                    try {
                        resolve(JSON.parse(hit));
                    }
                    catch {
                        resolve({});
                    }
                    return;
                }
                setTimeout(poll, 8);
            };
            this.transport.postMessage({ type: 'v11', action: 'state', requestId: id });
            setTimeout(poll, 8);
        });
    }
    /** NSTY-502: ask the worker for the deterministic snapshot (queued after prior steps/spawns). */
    snapshot() {
        return new Promise((resolve) => {
            this.snapshotRequestId += 1;
            this.snapshotResolver = resolve;
            this.transport.postMessage({ type: 'snapshot', requestId: this.snapshotRequestId });
        });
    }
    runBench(mode, frames) {
        return new Promise((resolve) => {
            this.benchResolver = resolve;
            this.transport.postMessage({ type: 'start-bench', mode, frames });
        });
    }
    onError(handler) {
        this.errorHandler = handler;
    }
}
