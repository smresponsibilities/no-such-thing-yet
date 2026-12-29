#!/usr/bin/env node
// M3: PNG-part ingestion bridge for the lazy pilot-3d pack.
//
// Reads Blender orthographic cel renders from packs/pilot-3d/renders/
// (<slug>.png, <slug>.body.png, <slug>.<child>.png, <slug>.rig.json), decodes the
// transparent PNG sprites, computes exact convex hulls (<= 8 verts) from alpha,
// packs a lazy 2x power-of-two atlas under dist/packs/pilot-3d/, writes Schema v1
// objects.json + parts.json (with pivots/hulls) and emits artifacts/pilot-3d-report.json.
//
// Usage:
//   node tools/assets/build_pilot_pack.mjs \
//       --pack packs/pilot-3d --out dist/packs/pilot-3d --report artifacts/pilot-3d-report.json
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { encodePng, convexHull, simplifyConvexHull, isConvexCCW, hasSelfIntersection } from '../pack-compiler.mjs';
import { PALETTE } from '../generate-parts.mjs';

export const PILOT_PACK_ID = 'pilot:pilot-3d';
export const CORE50_PACK_ID = 'core:core-3d';
export const PILOT_TILE = 256; // 2x runtime preview (~96-128px) crisp source tile
export const PILOT_GUTTER = 16;
export const PILOT_PADDED = PILOT_TILE + PILOT_GUTTER * 2;
const MAX_HULL_VERTS = 8;
const PX_ALPHA_CUTOFF = 8;

// ---------------------------------------------------------------------------
// Minimal RGBA8 PNG decoder (zlib + filters 0..4, non-interlaced, colour type 2/6)
// ---------------------------------------------------------------------------
export function decodePng(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(sig)) throw new Error('not a PNG (bad signature)');
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idats = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idats.push(data);
    else if (type === 'IEND') break;
  }
  if (!width || !height) throw new Error('PNG missing IHDR');
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth} (need 8)`);
  if (colorType !== 2 && colorType !== 6) throw new Error(`unsupported PNG colour type ${colorType} (need RGB/RGBA)`);
  if (interlace !== 0) throw new Error('interlaced PNG is not supported');
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  if (raw.length < (stride + 1) * height) throw new Error('truncated PNG image data');
  const pixels = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      cur[x] = v & 0xff;
    }
    cur.copy(pixels, y * stride);
    prev = cur;
  }
  let rgba;
  if (bpp === 4) rgba = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.length);
  else {
    rgba = new Uint8Array(width * height * 4);
    for (let i = 0, j = 0; i < pixels.length; i += 3, j += 4) {
      rgba[j] = pixels[i]; rgba[j + 1] = pixels[i + 1]; rgba[j + 2] = pixels[i + 2]; rgba[j + 3] = 255;
    }
  }
  return { width, height, rgba: new Uint8Array(rgba) };
}

/** Deterministic box-filter downscale in premultiplied alpha (crisp transparent edges). */
export function resizeSprite(img, tile = PILOT_TILE) {
  const { width: w, height: h, rgba } = img;
  const out = new Uint8Array(tile * tile * 4);
  for (let ty = 0; ty < tile; ty++) {
    const y0 = Math.floor((ty * h) / tile), y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * h) / tile));
    for (let tx = 0; tx < tile; tx++) {
      const x0 = Math.floor((tx * w) / tile), x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * w) / tile));
      let sr = 0, sg = 0, sb = 0, sa = 0, n = 0;
      for (let y = y0; y < Math.min(h, y1); y++) {
        for (let x = x0; x < Math.min(w, x1); x++) {
          const i = (y * w + x) * 4;
          const a = rgba[i + 3] / 255;
          sr += rgba[i] * a; sg += rgba[i + 1] * a; sb += rgba[i + 2] * a; sa += a; n++;
        }
      }
      const di = (ty * tile + tx) * 4;
      const alpha = n ? sa / n : 0;
      if (alpha > 0) {
        const denom = sa * 255 || 1;
        out[di] = Math.round((sr / sa));
        out[di + 1] = Math.round((sg / sa));
        out[di + 2] = Math.round((sb / sa));
        out[di + 3] = Math.round(alpha * 255);
        void denom;
      }
    }
  }
  return out;
}

/** Exact convex hull of opaque pixels, mapped into the 64-unit tile space used by Schema v1 colliders. */
export function hullFromAlpha(img, maxVerts = MAX_HULL_VERTS) {
  const { width: w, height: h, rgba } = img;
  const pts = [];
  let opaque = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] > PX_ALPHA_CUTOFF) {
        opaque++;
        pts.push([((x + 0.5) / w - 0.5) * 64, ((y + 0.5) / h - 0.5) * 64]);
      }
    }
  }
  if (pts.length < 3) throw new Error('sprite has fewer than 3 opaque pixels');
  let hull = simplifyConvexHull(convexHull(pts), maxVerts);
  if (hull.length < 3 || !isConvexCCW(hull) || hasSelfIntersection(hull)) {
    hull = simplifyConvexHull(convexHull(pts), maxVerts);
  }
  if (hull.length < 3 || hull.length > maxVerts || !isConvexCCW(hull) || hasSelfIntersection(hull)) {
    throw new Error(`could not build a valid convex hull (${hull.length} verts) from sprite alpha`);
  }
  return { hull, opaque, coverage: opaque / (w * h) };
}

function nextPow2(n) { let p = 1; while (p < n) p <<= 1; return p; }

/** Pack sprite PNGs into a power-of-two RGBA atlas with extruded gutters. */
export function buildPilotAtlas(tiles, { tile = PILOT_TILE, gutter = PILOT_GUTTER } = {}) {
  const padded = tile + gutter * 2;
  const cols = Math.max(1, Math.ceil(Math.sqrt(tiles.length)));
  const rows = Math.ceil(tiles.length / cols);
  const width = nextPow2(cols * padded);
  const height = nextPow2(rows * padded);
  const rgba = new Uint8Array(width * height * 4);
  const entries = {};
  const order = [];
  tiles.forEach((t, idx) => {
    const img = decodePng(fs.readFileSync(t.file));
    const inner = resizeSprite(img, tile);
    const col = idx % cols, row = Math.floor(idx / cols);
    const x = col * padded, y = row * padded;
    const clamp = (v) => Math.max(0, Math.min(tile - 1, v));
    for (let py = 0; py < padded; py++) {
      for (let px = 0; px < padded; px++) {
        const si = (clamp(py - gutter) * tile + clamp(px - gutter)) * 4;
        const di = ((y + py) * width + (x + px)) * 4;
        rgba[di] = inner[si]; rgba[di + 1] = inner[si + 1]; rgba[di + 2] = inner[si + 2]; rgba[di + 3] = inner[si + 3];
      }
    }
    const u0 = x / width, v0 = y / height, u1 = (x + padded) / width, v1 = (y + padded) / height;
    entries[t.id] = {
      index: idx, x, y, w: padded, h: padded, u0, v0, u1, v1,
      content: { x: x + gutter, y: y + gutter, w: tile, h: tile },
      source: t.source,
    };
    order.push(t.id);
  });
  return { width, height, rgba, entries, order, tile: padded, content: tile, gutter, cols, rows };
}

function round3(n) { return Math.round(n * 1000) / 1000; }
function boundsFromHull(hull) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of hull) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  return { minX, maxX, minY, maxY };
}

export function compilePilotPack({ packDir = 'packs/pilot-3d', outDir = 'dist/packs/pilot-3d', root = '.', reportPath = 'artifacts/pilot-3d-report.json' } = {}) {
  const absPack = path.resolve(root, packDir);
  const renders = path.join(absPack, 'renders');
  const manifest = JSON.parse(fs.readFileSync(path.join(absPack, 'manifest.json'), 'utf8'));
  const packId = manifest.id || PILOT_PACK_ID;
  const baseObjects = JSON.parse(fs.readFileSync(path.join(absPack, 'objects.json'), 'utf8'));
  const basePartsDoc = fs.existsSync(path.join(absPack, 'parts.json'))
    ? JSON.parse(fs.readFileSync(path.join(absPack, 'parts.json'), 'utf8'))
    : { schemaVersion: 1, parts: [] };
  const basePartById = new Map((basePartsDoc.parts ?? []).map((p) => [p.id, p]));
  const aliasesDoc = fs.existsSync(path.join(absPack, 'aliases.json'))
    ? JSON.parse(fs.readFileSync(path.join(absPack, 'aliases.json'), 'utf8'))
    : { aliases: {} };
  const situationsDoc = fs.existsSync(path.join(absPack, 'situations.json'))
    ? JSON.parse(fs.readFileSync(path.join(absPack, 'situations.json'), 'utf8'))
    : { schemaVersion: 1, situations: [] };

  const objectList = Array.isArray(baseObjects) ? baseObjects : baseObjects.objects;
  if (!Array.isArray(objectList) || objectList.length === 0) throw new Error('packs/pilot-3d/objects.json has no objects');
  const tiles = [];
  const rigs = {};
  const objects = [];
  const parts = [];
  const reportObjects = [];

  for (const base of objectList) {
    const slug = String(base.id).split('.').slice(1).join('.');
    const fullPng = path.join(renders, `${slug}.png`);
    const rigFile = path.join(renders, `${slug}.rig.json`);
    if (!fs.existsSync(fullPng) || !fs.existsSync(rigFile)) {
      throw new Error(
        `missing Blender render for ${base.id}: expected ${path.relative(root, fullPng)} and ${path.relative(root, rigFile)} ` +
        '(run tools/assets/render_ortho_cel.py in headless Blender first; see .github/workflows/asset-factory-pilot.yml)',
      );
    }
    const rig = JSON.parse(fs.readFileSync(rigFile, 'utf8'));
    rigs[slug] = rig;
    const fullImg = decodePng(fs.readFileSync(fullPng));
    if (fullImg.width !== fullImg.height) throw new Error(`${slug}.png must be square, got ${fullImg.width}x${fullImg.height}`);
    const { hull, opaque, coverage } = hullFromAlpha(fullImg);

    // Scene v1 part: one sprite part for the full cel render + exact hull + normalized pivot.
    const partId = base.id;
    const colorToken = PALETTE[base.parts?.[0]?.color] ? base.parts[0].color : (PALETTE[rig.palette?.baseToken] ? rig.palette.baseToken : 'stone_gray');
    const b = boundsFromHull(hull);
    const basePart = basePartById.get(partId) ?? {};
    const sockets = { ...(basePart.sockets ?? { socket_base: [0, round3(b.maxY)] }) };
    const partDef = {
      id: partId,
      file: `renders/${slug}.png`,
      category: rig.category ?? basePart.category ?? 'pilot',
      license: 'CC0-1.0',
      source: rig.source ?? basePart.source,
      canvas: { width: fullImg.width, height: fullImg.height },
      bounds: { x: round3(b.minX), y: round3(b.minY), w: round3(b.maxX - b.minX), h: round3(b.maxY - b.minY) },
      sockets,
      hullVertices: hull.length,
      pivot: rig.parts?.[0]?.pivotNormalized ?? [0.5, 0.5],
    };
    parts.push(partDef);
    tiles.push({ id: partId, file: fullPng, source: `renders/${slug}.png` });

    // Zero-hole body sprite and per-child part sprites are compiled into the atlas too,
    // so future rigs can swap in wheel/limb sprites without re-rendering.
    const bodyPng = path.join(renders, `${slug}.body.png`);
    const childSprites = [];
    if (fs.existsSync(bodyPng)) {
      const bodyId = `${base.id}.body`;
      parts.push({
        id: bodyId, file: `renders/${slug}.body.png`, category: 'body', license: 'CC0-1.0', source: rig.source,
        canvas: { width: fullImg.width, height: fullImg.height }, bounds: partDef.bounds,
        sockets: { socket_base: sockets.socket_base ?? [0, round3(b.maxY)], socket_top: [0, round3(b.minY)] }, derivedFrom: partId,
      });
      tiles.push({ id: bodyId, file: bodyPng, source: `renders/${slug}.body.png` });
    }
    for (const rp of rig.parts ?? []) {
      if (!rp || rp.role === 'body' || !rp.sprite || rp.sprite === `${slug}.png` || rp.sprite === `${slug}.body.png`) continue;
      const childPng = path.join(renders, rp.sprite);
      if (!fs.existsSync(childPng)) continue;
      const cslug = rp.sprite.replace(new RegExp(`^${slug}\\.`), '').replace(/\.png$/, '');
      const childId = `${base.id}.${cslug}`;
      const hullBox = boundsFromHull(hull);
      parts.push({
        id: childId, file: `renders/${rp.sprite}`, category: rp.role ?? 'child', license: 'CC0-1.0', source: rig.source,
        canvas: { width: fullImg.width, height: fullImg.height }, bounds: partDef.bounds,
        sockets: Object.fromEntries((rp.sockets ?? []).map((s) => [s, [0, 0]])),
        pivot: rp.pivotNormalized ?? [0.5, 0.5], derivedFrom: partId,
      });
      tiles.push({ id: childId, file: childPng, source: `renders/${rp.sprite}` });
      childSprites.push({ id: childId, file: rp.sprite, role: rp.role ?? 'child', pivot: rp.pivotNormalized ?? [0.5, 0.5], sockets: rp.sockets ?? [] });
      void hullBox;
    }

    const legacyPart = base.parts?.[0] ?? {};
    objects.push({
      schemaVersion: 1,
      id: base.id,
      name: base.name,
      license: 'CC0-1.0',
      rig: base.rig ?? rig.rig ?? 'rigid',
      traits: Array.isArray(base.traits) ? base.traits : [],
      material: base.material ?? 'wood',
      provenance: base.provenance ?? rig.source,
      com: [0, 0],
      parts: [{
        part: partId,
        pos: [0, 0],
        rot: 0,
        scale: 1,
        z: 0,
        color: colorToken,
        material: null,
        joint: null,
        socket: 'socket_base',
        hull,
        pivot: rig.parts?.[0]?.pivotNormalized ?? [0.5, 0.5],
        sprite: `${slug}.png`,
        ...(legacyPart.socket && sockets[legacyPart.socket] ? { socket: legacyPart.socket } : {}),
      }],
    });

    reportObjects.push({
      id: base.id,
      slug,
      name: base.name,
      category: rig.category ?? base.category ?? 'unknown',
      license: 'CC0-1.0',
      source: rig.source ?? base.provenance ?? null,
      sprite: { file: `renders/${slug}.png`, width: fullImg.width, height: fullImg.height, opaquePixels: opaque, alphaCoverage: round3(coverage * 1000) / 10 },
      bodySprite: fs.existsSync(bodyPng) ? `renders/${slug}.body.png` : null,
      childSprites,
      hull: { vertices: hull.length, maxVertices: MAX_HULL_VERTS, points: hull },
      pivot: rig.parts?.[0]?.pivotNormalized ?? [0.5, 0.5],
      sockets: rig.sockets ?? [],
      palette: rig.palette ?? null,
      renderer: rig.render ?? null,
      renderMs: rig.renderMs ?? null,
      separationMode: rig.separationMode ?? null,
      partCount: rig.partCount ?? (rig.parts?.length ?? 1),
      pivotCount: rig.pivotCount ?? (rig.pivots?.length ?? 1),
      status: 'compiled',
    });
  }

  // Pack atlas.
  const atlas = buildPilotAtlas(tiles);
  const absOut = path.resolve(root, outDir);
  fs.mkdirSync(absOut, { recursive: true });
  const atlasPng = encodePng(atlas.width, atlas.height, atlas.rgba);
  fs.writeFileSync(path.join(absOut, 'atlas.png'), atlasPng);
  const atlasDoc = {
    schemaVersion: 1,
    packId,
    image: 'atlas.png',
    width: atlas.width,
    height: atlas.height,
    tile: PILOT_PADDED,
    content: PILOT_TILE,
    gutter: PILOT_GUTTER,
    parts: atlas.entries,
    order: atlas.order,
  };
  fs.writeFileSync(path.join(absOut, 'atlas.json'), JSON.stringify(atlasDoc) + '\n');
  fs.writeFileSync(path.join(absOut, 'atlas.bin'), Buffer.from(new Float32Array(atlas.order.flatMap((id) => {
    const e = atlas.entries[id]; return [e.u0, e.v0, e.u1, e.v1];
  })).buffer));

  // Schema v1 objects + parts metadata (used by lint:packs and QA).
  const objectsDoc = objects;
  fs.writeFileSync(path.join(absPack, 'objects.json'), JSON.stringify(objectsDoc, null, 2) + '\n');
  const partsDoc = {
    schemaVersion: 1,
    packId,
    license: 'CC0-1.0',
    canvas: { width: 512, height: 512 },
    tile: PILOT_TILE,
    gutter: PILOT_GUTTER,
    parts,
  };
  fs.writeFileSync(path.join(absPack, 'parts.json'), JSON.stringify(partsDoc, null, 2) + '\n');

  // Runtime lazy bundle (loaded only when a pilot pack is selected).
  const bundle = {
    schemaVersion: 1,
    packId,
    kind: manifest.kind || 'pilot',
    manifest,
    worldConfig: manifest.worldConfig ?? {},
    atlas: { image: 'atlas.png', json: 'atlas.json', bin: 'atlas.bin' },
    objects: objectsDoc,
    aliases: aliasesDoc.aliases ?? {},
    situations: situationsDoc.situations ?? [],
    rigs,
    parts: partsDoc.parts,
  };
  fs.writeFileSync(path.join(absOut, 'pack.json'), JSON.stringify(bundle) + '\n');

  const report = {
    schemaVersion: 1,
    generatedBy: 'tools/assets/build_pilot_pack.mjs',
    packId,
    licensePolicy: 'CC0-1.0 only (validated before render)',
    pipeline: { blender: 'CYCLES CPU 16 samples', outline: 'Freestyle ~1.5%', tile: PILOT_TILE, gutter: PILOT_GUTTER, hullMaxVerts: MAX_HULL_VERTS },
    atlas: { file: path.posix.join(outDir, 'atlas.png'), width: atlas.width, height: atlas.height, pngBytes: atlasPng.length, gzipBytes: zlib.gzipSync(atlasPng, { level: 9 }).length, tiles: tiles.length },
    objects: reportObjects,
    attributions: manifest.attributions ?? [],
    attributionRequired: Boolean(manifest.attributionRequired),
    totals: {
      objects: reportObjects.length,
      tiles: tiles.length,
      allHullsAtMost8: reportObjects.every((o) => o.hull.vertices >= 3 && o.hull.vertices <= MAX_HULL_VERTS),
      byCategory: reportObjects.reduce((acc, o) => { acc[o.category] = (acc[o.category] ?? 0) + 1; return acc; }, {}),
      bySeparationMode: reportObjects.reduce((acc, o) => { const k = o.separationMode ?? 'unknown'; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {}),
      articulatedObjects: reportObjects.filter((o) => (o.partCount ?? 1) >= 2).length,
    },
    montage: reportObjects.length ? 'artifacts/pilot-3d-montage.png' : null,
  };
  if (reportPath) {
    const absReport = path.resolve(root, reportPath);
    fs.mkdirSync(path.dirname(absReport), { recursive: true });
    fs.writeFileSync(absReport, JSON.stringify(report, null, 2) + '\n');
  }
  return { report, atlasDoc, bundle };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
  };
  try {
    const r = compilePilotPack({
      packDir: arg('--pack', 'packs/pilot-3d'),
      outDir: arg('--out', 'dist/packs/pilot-3d'),
      reportPath: arg('--report', 'artifacts/pilot-3d-report.json'),
    });
    const rep = r.report;
    console.log(
      `build_pilot_pack ok: ${rep.totals.objects} objects, ${rep.totals.tiles} atlas tiles, ` +
      `atlas ${rep.atlas.width}x${rep.atlas.height} (${rep.atlas.pngBytes} bytes, ${rep.atlas.gzipBytes} gz), ` +
      `hulls <= ${MAX_HULL_VERTS} verts: ${rep.totals.allHullsAtMost8}`,
    );
  } catch (e) {
    console.error(`build_pilot_pack FAILED: ${e.message}`);
    process.exit(1);
  }
}
