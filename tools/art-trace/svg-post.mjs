// Post-process raster->SVG traces before they become candidate part artwork.
// Reuses the kit sanitizer/palette locker, then fits the trace into the 64x64 tile
// frame and optionally adds one deterministic procedural texture overlay.
import { sanitizeSvg } from '../pack-compiler.mjs';

export const TEXTURES = ['none', 'grain', 'halftone', 'hatch', 'scanlines'];

export function normalizeToTile(svgText, { tile = 64, inset = 2 } = {}) {
  const open = /<svg\b([^>]*)>/i.exec(svgText);
  if (!open) throw new Error('normalizeToTile: missing <svg> root');
  const attrs = open[1];
  const vb = /\bviewBox\s*=\s*"([^"]+)"/i.exec(attrs);
  let vx = 0, vy = 0, vw = tile, vh = tile;
  if (vb) {
    const nums = vb[1].trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      [vx, vy, vw, vh] = nums;
    }
  } else {
    const wm = /\bwidth\s*=\s*"([\d.]+)/i.exec(attrs);
    const hm = /\bheight\s*=\s*"([\d.]+)/i.exec(attrs);
    if (wm && hm) { vw = Number(wm[1]); vh = Number(hm[1]); }
  }
  const inner = svgText.replace(/^[\s\S]*?<svg\b[^>]*>/i, '').replace(/<\/svg>\s*$/i, '').trim();
  const scale = Math.max(1e-6, Math.min((tile - inset * 2) / vw, (tile - inset * 2) / vh));
  const tx = (tile - vw * scale) / 2 - vx * scale;
  const ty = (tile - vh * scale) / 2 - vy * scale;
  const carried = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'opacity', 'color', 'style']
    .map((name) => {
      const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs);
      return m ? ` ${name}="${m[1]}"` : '';
    }).join('');
  const transform = `translate(${tx.toFixed(4)} ${ty.toFixed(4)}) scale(${scale.toFixed(6)}) translate(${(-vx).toFixed(4)} ${(-vy).toFixed(4)})`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${tile} ${tile}" width="${tile}" height="${tile}" stroke-linecap="round" stroke-linejoin="round"><g id="trace-art"${carried} transform="${transform}">${inner}</g></svg>`;
}

export function applyTexture(svgText, texture, { seed = 7 } = {}) {
  if (!texture || texture === 'none') return svgText;
  const patterns = {
    grain: `<pattern id="trace-texture" width="3" height="3" patternUnits="userSpaceOnUse"><circle cx=".8" cy="1" r=".32" fill="#392d33" opacity=".45"/><circle cx="2.1" cy="2.2" r=".22" fill="#392d33" opacity=".3"/><path d="M0 2.8H3" stroke="#392d33" stroke-width=".18" opacity=".18"/></pattern>`,
    halftone: `<pattern id="trace-texture" width="3.2" height="3.2" patternUnits="userSpaceOnUse"><circle cx="1.6" cy="1.6" r=".72" fill="#1b1b1b" opacity=".24"/></pattern>`,
    hatch: `<pattern id="trace-texture" width="4" height="4" patternUnits="userSpaceOnUse"><path d="M0 4L4 0" stroke="#392d33" stroke-width=".55" opacity=".38"/></pattern>`,
    scanlines: `<pattern id="trace-texture" width="64" height="3" patternUnits="userSpaceOnUse"><rect width="64" height=".8" fill="#80fff4" opacity=".3"/></pattern>`,
  };
  const pattern = patterns[texture];
  if (!pattern) throw new Error(`applyTexture: unknown texture "${texture}" (seed ${seed})`);
  const defs = `<defs>${pattern}<clipPath id="trace-clip"><use href="#trace-art"/></clipPath></defs>`;
  const overlay = `<rect x="0" y="0" width="64" height="64" fill="url(#trace-texture)" clip-path="url(#trace-clip)"/>`;
  return svgText
    .replace(/<svg\b[^>]*>/i, (m) => `${m}${defs}`)
    .replace(/<\/svg>\s*$/i, `${overlay}</svg>`);
}

export function processTrace(rawSvg, { slug = 'trace', texture = 'grain', tile = 64 } = {}) {
  const sanitized = sanitizeSvg(rawSvg, { name: slug });
  const normalized = normalizeToTile(sanitized.svg, { tile });
  const svg = applyTexture(normalized, texture, { seed: 7 });
  return {
    svg,
    issues: sanitized.issues,
    removed: sanitized.removed,
    snapped: sanitized.snapped,
    bytes: Buffer.byteLength(svg, 'utf8'),
  };
}

export const DEMO_TRACES = [
  {
    slug: 'demo-cat',
    raw: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect x="25" y="20" width="150" height="150" rx="60" fill="#d78b55"/><path d="M45 60L60 15L95 42ZM155 60L140 15L105 42Z" fill="#d78b55"/><circle cx="80" cy="95" r="9" fill="#222222"/><circle cx="120" cy="95" r="9" fill="#222222"/><path d="M92 112L108 112L100 124Z" fill="#e5989b"/><path d="M165 150Q200 130 180 100" fill="none" stroke="#7f5539" stroke-width="14" stroke-linecap="round"/></svg>`,
  },
  {
    slug: 'demo-anvil',
    raw: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 140"><path d="M20 40H160V65H130L120 78H65L55 65H20L5 52Z" fill="#8d99ae"/><path d="M70 78H115L108 95H77Z" fill="#5c6670"/><path d="M60 95H125L140 132H40Z" fill="#5c6670"/><path d="M36 46H70" stroke="#f7f7f7" stroke-width="8" stroke-linecap="round"/></svg>`,
  },
  {
    slug: 'demo-balloon',
    raw: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 220"><ellipse cx="90" cy="80" rx="70" ry="76" fill="#e8613c"/><path d="M78 156H102L90 175Z" fill="#7a4f2b"/><path d="M90 175Q80 196 92 214" fill="none" stroke="#1b1b1b" stroke-width="6" stroke-linecap="round"/><ellipse cx="60" cy="56" rx="15" ry="22" fill="#ffd166" transform="rotate(-24 60 56)"/></svg>`,
  },
];
