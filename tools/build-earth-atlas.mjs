#!/usr/bin/env node
// NSTY-401: build the compact vector Earth Atlas asset (< 40 KB gzipped).
// Source data (public domain / ODbL, fetched once, not shipped):
//   - https://raw.githubusercontent.com/johan/world.geo.json/master/countries.geo.json (Natural Earth derived)
//   - https://unpkg.com/world-countries@5.1.0/countries.json (ISO-2 / ISO-3 / continent metadata)
// Usage: node tools/build-earth-atlas.mjs --source DIR [--out assets/earth] [--tol 0.9]
// The generated assets/earth/*.json files are committed so build:packs and CI never need the network.
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
};
const SOURCE = path.resolve(arg('source', '/tmp/geo'));
const OUT = path.resolve(arg('out', 'assets/earth'));
const TOL = Number(arg('tol', '0.9'));

const CONTINENT_BY_REGION = { Africa: 'africa', Asia: 'asia', Europe: 'europe', Oceania: 'oceania', Antarctic: 'antarctica' };
function continentOf(c) {
  if (c.region === 'Americas') {
    return c.subregion === 'South America' ? 'south_america' : 'north_america';
  }
  return CONTINENT_BY_REGION[c.region] ?? 'antarctica';
}

const world = JSON.parse(fs.readFileSync(path.join(SOURCE, 'world-countries.json'), 'utf8'));
const geo = JSON.parse(fs.readFileSync(path.join(SOURCE, 'countries.geo.json'), 'utf8'));

// 195 ISO-2 countries: UN members (193) + Vatican + Palestine (world-countries flags VA as unMember, PS not).
const countries = world
  .filter((c) => c.unMember || c.cca2 === 'PS')
  .map((c) => ({ iso2: c.cca2.toLowerCase(), iso3: c.cca3, name: c.name.common, continent: continentOf(c), latlng: c.latlng }))
  .sort((a, b) => a.iso2.localeCompare(b.iso2));
if (countries.length !== 195) throw new Error(`expected 195 ISO-2 countries, got ${countries.length}`);

const geoByIso3 = new Map(geo.features.map((f) => [f.id, f]));

// Douglas-Peucker on a closed ring (split at farthest pair, simplify both halves).
function dpOpen(pts, eps) {
  if (pts.length <= 2) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1e-9;
  let maxD = -1, idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((pts[i][0] - a[0]) * dy - (pts[i][1] - a[1]) * dx) / len;
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    const l = dpOpen(pts.slice(0, idx + 1), eps);
    const r = dpOpen(pts.slice(idx), eps);
    return l.slice(0, -1).concat(r);
  }
  return [a, b];
}
function simplifyRing(ring, eps) {
  let pts = ring.slice();
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
  if (pts.length <= 4) return pts;
  let far = 1, farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > farD) { farD = d; far = i; }
  }
  const half1 = dpOpen(pts.slice(0, far + 1), eps);
  const half2 = dpOpen(pts.slice(far).concat([pts[0]]), eps);
  const out = half1.slice(0, -1).concat(half2.slice(0, -1));
  return out.length >= 3 ? out : pts;
}
function ringArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a / 2);
}
// Quantize lon/lat to 0.1 degrees in a 3600 x 1800 equirectangular box.
const Q = 10;
const quantize = (ring) => {
  const out = [];
  for (const [lon, lat] of ring) {
    const x = Math.round((Math.max(-180, Math.min(180, lon)) + 180) * Q);
    const y = Math.round((90 - Math.max(-90, Math.min(90, lat))) * Q);
    if (out.length >= 2 && out[out.length - 2] === x && out[out.length - 1] === y) continue;
    out.push(x, y);
  }
  if (out.length >= 4 && out[0] === out[out.length - 2] && out[1] === out[out.length - 1]) out.length -= 2;
  return out;
};
function hexAround(lat, lon, r = 0.35) {
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    pts.push([lon + Math.cos(a) * r, lat + Math.sin(a) * r]);
  }
  return pts;
}

const atlasCountries = [];
for (const c of countries) {
  const f = geoByIso3.get(c.iso3);
  let polygons = [];
  if (f) {
    const geom = f.geometry;
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
    for (const poly of polys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      const simp = simplifyRing(outer, TOL);
      if (simp.length < 3) continue;
      const q = quantize(simp);
      if (q.length >= 6) polygons.push({ ring: q, area: ringArea(simp) });
    }
    polygons.sort((a, b) => b.area - a.area);
    polygons = polygons.slice(0, 3); // main landmass + two largest islands
  }
  if (!polygons.length) {
    const [lat, lon] = c.latlng;
    polygons = [{ ring: quantize(hexAround(lat, lon)), area: 0.1 }];
  }
  atlasCountries.push([c.iso2, c.continent, polygons.map((p) => p.ring)]);
}

// Antarctica continent polygon (kept out of the 195 country count).
const ata = geoByIso3.get('ATA');
const antarcticaRings = [];
if (ata) {
  const polys = ata.geometry.type === 'Polygon' ? [ata.geometry.coordinates] : ata.geometry.coordinates;
  for (const poly of polys.slice(0, 2)) {
    const simp = simplifyRing(poly[0], TOL * 1.5);
    const q = quantize(simp);
    if (q.length >= 6) antarcticaRings.push(q);
  }
}

const atlas = {
  v: 1,
  projection: 'equirectangular',
  quantization: Q,
  width: 180 * Q * 2,
  height: 90 * Q * 2,
  countries: atlasCountries,
  continents: { antarctica: antarcticaRings },
};
const isoDoc = {
  schemaVersion: 1,
  source: 'Natural Earth derived (johan/world.geo.json) + world-countries@5.1.0 (ISO-2/ISO-3/continent)',
  license: 'CC0-1.0 / ODbL metadata',
  count: countries.length,
  countries: Object.fromEntries(countries.map((c) => [c.iso2, { iso2: c.iso2, iso3: c.iso3, name: c.name, continent: c.continent }])),
};

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'earth-atlas.json'), JSON.stringify(atlas) + '\n');
fs.writeFileSync(path.join(OUT, 'iso2-continents.json'), JSON.stringify(isoDoc, null, 2) + '\n');
const gz = (await import('node:zlib')).gzipSync(Buffer.from(JSON.stringify(atlas) + '\n'), { level: 9 }).length;
console.log(
  `earth-atlas ok: ${atlasCountries.length} country polygons + Antarctica, raw ${JSON.stringify(atlas).length} bytes, gzipped ${gz} bytes, iso2 ${isoDoc.count}`,
);
