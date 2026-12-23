#!/usr/bin/env node
// Deterministic generator for the original CC0-1.0 120-part parametric SVG kit.
// Usage: node tools/generate-parts.mjs   (writes parts/<category>/*.svg + parts/manifest.json)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PALETTE = {
  wood_primary: '#b07a4b', wood_dark: '#7a4f2b', metal_light: '#c9d1d9', metal_dark: '#5c6670',
  accent_warm: '#e8613c', accent_cool: '#3da5d9', fabric_green: '#5a9e5a', flame_core: '#ffd166',
  flame_outer: '#f3722c', ice_tint: '#a9dcff', organic_tan: '#d9b382', rubber_dark: '#2b2d42',
  glass_clear: '#d6f5f2', stone_gray: '#8d99ae', foliage_green: '#3d7a3d', foliage_dark: '#285a28',
  water_primary: '#4ea8de', water_dark: '#2a6f97', fur_primary: '#c98b5a', fur_dark: '#7f5539',
  beak_yellow: '#f2c14e', meat_pink: '#e5989b', shadow_purple: '#6d597a', snow_white: '#f7f7f7',
};
export const PALETTE_NAMES = Object.keys(PALETTE);
const INK = '#1b1b1b';

export const CATEGORIES = {
  wheels: ['wheel-wood', 'wheel-stone', 'wheel-iron', 'wheel-rubber', 'wheel-spoked', 'wheel-cart', 'wheel-gear', 'wheel-balloon'],
  limbs: ['leg-wood-a', 'leg-wood-b', 'arm-iron-a', 'arm-iron-b', 'leg-fur-a', 'leg-fur-b', 'arm-fabric-a', 'arm-fabric-b', 'leg-bird-a', 'leg-bird-b'],
  wings: ['wing-bird-a', 'wing-bird-b', 'wing-bat-a', 'wing-bat-b', 'wing-butterfly-a', 'wing-butterfly-b', 'wing-plane-a', 'wing-plane-b'],
  hulls: ['hull-boat', 'hull-sailboat', 'hull-canoe', 'hull-barge', 'hull-raft', 'hull-sled', 'hull-cart', 'hull-wagon', 'hull-plane', 'hull-rocket'],
  roofs: ['roof-pitched', 'roof-flat', 'roof-cone', 'roof-dome', 'roof-canopy', 'roof-tent', 'roof-shed', 'roof-tile'],
  tools: ['tool-hammer', 'tool-wrench', 'tool-saw', 'tool-shovel', 'tool-pick', 'tool-ladle', 'tool-spoon', 'tool-pitchfork', 'tool-mallet', 'tool-hook'],
  blades: ['blade-sword', 'blade-axe', 'blade-knife', 'blade-propeller', 'blade-saw', 'blade-scythe', 'blade-spear', 'blade-fan'],
  containers: ['container-barrel', 'container-bucket', 'container-basket', 'container-bottle', 'container-jar', 'container-pot', 'container-kettle', 'container-crate', 'container-chest', 'container-tank'],
  foliage: ['foliage-bush', 'foliage-pine', 'foliage-oak', 'foliage-palm', 'foliage-fern', 'foliage-grass', 'foliage-vine', 'foliage-flower', 'foliage-cactus', 'foliage-reed'],
  structures: ['structure-house', 'structure-tower', 'structure-fence', 'structure-bridge', 'structure-tent', 'structure-campfire', 'structure-well', 'structure-signpost', 'structure-lamp-post', 'structure-scaffold'],
  heads: ['head-wood', 'head-iron', 'head-stone', 'head-cat', 'head-duck', 'head-bird', 'head-fish', 'head-robot', 'head-snowman', 'head-scarecrow'],
  eyes: ['eye-round', 'eye-narrow', 'eye-happy', 'eye-wide', 'eye-sleepy', 'eye-star'],
  flames: ['flame-small', 'flame-big', 'flame-tongue', 'flame-core', 'flame-ring', 'flame-wisp'],
  props: ['prop-flag', 'prop-umbrella', 'prop-kite', 'prop-balloon', 'prop-wheel-small', 'prop-bolt'],
};

export const SOCKETS_BY_CATEGORY = {
  wheels: ['socket_wheel_front', 'socket_wheel_rear'],
  limbs: ['socket_grip', 'socket_base'],
  wings: ['socket_top', 'socket_base'],
  hulls: ['socket_rider', 'socket_wheel_front', 'socket_wheel_rear', 'socket_base'],
  roofs: ['socket_top', 'socket_base'],
  tools: ['socket_grip', 'socket_top'],
  blades: ['socket_grip', 'socket_top'],
  containers: ['socket_top', 'socket_base'],
  foliage: ['socket_base', 'socket_top'],
  structures: ['socket_base', 'socket_top', 'socket_rider'],
  heads: ['socket_rider', 'socket_top'],
  eyes: ['socket_rider'],
  flames: ['socket_flame', 'socket_top'],
  props: ['socket_grip', 'socket_base', 'socket_top'],
};

const round = (n) => Math.round(n * 100) / 100;
const hex = (token) => PALETTE[token] ?? PALETTE.stone_gray;

function semanticPair(category, name) {
  if (name.includes('wood') || name.includes('cart') || name.includes('wagon') || name.includes('raft') || name.includes('barrel') || name.includes('crate') || name.includes('chest') || name.includes('fence') || name.includes('signpost') || name.includes('mallet') || name.includes('campfire') || name.includes('boat') || name.includes('canoe') || name.includes('barge') || name.includes('sled') || name.includes('house') || name.includes('scaffold')) {
    if (name.includes('sailboat')) return ['wood_primary', 'snow_white'];
    if (name.includes('sled')) return ['wood_dark', 'metal_light'];
    if (name.includes('campfire')) return ['wood_dark', 'flame_outer'];
    return ['wood_primary', 'wood_dark'];
  }
  if (name.includes('iron') || name.includes('robot') || name.includes('tank') || name.includes('gear') || name.includes('spoked') || name.includes('bolt') || name.includes('wrench') || name.includes('hook') || name.includes('hammer') || name.includes('pick') || name.includes('shovel') || name.includes('pitchfork') || name.includes('ladle') || name.includes('spoon') || name.includes('sword') || name.includes('axe') || name.includes('knife') || name.includes('scythe') || name.includes('spear') || name.includes('saw') || name.includes('propeller') || name.includes('fan') || name.includes('bucket') || name.includes('kettle') || name.includes('pot') || name.includes('lamp-post') || name.includes('plane')) {
    if (name.includes('plane')) return ['metal_light', 'accent_cool'];
    if (name.includes('kettle') || name.includes('pot')) return ['metal_light', 'metal_dark'];
    if (name.includes('hammer') || name.includes('axe') || name.includes('shovel') || name.includes('pick') || name.includes('pitchfork') || name.includes('scythe') || name.includes('spear') || name.includes('saw')) {
      return ['wood_primary', 'metal_light'];
    }
    return ['metal_light', 'metal_dark'];
  }
  if (name.includes('stone') || name.includes('bridge') || name.includes('tower') || name.includes('well') || name.includes('tile')) {
    return ['stone_gray', 'metal_dark'];
  }
  if (name.includes('rubber')) return ['rubber_dark', 'stone_gray'];
  if (name.includes('fur') || name.includes('cat')) return ['fur_primary', 'fur_dark'];
  if (name.includes('fabric') || name.includes('tent') || name.includes('canopy') || name.includes('umbrella')) {
    if (name.includes('umbrella')) return ['accent_cool', 'wood_dark'];
    return ['fabric_green', 'foliage_dark'];
  }
  if (name.includes('bird') || name.includes('duck')) {
    if (name.includes('bird')) return ['accent_cool', 'snow_white'];
    return ['beak_yellow', 'accent_warm'];
  }
  if (name.includes('bat')) return ['shadow_purple', 'rubber_dark'];
  if (name.includes('butterfly')) return ['accent_warm', 'flame_core'];
  if (name.includes('fish')) return ['water_primary', 'water_dark'];
  if (name.includes('snowman')) return ['snow_white', 'accent_warm'];
  if (name.includes('scarecrow') || name.includes('basket')) return ['organic_tan', 'wood_dark'];
  if (name.includes('rocket')) return ['snow_white', 'accent_warm'];
  if (name.includes('bottle') || name.includes('jar')) return ['glass_clear', 'water_primary'];
  if (name.includes('balloon') || name.includes('flag') || name.includes('kite')) return ['accent_warm', 'flame_core'];
  if (category === 'foliage') {
    if (name.includes('flower')) return ['accent_warm', 'foliage_green'];
    if (name.includes('vine') || name.includes('reed')) return ['foliage_green', 'organic_tan'];
    return ['foliage_green', 'foliage_dark'];
  }
  if (category === 'flames') {
    if (name.includes('wisp')) return ['flame_core', 'flame_outer'];
    return ['flame_outer', 'flame_core'];
  }
  if (category === 'roofs') {
    if (name.includes('cone') || name.includes('dome')) return ['accent_cool', 'water_dark'];
    return ['accent_warm', 'wood_dark'];
  }
  if (category === 'eyes') return ['snow_white', 'rubber_dark'];
  return ['wood_primary', 'wood_dark'];
}

function shapesFor(category, name) {
  const [c1, c2] = semanticPair(category, name);
  const shapes = [];
  const circle = (cx, cy, r, fill) => shapes.push({ type: 'circle', cx, cy, r, fill: hex(fill) });
  const ellipse = (cx, cy, rx, ry, fill) => shapes.push({ type: 'ellipse', cx, cy, rx, ry, fill: hex(fill) });
  const rect = (x, y, w, h, fill) => shapes.push({ type: 'rect', x, y, w, h, fill: hex(fill) });
  const poly = (pts, fill) => shapes.push({ type: 'polygon', points: pts, fill: hex(fill) });

  switch (category) {
    case 'wheels':
      if (name === 'wheel-gear') {
        circle(32, 32, 26, 'metal_dark');
        rect(28, 4, 8, 56, 'metal_light');
        rect(4, 28, 56, 8, 'metal_light');
        circle(32, 32, 10, 'rubber_dark');
      } else if (name === 'wheel-spoked') {
        circle(32, 32, 26, 'rubber_dark');
        circle(32, 32, 20, 'metal_light');
        rect(30, 10, 4, 44, 'metal_dark');
        rect(10, 30, 44, 4, 'metal_dark');
      } else if (name === 'wheel-cart' || name === 'wheel-wood') {
        circle(32, 32, 26, 'wood_primary');
        circle(32, 32, 18, 'wood_dark');
        rect(29, 10, 6, 44, 'wood_primary');
        circle(32, 32, 7, 'metal_dark');
      } else if (name === 'wheel-balloon') {
        circle(32, 32, 26, 'accent_warm');
        ellipse(26, 24, 10, 8, 'flame_core');
        circle(32, 32, 8, 'wood_dark');
      } else if (name === 'wheel-rubber') {
        circle(32, 32, 26, 'rubber_dark');
        circle(32, 32, 14, 'metal_light');
        circle(32, 32, 6, 'metal_dark');
      } else {
        circle(32, 32, 26, c1);
        circle(32, 32, 18, c2);
        circle(32, 32, 8, 'rubber_dark');
      }
      break;

    case 'limbs':
      if (name === 'leg-fur-a' || name === 'leg-fur-b') {
        const lean = name.endsWith('-a') ? -2 : 2;
        poly([[24, 6], [40, 6], [38 + lean, 50], [24 + lean, 50]], c1);
        ellipse(31 + lean, 52, 11, 6, c2);
      } else if (name.startsWith('leg-bird')) {
        rect(29, 8, 6, 42, 'beak_yellow');
        poly([[20, 50], [44, 50], [48, 56], [16, 56]], 'accent_warm');
      } else if (name.startsWith('leg-')) {
        const off = name.endsWith('-b') ? 2 : 0;
        rect(25, 6, 14, 44, c1);
        rect(21 + off, 48, 22, 10, c2);
      } else {
        // arms
        const bend = name.endsWith('-b') ? -4 : 4;
        rect(8, 26, 42, 12, c1);
        circle(50, 32 + bend * 0.25, 9, c2);
      }
      break;

    case 'wings':
      if (name.includes('butterfly')) {
        poly([[32, 32], [8, 10], [6, 30], [24, 38]], c1);
        poly([[32, 32], [56, 10], [58, 30], [40, 38]], c1);
        circle(18, 24, 5, c2);
        circle(46, 24, 5, c2);
      } else if (name.includes('bat')) {
        poly([[6, 22], [28, 16], [58, 26], [48, 44], [34, 36], [20, 44]], c1);
        poly([[14, 24], [28, 20], [44, 28], [32, 34]], c2);
      } else if (name.includes('plane')) {
        poly([[6, 26], [56, 22], [58, 36], [10, 40]], c1);
        poly([[14, 30], [48, 28], [46, 35], [16, 37]], c2);
      } else {
        // bird wing
        poly([[8, 38], [26, 14], [56, 20], [42, 38], [22, 42]], c1);
        poly([[14, 36], [28, 22], [44, 26], [30, 36]], c2);
      }
      break;

    case 'hulls':
      if (name === 'hull-rocket') {
        poly([[32, 6], [44, 28], [40, 52], [24, 52], [20, 28]], c1);
        poly([[20, 38], [10, 54], [24, 50]], c2);
        poly([[44, 38], [54, 54], [40, 50]], c2);
        circle(32, 26, 6, 'glass_clear');
      } else if (name === 'hull-plane') {
        poly([[8, 26], [48, 22], [58, 32], [48, 40], [10, 38]], c1);
        poly([[10, 14], [22, 14], [24, 26], [10, 26]], c2);
        ellipse(38, 29, 7, 4, 'glass_clear');
      } else if (name === 'hull-sled') {
        rect(10, 28, 44, 12, 'wood_primary');
        poly([[8, 46], [56, 46], [52, 54], [12, 54]], 'metal_light');
      } else if (name === 'hull-cart' || name === 'hull-wagon') {
        poly([[8, 20], [56, 20], [52, 44], [12, 44]], c1);
        rect(12, 36, 40, 8, c2);
      } else {
        // boat, sailboat, canoe, barge, raft
        poly([[6, 28], [58, 28], [48, 50], [16, 50]], c1);
        rect(14, 36, 36, 6, c2);
        if (name === 'hull-sailboat') poly([[30, 6], [50, 26], [30, 26]], 'snow_white');
      }
      break;

    case 'roofs':
      if (name === 'roof-flat' || name === 'roof-shed') {
        rect(8, 24, 48, 14, c1);
        rect(12, 36, 40, 6, c2);
      } else if (name === 'roof-dome') {
        poly([[10, 44], [14, 24], [26, 14], [38, 14], [50, 24], [54, 44]], c1);
        rect(8, 42, 48, 8, c2);
      } else if (name === 'roof-cone') {
        poly([[14, 52], [32, 8], [50, 52]], c1);
        rect(14, 46, 36, 6, c2);
      } else {
        poly([[4, 44], [32, 12], [60, 44]], c1);
        rect(10, 42, 44, 7, c2);
      }
      break;

    case 'tools':
      if (name === 'tool-hammer' || name === 'tool-mallet') {
        rect(29, 20, 6, 38, 'wood_primary');
        rect(16, 10, 32, 14, name === 'tool-mallet' ? 'wood_dark' : 'metal_light');
      } else if (name === 'tool-wrench') {
        rect(28, 18, 8, 38, 'metal_light');
        circle(32, 16, 11, 'metal_dark');
        circle(32, 12, 5, 'metal_light');
      } else if (name === 'tool-saw') {
        poly([[8, 24], [54, 20], [54, 34], [8, 34]], 'metal_light');
        rect(6, 22, 12, 18, 'wood_primary');
      } else if (name === 'tool-shovel') {
        rect(29, 8, 6, 30, 'wood_primary');
        poly([[20, 36], [44, 36], [40, 56], [32, 58], [24, 56]], 'metal_light');
      } else if (name === 'tool-pick') {
        rect(29, 18, 6, 40, 'wood_primary');
        poly([[8, 20], [32, 12], [56, 20], [46, 24], [32, 18], [18, 24]], 'metal_light');
      } else if (name === 'tool-ladle' || name === 'tool-spoon') {
        rect(30, 8, 5, 34, c1);
        ellipse(32, 46, 12, 9, c2);
      } else if (name === 'tool-pitchfork') {
        rect(29, 24, 6, 34, 'wood_primary');
        rect(18, 18, 28, 6, 'metal_dark');
        rect(18, 6, 4, 14, 'metal_light');
        rect(30, 6, 4, 14, 'metal_light');
      } else {
        // tool-hook
        rect(29, 8, 6, 26, 'metal_dark');
        poly([[29, 32], [44, 36], [42, 52], [24, 54], [18, 44]], 'metal_light');
      }
      break;

    case 'blades':
      if (name === 'blade-propeller' || name === 'blade-fan') {
        poly([[26, 6], [38, 6], [35, 32], [29, 32]], 'metal_light');
        poly([[29, 32], [35, 32], [38, 58], [26, 58]], 'metal_light');
        poly([[6, 26], [32, 29], [32, 35], [6, 38]], 'metal_dark');
        circle(32, 32, 7, 'metal_dark');
      } else if (name === 'blade-axe') {
        rect(28, 8, 7, 48, 'wood_primary');
        poly([[32, 12], [54, 8], [52, 30], [32, 26]], 'metal_light');
      } else if (name === 'blade-scythe') {
        rect(24, 12, 6, 46, 'wood_primary');
        poly([[24, 12], [56, 14], [48, 26], [26, 20]], 'metal_light');
      } else if (name === 'blade-saw') {
        circle(32, 32, 24, 'metal_light');
        circle(32, 32, 8, 'metal_dark');
      } else {
        // sword, knife, spear
        const w = name === 'blade-knife' ? 6 : 9;
        poly([[32, 5], [32 + w, 24], [32 + w * 0.7, 46], [32 - w * 0.7, 46], [32 - w, 24]], 'metal_light');
        rect(22, 44, 20, 5, 'wood_dark');
        rect(29, 49, 6, 10, 'wood_primary');
      }
      break;

    case 'containers':
      if (name === 'container-barrel') {
        ellipse(32, 34, 18, 22, 'wood_primary');
        rect(16, 22, 32, 5, 'metal_dark');
        rect(16, 40, 32, 5, 'metal_dark');
      } else if (name === 'container-bottle' || name === 'container-jar') {
        rect(20, 22, 24, 34, 'glass_clear');
        rect(25, 10, 14, 12, 'water_primary');
        rect(24, 7, 16, 5, 'wood_dark');
      } else if (name === 'container-kettle' || name === 'container-pot') {
        ellipse(32, 38, 20, 16, c1);
        rect(22, 18, 20, 6, c2);
        if (name === 'container-kettle') poly([[48, 34], [58, 26], [56, 36], [46, 42]], c2);
      } else if (name === 'container-crate' || name === 'container-chest') {
        rect(12, 16, 40, 40, c1);
        rect(12, 24, 40, 6, c2);
        rect(29, 16, 6, 40, c2);
      } else if (name === 'container-tank') {
        ellipse(32, 32, 24, 20, c1);
        rect(16, 28, 32, 8, c2);
      } else {
        // bucket, basket
        poly([[16, 18], [48, 18], [42, 54], [22, 54]], c1);
        rect(14, 14, 36, 7, c2);
      }
      break;

    case 'foliage':
      if (name === 'foliage-pine') {
        poly([[32, 6], [52, 32], [12, 32]], 'foliage_green');
        poly([[32, 22], [54, 48], [10, 48]], 'foliage_dark');
        rect(28, 48, 8, 10, 'wood_dark');
      } else if (name === 'foliage-cactus') {
        rect(26, 10, 12, 46, 'foliage_green');
        rect(12, 24, 14, 8, 'foliage_dark');
        rect(38, 20, 14, 8, 'foliage_dark');
      } else if (name === 'foliage-flower') {
        rect(30, 30, 4, 28, 'foliage_green');
        circle(32, 22, 14, 'accent_warm');
        circle(32, 22, 6, 'flame_core');
      } else if (name === 'foliage-vine' || name === 'foliage-reed' || name === 'foliage-grass') {
        rect(16, 22, 6, 36, c1);
        rect(29, 12, 6, 46, c2);
        rect(42, 20, 6, 38, c1);
      } else {
        circle(32, 32, 20, c1);
        circle(22, 26, 12, c2);
        circle(42, 28, 11, c1);
      }
      break;

    case 'structures':
      if (name === 'structure-house' || name === 'structure-tent') {
        rect(16, 24, 32, 32, c1);
        poly([[10, 26], [32, 8], [54, 26]], c2);
        rect(27, 38, 10, 18, 'wood_dark');
      } else if (name === 'structure-tower' || name === 'structure-well') {
        rect(20, 16, 24, 40, c1);
        rect(16, 12, 32, 8, c2);
        rect(26, 38, 12, 18, 'rubber_dark');
      } else if (name === 'structure-bridge') {
        rect(4, 24, 56, 10, c1);
        rect(10, 34, 8, 22, c2);
        rect(46, 34, 8, 22, c2);
      } else if (name === 'structure-campfire') {
        poly([[14, 52], [50, 52], [44, 42], [20, 42]], 'wood_dark');
        poly([[32, 12], [44, 34], [38, 44], [26, 44], [20, 34]], 'flame_outer');
        poly([[32, 24], [38, 38], [26, 38]], 'flame_core');
      } else if (name === 'structure-lamp-post' || name === 'structure-signpost') {
        rect(29, 20, 6, 38, c1);
        rect(16, 10, 32, 14, name.includes('lamp') ? 'beak_yellow' : c2);
      } else {
        // fence, scaffold
        rect(10, 14, 8, 42, c1);
        rect(46, 14, 8, 42, c1);
        rect(6, 24, 52, 7, c2);
        rect(6, 40, 52, 7, c2);
      }
      break;

    case 'heads':
      if (name === 'head-cat') {
        poly([[14, 24], [18, 8], [28, 18]], 'fur_dark');
        poly([[50, 24], [46, 8], [36, 18]], 'fur_dark');
        circle(32, 34, 20, 'fur_primary');
        ellipse(32, 40, 7, 4, 'meat_pink');
      } else if (name === 'head-duck' || name === 'head-bird') {
        circle(28, 32, 19, c1);
        poly([[42, 30], [58, 35], [42, 40]], 'beak_yellow');
        circle(32, 26, 4, 'rubber_dark');
      } else if (name === 'head-fish') {
        ellipse(34, 32, 20, 15, 'water_primary');
        poly([[16, 32], [4, 20], [4, 44]], 'water_dark');
        circle(44, 28, 4, 'snow_white');
      } else if (name === 'head-robot') {
        rect(14, 16, 36, 34, 'metal_light');
        rect(29, 6, 6, 10, 'accent_cool');
        rect(20, 26, 24, 8, 'rubber_dark');
      } else if (name === 'head-snowman') {
        circle(32, 32, 22, 'snow_white');
        poly([[32, 32], [54, 35], [32, 38]], 'accent_warm');
        circle(24, 26, 3, 'rubber_dark');
        circle(38, 26, 3, 'rubber_dark');
      } else {
        circle(32, 32, 22, c1);
        circle(23, 28, 4, 'rubber_dark');
        circle(41, 28, 4, 'rubber_dark');
        rect(24, 40, 16, 5, c2);
      }
      break;

    case 'eyes':
      if (name === 'eye-narrow' || name === 'eye-sleepy') {
        ellipse(32, 32, 22, 12, 'snow_white');
        circle(32, 32, 7, 'rubber_dark');
      } else if (name === 'eye-star') {
        circle(32, 32, 22, 'snow_white');
        poly([[32, 16], [38, 32], [32, 48], [26, 32]], 'accent_cool');
        poly([[16, 32], [32, 26], [48, 32], [32, 38]], 'accent_cool');
      } else if (name === 'eye-happy') {
        circle(32, 32, 22, 'snow_white');
        poly([[18, 36], [32, 22], [46, 36], [40, 36], [32, 28], [24, 36]], 'rubber_dark');
      } else {
        circle(32, 32, 22, 'snow_white');
        circle(32, 32, 10, 'rubber_dark');
        circle(28, 27, 4, 'snow_white');
      }
      break;

    case 'flames':
      poly([[32, 4], [50, 30], [44, 54], [20, 54], [14, 30]], c1);
      poly([[32, 22], [41, 38], [32, 52], [23, 38]], c2);
      break;

    case 'props':
      if (name === 'prop-balloon') {
        ellipse(32, 28, 20, 22, 'accent_warm');
        ellipse(25, 21, 6, 8, 'flame_core');
        rect(30, 50, 4, 10, 'wood_dark');
      } else if (name === 'prop-umbrella') {
        poly([[6, 32], [18, 14], [46, 14], [58, 32]], 'accent_cool');
        rect(30, 32, 4, 26, 'wood_dark');
      } else if (name === 'prop-kite') {
        poly([[32, 6], [54, 28], [32, 54], [10, 28]], 'accent_warm');
        poly([[32, 6], [54, 28], [32, 28]], 'flame_core');
      } else if (name === 'prop-bolt' || name === 'prop-wheel-small') {
        circle(32, 32, 18, 'metal_dark');
        circle(32, 32, 9, 'metal_light');
      } else {
        // prop-flag
        rect(14, 8, 5, 48, 'wood_dark');
        poly([[19, 10], [56, 20], [19, 32]], 'accent_warm');
      }
      break;

    default:
      circle(32, 32, 22, c1);
  }
  return shapes;
}

function shapeToSvg(s) {
  if (s.type === 'circle') return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="${s.fill}"/>`;
  if (s.type === 'ellipse') return `<ellipse cx="${s.cx}" cy="${s.cy}" rx="${s.rx}" ry="${s.ry}" fill="${s.fill}"/>`;
  if (s.type === 'rect') return `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="${s.fill}"/>`;
  const pts = s.points.map((p) => `${round(p[0])},${round(p[1])}`).join(' ');
  return `<polygon points="${pts}" fill="${s.fill}"/>`;
}

export function partSvg(id, category, shapes) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" data-part="${id}" data-license="CC0-1.0" data-source="original-nsty-kit" stroke-linecap="round" stroke-linejoin="round" stroke-width="3">
  <g stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
${shapes.map((s) => '    ' + shapeToSvg(s)).join('\n')}
  </g>
</svg>
`;
}

function boundsOf(shapes) {
  let minX = 64, minY = 64, maxX = 0, maxY = 0;
  for (const s of shapes) {
    const pts = [];
    if (s.type === 'circle') pts.push([s.cx - s.r, s.cy - s.r], [s.cx + s.r, s.cy + s.r]);
    else if (s.type === 'ellipse') pts.push([s.cx - s.rx, s.cy - s.ry], [s.cx + s.rx, s.cy + s.ry]);
    else if (s.type === 'rect') pts.push([s.x, s.y], [s.x + s.w, s.y + s.h]);
    else pts.push(...s.points);
    for (const [x, y] of pts) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
  }
  return { x: round(minX), y: round(minY), w: round(maxX - minX), h: round(maxY - minY) };
}

export function buildParts(outDir = 'parts') {
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = [];
  for (const [category, names] of Object.entries(CATEGORIES)) {
    fs.mkdirSync(path.join(outDir, category), { recursive: true });
    for (const name of names) {
      const id = `core.${name}`;
      const shapes = shapesFor(category, name);
      const file = path.posix.join(outDir, category, `${name}.svg`);
      fs.writeFileSync(file, partSvg(id, category, shapes));
      const sockets = {};
      const names2 = SOCKETS_BY_CATEGORY[category];
      names2.forEach((sn, i) => {
        sockets[sn] = [0, i === 0 ? round(-boundsOf(shapes).h / 2) : round(boundsOf(shapes).h / 2)];
      });
      manifest.push({ id, file, category, license: 'CC0-1.0', source: 'original-nsty-kit', bounds: boundsOf(shapes), sockets });
    }
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ schemaVersion: 1, license: 'CC0-1.0', parts: manifest }, null, 2) + '\n');
  return manifest;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const m = buildParts();
  console.log(`generated ${m.length} parts across ${Object.keys(CATEGORIES).length} categories -> parts/manifest.json`);
}
