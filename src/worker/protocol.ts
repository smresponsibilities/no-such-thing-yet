// Flat binary render frame protocol shared by sim-wasm (Rust) and the TS worker/renderers.
// 48 bytes / 12 float32s per visible part:
//   [x, y, rot, sx, sy, u0, v0, u1, v1, tintRGBA_packed, stateFlags_bitmask, zLayer]

export const PART_FLOATS = 12;
export const PART_BYTES = PART_FLOATS * 4; // 48
export const RING_SLOTS = 3;
export const EVENT_RING_SLOTS = 64;
export const MAX_EVENT_BACKLOG = 64;
// Cellular grid payload (NSTY-201): 256x144 RGBA8 packed after the part area in each ring slot.
export const GRID_W = 256;
export const GRID_H = 144;
export const GRID_BYTES = GRID_W * GRID_H * 4;
export const MAX_PARTS = 4000;
export const GRID_OFFSET = MAX_PARTS * PART_BYTES;

export const F32_BYTES = 4;
export const OFFSET = {
  x: 0,
  y: 1,
  rot: 2,
  sx: 3,
  sy: 4,
  u0: 5,
  v0: 6,
  u1: 7,
  v1: 8,
  tint: 9,
  flags: 10,
  z: 11,
} as const;

// stateFlags_bitmask constants (must match crates/sim-core/src/lib.rs).
export const STATE_FLAGS = {
  FLAMING: 1 << 0,
  FROZEN: 1 << 1,
  WET: 1 << 2,
  ELECTRIFIED: 1 << 3,
  METALLIC: 1 << 4,
  GHOSTLY: 1 << 5,
  GIANT: 1 << 6,
  TINT_MODE: 1 << 7,
  PARTICLE: 1 << 8,
} as const;

export type StateFlagName = keyof typeof STATE_FLAGS;

export interface PartInstance {
  x: number;
  y: number;
  rot: number;
  sx: number;
  sy: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** packed 0xRRGGBBAA */
  tint: number;
  /** stateFlags bitmask */
  flags: number;
  z: number;
}

export function packPart(part: PartInstance): Uint8Array {
  const buf = new ArrayBuffer(PART_BYTES);
  const f = new Float32Array(buf);
  f[OFFSET.x] = part.x;
  f[OFFSET.y] = part.y;
  f[OFFSET.rot] = part.rot;
  f[OFFSET.sx] = part.sx;
  f[OFFSET.sy] = part.sy;
  f[OFFSET.u0] = part.u0;
  f[OFFSET.v0] = part.v0;
  f[OFFSET.u1] = part.u1;
  f[OFFSET.v1] = part.v1;
  // Tint and flags are bit patterns stored in f32 slots (Float32 bits survive transfer).
  new Uint32Array(buf, OFFSET.tint * 4, 1)[0] = part.tint >>> 0;
  new Uint32Array(buf, OFFSET.flags * 4, 1)[0] = part.flags >>> 0;
  f[OFFSET.z] = part.z;
  return new Uint8Array(buf);
}

export function unpackPart(bytes: Uint8Array | ArrayBuffer, index = 0): PartInstance {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const buf = view.buffer as ArrayBuffer;
  const off = view.byteOffset + index * PART_BYTES;
  const f = new Float32Array(buf, off, PART_FLOATS);
  const u = new Uint32Array(buf, off, PART_FLOATS);
  return {
    x: f[OFFSET.x],
    y: f[OFFSET.y],
    rot: f[OFFSET.rot],
    sx: f[OFFSET.sx],
    sy: f[OFFSET.sy],
    u0: f[OFFSET.u0],
    v0: f[OFFSET.v0],
    u1: f[OFFSET.u1],
    v1: f[OFFSET.v1],
    tint: u[OFFSET.tint] >>> 0,
    flags: u[OFFSET.flags] >>> 0,
    z: f[OFFSET.z],
  };
}

/** Encode flat float array (from sim-wasm `frame()`) into the shared part format. */
export function floatsToParts(floats: Float32Array | number[], count = Math.floor(floats.length / PART_FLOATS)): PartInstance[] {
  const out: PartInstance[] = [];
  const view = floats instanceof Float32Array ? floats : new Float32Array(floats);
  const buf = (view.buffer as ArrayBuffer).slice(view.byteOffset, view.byteOffset + view.byteLength);
  for (let i = 0; i < count; i++) out.push(unpackPart(buf, i));
  return out;
}

export function hasFlag(flags: number, flag: number): boolean {
  return (flags & flag) !== 0;
}

/** True when any grid pixel has non-zero alpha (cheap early-out for texture upload). */
export function gridHasContent(grid: Uint8Array): boolean {
  for (let i = 3; i < grid.length; i += 4) {
    if (grid[i] !== 0) return true;
  }
  return false;
}

export function rgbaToCss(tint: number): string {
  const r = (tint >>> 24) & 0xff;
  const g = (tint >>> 16) & 0xff;
  const b = (tint >>> 8) & 0xff;
  const a = (tint & 0xff) / 255;
  return `rgba(${r},${g},${b},${a.toFixed(3)})`;
}

export interface TerrainProfileMsg {
  seed: number;
  roughness: number;
  waterLevel: number;
  surfaceMaterial: 'soil' | 'sand' | 'stone' | 'ice' | 'grass';
}

export interface WeatherMsg {
  rainRate: number;
  windGust: number;
  ambientLightning: number;
  thermalUpdraft: number;
}

export interface WorldConfigMsg {
  physicsRules?: number;
  gravity: number;
  temperatureC: number;
  wind: number;
  airDensity: number;
  oxygen: number;
  terrainProfile?: TerrainProfileMsg;
  weather?: WeatherMsg;
}

export type SimEventKind =
  | 'spawn'
  | 'collision'
  | 'ignition'
  | 'extinguish'
  | 'melt'
  | 'quarantine'
  | 'unmapped_word'
  | 'cap_evict'
  | 'flee';

export interface CollisionEvent {
  kind: 'collision';
  body_a: number;
  body_b: number;
  material_a: string;
  material_b: string;
  impulse: number;
}

/** Raw event from sim-core / mock adapter (snake_case `kind`). */
export interface RawSimEvent {
  kind: SimEventKind;
  [key: string]: unknown;
}

/** Event with a monotonically increasing queue sequence number. */
export type QueuedSimEvent = RawSimEvent & { seq: number };

export function isCollisionEvent(e: RawSimEvent): e is RawSimEvent & CollisionEvent {
  return e.kind === 'collision';
}

export type MainToWorker =
  | { type: 'init'; seed: number; config?: WorldConfigMsg }
  | { type: 'config'; config: WorldConfigMsg }
  | { type: 'register-pack'; json: string }
  | { type: 'evaluate-situation'; json: string }
  | { type: 'spawn'; prompt: string; x?: number; y?: number }
  | { type: 'step'; frames: number }
  | { type: 'clear'; seed?: number }
  | { type: 'fill-water' }
  | { type: 'ack'; slot: number; frameSeq: number; buffer: ArrayBuffer }
  | { type: 'ack-events'; eventSeq: number }
  | { type: 'set-paused'; paused: boolean }
  | { type: 'inject-nan'; bodyId: number }
  | { type: 'snapshot'; requestId: number }
  | { type: 'v11'; requestId?: number; action: 'state' | 'connector' | 'breakable' | 'fracture' | 'pour'; kind?: string; a?: number; b?: number; rest?: number; body?: number; threshold?: number; ix?: number; iy?: number; cells?: number; dx?: number; dy?: number }
  | { type: 'bench'; mode: 'bodies' | 'parts' | 'chaos' | 'grid' }
  | { type: 'start-bench'; mode: string; frames: number };

export interface FrameMessage {
  type: 'frame';
  slot: number;
  seq: number;
  /** parts actually used in the buffer */
  partCount: number;
  /** Transferable frame buffer: parts at 0, cellular grid RGBA at GRID_OFFSET. */
  buffer: ArrayBuffer;
  /** Grid texture revision; the main thread only uploads when this changes. */
  gridRevision: number;
  /** Non-empty grid cells (0 means the grid texture can be skipped). */
  gridCells: number;
  /** All unacknowledged discrete events (deduped by seq on the main thread). */
  events: QueuedSimEvent[];
  eventHighWater: number;
  stats: WorkerStats;
  bench?: BenchStats;
}

export interface ReadyMessage {
  type: 'ready';
  adapter: 'wasm' | 'mock';
}

export interface WorkerStats {
  tick: number;
  bodies: number;
  parts: number;
  drawCalls: number;
  queuedSpawns: number;
  quarantined: number;
  evictions: number;
  rngDraws: number;
  eventBacklog: number;
  eventDropped: number;
  stepMsP50?: number;
  stepMsP95?: number;
  stepMsP99?: number;
  heapBytes?: number;
  gridCells?: number;
  gridRevision?: number;
}

export interface BenchStats {
  mode: string;
  frames: number;
  stepMs: { p50: number; p95: number; p99: number };
  renderMs: { p50: number; p95: number; p99: number };
  drawCalls: number;
  quarantined: number;
  bodies: number;
  parts: number;
}

export interface SituationResult {
  status: string;
  won: boolean;
  predicates: { type: string; ok: boolean; detail: string }[];
}

export type WorkerToMain =
  | ReadyMessage
  | FrameMessage
  | { type: 'bench-result'; result: BenchStats }
  | { type: 'situation-result'; result: SituationResult }
  | { type: 'snapshot-result'; requestId: number; snapshot: string }
  | { type: 'v11-result'; requestId: number; json: string }
  | { type: 'error'; message: string };
