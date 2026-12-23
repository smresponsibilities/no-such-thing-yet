import { PART_BYTES, MAX_EVENT_BACKLOG, QueuedSimEvent, RawSimEvent } from './protocol.js';

/**
 * Append-only bounded discrete event queue (64 slots).
 * Events stay queued until the main thread acknowledges drain, so frame
 * coalescing can never drop them. Only the oldest slot is reused when the
 * ring is full and main has not acked; that case is counted as `dropped`.
 */
export class EventRing {
  readonly capacity: number;
  private items: (QueuedSimEvent | null)[];
  private seq = 0;
  private ackedSeq = 0;
  private highWater = 0;
  dropped = 0;

  constructor(capacity = MAX_EVENT_BACKLOG) {
    this.capacity = capacity;
    this.items = new Array(capacity).fill(null);
  }

  append(event: RawSimEvent): QueuedSimEvent {
    const seq = ++this.seq;
    const slot = (seq - 1) % this.capacity;
    if (this.items[slot] !== null) {
      // Ring full: the oldest unacked event is overwritten (bounded memory).
      this.dropped++;
      if (this.highWater === seq - this.capacity - 1) this.highWater++;
    }
    const queued: QueuedSimEvent = { ...event, seq };
    this.items[slot] = queued;
    if (seq > this.highWater) this.highWater = seq;
    return queued;
  }

  appendAll(events: RawSimEvent[]): void {
    for (const e of events) this.append(e);
  }

  /** Return all events with seq > ackedSeq in order (copies are structured-cloned by postMessage). */
  unacked(): QueuedSimEvent[] {
    const out: QueuedSimEvent[] = [];
    for (const item of this.items) {
      if (item && item.seq > this.ackedSeq) out.push(item);
    }
    out.sort((a, b) => a.seq - b.seq);
    return out;
  }

  /** Acknowledge all events up to and including `eventSeq`. Returns number cleared. */
  acknowledge(eventSeq: number): number {
    if (eventSeq <= this.ackedSeq) return 0;
    const upto = Math.min(eventSeq, this.seq);
    let cleared = 0;
    for (let i = 0; i < this.capacity; i++) {
      const it = this.items[i];
      if (it && it.seq <= upto) {
        this.items[i] = null;
        cleared++;
      }
    }
    this.ackedSeq = upto;
    return cleared;
  }

  get backlog(): number {
    return this.items.reduce((n, it) => n + (it ? 1 : 0), 0);
  }
  get currentSeq(): number {
    return this.seq;
  }
  get lastAckedSeq(): number {
    return this.ackedSeq;
  }
}

/**
 * Triple-buffer ring for zero-copy transform snapshots (no SharedArrayBuffer).
 *
 * Ownership invariant: every slot is either owned by the worker (writable) or
 * in flight to the main thread. `owned + inFlight === 3` at all times.
 * When the main thread stalls, the worker keeps simulating at 60 Hz and writes
 * into its single owned scratch slot; frames coalesce (latest snapshot wins)
 * instead of stalling. Only discrete events must never be coalesced (EventRing).
 */
export class FrameRing {
  readonly slots = 3;
  private buffers: ArrayBuffer[];
  private inFlight: boolean[] = [false, false, false];
  private slotSeq: number[] = [0, 0, 0];
  private activeSlot = 0;
  private seq = 0;
  coalesced = 0;

  constructor(bytesPerSlot: number) {
    this.buffers = [0, 1, 2].map(() => new ArrayBuffer(bytesPerSlot));
  }

  /** The buffer the worker currently owns for writing the next snapshot. */
  get writeBuffer(): ArrayBuffer {
    return this.buffers[this.activeSlot];
  }
  get ownedCount(): number {
    return this.inFlight.filter((v) => !v).length;
  }
  get inFlightCount(): number {
    return this.inFlight.filter((v) => v).length;
  }

  /** Publish the current active buffer (transfer it to main) if a free slot remains; else coalesce. */
  publish(): { slot: number; buffer: ArrayBuffer; seq: number } | null {
    const free = this.inFlight.map((f, i) => (f ? -1 : i)).filter((i) => i >= 0 && i !== this.activeSlot);
    if (free.length === 0) {
      // Main thread is behind: keep writing the owned scratch buffer. Latest transform wins.
      this.coalesced++;
      return null;
    }
    const sending = this.activeSlot;
    this.seq++;
    this.inFlight[sending] = true;
    this.slotSeq[sending] = this.seq;
    // Detach from worker: transfer the ArrayBuffer to the main thread.
    const buffer = this.buffers[sending];
    if (buffer.byteLength === 0) {
      // Defensive: a transferred buffer cannot be written; allocate a fresh slot buffer.
      this.buffers[sending] = new ArrayBuffer(PART_BYTES);
      throw new Error('FrameRing slot already detached');
    }
    this.activeSlot = free[0];
    return { slot: sending, buffer, seq: this.seq };
  }

  /** Main thread returned the slot buffer; worker owns it again. */
  reclaim(slot: number, buffer: ArrayBuffer): void {
    if (slot < 0 || slot >= this.slots) throw new Error(`bad slot ${slot}`);
    if (!this.inFlight[slot]) throw new Error(`slot ${slot} is not in flight`);
    this.inFlight[slot] = false;
    this.buffers[slot] = buffer;
  }

  slotState(): { inFlight: boolean; seq: number }[] {
    return this.inFlight.map((f, i) => ({ inFlight: f, seq: this.slotSeq[i] }));
  }
}
