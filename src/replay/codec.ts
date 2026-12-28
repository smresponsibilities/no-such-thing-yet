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

/** Encode a replay to a `#r=...` hash fragment. */
export function encodeReplay(replay: Replay): string {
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
    const result = decodeReplayBytes(bytes, current);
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
