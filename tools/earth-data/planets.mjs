// NSTY-601: 4 zero-branch WorldConfig planet packs (6 CC0 objects each).
// Gravity is stored in engine units (1 m/s^2 = 100): moon 1.62 m/s^2 = 162, mars 3.72 = 372,
// waterworld 9.81 = 981, gas_giant 11.2 = 1120. Every behavior emerges from WorldConfig.
import { P, O, terrain, weather } from './util.mjs';

const planetCfg = (gravity, temperatureC, wind, airDensity, oxygen, terrainProfile, weatherCfg) => ({
  gravity, temperatureC, wind, airDensity, oxygen, terrainProfile, weather: weatherCfg,
});

export const PLANET_PACKS = [
  {
    planet: 'moon',
    name: 'Moon',
    ns: 'moon',
    worldConfig: planetCfg(162, -20, 0, 0, 0, terrain(6101, 0.45, 0, 'stone'), weather(0, 0, 0, 0)),
    objects: [
      O('moon', 'lunar-lander', 'Lunar Lander', [P('hull-rocket', 'metal_light', [0, 0], 1.2), P('leg-wood-b', 'metal_dark', [-10, 12], 0.5, 20), P('leg-wood-b', 'metal_dark', [10, 12], 0.5, -20)], { traits: ['metallic'], material: 'steel' }),
      O('moon', 'moon-rover', 'Moon Rover', [P('hull-cart', 'metal_light', [0, 0], 1.1), P('wheel-rubber', 'metal_dark', [-12, 10], 0.6), P('wheel-rubber', 'metal_dark', [12, 10], 0.6), P('prop-bolt', 'accent_warm', [0, -8], 0.4)], { traits: ['metallic'], material: 'steel' }),
      O('moon', 'flag-pole', 'Flag Pole', [P('structure-signpost', 'metal_dark', [0, 0], 1.2), P('prop-flag', 'accent_cool', [10, -8], 0.7)], { traits: [], material: 'steel' }),
      O('moon', 'oxygen-tank', 'Oxygen Tank', [P('container-tank', 'snow_white', [0, 0], 1.0), P('container-bottle', 'accent_cool', [0, -10], 0.5)], { traits: ['metallic'], material: 'steel' }),
      O('moon', 'crater-rock', 'Crater Rock', [P('container-tank', 'stone_gray', [0, 2], 1.1), P('wheel-stone', 'stone_gray', [10, 10], 0.6)], { traits: [], material: 'stone' }),
      O('moon', 'solar-panel', 'Solar Panel', [P('roof-flat', 'accent_cool', [0, -2], 1.2, 15), P('structure-scaffold', 'metal_dark', [0, 10], 0.6), P('prop-bolt', 'metal_light', [8, -8], 0.4)], { traits: ['metallic'], material: 'steel' }),
    ],
    aliases: {
      'lunar lander': 'moon.lunar-lander', lander: 'moon.lunar-lander', 'moon lander': 'moon.lunar-lander',
      'moon rover': 'moon.moon-rover', rover: 'moon.moon-rover', 'lunar rover': 'moon.moon-rover',
      flagpole: 'moon.flag-pole', 'flag pole': 'moon.flag-pole',
      'o2 tank': 'moon.oxygen-tank', 'oxygen tank': 'moon.oxygen-tank',
      'moon rock': 'moon.crater-rock', regolith: 'moon.crater-rock',
      'solar panel': 'moon.solar-panel',
    },
    situation: {
      id: 'moon.land-probe',
      name: 'Land a Probe on the Regolith',
      description: 'At 0.16 g there is no air drag. Let any probe settle safely in the landing zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: [0.5, 2.6, 7.9, 4.5] }],
    },
  },
  {
    planet: 'mars',
    name: 'Mars',
    ns: 'mars',
    worldConfig: planetCfg(372, -45, 6, 0.02, 0.001, terrain(6201, 0.6, 0, 'sand'), weather(0, 2.5, 0, 0)),
    objects: [
      O('mars', 'mars-rover', 'Mars Rover', [P('hull-cart', 'accent_warm', [0, 0], 1.15), P('wheel-rubber', 'rubber_dark', [-12, 10], 0.6), P('wheel-rubber', 'rubber_dark', [12, 10], 0.6), P('structure-signpost', 'metal_dark', [0, -10], 0.5)], { traits: ['metallic'], material: 'steel' }),
      O('mars', 'hab-dome', 'Hab Dome', [P('roof-dome', 'snow_white', [0, -2], 1.2), P('structure-house', 'organic_tan', [0, 8], 0.8), P('container-crate', 'metal_dark', [10, 10], 0.5)], { traits: [], material: 'steel' }),
      O('mars', 'dust-devil-vane', 'Dust Devil Vane', [P('structure-signpost', 'metal_dark', [0, 0], 1.2), P('prop-flag', 'flame_outer', [10, -8], 0.7), P('blade-fan', 'metal_light', [0, -12], 0.5)], { traits: ['metallic'], material: 'steel' }),
      O('mars', 'iron-rock', 'Iron Rock', [P('container-tank', 'stone_gray', [0, 2], 1.1), P('wheel-stone', 'flame_outer', [10, 10], 0.6)], { traits: ['metallic'], material: 'stone' }),
      O('mars', 'drill-rig', 'Drill Rig', [P('structure-tower', 'metal_dark', [0, 0], 1.2), P('tool-pick', 'metal_light', [0, -10], 0.7), P('wheel-gear', 'metal_light', [10, 8], 0.5)], { traits: ['metallic'], material: 'steel' }),
      O('mars', 'solar-array', 'Solar Array', [P('roof-flat', 'accent_cool', [0, -2], 1.2, 10), P('structure-scaffold', 'metal_dark', [0, 10], 0.6), P('prop-bolt', 'metal_light', [8, -8], 0.4)], { traits: ['metallic'], material: 'steel' }),
    ],
    aliases: {
      'mars rover': 'mars.mars-rover', rover: 'mars.mars-rover',
      'hab dome': 'mars.hab-dome', habitat: 'mars.hab-dome', 'mars dome': 'mars.hab-dome',
      'dust devil': 'mars.dust-devil-vane', vane: 'mars.dust-devil-vane', 'wind vane': 'mars.dust-devil-vane',
      'red rock': 'mars.iron-rock', 'iron rock': 'mars.iron-rock',
      drill: 'mars.drill-rig', 'drill rig': 'mars.drill-rig',
      'solar array': 'mars.solar-array',
    },
    situation: {
      id: 'mars.collect-sample',
      name: 'Collect a Red Dust Sample',
      description: 'Dust gusts sweep the plain. Get any sample or rig into the collection zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: [0.5, 2.6, 7.9, 4.5] }],
    },
  },
  {
    planet: 'waterworld',
    name: 'Waterworld',
    ns: 'waterworld',
    worldConfig: planetCfg(981, 18, 3, 1.25, 0.21, terrain(6301, 0.25, 2.4, 'soil'), weather(0.4, 1.2, 0, 0)),
    objects: [
      O('waterworld', 'outrigger-raft', 'Outrigger Raft', [P('hull-raft', 'wood_primary', [0, 0], 1.2), P('prop-flag', 'accent_warm', [0, -10], 0.5), P('leg-wood-a', 'wood_dark', [14, 4], 0.6, 30)], { traits: ['buoyant'], material: 'wood' }),
      O('waterworld', 'diving-bell', 'Diving Bell', [P('container-tank', 'accent_cool', [0, 0], 1.1), P('container-bottle', 'glass_clear', [0, -10], 0.5), P('prop-bolt', 'metal_dark', [10, 6], 0.4)], { traits: ['buoyant', 'metallic'], material: 'steel' }),
      O('waterworld', 'buoy', 'Buoy', [P('prop-balloon', 'flame_outer', [0, 0], 1.0), P('prop-bolt', 'metal_dark', [0, 10], 0.4)], { traits: ['buoyant'], material: 'rubber' }),
      O('waterworld', 'sea-glider', 'Sea Glider', [P('wing-plane-a', 'snow_white', [0, -4], 1.2), P('hull-sled', 'accent_cool', [0, 8], 0.7), P('wing-bird-a', 'accent_warm', [10, 0], 0.5)], { traits: ['buoyant'], material: 'fabric' }),
      O('waterworld', 'floating-dock', 'Floating Dock', [P('hull-barge', 'wood_primary', [0, 0], 1.2), P('structure-scaffold', 'wood_dark', [0, -8], 0.6), P('container-crate', 'organic_tan', [8, 4], 0.5)], { traits: ['buoyant'], material: 'wood' }),
      O('waterworld', 'kelp-cluster', 'Kelp Cluster', [P('foliage-vine', 'foliage_green', [0, -4], 1.2), P('foliage-fern', 'foliage_dark', [10, 8], 0.7), P('foliage-reed', 'foliage_green', [-10, 8], 0.6)], { traits: ['buoyant'], material: 'organic' }),
    ],
    aliases: {
      'outrigger raft': 'waterworld.outrigger-raft', 'outtrigger raft': 'waterworld.outrigger-raft', outtrigger_raft: 'waterworld.outrigger-raft', raft: 'waterworld.outrigger-raft',
      'diving bell': 'waterworld.diving-bell', bell: 'waterworld.diving-bell',
      buoy: 'waterworld.buoy',
      'sea glider': 'waterworld.sea-glider',
      'floating dock': 'waterworld.floating-dock', dock: 'waterworld.floating-dock',
      kelp: 'waterworld.kelp-cluster', 'kelp cluster': 'waterworld.kelp-cluster',
    },
    situation: {
      id: 'waterworld.float-raft',
      name: 'Keep the Raft Afloat on the Global Ocean',
      description: 'Deep ocean covers the world. Keep any buoyant craft floating in the bay zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: [0.05, 0.05, 7.95, 4.5] }],
    },
  },
  {
    planet: 'gas_giant',
    name: 'Gas Giant',
    ns: 'gasgiant',
    worldConfig: planetCfg(1120, -120, 30, 2.8, 0.35, terrain(6401, 0.7, 0, 'stone'), weather(0, 6.0, 0.5, 13.0)),
    objects: [
      O('gasgiant', 'airship', 'Airship', [P('prop-balloon', 'accent_warm', [0, -4], 1.3), P('hull-sled', 'metal_dark', [0, 10], 0.7), P('flame-ring', 'metal_light', [0, 8], 0.5)], { rig: 'winged', traits: ['buoyant'], material: 'wood' }),
      O('gasgiant', 'cloud-glider', 'Cloud Glider', [P('wing-plane-a', 'snow_white', [0, -4], 1.3), P('hull-sled', 'accent_cool', [0, 8], 0.6), P('prop-flag', 'flame_outer', [0, -12], 0.4)], { rig: 'winged', traits: ['buoyant'], material: 'wood' }),
      O('gasgiant', 'wind-turbine', 'Wind Turbine', [P('structure-tower', 'metal_light', [0, 2], 1.2), P('blade-fan', 'snow_white', [0, -12], 0.8), P('wheel-gear', 'metal_dark', [0, 4], 0.5)], { traits: ['metallic'], material: 'steel' }),
      O('gasgiant', 'tether-anchor', 'Tether Anchor', [P('structure-well', 'metal_dark', [0, 2], 1.1), P('container-tank', 'metal_light', [0, -10], 0.6), P('prop-bolt', 'accent_warm', [10, 8], 0.4)], { traits: ['metallic'], material: 'iron' }),
      O('gasgiant', 'balloon-cluster', 'Balloon Cluster', [P('prop-balloon', 'accent_warm', [0, -4], 1.0), P('prop-balloon', 'snow_white', [-8, 4], 0.8), P('prop-balloon', 'flame_outer', [8, 4], 0.8), P('container-basket', 'organic_tan', [0, 12], 0.5)], { traits: ['buoyant'], material: 'fabric' }),
      O('gasgiant', 'storm-kite', 'Storm Kite', [P('prop-kite', 'accent_cool', [0, 0], 1.0), P('prop-flag', 'flame_outer', [8, 8], 0.4), P('prop-bolt', 'metal_light', [-6, 8], 0.4)], { rig: 'winged', traits: ['buoyant'], material: 'wood' }),
    ],
    aliases: {
      airship: 'gasgiant.airship', 'cloud ship': 'gasgiant.airship',
      'cloud glider': 'gasgiant.cloud-glider', glider: 'gasgiant.cloud-glider',
      'wind turbine': 'gasgiant.wind-turbine', turbine: 'gasgiant.wind-turbine',
      'tether anchor': 'gasgiant.tether-anchor', tether: 'gasgiant.tether-anchor', anchor: 'gasgiant.tether-anchor',
      'balloon cluster': 'gasgiant.balloon-cluster', balloons: 'gasgiant.balloon-cluster',
      'storm kite': 'gasgiant.storm-kite',
    },
    situation: {
      id: 'gasgiant.launch-glider',
      name: 'Launch a Glider on the Cloud Deck',
      description: 'Dense air and strong updrafts hold winged craft aloft. Fly any craft into the cloud-deck zone.',
      targetNoun: null,
      predicates: [{ type: 'entity_in_zone', zone: [0.05, 0.05, 7.95, 4.5] }],
    },
  },
];
