// NSTY-102: triple-buffer ring + append-only event queue unit tests.
// Run after `npm run build` (imports compiled dist/worker/*.js).
import assert from 'node:assert';
import {
  PART_BYTES,
  PART_FLOATS,
  OFFSET,
  STATE_FLAGS,
  RING_SLOTS,
  EVENT_RING_SLOTS,
  packPart,
  unpackPart,
  floatsToParts,
} from '../dist/worker/protocol.js';
import { EventRing, FrameRing } from '../dist/worker/ring.js';
import { WorkerCore } from '../dist/worker/sim-worker.js';
import { FrameBridge } from '../dist/worker/bridge.js';
import { MockAdapter } from '../dist/worker/mock-adapter.js';

// --- 1. Exact byte offsets and bitmask pack/unpack round-trips ---
{
  assert.equal(PART_BYTES, 48, '48 bytes per visible part');
  assert.equal(PART_FLOATS, 12, '12 float32 per visible part');
  const p = {
    x: 1.25, y: 2.5, rot: -0.75, sx: 0.5, sy: 0.25,
    u0: 0.125, v0: 0.25, u1: 0.375, v1: 0.5,
    tint: 0xe8613cff, flags: STATE_FLAGS.FLAMING | STATE_FLAGS.GIANT | STATE_FLAGS.METALLIC, z: 3,
  };
  const bytes = packPart(p);
  assert.equal(bytes.byteLength, 48);
  const dv = new DataView(bytes.buffer);
  assert.equal(dv.getFloat32(OFFSET.x * 4, true), 1.25);
  assert.equal(dv.getFloat32(OFFSET.y * 4, true), 2.5);
  assert.equal(dv.getFloat32(OFFSET.rot * 4, true), -0.75);
  assert.equal(dv.getFloat32(OFFSET.sx * 4, true), 0.5);
  assert.equal(dv.getFloat32(OFFSET.sy * 4, true), 0.25);
  assert.equal(dv.getFloat32(OFFSET.u0 * 4, true), 0.125);
  assert.equal(dv.getFloat32(OFFSET.v0 * 4, true), 0.25);
  assert.equal(dv.getFloat32(OFFSET.u1 * 4, true), 0.375);
  assert.equal(dv.getFloat32(OFFSET.v1 * 4, true), 0.5);
  assert.equal(dv.getUint32(OFFSET.tint * 4, true), 0xe8613cff);
  assert.equal(dv.getUint32(OFFSET.flags * 4, true), p.flags);
  assert.equal(dv.getFloat32(OFFSET.z * 4, true), 3);
  assert.deepEqual(unpackPart(bytes), p, 'pack/unpack round-trip exact');

  // Bitmask constants are distinct powers of two.
  const flagValues = Object.values(STATE_FLAGS);
  assert.equal(new Set(flagValues).size, flagValues.length, 'state flag bits unique');
  for (const v of flagValues) assert.equal(v & (v - 1), 0, 'state flag is a single bit');
  assert.equal(STATE_FLAGS.FLAMING, 1);
  assert.equal(STATE_FLAGS.FROZEN, 2);
  assert.equal(STATE_FLAGS.WET, 4);
  assert.equal(STATE_FLAGS.ELECTRIFIED, 8);
  assert.equal(STATE_FLAGS.METALLIC, 16);
  assert.equal(STATE_FLAGS.GHOSTLY, 32);
  assert.equal(STATE_FLAGS.GIANT, 64);

  // Rust export_frame() layout: 12 floats per part, tint/flags stored as f32 bits.
  const floats = new Float32Array(24);
  const bits = new Uint32Array(floats.buffer);
  floats[0] = 2; floats[1] = 3; floats[2] = 0.5; floats[3] = 0.44; floats[4] = 0.44;
  floats[5] = 0; floats[6] = 0; floats[7] = 0.125; floats[8] = 0.125;
  bits[9] = 0xb07a4bff; bits[10] = STATE_FLAGS.FLAMING | STATE_FLAGS.FROZEN; floats[11] = 1;
  const parts = floatsToParts(floats, 1);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].x, 2);
  assert.equal(parts[0].tint, 0xb07a4bff);
  assert.equal(parts[0].flags, STATE_FLAGS.FLAMING | STATE_FLAGS.FROZEN);
  assert.equal(parts[0].z, 1);
}

// --- 2. Event ring: bounded, append-only until ack ---
{
  assert.equal(EVENT_RING_SLOTS, 64);
  const ring = new EventRing(EVENT_RING_SLOTS);
  for (let i = 0; i < 10; i++) ring.append({ kind: 'ignition', body: i });
  assert.equal(ring.backlog, 10);
  const unacked = ring.unacked();
  assert.equal(unacked.length, 10);
  assert.deepEqual(unacked.map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(ring.acknowledge(4), 4);
  assert.deepEqual(ring.unacked().map((e) => e.seq), [5, 6, 7, 8, 9, 10]);
  // Bounded: 70 more events overflow the 64-slot ring and count drops, never throw.
  for (let i = 0; i < 70; i++) ring.append({ kind: 'collision', impulse: i });
  assert.equal(ring.backlog, 64, 'event ring bounded at 64 slots');
  assert.ok(ring.dropped >= 6, `oldest unacked overflow counted (dropped=${ring.dropped})`);
  ring.acknowledge(ring.currentSeq);
  assert.equal(ring.backlog, 0, 'ack clears drained events');
}

// --- 3. FrameRing invariant ---
{
  const ring = new FrameRing(48 * 4);
  assert.equal(RING_SLOTS, 3);
  assert.equal(ring.ownedCount + ring.inFlightCount, 3);
  const a = ring.publish()!;
  assert.equal(ring.ownedCount + ring.inFlightCount, 3);
  const b = ring.publish()!;
  assert.equal(ring.ownedCount + ring.inFlightCount, 3);
  const c = ring.publish();
  assert.equal(c, null, 'third publish coalesces while main holds two frames');
  assert.equal(ring.inFlightCount, 2);
  assert.equal(ring.ownedCount, 1);
  ring.reclaim(a.slot, a.buffer);
  assert.equal(ring.ownedCount + ring.inFlightCount, 3);
  assert.ok(b.seq === 2);
}

// --- Test adapter emitting exactly 3 events per tick for 5 ticks, 4 parts ---
class StalledTestAdapter extends MockAdapter {
  private n = 0;
  override step(): void {
    this.n++;
    // no physics work needed for the protocol test
  }
  override drainEvents(): any[] {
    if (this.n > 5) return [];
    return [
      { kind: 'spawn', body: this.n, word: 'wood' },
      { kind: 'collision', body_a: 1, body_b: 2, material_a: 'wood', material_b: 'stone', impulse: 1.5 },
      { kind: 'ignition', body: this.n },
    ];
  }
  override frame(): Float32Array {
    const f = new Float32Array(4 * 12);
    const bits = new Uint32Array(f.buffer);
    for (let i = 0; i < 4; i++) {
      f[i * 12 + 0] = i;
      f[i * 12 + 3] = 0.44;
      f[i * 12 + 4] = 0.44;
      bits[i * 12 + 9] = 0xb07a4bff;
      bits[i * 12 + 10] = i === 0 ? STATE_FLAGS.FLAMING : 0;
    }
    return f;
  }
}

// --- 4. 40 ms main-thread stall: worker steady, ownership never leaks, 15 events intact ---
{
  const queue: { msg: any; cloned: any }[] = [];
  let paused = true;
  let handler: ((msg: any) => void) | null = null;
  const core = new WorkerCore((msg, transfer) => {
    if (msg.type === 'ready') { handler?.(msg); return; }
    const cloned = structuredClone(msg, { transfer: (transfer ?? []).filter((b): b is ArrayBuffer => b instanceof ArrayBuffer) });
    queue.push({ msg, cloned });
    if (!paused) flushToMain();
  }, (seed, config) => new StalledTestAdapter(seed, config));
  function flushToMain() {
    while (queue.length && !paused) {
      const item = queue.shift()!;
      handler?.(item.cloned);
    }
  }
  const transport = {
    postMessage(msg: any, transfer: Transferable[] = []) {
      // Main -> worker: immediate. Validate buffer ownership on ack.
      if (msg.type === 'ack') {
        assert.ok(msg.buffer instanceof ArrayBuffer, 'ack returns a live buffer');
        assert.ok(msg.buffer.byteLength > 0, 'ack buffer is not detached');
      }
      core.handleMessage(msg);
    },
    setHandler(h: (msg: any) => void) { handler = h; },
  };
  const bridge = new FrameBridge(transport as any, { seed: 42 });
  core.initSync(42);
  assert.equal(bridge.isReady, true);
  assert.equal(bridge.currentAdapter, 'mock');

  // Worker runs 5 ticks (83 ms) while the main thread is stalled for 40 ms (>= 2 frames).
  core.handleMessage({ type: 'spawn', prompt: 'wood' });
  let coalescedDuringStall = 0;
  for (let t = 0; t < 5; t++) {
    const before = core.ring.coalesced;
    core.tick();
    coalescedDuringStall += core.ring.coalesced - before;
    assert.equal(core.ring.ownedCount + core.ring.inFlightCount, 3, `ownership invariant holds at tick ${t + 1}`);
  }
  assert.ok(coalescedDuringStall >= 1, `frames coalesce while main is stalled (coalesced=${coalescedDuringStall})`);
  assert.equal(core.ring.inFlightCount, 2, 'never more than two buffers in flight');
  assert.equal(core.ring.ownedCount, 1, 'worker keeps one scratch buffer and stays steady');
  assert.equal(queue.length, 2, 'only non-coalesced frames are posted');
  // Events were generated on all 5 ticks but only 2 frames were posted so far.
  assert.equal(core.eventRing.currentSeq, 15, 'all 15 discrete events are queued in the append-only ring');

  // Stall ends: main resumes and drains queued frame messages.
  paused = false;
  flushToMain();
  // Worker tick with no new events publishes the coalesced latest snapshot together with unacked events.
  core.tick();
  // Main drains: all 15 discrete events arrive intact, exactly once.
  const events = bridge.drainEvents();
  assert.equal(events.length, 15, `all 15 discrete events delivered intact (got ${events.length})`);
  assert.deepEqual(events.map((e) => e.seq), Array.from({ length: 15 }, (_, i) => i + 1));
  const kinds = events.map((e) => e.kind);
  assert.equal(kinds.filter((k) => k === 'spawn').length, 5);
  assert.equal(kinds.filter((k) => k === 'collision').length, 5);
  assert.equal(kinds.filter((k) => k === 'ignition').length, 5);
  assert.equal(core.eventRing.backlog, 0, 'worker event ring clears only after main acknowledges drain');
  assert.equal(core.ring.ownedCount + core.ring.inFlightCount, 3, 'ownership invariant holds after drain');
  assert.equal(core.ring.inFlightCount, 0, 'no buffer leaks after drain');

  // Real mock adapter smoke: spawn + step + frame + events.
  const q2: any[] = [];
  let h2: ((msg: any) => void) | null = null;
  const core2 = new WorkerCore((msg, transfer) => {
    if (msg.type === 'ready') { h2?.(msg); return; }
    const cloned = structuredClone(msg, { transfer: (transfer ?? []).filter((b): b is ArrayBuffer => b instanceof ArrayBuffer) });
    q2.push(cloned);
    h2?.(cloned);
  }, (seed, cfg) => new MockAdapter(seed, cfg));
  const bridge2 = new FrameBridge({ postMessage: (m: any) => core2.handleMessage(m), setHandler: (h: any) => (h2 = h) } as any, { seed: 7 });
  core2.initSync(7);
  bridge2.spawn('giant flaming wood');
  bridge2.spawn('flibberty');
  bridge2.step(30);
  const evs = bridge2.drainEvents();
  assert.ok(evs.some((e) => e.kind === 'spawn'));
  assert.ok(evs.some((e) => e.kind === 'unmapped_word'));
  const meta = bridge2.latestMeta!;
  assert.ok(meta.partCount >= 8, 'mock renders 4 parts per body');
  assert.ok(meta.stats.bodies <= 300);
}

console.log('ok worker: 48-byte offsets + bitmask round-trip, 64-slot event ring, triple-buffer ownership, 40ms stall coalescing, 15 events intact');
