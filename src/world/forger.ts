// NSTY-602: Phrase-Seeded Infinite World Forger.
// Pure deterministic integer math shared with `crates/sim-core/src/forger.rs`.
// Same phrase -> same WorldConfig on every platform, with no trig, no floats in hashing.
import type { WorldConfigMsg, TerrainProfileMsg, WeatherMsg } from '../worker/protocol.js';

export const FORGE_KEYWORDS = [
  'frozen', 'icy', 'volcanic', 'burning', 'low-g', 'heavy', 'vacuum', 'stormy',
  'windy', 'monsoon', 'ocean', 'swamp', 'desert', 'canyon', 'metallic',
] as const;
export type ForgeKeyword = (typeof FORGE_KEYWORDS)[number];

export const FORGE_BOUNDS = {
  gravity: [49, 2450] as [number, number],        // engine units: 0.05 g .. 2.5 g
  temperatureC: [-100, 400] as [number, number],
  oxygen: [0, 0.35] as [number, number],
  airDensity: [0, 3] as [number, number],
  wind: [0, 1500] as [number, number],            // engine units: 0 .. 15 m/s
  roughness: [0, 0.8] as [number, number],
  waterLevel: [0, 3] as [number, number],
  rainRate: [0, 1] as [number, number],
  windGust: [0, 15] as [number, number],
  ambientLightning: [0, 1] as [number, number],
  thermalUpdraft: [0, 15] as [number, number],
  seed: [1000, 99999] as [number, number],
};

export interface ForgedWorld {
  phrase: string;
  normalizedPhrase: string;
  worldId: string;
  keywords: ForgeKeyword[];
  config: WorldConfigMsg;
  skyToken: string;
  surfaceToken: string;
}

export function normalizePhrase(phrase: string): string {
  const s = typeof phrase === 'string' ? phrase : '';
  let out = '';
  let space = false;
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 65 && c <= 90) c += 32;
    const keep = (c >= 97 && c <= 122) || (c >= 48 && c <= 57);
    if (keep) {
      out += String.fromCharCode(c);
      space = false;
    } else if (!space && out.length > 0) {
      out += ' ';
      space = true;
    }
  }
  if (out.endsWith(' ')) out = out.slice(0, -1);
  return out.length ? out : 'earth';
}

/** FNV-1a 32-bit over ASCII bytes. */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Murmur3 finalizer (32-bit), identical to Rust `fmix32`. */
export function fmix32(x: number): number {
  x = x >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b) >>> 0;
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35) >>> 0;
  x ^= x >>> 16;
  return x >>> 0;
}

function stream(h: number, salt: number): number {
  return fmix32((h ^ salt) >>> 0);
}

function hasToken(padded: string, token: string): boolean {
  return padded.includes(' ' + token + ' ');
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function forgePhrase(phrase: string): ForgedWorld {
  const raw = typeof phrase === 'string' ? phrase : '';
  const normalized = normalizePhrase(raw);
  const padded = ' ' + normalized + ' ';
  const h = fnv1a32(normalized);

  const has = (kw: ForgeKeyword) => (kw === 'low-g' ? hasToken(padded, 'low g') : hasToken(padded, kw));
  const keywords = FORGE_KEYWORDS.filter(has);
  const frozen = has('frozen');
  const icy = has('icy');
  const volcanic = has('volcanic');
  const burning = has('burning');
  const lowG = has('low-g');
  const heavy = has('heavy');
  const vacuum = has('vacuum');
  const stormy = has('stormy');
  const windy = has('windy');
  const monsoon = has('monsoon');
  const ocean = has('ocean');
  const swamp = has('swamp');
  const desert = has('desert');
  const canyon = has('canyon');
  const metallic = has('metallic');

  // Gravity (engine units, 100 = 1 m/s^2).
  let gravity = 80 + (stream(h, 0x9e3779b9) % 600);
  if (lowG) gravity = Math.floor(gravity / 4);
  if (heavy) gravity = gravity * 3;
  if (volcanic || burning) gravity = Math.floor((gravity * 5) / 4);
  gravity = clamp(gravity, FORGE_BOUNDS.gravity[0], FORGE_BOUNDS.gravity[1]);

  // Temperature (C).
  const tStream = stream(h, 0x85ebca6b);
  let temperatureC = -20 + (tStream % 61);
  if (frozen) temperatureC = -100 + (tStream % 71);
  else if (icy) temperatureC = -50 + (tStream % 41);
  if (volcanic) temperatureC = 60 + (tStream % 141);
  if (burning) temperatureC = 180 + (tStream % 221);
  temperatureC = clamp(temperatureC, FORGE_BOUNDS.temperatureC[0], FORGE_BOUNDS.temperatureC[1]);

  // Oxygen (hundredths, 0..35).
  const oStream = stream(h, 0xc2b2ae35);
  let o2 = 15 + (oStream % 12);
  if (vacuum) o2 = 0;
  if (volcanic) o2 = Math.floor((o2 * 6) / 10);
  if (burning) o2 = Math.floor((o2 * 8) / 10);
  if (ocean) o2 += 4;
  if (swamp) o2 += 5;
  if (frozen) o2 -= 3;
  o2 = clamp(o2, 0, 35);

  // Air density (hundredths, 0..300).
  const aStream = stream(h, 0x27d4eb2f);
  let air = 70 + (aStream % 60);
  if (vacuum) air = 0;
  if (heavy) air = Math.floor((air * 3) / 2);
  if (stormy) air = Math.floor((air * 14) / 10);
  if (windy) air = Math.floor((air * 12) / 10);
  if (ocean) air = Math.floor((air * 115) / 100);
  if (swamp) air = Math.floor((air * 12) / 10);
  if (desert) air = Math.floor((air * 7) / 10);
  if (frozen || icy) air = Math.floor((air * 11) / 10);
  if (volcanic) air = Math.floor((air * 9) / 10);
  air = clamp(air, 0, 300);

  // Wind (engine units: 100 = 1 m/s; 0..1500).
  const wStream = stream(h, 0x165667b1);
  let windLevel = wStream % 31; // 0..3.0 m/s in tenths
  if (vacuum) {
    windLevel = 0;
  } else {
    if (stormy) windLevel = Math.max(windLevel, 90 + (wStream % 31));
    if (windy) windLevel = Math.max(windLevel, 60 + (wStream % 31));
    if (monsoon) windLevel = Math.max(windLevel, 70 + (wStream % 31));
  }
  windLevel = clamp(windLevel, 0, 150);
  const wind = windLevel * 10;

  // Weather.
  const gStream = stream(h, 0x01234567);
  let gustTenths = gStream % 51;
  if (vacuum) gustTenths = 0;
  if (stormy && !vacuum) gustTenths = Math.max(gustTenths, 60 + (gStream % 61));
  if (windy && !vacuum) gustTenths = Math.max(gustTenths, 40 + (gStream % 41));
  if (monsoon && !vacuum) gustTenths = Math.max(gustTenths, 50 + (gStream % 41));
  gustTenths = clamp(gustTenths, 0, 150);

  const rStream = stream(h, 0x07654321);
  let rainTenths = 0;
  if (monsoon && !vacuum) rainTenths = 60 + (rStream % 41);
  else if (ocean || swamp) rainTenths = 20 + (rStream % 21);
  else if (frozen || icy) rainTenths = 10 + (rStream % 11);
  else if (!desert && !volcanic && !burning && !vacuum && !canyon) rainTenths = (rStream % 2) * 2;
  rainTenths = clamp(rainTenths, 0, 10);

  const lStream = stream(h, 0x1a2b3c4d);
  const lightningHundredths = stormy && !vacuum ? 60 + (lStream % 41) : 0;

  const uStream = stream(h, 0x5eed5eed);
  let updraftTenths = 0;
  if (burning || volcanic) updraftTenths = 40 + (uStream % 41);
  else if (stormy && !vacuum) updraftTenths = 20 + (uStream % 41);
  updraftTenths = clamp(updraftTenths, 0, 150);

  // Terrain profile.
  const seedVal = 1000 + (stream(h, 0xd3a2646c) % 99000);
  const roughness = (10 + (stream(h, 0xfd7046c5) % 71)) / 100;
  const waterStream = stream(h, 0xb55a4f09);
  let waterTenths = waterStream % 6;
  if (ocean) waterTenths = 22 + (waterStream % 7);
  else if (swamp) waterTenths = 6 + (waterStream % 5);
  else if (monsoon) waterTenths = Math.max(waterTenths, 4 + (waterStream % 4));
  else if (desert || canyon || volcanic || burning || vacuum) waterTenths = 0;
  else if (frozen || icy) waterTenths = Math.min(waterTenths, 3);
  waterTenths = clamp(waterTenths, 0, 30);

  let material: TerrainProfileMsg['surfaceMaterial'] = 'soil';
  if (vacuum || canyon || volcanic || burning || metallic) material = 'stone';
  else if (frozen || icy) material = 'ice';
  else if (desert) material = 'sand';
  else if (ocean || swamp || monsoon) material = 'soil';
  else material = (['soil', 'sand', 'stone'] as const)[stream(h, 0xc0100a11) % 3];

  // Visual palette tokens (semantic palette names understood by sim-core).
  const skyChoice = stream(h, 0x0a11ce01) % 3;
  let skyToken: string = (['accent_cool', 'snow_white', 'metal_light'] as const)[skyChoice];
  if (volcanic || burning) skyToken = 'flame_outer';
  else if (stormy) skyToken = 'shadow_purple';
  else if (frozen || icy) skyToken = 'snow_white';
  else if (vacuum) skyToken = 'rubber_dark';

  let surfaceToken: string = (['stone_gray', 'organic_tan', 'fur_primary'] as const)[stream(h, 0x501face) % 3];
  if (frozen || icy) surfaceToken = 'snow_white';
  else if (ocean || monsoon || swamp) surfaceToken = 'water_primary';
  else if (desert) surfaceToken = 'organic_tan';
  else if (canyon || volcanic || burning || metallic || vacuum) surfaceToken = 'stone_gray';

  const terrainProfile: TerrainProfileMsg = {
    seed: seedVal,
    roughness,
    waterLevel: waterTenths / 10,
    surfaceMaterial: material,
  };
  const weather: WeatherMsg = {
    rainRate: rainTenths / 10,
    windGust: gustTenths / 10,
    ambientLightning: lightningHundredths / 100,
    thermalUpdraft: updraftTenths / 10,
  };
  const config: WorldConfigMsg = {
    gravity,
    temperatureC,
    wind,
    airDensity: air / 100,
    oxygen: o2 / 100,
    terrainProfile,
    weather,
  };
  const worldId = 'world:forged:' + h.toString(16).padStart(8, '0');
  return { phrase: raw, normalizedPhrase: normalized, worldId, keywords, config, skyToken, surfaceToken };
}

// ---- #w= share links (base64url of the normalized phrase) ----

export function encodeWorldHash(phrase: string): string {
  const norm = normalizePhrase(phrase).slice(0, 120);
  const bytes = new TextEncoder().encode(norm);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  const b64 = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return '#w=' + b64;
}

export function decodeWorldHash(hash: string): { ok: true; phrase: string } | { ok: false; error: string } {
  if (typeof hash !== 'string' || !hash.startsWith('#w=')) return { ok: false, error: 'missing #w=' };
  const token = hash.slice(3);
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(token)) return { ok: false, error: 'invalid world token' };
  try {
    let b64 = token.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const phrase = new TextDecoder().decode(bytes);
    if (!phrase) return { ok: false, error: 'empty world phrase' };
    return { ok: true, phrase };
  } catch {
    return { ok: false, error: 'invalid world token' };
  }
}

export function parseWorldHash(hash: string): { ok: true; phrase: string; world: ForgedWorld; hash: string } | { ok: false; error: string } {
  const dec = decodeWorldHash(hash);
  if (!dec.ok) return dec;
  return { ok: true, phrase: dec.phrase, world: forgePhrase(dec.phrase), hash: encodeWorldHash(dec.phrase) };
}
