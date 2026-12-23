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

function rngFor(seedStr) {
  let h = 2166136261;
  for (const c of seedStr) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  let a = h || 1;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length) % arr.length];
const round = (n) => Math.round(n * 100) / 100;

function shapesFor(category, name) {
  const r = rngFor(category + ':' + name);
  const c1 = pick(r, PALETTE_NAMES);
  let c2 = pick(r, PALETTE_NAMES);
  if (c2 === c1) c2 = PALETTE_NAMES[(PALETTE_NAMES.indexOf(c1) + 5) % PALETTE_NAMES.length];
  const hex = (n) => PALETTE[n];
  const shapes = [];
  const addCircle = (cx, cy, rad, fill) => shapes.push({ type: 'circle', cx, cy, r: rad, fill: hex(fill) });
  const addRect = (x, y, w, h, fill) => shapes.push({ type: 'rect', x, y, w, h, fill: hex(fill) });
  const addPoly = (pts, fill) => shapes.push({ type: 'polygon', points: pts, fill: hex(fill) });
  switch (category) {
    case 'wheels':
      addCircle(32, 32, 26, c1);
      addCircle(32, 32, 12, 'rubber_dark');
      if (name.includes('spoked') || name.includes('gear')) {
        addRect(29, 8, 6, 48, c2);
        addRect(8, 29, 48, 6, c2);
      } else {
        addPoly([[28, 20], [36, 20], [34, 24], [30, 24]], c2);
      }
      break;
    case 'limbs': {
      const vertical = name.startsWith('leg') || r() < 0.5;
      if (vertical) { addRect(26, 8, 12, 48, c1); addRect(22, 50, 20, 8, c2); }
      else { addRect(8, 27, 48, 10, c1); addCircle(50, 32, 8, c2); }
      break;
    }
    case 'wings': {
      if (name.includes('butterfly')) {
        addPoly([[32, 30], [6, 10], [14, 32], [24, 34]], c1);
        addPoly([[32, 30], [58, 10], [50, 32], [40, 34]], c2);
      } else {
        addPoly([[4, 44], [30, 14], [58, 20], [38, 38], [24, 36]], c1);
        addPoly([[10, 46], [30, 26], [42, 30], [26, 42]], c2);
      }
      break;
    }
    case 'hulls': {
      if (name.includes('boat') || name.includes('barge') || name.includes('canoe') || name.includes('raft')) {
        addPoly([[6, 32], [58, 32], [46, 52], [18, 52]], c1);
        addRect(28, 10, 8, 22, c2);
      } else if (name.includes('rocket')) {
        addPoly([[32, 6], [42, 34], [38, 52], [26, 52], [22, 34]], c1);
        addPoly([[22, 40], [14, 54], [24, 52]], c2);
      } else {
        addPoly([[8, 24], [56, 24], [50, 40], [14, 40]], c1);
        addRect(20, 40, 24, 8, c2);
      }
      break;
    }
    case 'roofs':
      addPoly([[4, 46], [32, 10], [60, 46]], c1);
      addRect(16, 42, 32, 6, c2);
      break;
    case 'tools': {
      addRect(29, 18, 6, 38, c1);
      addPoly([[18, 8], [46, 8], [42, 20], [22, 20]], c2);
      break;
    }
    case 'blades':
      addPoly([[32, 4], [42, 26], [36, 52], [28, 52], [22, 26]], c1);
      addRect(26, 52, 12, 8, c2);
      break;
    case 'containers': {
      addPoly([[16, 16], [48, 16], [44, 56], [20, 56]], c1);
      addRect(14, 10, 36, 8, c2);
      break;
    }
    case 'foliage': {
      addCircle(32, 34, 22, c1);
      addCircle(22, 24, 10, c2);
      addCircle(42, 26, 8, c2);
      break;
    }
    case 'structures': {
      if (name.includes('house') || name.includes('tower') || name.includes('well') || name.includes('lamp-post')) {
        addRect(22, 20, 20, 36, c1);
        addPoly([[14, 20], [32, 6], [50, 20]], c2);
      } else if (name.includes('bridge')) {
        addRect(4, 26, 56, 10, c1);
        addRect(10, 36, 6, 20, c2);
        addRect(48, 36, 6, 20, c2);
      } else {
        addRect(12, 24, 8, 32, c1);
        addRect(28, 14, 8, 42, c2);
        addRect(44, 24, 8, 32, c1);
      }
      break;
    }
    case 'heads': {
      addCircle(32, 32, 22, c1);
      addCircle(22, 28, 4, 'rubber_dark');
      addCircle(42, 28, 4, 'rubber_dark');
      addPoly([[26, 40], [38, 40], [32, 48]], c2);
      break;
    }
    case 'eyes':
      addCircle(32, 32, 24, 'snow_white');
      addCircle(32, 32, 11, 'rubber_dark');
      addCircle(28, 28, 3, 'snow_white');
      break;
    case 'flames':
      addPoly([[32, 4], [48, 28], [42, 54], [22, 54], [16, 28]], c1);
      addPoly([[32, 24], [40, 38], [32, 52], [24, 38]], c2);
      break;
    case 'props':
      addRect(30, 14, 4, 44, c1);
      addPoly([[34, 12], [58, 20], [34, 30]], c2);
      break;
    default:
      addCircle(32, 32, 22, c1);
  }
  // Two-tone cel shading: append one dark shadow shape (keeps <= 4 convex pieces).
  if (shapes.length <= 3) shapes.push({ type: 'polygon', points: [[18, 46], [34, 46], [28, 58], [14, 56]], fill: hex(c2) });
  return shapes;
}

function shapeToSvg(s) {
  if (s.type === 'circle') return `<circle cx="${s.cx}" cy="${s.cy}" r="${s.r}" fill="${s.fill}"/>`;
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
        // sockets sit on the bounds edge, deterministic by index
        sockets[sn] = [i === 0 ? 0 : i === 1 ? 0 : 0, i === 0 ? round(-boundsOf(shapes).h / 2) : round(boundsOf(shapes).h / 2)];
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
