#!/usr/bin/env node
// Pack compiler: SVG sanitizer + style locker, convex-hull collider generator,
// and per-pack power-of-two texture atlas packer.
// Usage: node tools/pack-compiler.mjs [--out dist/packs]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { PALETTE, PALETTE_NAMES } from './generate-parts.mjs';
import { discoverEarthPacks, discoverPlanetPacks, packEntries, buildEarthRegistry, buildEarthCoverage, collectSituations, collectPlanetSituations, PLANET_NAMES, readJsonSafe } from './earth-packs.mjs';

const INK = '#1b1b1b';
const TILE = 64;
const GUTTER = 4;
const PADDED = TILE + GUTTER * 2;
const MAX_PIECES = 4;
const MAX_VERTS = 8;
const MIN_VERTS = 3;

const hexToRgb = (hex) => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const PALETTE_LIST = PALETTE_NAMES.map((n) => ({ name: n, hex: PALETTE[n], rgb: hexToRgb(PALETTE[n]) }));

/** Snap any hex color to the nearest of the 24 semantic tokens. */
export function snapColor(hex) {
  let h = hex.trim().toLowerCase();
  if (h.startsWith('#')) h = h.slice(1);
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/.test(h)) return { hex: INK, token: null, exact: h === '1b1b1b' };
  const rgb = hexToRgb('#' + h);
  let best = PALETTE_LIST[0];
  let bestD = Infinity;
  for (const p of PALETTE_LIST) {
    const d = (p.rgb[0] - rgb[0]) ** 2 + (p.rgb[1] - rgb[1]) ** 2 + (p.rgb[2] - rgb[2]) ** 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  return { hex: best.hex, token: best.name, exact: best.hex.toLowerCase() === '#' + h, offPalette: bestD > 36 };
}

/**
 * Sanitize untrusted SVG and lock visual style.
 * Strips: <script>, <foreignObject>, <image>, <style>, external href/xlink:href,
 * inline on* event handlers. Normalizes stroke widths to 3px, round caps/joins,
 * and snaps every raw hex color to the 24-token semantic palette.
 */
export function sanitizeSvg(svgText, { name = 'svg' } = {}) {
  let s = String(svgText);
  const issues = [];
  let removed = 0;
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of ['script', 'foreignObject', 'image', 'style', 'iframe', 'object', 'embed', 'use']) {
    const re = new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>|<${tag}\\b[^>]*\\/>|<${tag}\\b[^>]*>`, 'gi');
    s = s.replace(re, () => { issues.push(`stripped <${tag}>`); removed++; return ''; });
  }
  // Remove inline event handlers (onload=, onclick=, ...).
  s = s.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, (_m, _v, offset) => {
    issues.push(`stripped inline event handler`);
    removed++;
    return '';
  });
  // Remove external / javascript / data hrefs.
  s = s.replace(/\s+(?:xlink:href|href)\s*=\s*("[^"]*"|'[^']*')/gi, (m, v) => {
    const val = v.slice(1, -1).trim().toLowerCase();
    if (val.startsWith('#') || val.startsWith('data:image/svg')) return m;
    issues.push('stripped external href');
    removed++;
    return '';
  });
  s = s.replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, () => { issues.push('stripped external url()'); removed++; return 'none'; });
  // Normalize stroke widths to the fixed 3px world-space stroke.
  let strokeFix = 0;
  s = s.replace(/stroke-width\s*=\s*"([^"]*)"/gi, (_m, v) => {
    if (String(v).trim() !== '3') { strokeFix++; issues.push(`normalized stroke-width ${v} -> 3`); }
    return 'stroke-width="3"';
  });
  s = s.replace(/stroke-width\s*:\s*[^;"']+;?/gi, () => { strokeFix++; return 'stroke-width:3;'; });
  // Rounded caps and joins.
  if (/stroke-linecap/i.test(s)) {
    s = s.replace(/stroke-linecap\s*=\s*"[^"]*"/gi, 'stroke-linecap="round"').replace(/stroke-linecap\s*:\s*[^;"']+;?/gi, 'stroke-linecap:round;');
  }
  if (/stroke-linejoin/i.test(s)) {
    s = s.replace(/stroke-linejoin\s*=\s*"[^"]*"/gi, 'stroke-linejoin="round"').replace(/stroke-linejoin\s*:\s*[^;"']+;?/gi, 'stroke-linejoin:round;');
  }
  // Ensure the locked style attributes exist on the root <svg> element.
  if (/<svg\b/i.test(s)) {
    const ensure = (attr) => {
      if (!new RegExp(`${attr}\\s*=\\s*"round"`, 'i').test(s)) {
        s = s.replace(/<svg\b([^>]*)>/i, `<svg$1 ${attr}="round">`);
      }
    };
    ensure('stroke-linecap');
    ensure('stroke-linejoin');
    if (!/stroke-width\s*=\s*"3"/i.test(s)) s = s.replace(/<svg\b([^>]*)>/i, '<svg$1 stroke-width="3">');
  }
  // Snap raw hex colors to palette tokens.
  let snapped = 0;
  let offPalette = 0;
  s = s.replace(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g, (m) => {
    const r = snapColor(m);
    if (m.toLowerCase() !== r.hex.toLowerCase()) { snapped++; if (r.offPalette) { offPalette++; issues.push(`snapped off-palette color ${m} -> ${r.hex}`); } }
    return r.hex;
  });
  if (/<script|foreignObject|<image|onload=|onerror=/i.test(s)) throw new Error(`sanitizer left unsafe content in ${name}`);
  return { svg: s, issues, removed, strokeFix, snapped, offPalette, changed: removed + strokeFix + snapped };
}

// --- vector contour extraction ---
function circlePoly(cx, cy, rx, ry, n = 24) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return pts;
}

function parseSvgShapes(svg) {
  const shapes = [];
  const gOpen = /<g\b[^>]*>/i.exec(svg);
  const gAttrs = gOpen ? gOpen[0] : '';
  const attr = (tag, name, dflt) => {
    const m = new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(tag) || new RegExp(`${name}\\s*=\\s*"([^"]*)"`).exec(gAttrs);
    return m ? m[1] : dflt;
  };
  for (const m of svg.matchAll(/<(circle|ellipse|rect|polygon|path)\b[^>]*\/?>/g)) {
    const tag = m[0];
    const type = m[1];
    const fill = attr(tag, 'fill', '#000000');
    if (fill === 'none') continue;
    let contour = null;
    if (type === 'circle') {
      const cx = +attr(tag, 'cx', 0), cy = +attr(tag, 'cy', 0), r = +attr(tag, 'r', 0);
      contour = circlePoly(cx, cy, r, r);
    } else if (type === 'ellipse') {
      const cx = +attr(tag, 'cx', 0), cy = +attr(tag, 'cy', 0), rx = +attr(tag, 'rx', 0), ry = +attr(tag, 'ry', 0);
      contour = circlePoly(cx, cy, rx, ry);
    } else if (type === 'rect') {
      const x = +attr(tag, 'x', 0), y = +attr(tag, 'y', 0), w = +attr(tag, 'width', 0), h = +attr(tag, 'height', 0);
      contour = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    } else if (type === 'polygon') {
      const nums = (attr(tag, 'points', '').match(/-?\d*\.?\d+/g) || []).map(Number);
      contour = [];
      for (let i = 0; i + 1 < nums.length; i += 2) contour.push([nums[i], nums[i + 1]]);
    } else if (type === 'path') {
      contour = parsePathContour(attr(tag, 'd', ''));
    }
    if (contour && contour.length >= 3) shapes.push({ type, contour, fill });
  }
  return shapes;
}

/** Parse M/L/H/V/C/S/Q/T/Z path data into a sampled contour (curves sampled to points). */
export function parsePathContour(d) {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g) || [];
  const pts = [];
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'M' || C === 'L') {
      let x = num(), y = num();
      if (rel) { x += cx; y += cy; }
      cx = x; cy = y;
      if (C === 'M') { sx = cx; sy = cy; cmd = rel ? 'l' : 'L'; }
      pts.push([cx, cy]);
    } else if (C === 'H') {
      let x = num(); if (rel) x += cx; cx = x; pts.push([cx, cy]);
    } else if (C === 'V') {
      let y = num(); if (rel) y += cy; cy = y; pts.push([cx, cy]);
    } else if (C === 'C' || C === 'S' || C === 'Q' || C === 'T') {
      const need = C === 'C' ? 6 : C === 'Q' ? 4 : C === 'S' ? 4 : 2;
      const vals = []; for (let k = 0; k < need; k++) vals.push(num());
      if (rel) for (let k = 0; k < need; k += 2) { vals[k] += cx; vals[k + 1] += cy; }
      const endX = vals[vals.length - 2], endY = vals[vals.length - 1];
      const c1x = C === 'C' || C === 'S' ? vals[0] : cx, c1y = C === 'C' || C === 'S' ? vals[1] : cy;
      const c2x = C === 'C' ? vals[2] : C === 'Q' || C === 'T' ? vals[0] : C === 'S' ? vals[2] : endX;
      const c2y = C === 'C' ? vals[3] : C === 'Q' || C === 'T' ? vals[1] : C === 'S' ? vals[3] : endY;
      for (let t = 1; t <= 8; t++) {
        const u = t / 8, mu = 1 - u;
        const x = mu ** 3 * cx + 3 * mu * mu * u * c1x + 3 * mu * u * u * c2x + u ** 3 * endX;
        const y = mu ** 3 * cy + 3 * mu * mu * u * c1y + 3 * mu * u * u * c2y + u ** 3 * endY;
        pts.push([x, y]);
      }
      cx = endX; cy = endY;
    } else if (C === 'Z') {
      if (pts.length) { cx = sx; cy = sy; }
    } else {
      // Unknown command: skip token to avoid infinite loop.
      i++;
    }
    if (C === 'Z') break;
  }
  return pts;
}

export function cross(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

/** Monotone chain convex hull, CCW winding, no duplicate closing point. */
export function convexHull(points) {
  const pts = points.map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const uniq = [];
  for (const p of pts) if (!uniq.length || Math.hypot(p[0] - uniq[uniq.length - 1][0], p[1] - uniq[uniq.length - 1][1]) > 1e-9) uniq.push(p);
  if (uniq.length <= 2) return uniq;
  const lower = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = uniq.length - 1; i >= 0; i--) {
    const p = uniq[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

/** Douglas-Peucker simplify (open polyline). */
function simplifyOpen(points, eps) {
  if (points.length <= 2) return points;
  const [a, b] = [points[0], points[points.length - 1]];
  let maxD = -1, idx = 0;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.abs((points[i][0] - a[0]) * dy - (points[i][1] - a[1]) * dx) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    const left = simplifyOpen(points.slice(0, idx + 1), eps);
    const right = simplifyOpen(points.slice(idx), eps);
    return left.slice(0, -1).concat(right);
  }
  return [a, b];
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Simplify a CCW convex hull to at most maxVerts (>= 3) by dropping the smallest-area vertex. */
export function simplifyConvexHull(hull, maxVerts = MAX_VERTS) {
  let poly = hull.slice();
  if (poly.length < 3) return [];
  // Closed-ring Douglas-Peucker first: split ring at the farthest pair.
  if (poly.length > maxVerts) {
    let far = 1, farD = -1;
    for (let i = 1; i < poly.length; i++) {
      const d = Math.hypot(poly[i][0] - poly[0][0], poly[i][1] - poly[0][1]);
      if (d > farD) { farD = d; far = i; }
    }
    const half1 = simplifyOpen(poly.slice(0, far + 1), 1.2);
    const half2 = simplifyOpen(poly.slice(far).concat([poly[0]]), 1.2);
    poly = half1.slice(0, -1).concat(half2.slice(0, -1));
    poly = convexHull(poly);
  }
  while (poly.length > maxVerts) {
    let bestI = 0, bestA = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[(i - 1 + poly.length) % poly.length], b = poly[i], c = poly[(i + 1) % poly.length];
      const area = Math.abs(cross(a, b, c));
      if (area < bestA) { bestA = area; bestI = i; }
    }
    poly.splice(bestI, 1);
  }
  if (poly.length < MIN_VERTS) return [];
  const r = (n) => Math.round(n * 1000) / 1000;
  return poly.map((p) => [r(p[0]), r(p[1])]);
}

export function isConvexCCW(poly) {
  if (poly.length < 3) return false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = poly[(i + 2) % poly.length];
    if (cross(a, b, c) <= 0) return false;
  }
  return true;
}

export function hasSelfIntersection(poly) {
  const n = poly.length;
  const segInt = (a, b, c, d) => {
    const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
    return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
  };
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segInt(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Extract convex pieces (<=4, each 3..8 vertices, CCW, convex, no self-intersection). */
export function convexDecompose(svgText) {
  const shapes = parseSvgShapes(svgText);
  const pieces = [];
  for (const sh of shapes) {
    const hull = convexHull(sh.contour);
    const simp = simplifyConvexHull(hull, MAX_VERTS);
    if (simp.length >= MIN_VERTS && simp.length <= MAX_VERTS && isConvexCCW(simp) && !hasSelfIntersection(simp)) {
      pieces.push({ vertices: simp, area: Math.abs(polyArea(simp)), fill: sh.fill });
    }
  }
  pieces.sort((a, b) => b.area - a.area);
  return pieces.slice(0, MAX_PIECES).map(({ vertices, fill }) => ({ vertices, fill }));
}

// --- rasterizer + atlas ---
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function rasterTile(svg) {
  // RGBA 64x64 interior; then extrude into 72x72 padded tile.
  const inner = new Uint8Array(TILE * TILE * 4);
  const shapes = parseSvgShapes(svg);
  for (const sh of shapes) {
    const [r, g, b] = hexToRgb(sh.fill);
    let minX = TILE, minY = TILE, maxX = 0, maxY = 0;
    for (const [x, y] of sh.contour) { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    for (let y = Math.max(0, Math.floor(minY)); y < Math.min(TILE, Math.ceil(maxY)); y++) {
      for (let x = Math.max(0, Math.floor(minX)); x < Math.min(TILE, Math.ceil(maxX)); x++) {
        if (pointInPoly(x + 0.5, y + 0.5, sh.contour)) {
          const i = (y * TILE + x) * 4;
          inner[i] = r; inner[i + 1] = g; inner[i + 2] = b; inner[i + 3] = 255;
        }
      }
    }
  }
  // Ink outline on filled pixels touching empty/outside pixels.
  const [ir, ig, ib] = hexToRgb(INK);
  const outlined = inner.slice();
  const alphaAt = (x, y) => (x < 0 || y < 0 || x >= TILE || y >= TILE ? 0 : inner[(y * TILE + x) * 4 + 3]);
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      if (alphaAt(x, y) === 0) continue;
      if (alphaAt(x - 1, y) === 0 || alphaAt(x + 1, y) === 0 || alphaAt(x, y - 1) === 0 || alphaAt(x, y + 1) === 0) {
        const i = (y * TILE + x) * 4;
        outlined[i] = ir; outlined[i + 1] = ig; outlined[i + 2] = ib; outlined[i + 3] = 255;
      }
    }
  }
  return outlined;
}

function makePaddedTile(inner) {
  const out = new Uint8Array(PADDED * PADDED * 4);
  const cl = (v) => Math.max(0, Math.min(TILE - 1, v));
  for (let py = 0; py < PADDED; py++) {
    for (let px = 0; px < PADDED; px++) {
      const src = (cl(py - GUTTER) * TILE + cl(px - GUTTER)) * 4;
      const dst = (py * PADDED + px) * 4;
      out[dst] = inner[src]; out[dst + 1] = inner[src + 1]; out[dst + 2] = inner[src + 2]; out[dst + 3] = inner[src + 3];
    }
  }
  return out;
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** Minimal RGBA8 PNG encoder (zlib). */
export function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

/** Shelf-pack parts into a power-of-two atlas with 4px extruded gutter. */
export function packAtlas(manifest, root = '.') {
  const parts = Array.isArray(manifest) ? manifest : manifest.parts;
  const cols = Math.ceil(Math.sqrt(parts.length));
  const rows = Math.ceil(parts.length / cols);
  const width = nextPow2(cols * PADDED);
  const height = nextPow2(rows * PADDED);
  const rgba = new Uint8Array(width * height * 4);
  const entries = {};
  const order = [];
  const uvFloats = new Float32Array(parts.length * 4);
  parts.forEach((part, idx) => {
    const col = idx % cols, row = Math.floor(idx / cols);
    const x = col * PADDED, y = row * PADDED;
    const raw = fs.readFileSync(path.join(root, part.file), 'utf8');
    const { svg } = sanitizeSvg(raw, { name: part.id });
    const tile = makePaddedTile(rasterTile(svg));
    for (let py = 0; py < PADDED; py++) {
      for (let px = 0; px < PADDED; px++) {
        const si = (py * PADDED + px) * 4, di = ((y + py) * width + (x + px)) * 4;
        rgba[di] = tile[si]; rgba[di + 1] = tile[si + 1]; rgba[di + 2] = tile[si + 2]; rgba[di + 3] = tile[si + 3];
      }
    }
    const u0 = x / width, v0 = y / height, u1 = (x + PADDED) / width, v1 = (y + PADDED) / height;
    entries[part.id] = { index: idx, x, y, w: PADDED, h: PADDED, u0, v0, u1, v1, content: { x: x + GUTTER, y: y + GUTTER, w: TILE, h: TILE } };
    order.push(part.id);
    uvFloats.set([u0, v0, u1, v1], idx * 4);
  });
  return { width, height, rgba, entries, order, uvFloats, cols, rows };
}

export function compilePack({ root = '.', outDir = 'dist/packs' } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'parts/manifest.json'), 'utf8')).parts;
  fs.mkdirSync(outDir, { recursive: true });
  const colliders = {};
  const sanitizeReport = [];
  const atlas = packAtlas(manifest, root);
  for (const part of manifest) {
    const raw = fs.readFileSync(path.join(root, part.file), 'utf8');
    const san = sanitizeSvg(raw, { name: part.id });
    sanitizeReport.push({ id: part.id, removed: san.removed, strokeFix: san.strokeFix, snapped: san.snapped, offPalette: san.offPalette });
    const pieces = convexDecompose(san.svg);
    if (pieces.length === 0) throw new Error(`no collider pieces for ${part.id}`);
    colliders[part.id] = { pieces: pieces.map((p) => ({ vertices: p.vertices })) };
  }
  fs.writeFileSync(path.join(outDir, 'core.atlas.png'), encodePng(atlas.width, atlas.height, atlas.rgba));
  const atlasDoc = {
    schemaVersion: 1, image: 'core.atlas.png', width: atlas.width, height: atlas.height, tile: PADDED, content: TILE, gutter: GUTTER,
    parts: atlas.entries, order: atlas.order,
  };
  fs.writeFileSync(path.join(outDir, 'core.atlas.json'), JSON.stringify(atlasDoc, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'core.atlas.bin'), Buffer.from(atlas.uvFloats.buffer));
  fs.writeFileSync(path.join(outDir, 'core.colliders.json'), JSON.stringify({ schemaVersion: 1, parts: colliders }, null, 2) + '\n');
  return {
    parts: manifest.length,
    atlas: { width: atlas.width, height: atlas.height, bytes: fs.statSync(path.join(outDir, 'core.atlas.png')).size },
    colliderPieces: Object.values(colliders).reduce((n, c) => n + c.pieces.length, 0),
    sanitizeReport,
  };
}

/**
 * NSTY-401/403.1: auto-discover every packs/earth/<continent>[/<iso2>] folder, compile a lazy
 * per-pack atlas + bundle under dist/packs/earth/, and emit earth-registry.json + situations.json.
 */
export function compileEarthPacks({ root = '.', outDir = 'dist/packs' } = {}) {
  const packs = discoverEarthPacks(root);
  const coreManifest = JSON.parse(fs.readFileSync(path.join(root, 'parts/manifest.json'), 'utf8')).parts;
  const partById = new Map(coreManifest.map((p) => [p.id, p]));
  const results = [];
  for (const pack of packs) {
    const base = pack.kind === 'country'
      ? path.join(outDir, 'earth', pack.continent, pack.iso2)
      : path.join(outDir, 'earth', pack.continent);
    fs.mkdirSync(base, { recursive: true });
    // Pack atlas: only the kit parts this pack uses, packed lazily (never in the boot budget).
    const usedIds = [];
    for (const obj of pack.objects) {
      for (const p of obj.parts ?? []) {
        if (p && typeof p.part === 'string' && !usedIds.includes(p.part)) usedIds.push(p.part);
      }
    }
    const usedManifest = usedIds.map((id) => partById.get(id)).filter(Boolean);
    let atlasBytes = 0;
    let atlasW = 0;
    let atlasH = 0;
    if (usedManifest.length > 0) {
      const atlas = packAtlas(usedManifest, root);
      const png = encodePng(atlas.width, atlas.height, atlas.rgba);
      fs.writeFileSync(path.join(base, 'atlas.png'), png);
      const atlasDoc = {
        schemaVersion: 1,
        packId: pack.packId,
        image: 'atlas.png',
        width: atlas.width,
        height: atlas.height,
        tile: PADDED,
        content: TILE,
        gutter: GUTTER,
        parts: atlas.entries,
        order: atlas.order,
      };
      fs.writeFileSync(path.join(base, 'atlas.json'), JSON.stringify(atlasDoc) + '\n');
      atlasBytes = png.length;
      atlasW = atlas.width;
      atlasH = atlas.height;
    } else {
      const atlasDoc = { schemaVersion: 1, packId: pack.packId, image: 'atlas.png', width: 0, height: 0, tile: PADDED, content: TILE, gutter: GUTTER, parts: {}, order: [] };
      fs.writeFileSync(path.join(base, 'atlas.json'), JSON.stringify(atlasDoc) + '\n');
    }
    const { entries, aliases } = packEntries(pack);
    const bundle = {
      schemaVersion: 1,
      packId: pack.packId,
      kind: pack.kind,
      continent: pack.continent,
      iso2: pack.iso2,
      manifest: pack.manifest,
      worldConfig: pack.manifest?.worldConfig ?? {},
      entries,
      aliases,
      objects: pack.objects,
      situations: pack.situations,
    };
    fs.writeFileSync(path.join(base, 'pack.json'), JSON.stringify(bundle) + '\n');
    results.push({
      packId: pack.packId,
      kind: pack.kind,
      continent: pack.continent,
      iso2: pack.iso2,
      objects: pack.objects.length,
      parts: usedManifest.length,
      atlas: `${atlasW}x${atlasH} (${atlasBytes} bytes)`,
    });
  }
  const atlasSrc = path.join(root, 'assets/earth/earth-atlas.json');
  if (fs.existsSync(atlasSrc)) {
    fs.copyFileSync(atlasSrc, path.join(outDir, 'earth-atlas.json'));
  }
  const registry = buildEarthRegistry(root, packs);
  fs.writeFileSync(path.join(outDir, 'earth-registry.json'), JSON.stringify(registry, null, 2) + '\n');
  // NSTY-504: build-time Earth Coverage board + contributor attribution (no runtime GitHub API).
  const coverage = buildEarthCoverage(root, packs);
  fs.writeFileSync(path.join(outDir, 'earth-coverage.json'), JSON.stringify(coverage, null, 2) + '\n');
  const situations = collectSituations(packs);
  fs.writeFileSync(path.join(outDir, 'situations.json'), JSON.stringify({ schemaVersion: 1, situations }) + '\n');
  return { packs: results, registry, coverage, situations: situations.length };
}

/**
 * NSTY-601: discover every packs/planets/<planet> folder, compile a lazy per-planet atlas +
 * bundle under dist/packs/planets/, and emit planets-registry.json. Never part of initial boot.
 */
export function compilePlanetPacks({ root = '.', outDir = 'dist/packs' } = {}) {
  const packs = discoverPlanetPacks(root);
  const coreManifest = JSON.parse(fs.readFileSync(path.join(root, 'parts/manifest.json'), 'utf8')).parts;
  const partById = new Map(coreManifest.map((p) => [p.id, p]));
  const results = [];
  const registryPlanets = {};
  for (const pack of packs) {
    const base = path.join(outDir, 'planets', pack.planet);
    fs.mkdirSync(base, { recursive: true });
    const usedIds = [];
    for (const obj of pack.objects) {
      for (const p of obj.parts ?? []) {
        if (p && typeof p.part === 'string' && !usedIds.includes(p.part)) usedIds.push(p.part);
      }
    }
    const usedManifest = usedIds.map((id) => partById.get(id)).filter(Boolean);
    let atlasBytes = 0;
    let atlasW = 0;
    let atlasH = 0;
    if (usedManifest.length > 0) {
      const atlas = packAtlas(usedManifest, root);
      const png = encodePng(atlas.width, atlas.height, atlas.rgba);
      fs.writeFileSync(path.join(base, 'atlas.png'), png);
      const atlasDoc = {
        schemaVersion: 1, packId: pack.packId, image: 'atlas.png', width: atlas.width, height: atlas.height,
        tile: PADDED, content: TILE, gutter: GUTTER, parts: atlas.entries, order: atlas.order,
      };
      fs.writeFileSync(path.join(base, 'atlas.json'), JSON.stringify(atlasDoc) + '\n');
      atlasBytes = png.length;
      atlasW = atlas.width;
      atlasH = atlas.height;
    } else {
      const atlasDoc = { schemaVersion: 1, packId: pack.packId, image: 'atlas.png', width: 0, height: 0, tile: PADDED, content: TILE, gutter: GUTTER, parts: {}, order: [] };
      fs.writeFileSync(path.join(base, 'atlas.json'), JSON.stringify(atlasDoc) + '\n');
    }
    const { entries, aliases } = packEntries(pack);
    const bundle = {
      schemaVersion: 1,
      packId: pack.packId,
      kind: 'planet',
      planet: pack.planet,
      manifest: pack.manifest,
      worldConfig: pack.manifest?.worldConfig ?? {},
      entries,
      aliases,
      objects: pack.objects,
      situations: pack.situations,
    };
    fs.writeFileSync(path.join(base, 'pack.json'), JSON.stringify(bundle) + '\n');
    const baseRel = `planets/${pack.planet}`;
    registryPlanets[pack.planet] = {
      planet: pack.planet,
      name: pack.manifest?.name ?? PLANET_NAMES[pack.planet] ?? pack.planet,
      packId: pack.packId,
      objects: pack.objects.length,
      bundle: `${baseRel}/pack.json`,
      atlas: `${baseRel}/atlas.json`,
      atlasImage: `${baseRel}/atlas.png`,
      worldConfig: pack.manifest?.worldConfig ?? {},
      contributors: pack.manifest?.contributors ?? [],
      license: pack.manifest?.license ?? 'CC0-1.0',
      languages: pack.manifest?.languages ?? ['en'],
      situations: pack.situations.map((s) => s.id),
    };
    results.push({ packId: pack.packId, planet: pack.planet, objects: pack.objects.length, parts: usedManifest.length, atlas: `${atlasW}x${atlasH} (${atlasBytes} bytes)` });
  }
  const registry = {
    schemaVersion: 1,
    generatedBy: 'tools/pack-compiler.mjs',
    planetsTotal: packs.length,
    totalObjects: packs.reduce((n, p) => n + p.objects.length, 0),
    planets: registryPlanets,
  };
  fs.writeFileSync(path.join(outDir, 'planets-registry.json'), JSON.stringify(registry, null, 2) + '\n');
  // Append planet situations to dist/packs/situations.json (kept lazy: only loaded on demand).
  const sitPath = path.join(outDir, 'situations.json');
  let existing = [];
  try {
    const doc = JSON.parse(fs.readFileSync(sitPath, 'utf8'));
    existing = Array.isArray(doc.situations) ? doc.situations.filter((s) => s.packKind !== 'planet') : [];
  } catch { existing = []; }
  const situations = existing.concat(collectPlanetSituations(packs));
  fs.writeFileSync(sitPath, JSON.stringify({ schemaVersion: 1, situations }) + '\n');
  return { packs: results, registry, situations: collectPlanetSituations(packs).length };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const outIdx = process.argv.indexOf('--out');
  const outDir = outIdx >= 0 ? process.argv[outIdx + 1] : 'dist/packs';
  const r = compilePack({ outDir });
  console.log(`build:packs ok: ${r.parts} parts, ${r.colliderPieces} convex pieces, atlas ${r.atlas.width}x${r.atlas.height} (${r.atlas.bytes} bytes)`);
  const e = compileEarthPacks({ outDir });
  const reg = e.registry;
  console.log(
    `earth packs ok: ${e.packs.length} pack(s), ${reg.totalObjects} objects, Country Packs: ${reg.countriesMapped}/${reg.countriesTotal} + ${reg.continentSeeded} continent-seeded, ${e.situations} situation(s)`,
  );
  for (const p of e.packs) console.log(`  ${p.packId}: ${p.objects} objects, atlas ${p.atlas} -> dist/packs/earth/${p.continent}/${p.iso2 ?? ''}`);
  console.log(`  earth-registry -> ${path.join(outDir, 'earth-registry.json')}`);
  console.log(`  earth-coverage -> ${path.join(outDir, 'earth-coverage.json')} (${e.coverage.totalObjects} objects, ${e.coverage.contributorLeaderboard.length} contributor(s))`);
  const p = compilePlanetPacks({ outDir });
  console.log(
    `planet packs ok: ${p.packs.length} pack(s), ${p.registry.totalObjects} objects, ${p.situations} planet situation(s)`,
  );
  for (const r of p.packs) console.log(`  ${r.packId}: ${r.objects} objects, atlas ${r.atlas} -> dist/packs/planets/${r.planet}`);
  console.log(`  planets-registry -> ${path.join(outDir, 'planets-registry.json')}`);
}
