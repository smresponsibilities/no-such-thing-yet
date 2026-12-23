// Shared helpers for the Earth pack generator (NSTY-402/403).
export const P = (part, color, pos = [0, 0], scale = 1, rot = 0) => ({
  part: `core.${part}`, pos, rot, scale, z: 0, color, material: null, joint: null,
});
export const O = (ns, id, name, parts, opts = {}) => ({
  schemaVersion: 1,
  id: `${ns}.${id}`,
  name,
  license: 'CC0-1.0',
  rig: opts.rig ?? 'rigid',
  traits: opts.traits ?? [],
  material: opts.material ?? 'wood',
  provenance: 'original-nsty-kit',
  parts,
});
export const cfg = (gravity, temperatureC, wind, terrainProfile, weather) => ({
  gravity, temperatureC, wind, airDensity: 1, oxygen: 1, terrainProfile, weather,
});
export const terrain = (seed, roughness, waterLevel, surfaceMaterial) => ({ seed, roughness, waterLevel, surfaceMaterial });
export const weather = (rainRate = 0, windGust = 0, ambientLightning = 0, thermalUpdraft = 0) => ({ rainRate, windGust, ambientLightning, thermalUpdraft });
