#!/usr/bin/env node
// Writes packs/core/objects.json: 50 Schema v1 objects built from the 120-part kit.
// Preserves the 20 original launch objects (ids, traits, materials) and adds 30 new ones.
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('parts/manifest.json', 'utf8')).parts;
const byName = new Map(manifest.map((p) => [p.id.replace(/^core\./, ''), p]));
function ref(name, color, pos = [0, 0], rot = 0, scale = 1, z = 0, socket = null) {
  const p = byName.get(name);
  if (!p) throw new Error(`unknown kit part ${name}`);
  const sockets = Object.keys(p.sockets);
  let sn = socket;
  if (!sn) sn = sockets[0] ?? null;
  else if (!sockets.includes(sn)) sn = sockets[0] ?? null;
  const out = { part: p.id, pos, rot, scale, z, color, socket: sn };
  return out;
}

// Original 20 launch objects: same ids/traits/material as v0.0.2, richer multi-part visuals.
const originals = [
  { id: 'core.wood', rig: 'rigid', traits: ['flammable'], material: { density: 0.6, restitution: 0.2, friction: 0.6 },
    parts: [ref('structure-fence', 'wood_primary', [0, 0], 0, 1, 0, 'socket_base'), ref('prop-bolt', 'wood_dark', [10, -8], 0, 0.5, 1)] },
  { id: 'core.crate', rig: 'rigid', traits: ['flammable'], material: 'wood',
    parts: [ref('container-crate', 'wood_primary', [0, 0], 0, 1, 0, 'socket_base'), ref('roof-flat', 'wood_dark', [0, -14], 0, 0.8, 1, 'socket_top')] },
  { id: 'core.stone', rig: 'rigid', traits: ['heavy'], material: { density: 2.5, restitution: 0.1, friction: 0.8 },
    parts: [ref('container-tank', 'stone_gray', [0, 0]), ref('wheel-stone', 'stone_gray', [0, 16], 0, 0.5, 1, 'socket_base')] },
  { id: 'core.rubber ball', rig: 'rigid', traits: ['buoyant'], material: { density: 1.1, restitution: 0.8, friction: 0.9 },
    parts: [ref('prop-balloon', 'accent_warm', [0, 0]), ref('eye-round', 'rubber_dark', [0, 4], 0, 0.5, 1)] },
  { id: 'core.anvil', rig: 'rigid', traits: ['magnetic'], material: { density: 7.8, restitution: 0.05, friction: 0.5 },
    parts: [ref('tool-hammer', 'metal_dark', [0, 0], 0, 1.4), ref('structure-fence', 'metal_dark', [0, 12], 0, 0.6, 1, 'socket_base')] },
  { id: 'core.iron ball', rig: 'rigid', traits: ['magnetic'], material: { density: 7.8, restitution: 0.1, friction: 0.5 },
    parts: [ref('wheel-gear', 'metal_dark', [0, 0]), ref('prop-bolt', 'metal_light', [0, 0], 0, 0.6, 1)] },
  { id: 'core.balloon', rig: 'rigid', traits: ['buoyant', 'flammable'], material: { density: 0.1, restitution: 0.4, friction: 0.3 },
    parts: [ref('prop-balloon', 'accent_warm', [0, 0]), ref('leg-wood-a', 'organic_tan', [0, 20], 90, 0.4, 1, 'socket_base')] },
  { id: 'core.rope', rig: 'rope_chain', traits: ['flammable'], material: { density: 0.4, restitution: 0.1, friction: 0.7 },
    parts: [ref('foliage-vine', 'organic_tan', [0, 0], 0, 1, 0, 'socket_grip'), ref('prop-bolt', 'wood_dark', [0, 10], 0, 0.4, 1)] },
  { id: 'core.ladder', rig: 'rigid', traits: ['flammable'], material: 'wood',
    parts: [ref('structure-scaffold', 'wood_primary', [0, 0]), ref('prop-bolt', 'wood_dark', [0, -8], 0, 0.5, 1)] },
  { id: 'core.bridge plank', rig: 'rigid', traits: ['flammable'], material: 'wood',
    parts: [ref('structure-bridge', 'wood_primary', [0, 0]), ref('prop-bolt', 'wood_dark', [0, 6], 90, 0.4, 1)] },
  { id: 'core.magnet', rig: 'rigid', traits: ['magnetic'], material: { density: 7.8, restitution: 0.05, friction: 0.5 },
    parts: [ref('blade-sword', 'accent_warm', [0, 0], 45, 0.8), ref('tool-wrench', 'metal_dark', [0, -6], 0, 0.7, 1)] },
  { id: 'core.fire', rig: 'rigid', traits: ['heat'], material: { density: 0.1, restitution: 0, friction: 0 },
    parts: [ref('flame-big', 'flame_outer', [0, 0]), ref('flame-core', 'flame_core', [0, 2], 0, 0.6, 1)] },
  { id: 'core.water', rig: 'rigid', traits: ['liquid', 'buoyant'], material: { density: 1, restitution: 0, friction: 0.05 },
    parts: [ref('container-bucket', 'water_primary', [0, 0]), ref('flame-wisp', 'water_dark', [0, -6], 0, 0.5, 1)] },
  { id: 'core.ice', rig: 'rigid', traits: ['buoyant'], material: { density: 0.9, restitution: 0.1, friction: 0.1 },
    parts: [ref('container-jar', 'ice_tint', [0, 0]), ref('blade-knife', 'glass_clear', [0, -4], 30, 0.6, 1)] },
  { id: 'core.rain', rig: 'rigid', traits: ['liquid'], material: { density: 0.5, restitution: 0, friction: 0 },
    parts: [ref('flame-wisp', 'water_primary', [0, 0]), ref('container-bottle', 'water_dark', [0, 9], 0, 0.5, 1)] },
  { id: 'core.chai', rig: 'rigid', traits: ['liquid'], material: { density: 1, restitution: 0, friction: 0.05 },
    parts: [ref('container-kettle', 'accent_warm', [0, 0]), ref('container-pot', 'organic_tan', [0, 8], 0, 0.6, 1)] },
  { id: 'core.tree', rig: 'rigid', traits: ['flammable'], material: 'wood',
    parts: [ref('foliage-oak', 'foliage_green', [0, 0]), ref('leg-wood-a', 'wood_dark', [0, 12], 90, 0.7, 1, 'socket_base')] },
  { id: 'core.fan', rig: 'rigid', traits: ['metallic'], material: { density: 3, restitution: 0.3, friction: 0.5 },
    parts: [ref('blade-fan', 'metal_dark', [0, 0]), ref('blade-propeller', 'metal_light', [0, 0], 0, 0.7, 1)] },
  { id: 'core.cat', rig: 'quadruped', traits: ['creature'], material: { density: 1, restitution: 0.3, friction: 0.7 },
    parts: [ref('head-cat', 'fur_primary', [0, 0]), ref('eye-narrow', 'rubber_dark', [0, -2], 0, 0.4, 1), ref('leg-fur-a', 'fur_dark', [-8, 12], 0, 0.6, 1, 'socket_base'), ref('leg-fur-b', 'fur_dark', [8, 12], 0, 0.6, 1, 'socket_base')] },
  { id: 'core.duck', rig: 'biped', traits: ['buoyant', 'creature'], material: { density: 0.9, restitution: 0.3, friction: 0.6 },
    parts: [ref('head-duck', 'beak_yellow', [0, 0]), ref('wing-bird-a', 'snow_white', [6, 2], 0, 0.7, 1), ref('leg-bird-a', 'beak_yellow', [-6, 12], 0, 0.5, 1, 'socket_base')] },
];

const NEW = [
  ['core.kettle', 'rigid', ['metallic'], 'iron', [ref('container-kettle', 'metal_light'), ref('container-pot', 'metal_dark', [8, 10], 0, 0.6, 1)]],
  ['core.cart', 'rigid', ['flammable'], 'wood', [ref('hull-cart', 'wood_primary'), ref('wheel-wood', 'wood_dark', [-14, 16], 0, 0.6, 1, 'socket_wheel_rear'), ref('wheel-wood', 'wood_dark', [14, 16], 0, 0.6, 1, 'socket_wheel_front')]],
  ['core.wagon', 'rigid', ['flammable'], 'wood', [ref('hull-wagon', 'wood_primary'), ref('roof-canopy', 'fabric_green', [0, -14], 0, 0.7, 1, 'socket_top')]],
  ['core.bicycle', 'rigid', ['metallic'], 'steel', [ref('wheel-spoked', 'metal_dark', [-16, 12], 0, 0.7, 0, 'socket_wheel_rear'), ref('wheel-spoked', 'metal_dark', [16, 12], 0, 0.7, 0, 'socket_wheel_front'), ref('structure-scaffold', 'accent_cool', [0, 0], 0, 0.7, 1)]],
  ['core.boat', 'rigid', ['buoyant'], 'wood', [ref('hull-boat', 'wood_primary'), ref('prop-flag', 'accent_warm', [0, -14], 0, 0.6, 1, 'socket_top')]],
  ['core.sailboat', 'rigid', ['buoyant'], 'wood', [ref('hull-sailboat', 'wood_primary'), ref('wing-plane-a', 'snow_white', [0, -14], 20, 0.8, 1, 'socket_top')]],
  ['core.sled', 'rigid', [], 'wood', [ref('hull-sled', 'wood_dark'), ref('leg-wood-b', 'metal_light', [0, 14], 90, 0.8, 1, 'socket_base')]],
  ['core.plane', 'rigid', ['metallic'], 'steel', [ref('hull-plane', 'metal_light'), ref('wing-plane-b', 'accent_cool', [0, 0], 0, 0.9, 1, 'socket_top'), ref('blade-propeller', 'metal_dark', [16, 0], 0, 0.5, 2)]],
  ['core.rocket', 'rigid', ['explosive'], 'steel', [ref('hull-rocket', 'snow_white'), ref('flame-tongue', 'flame_outer', [0, 18], 0, 0.6, 1, 'socket_flame')]],
  ['core.robot', 'rigid', ['metallic'], 'steel', [ref('head-robot', 'metal_light'), ref('container-tank', 'metal_dark', [0, 12], 0, 0.6, 1, 'socket_base'), ref('eye-star', 'accent_cool', [0, -2], 0, 0.4, 2)]],
  ['core.scarecrow', 'rigid', ['flammable'], 'fabric', [ref('structure-signpost', 'wood_dark'), ref('head-scarecrow', 'organic_tan', [0, -10], 0, 0.7, 1, 'socket_top'), ref('arm-fabric-a', 'fabric_green', [0, 2], 0, 0.8, 1)]],
  ['core.house', 'rigid', ['flammable'], 'wood', [ref('structure-house', 'wood_primary'), ref('roof-pitched', 'flame_outer', [0, -14], 0, 0.8, 1, 'socket_top')]],
  ['core.tower', 'rigid', ['heavy'], 'stone', [ref('structure-tower', 'stone_gray'), ref('roof-cone', 'accent_cool', [0, -18], 0, 0.7, 1, 'socket_top')]],
  ['core.tent', 'rigid', ['flammable'], 'fabric', [ref('structure-tent', 'fabric_green'), ref('roof-tent', 'wood_dark', [0, -10], 0, 0.8, 1, 'socket_top')]],
  ['core.fence', 'rigid', ['flammable'], 'wood', [ref('structure-fence', 'wood_primary'), ref('prop-flag', 'accent_warm', [12, -10], 0, 0.4, 1, 'socket_top')]],
  ['core.bridge', 'rigid', [], 'stone', [ref('structure-bridge', 'stone_gray'), ref('prop-bolt', 'metal_dark', [0, 0], 0, 0.5, 1)]],
  ['core.sign', 'rigid', ['flammable'], 'wood', [ref('structure-signpost', 'wood_dark'), ref('tool-hammer', 'wood_primary', [0, -8], 0, 0.5, 1, 'socket_top')]],
  ['core.barrel', 'rigid', ['flammable'], 'wood', [ref('container-barrel', 'wood_primary'), ref('prop-bolt', 'metal_dark', [0, 0], 0, 0.5, 1)]],
  ['core.bucket', 'rigid', ['metallic'], 'steel', [ref('container-bucket', 'metal_light'), ref('prop-bolt', 'metal_dark', [0, -4], 0, 0.4, 1)]],
  ['core.lantern', 'rigid', ['flammable'], 'glass', [ref('structure-lamp-post', 'metal_dark'), ref('container-jar', 'beak_yellow', [0, -12], 0, 0.5, 1, 'socket_top')]],
  ['core.lamp', 'rigid', ['flammable'], 'glass', [ref('structure-lamp-post', 'wood_dark'), ref('container-bottle', 'beak_yellow', [0, -14], 0, 0.5, 1, 'socket_top')]],
  ['core.campfire', 'rigid', ['heat'], { density: 0.6, restitution: 0.1, friction: 0.6 }, [ref('structure-campfire', 'wood_dark'), ref('flame-big', 'flame_outer', [0, -8], 0, 0.7, 1, 'socket_flame')]],
  ['core.flag', 'rigid', [], 'fabric', [ref('prop-flag', 'accent_warm'), ref('leg-wood-a', 'wood_dark', [0, 8], 90, 0.6, 1, 'socket_grip')]],
  ['core.umbrella', 'rigid', [], 'fabric', [ref('prop-umbrella', 'accent_cool'), ref('leg-wood-b', 'wood_dark', [0, 8], 90, 0.6, 1, 'socket_grip')]],
  ['core.kite', 'rigid', ['buoyant'], 'fabric', [ref('prop-kite', 'accent_warm'), ref('prop-flag', 'fabric_green', [8, 8], 0, 0.4, 1, 'socket_base')]],
  ['core.bird', 'rigid', ['creature'], 'organic', [ref('head-bird', 'accent_cool'), ref('wing-bird-b', 'snow_white', [8, 0], 0, 0.6, 1), ref('leg-bird-b', 'beak_yellow', [0, 12], 0, 0.5, 1, 'socket_base')]],
  ['core.fish', 'rigid', ['creature'], 'organic', [ref('head-fish', 'water_primary'), ref('wing-bat-a', 'water_dark', [10, 0], 0, 0.5, 1)]],
  ['core.turtle', 'rigid', ['buoyant', 'creature'], 'organic', [ref('container-tank', 'foliage_dark'), ref('head-cat', 'foliage_green', [14, 0], 0, 0.5, 1)]],
  ['core.frog', 'rigid', ['creature'], 'organic', [ref('eye-wide', 'fabric_green'), ref('eye-wide', 'fabric_green', [10, 0], 0, 0.6, 1)]],
  ['core.snowman', 'rigid', ['buoyant'], 'organic', [ref('head-snowman', 'snow_white'), ref('roof-cone', 'accent_warm', [0, -14], 0, 0.5, 1, 'socket_top')]]
];

const objects = [...originals];
for (const [id, rig, traits, material, parts] of NEW) {
  objects.push({ schemaVersion: 1, id, license: 'CC0-1.0', rig, traits, material, parts });
}
const out = objects.map((o) => ({
  schemaVersion: 1, id: o.id, license: 'CC0-1.0', rig: o.rig, traits: o.traits, material: o.material,
  parts: o.parts.map((p) => ({ part: p.part, pos: p.pos, rot: p.rot, scale: p.scale, z: p.z, color: p.color, material: null, joint: null, socket: p.socket })),
}));
fs.writeFileSync('packs/core/objects.json', '[\n' + out.map((o) => '  ' + JSON.stringify(o)).join(',\n') + '\n]\n');
console.log(`wrote ${out.length} core objects`);
