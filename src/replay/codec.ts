// NSTY-502: compact, versioned deterministic replay codec for `#r=...` share links.
// Payload: { replayVersion, rapierVersion, worldId, seed, totalTicks, inputs: [{ deltaTick, actionType, payload }] }
// Wire format mirrors crates/sim-core/src/replay.rs:
//   varint(version) [u8(physicsRules) for format 2] string(rapierVersion) string(worldId) varint(seed) varint(totalTicks)
//   varint(inputCount) then per input: varint(deltaTick), varint(actionType: 1=spawn, 2=clear), string(payload)
// Strings are varint(byteLength) + UTF-8 bytes. The whole byte stream is base64url (no padding).

export const REPLAY_VERSION = 1; // default encoder keeps producing v1 links
export const EXPLICIT_RULES_FORMAT = 2;
export const PHYSICS_RULES_V1 = 1;
export const PHYSICS_RULES_V2 = 2;

export function supportedPhysicsRules(value: unknown): value is 1 | 2 {
  return value === PHYSICS_RULES_V1 || value === PHYSICS_RULES_V2;
}
export const CURRENT_RAPIER_VERSION = '0.22';
export const MISMATCH_BANNER = 'Recorded on an older simulation version — playback may differ';
export const INVALID_BANNER = 'Replay link is invalid — starting a fresh session.';

export const REPLAY_LIMITS = {
  MAX_CODE_CHARS: 4096,
  MAX_BYTES: 2048,
  MAX_INPUTS: 512,
  MAX_STRING_BYTES: 256,
  MAX_SPAWN_SCALARS: 200,
  MAX_TICKS: 10_000_000,
  MAX_SEED: 0xffffffff,
} as const;

export type ReplayActionType = 'spawn' | 'clear';
export type ReplayActionCode = 1 | 2;

export interface ReplayInput {
  deltaTick: number;
  actionType: ReplayActionType;
  payload: string;
}

export interface Replay {
  replayVersion: number;
  physicsRules?: number; // required on format 2; older envelopes imply rules 1
  rapierVersion: string;
  worldId: string;
  seed: number;
  totalTicks: number;
  inputs: ReplayInput[];
}

export interface ReplayVersionInfo {
  version: number;
  rapierVersion: string;
}

export const DEFAULT_VERSION_INFO: ReplayVersionInfo = {
  version: REPLAY_VERSION,
  rapierVersion: CURRENT_RAPIER_VERSION,
};

export interface DecodeResult {
  ok: boolean;
  error?: string;
  replay?: Replay;
  physicsRules?: number;
  compatible: boolean;
  warnings: string[];
  bytes?: number;
  codeChars?: number;
  replayVersion?: number;
}

const ACTION_TO_CODE: Record<ReplayActionType, ReplayActionCode> = { spawn: 1, clear: 2 };
const CODE_TO_ACTION: Record<number, ReplayActionType> = { 1: 'spawn', 2: 'clear' };

// Match Rust's Unicode scalar count and trim predicate on decoded UTF-8.
export function validSpawnReplayPayload(payload: string): boolean {
  return !/[\uD800-\uDFFF]/u.test(payload) && /[^\p{White_Space}]/u.test(payload)
    && Array.from(payload).length <= REPLAY_LIMITS.MAX_SPAWN_SCALARS;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function pushVarint(out: number[], value: number): void {
  let v = value;
  while (v >= 0x80) {
    out.push((v % 128) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v & 0x7f);
}

function pushString(out: number[], value: string): void {
  const bytes = encoder.encode(value);
  pushVarint(out, bytes.length);
  for (const b of bytes) out.push(b);
}

/** Encode a replay to raw canonical bytes (shared golden vector with the Rust mirror). */
export function encodeReplayBytes(replay: Replay): Uint8Array {
  const out: number[] = [];
  if (![0, REPLAY_VERSION, EXPLICIT_RULES_FORMAT].includes(replay.replayVersion)) {
    throw new Error('unsupported replay format');
  }
  pushVarint(out, replay.replayVersion);
  if (replay.replayVersion === EXPLICIT_RULES_FORMAT) {
    if (!supportedPhysicsRules(replay.physicsRules)) throw new Error('unsupported physics rules');
    out.push(replay.physicsRules);
  } else if (replay.physicsRules !== undefined && replay.physicsRules !== PHYSICS_RULES_V1) {
    throw new Error('legacy replay format cannot express new physics rules');
  }
  pushString(out, replay.rapierVersion);
  pushString(out, replay.worldId);
  pushVarint(out, replay.seed);
  pushVarint(out, replay.totalTicks);
  pushVarint(out, replay.inputs.length);
  for (const input of replay.inputs) {
    pushVarint(out, input.deltaTick);
    pushVarint(out, ACTION_TO_CODE[input.actionType]);
    pushString(out, input.payload);
  }
  return new Uint8Array(out);
}

/** URL-safe base64 without padding. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    let s = '';
    for (let k = 0; k < slice.length; k++) s += String.fromCharCode(slice[k]);
    bin += s;
  }
  const raw = (globalThis as any).btoa(bin) as string;
  return raw.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict base64url decode; returns null for any invalid character or length. */
export function base64UrlToBytes(code: string): Uint8Array | null {
  if (typeof code !== 'string' || code.length === 0 || !/^[A-Za-z0-9_-]+$/.test(code)) return null;
  if (code.length % 4 === 1) return null;
  const padded = code.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (code.length % 4)) % 4);
  try {
    const bin = (globalThis as any).atob(padded) as string;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** Encode a replay to a `#r=...` hash fragment. v1 stays the default; v2 is used for connector/pour actions. */
export function encodeReplay(replay: Replay): string {
  if ((replay as any).v2Format === true || replay.inputs?.some((i) => i.actionType !== 'spawn' && i.actionType !== 'clear')) {
    return '#r=' + bytesToBase64Url(encodeReplayV2Bytes(replay as unknown as ReplayV2));
  }
  return '#r=' + bytesToBase64Url(encodeReplayBytes(replay));
}

/** Full share URL for the given replay (keeps current origin, path, and query). */
export function encodeReplayUrl(replay: Replay, base?: string): string {
  const baseUrl = base ?? (typeof location !== 'undefined' ? location.origin + location.pathname + location.search : '');
  return baseUrl + encodeReplay(replay);
}

function fail(error: string, extra: Partial<DecodeResult> = {}): DecodeResult {
  return { ok: false, error, compatible: false, warnings: [], ...extra };
}

/** Decode and strictly validate canonical replay bytes. Never throws. */
export function decodeReplayBytes(bytes: Uint8Array, current: ReplayVersionInfo = DEFAULT_VERSION_INFO): DecodeResult {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length === 0) return fail('malformed replay: empty payload');
    if (bytes.length > REPLAY_LIMITS.MAX_BYTES) return fail(`malformed replay: payload too large (${bytes.length} bytes)`);
    let pos = 0;
    const readVarint = (): number | null => {
      let value = 0;
      let mult = 1;
      for (let i = 0; i < 8; i++) {
        if (pos >= bytes.length) return null;
        const b = bytes[pos++];
        value += (b & 0x7f) * mult;
        if ((b & 0x80) === 0) return Number.isFinite(value) && value <= Number.MAX_SAFE_INTEGER ? value : null;
        mult *= 128;
      }
      return null;
    };
    const readString = (): string | null => {
      const len = readVarint();
      if (len === null || len > REPLAY_LIMITS.MAX_STRING_BYTES) return null;
      if (pos + len > bytes.length) return null;
      const slice = bytes.subarray(pos, pos + len);
      pos += len;
      try {
        return decoder.decode(slice);
      } catch {
        return null;
      }
    };

    // All supported envelopes use a single canonical header byte. Never
    // reinterpret a multi-byte/unknown envelope as the legacy layout.
    const replayVersion = bytes[pos++];
    if (![0, REPLAY_VERSION, EXPLICIT_RULES_FORMAT].includes(replayVersion)) {
      return fail('unsupported replay format');
    }
    const explicit = replayVersion === EXPLICIT_RULES_FORMAT;
    const physicsRules = explicit ? bytes[pos++] : PHYSICS_RULES_V1;
    if (!supportedPhysicsRules(physicsRules)) return fail('unsupported physics rules');
    const rapierVersion = readString();
    if (rapierVersion === null || rapierVersion.length === 0) return fail('malformed replay: bad rapier version');
    const worldId = readString();
    if (worldId === null || worldId.length === 0) return fail('malformed replay: bad world id');
    if (worldId !== 'core' && !/^earth\/[a-z_]+\/[a-z]{2}$/.test(worldId) && !/^earth\/[a-z_]+$/.test(worldId)) {
      return fail('malformed replay: unknown world id');
    }
    const seed = readVarint();
    if (seed === null || seed > REPLAY_LIMITS.MAX_SEED) return fail('malformed replay: bad seed');
    const totalTicks = readVarint();
    if (totalTicks === null || totalTicks > REPLAY_LIMITS.MAX_TICKS) return fail('malformed replay: bad tick count');
    const count = readVarint();
    if (count === null || count > REPLAY_LIMITS.MAX_INPUTS) return fail('malformed replay: too many inputs');

    const inputs: ReplayInput[] = [];
    let tickSum = 0;
    for (let i = 0; i < count; i++) {
      const deltaTick = readVarint();
      if (deltaTick === null || deltaTick > REPLAY_LIMITS.MAX_TICKS) return fail('malformed replay: bad input tick');
      const actionCode = readVarint();
      if (actionCode === null || !(actionCode in CODE_TO_ACTION)) return fail('malformed replay: bad action type');
      const actionType = CODE_TO_ACTION[actionCode];
      const payload = readString();
      if (payload === null) return fail('malformed replay: bad input payload');
      if (actionType === 'spawn' && !validSpawnReplayPayload(payload)) return fail('malformed replay: bad spawn payload');
      if (actionType === 'clear' && payload.length !== 0) return fail('malformed replay: clear payload must be empty');
      tickSum += deltaTick;
      if (tickSum > totalTicks) return fail('malformed replay: inputs exceed total ticks');
      inputs.push({ deltaTick, actionType, payload });
    }
    if (pos !== bytes.length) return fail('malformed replay: trailing bytes');

    const warnings: string[] = [];
    const versionMatch = replayVersion === current.version || (explicit && current.version === REPLAY_VERSION);
    const rapierMatch = rapierVersion === current.rapierVersion;
    if (!versionMatch || !rapierMatch) warnings.push(MISMATCH_BANNER);
    const replay: Replay = { replayVersion, ...(explicit ? { physicsRules } : {}), rapierVersion, worldId, seed, totalTicks, inputs };
    return {
      ok: true,
      replay,
      physicsRules,
      compatible: versionMatch && rapierMatch,
      warnings,
      bytes: bytes.length,
    };
  } catch (e) {
    return fail('malformed replay: ' + (e instanceof Error ? e.message : String(e)));
  }
}

/** Decode a base64url code (with or without the `#r=` prefix). Never throws. */
export function decodeReplayCode(codeOrHash: string, current: ReplayVersionInfo = DEFAULT_VERSION_INFO): DecodeResult {
  try {
    const raw = typeof codeOrHash === 'string' ? codeOrHash.trim() : '';
    const code = raw.startsWith('#r=') ? raw.slice(3) : raw;
    if (code.length === 0) return fail('malformed replay: empty code');
    if (code.length > REPLAY_LIMITS.MAX_CODE_CHARS) return fail(`malformed replay: code too long (${code.length} chars)`);
    const bytes = base64UrlToBytes(code);
    if (!bytes) return fail('malformed replay: invalid base64url');
    const result = isReplayV2Bytes(bytes) ? decodeReplayV2Bytes(bytes, current) : decodeReplayBytes(bytes, current);
    return { ...result, codeChars: code.length + (result.ok ? 3 : 0) };
  } catch (e) {
    return fail('malformed replay: ' + (e instanceof Error ? e.message : String(e)));
  }
}

/** Decode the URL hash fragment. Non-replay fragments return ok:false without throwing. */
export function parseReplayHash(hash: string, current: ReplayVersionInfo = DEFAULT_VERSION_INFO): DecodeResult {
  if (typeof hash !== 'string' || !hash.startsWith('#r=')) return fail('no replay hash');
  const value = hash.slice(3).split('&')[0];
  return decodeReplayCode(value, current);
}

// ============================================================================
// NSTY v1.1 replay format v2 (backward compatible with all v1 `#r=` links).
// Wire format: base64url( ASCII "N2" + UTF-8 JSON ).
// ASCII 'N' (0x4e) can never start a v1 envelope (whose first byte is a version
// varint 0/1/2), so v2 links are unambiguous and legacy v1 decoding is unchanged.
// JSON: { replayVersion: 2, rapierVersion, worldId, seed, totalTicks,
//         inputs: [{ d: deltaTick, a: actionType, p: payload }] }
// v2 adds action types: connector (payload "kind:a:b[:rest]") and pour
// (payload "body:cells:dx:dy"), so HUD connectors, sentence contraptions and
// container pours replay byte-identically on every device.
// ============================================================================

export const REPLAY_VERSION_V2 = 2;
export type ReplayV2ActionType = ReplayActionType | 'connector' | 'pour';

export interface ReplayV2Input {
  deltaTick: number;
  actionType: ReplayV2ActionType;
  payload: string;
}

export interface ReplayV2 {
  replayVersion: 2;
  rapierVersion: string;
  worldId: string;
  seed: number;
  totalTicks: number;
  inputs: ReplayV2Input[];
}

export const REPLAY_V2_MAGIC = [0x4e, 0x32] as const;
export const REPLAY_V2_LIMITS = { MAX_BYTES: 8192, MAX_CODE_CHARS: 12000, MAX_INPUTS: 512 } as const;

const V2_ACTION_TYPES: ReplayV2ActionType[] = ['spawn', 'clear', 'connector', 'pour'];
export const CONNECTOR_KINDS_V2 = ['weld', 'pin-axle', 'rope', 'spring', 'wire'] as const;

export function formatConnectorPayload(kind: string, a: number, b: number, rest?: number): string {
  if (!CONNECTOR_KINDS_V2.includes(kind as any)) throw new Error('unsupported connector kind');
  const base = `${kind}:${a | 0}:${b | 0}`;
  return rest === undefined ? base : `${base}:${Number(rest.toFixed(3))}`;
}

export function parseConnectorPayload(payload: string): { kind: typeof CONNECTOR_KINDS_V2[number]; a: number; b: number; rest?: number } | null {
  const parts = payload.split(':');
  if (parts.length !== 3 && parts.length !== 4) return null;
  const [kind, aRaw, bRaw, restRaw] = parts;
  if (!CONNECTOR_KINDS_V2.includes(kind as any)) return null;
  if (!/^\d+$/.test(aRaw) || !/^\d+$/.test(bRaw)) return null;
  const a = Number(aRaw);
  const b = Number(bRaw);
  if (a === b) return null;
  if (restRaw !== undefined) {
    if (!/^-?\d+(\.\d+)?$/.test(restRaw) || !Number.isFinite(Number(restRaw))) return null;
    return { kind: kind as any, a, b, rest: Number(restRaw) };
  }
  return { kind: kind as any, a, b };
}

export function formatPourPayload(body: number, cells: number, dx: number, dy: number): string {
  return `${body | 0}:${cells | 0}:${Number(dx.toFixed(3))}:${Number(dy.toFixed(3))}`;
}

export function isReplayV2Bytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === REPLAY_V2_MAGIC[0] && bytes[1] === REPLAY_V2_MAGIC[1];
}

function validV2Input(input: ReplayV2Input): boolean {
  if (!V2_ACTION_TYPES.includes(input.actionType)) return false;
  if (!Number.isInteger(input.deltaTick) || input.deltaTick < 0 || input.deltaTick > REPLAY_LIMITS.MAX_TICKS) return false;
  if (typeof input.payload !== 'string' || encoder.encode(input.payload).length > REPLAY_LIMITS.MAX_STRING_BYTES) return false;
  if (input.actionType === 'spawn') return validSpawnReplayPayload(input.payload);
  if (input.actionType === 'clear') return input.payload.length === 0;
  if (input.actionType === 'connector') return parseConnectorPayload(input.payload) !== null;
  if (input.actionType === 'pour') {
    const p = input.payload.split(':');
    return p.length === 4 && p.every((x) => /^-?\d+(\.\d+)?$/.test(x));
  }
  return false;
}

/** Encode a v2 replay (connectors, pours, sentence contraptions) to canonical bytes. */
export function encodeReplayV2Bytes(replay: ReplayV2): Uint8Array {
  if (replay.replayVersion !== REPLAY_VERSION_V2) throw new Error('unsupported replay format');
  if (!Number.isInteger(replay.seed) || replay.seed < 0 || replay.seed > REPLAY_LIMITS.MAX_SEED) throw new Error('bad seed');
  if (!Number.isInteger(replay.totalTicks) || replay.totalTicks < 0 || replay.totalTicks > REPLAY_LIMITS.MAX_TICKS) throw new Error('bad tick count');
  if (!Array.isArray(replay.inputs) || replay.inputs.length > REPLAY_V2_LIMITS.MAX_INPUTS) throw new Error('too many inputs');
  let tickSum = 0;
  const compact: { d: number; a: ReplayV2ActionType; p: string }[] = [];
  for (const input of replay.inputs) {
    if (!validV2Input(input)) throw new Error('invalid v2 replay input');
    tickSum += input.deltaTick;
    if (tickSum > replay.totalTicks) throw new Error('inputs exceed total ticks');
    compact.push({ d: input.deltaTick, a: input.actionType, p: input.payload });
  }
  const json = JSON.stringify({
    replayVersion: REPLAY_VERSION_V2,
    rapierVersion: replay.rapierVersion,
    worldId: replay.worldId,
    seed: replay.seed,
    totalTicks: replay.totalTicks,
    inputs: compact,
  });
  const body = encoder.encode(json);
  const out = new Uint8Array(REPLAY_V2_MAGIC.length + body.length);
  out[0] = REPLAY_V2_MAGIC[0];
  out[1] = REPLAY_V2_MAGIC[1];
  out.set(body, REPLAY_V2_MAGIC.length);
  if (out.length > REPLAY_V2_LIMITS.MAX_BYTES) throw new Error('v2 replay too large');
  return out;
}

/** Decode + strictly validate a v2 replay from bytes. Never throws. */
export function decodeReplayV2Bytes(bytes: Uint8Array, current: ReplayVersionInfo = DEFAULT_VERSION_INFO): DecodeResult {
  try {
    if (!(bytes instanceof Uint8Array) || !isReplayV2Bytes(bytes)) return fail('malformed replay: not a v2 envelope');
    if (bytes.length > REPLAY_V2_LIMITS.MAX_BYTES) return fail(`malformed replay: payload too large (${bytes.length} bytes)`);
    let doc: any;
    try {
      doc = JSON.parse(decoder.decode(bytes.subarray(REPLAY_V2_MAGIC.length)));
    } catch {
      return fail('malformed replay: bad v2 json');
    }
    if (!doc || typeof doc !== 'object' || doc.replayVersion !== REPLAY_VERSION_V2) return fail('unsupported replay format');
    if (typeof doc.rapierVersion !== 'string' || !doc.rapierVersion) return fail('malformed replay: bad rapier version');
    if (typeof doc.worldId !== 'string' || (doc.worldId !== 'core' && !/^earth\/[a-z_]+\/[a-z]{2}$/.test(doc.worldId) && !/^earth\/[a-z_]+$/.test(doc.worldId))) {
      return fail('malformed replay: unknown world id');
    }
    if (!Number.isInteger(doc.seed) || doc.seed < 0 || doc.seed > REPLAY_LIMITS.MAX_SEED) return fail('malformed replay: bad seed');
    if (!Number.isInteger(doc.totalTicks) || doc.totalTicks < 0 || doc.totalTicks > REPLAY_LIMITS.MAX_TICKS) return fail('malformed replay: bad tick count');
    if (!Array.isArray(doc.inputs) || doc.inputs.length > REPLAY_V2_LIMITS.MAX_INPUTS) return fail('malformed replay: too many inputs');
    const inputs: ReplayV2Input[] = [];
    let tickSum = 0;
    for (const raw of doc.inputs) {
      if (!raw || typeof raw !== 'object') return fail('malformed replay: bad input');
      const input: ReplayV2Input = { deltaTick: raw.d, actionType: raw.a, payload: raw.p };
      if (!validV2Input(input)) return fail('malformed replay: bad input payload');
      tickSum += input.deltaTick;
      if (tickSum > doc.totalTicks) return fail('malformed replay: inputs exceed total ticks');
      inputs.push(input);
    }
    if (Object.keys(doc).some((k) => !['replayVersion', 'rapierVersion', 'worldId', 'seed', 'totalTicks', 'inputs'].includes(k))) {
      return fail('malformed replay: unknown field');
    }
    const rapierMatch = doc.rapierVersion === current.rapierVersion;
    const warnings = rapierMatch ? [] : [MISMATCH_BANNER];
    const replay = {
      replayVersion: REPLAY_VERSION_V2,
      rapierVersion: doc.rapierVersion,
      worldId: doc.worldId,
      seed: doc.seed,
      totalTicks: doc.totalTicks,
      inputs,
    } as unknown as Replay;
    return { ok: true, replay, physicsRules: PHYSICS_RULES_V1, compatible: rapierMatch, warnings, bytes: bytes.length, replayVersion: REPLAY_VERSION_V2 };
  } catch (e) {
    return fail('malformed replay: ' + (e instanceof Error ? e.message : String(e)));
  }
}

/** Encode a v2 replay to a `#r=...` hash fragment. */
export function encodeReplayV2(replay: ReplayV2): string {
  return '#r=' + bytesToBase64Url(encodeReplayV2Bytes(replay));
}

/** Decode a base64url v2 code (with or without `#r=`). Never throws. */
export function decodeReplayV2Code(codeOrHash: string): DecodeResult {
  const raw = typeof codeOrHash === 'string' ? codeOrHash.trim() : '';
  const code = raw.startsWith('#r=') ? raw.slice(3) : raw;
  if (!code || code.length > REPLAY_V2_LIMITS.MAX_CODE_CHARS) return fail('malformed replay: bad code length');
  const bytes = base64UrlToBytes(code);
  if (!bytes) return fail('malformed replay: invalid base64url');
  return decodeReplayV2Bytes(bytes);
}
