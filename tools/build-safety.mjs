// Builds data/safety.json (police, gendarmerie, hospitals and pharmacies on the map) from our own offline map file
// maps/istanbul.pmtiles (OpenStreetMap, ODbL). Nothing is downloaded, no extra packages.
//
//   node tools/build-safety.mjs          -> writes data/safety.json
//   node tools/build-safety.mjs --kinds  -> only lists which point kinds the map has
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fd = fs.openSync(path.join(root, 'maps/istanbul.pmtiles'), 'r');
const read = (off, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, off); return b; };
const h = read(0, 127), u64 = (o) => Number(h.readBigUInt64LE(o));
if (h.toString('latin1', 0, 7) !== 'PMTiles' || h[7] !== 3) throw new Error('not a PMTiles v3 file');
const H = { rootOff: u64(8), rootLen: u64(16), leafOff: u64(40), dataOff: u64(56), ic: h[97], tc: h[98], maxZoom: h[101] };
const unzip = (b, c) => c === 2 ? zlib.gunzipSync(b) : b;
function reader(b) {
  let p = 0;
  return { get p() { return p; }, set p(v) { p = v; }, get end() { return p >= b.length; }, b,
    v() { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c & 128); return r; } };
}
function dir(b) {
  const r = reader(unzip(b, H.ic)), n = r.v(), e = []; let id = 0;
  for (let i = 0; i < n; i++) { id += r.v(); e.push({ id }); }
  for (let i = 0; i < n; i++) e[i].run = r.v();
  for (let i = 0; i < n; i++) e[i].len = r.v();
  for (let i = 0; i < n; i++) { const o = r.v(); e[i].off = o === 0 && i > 0 ? e[i - 1].off + e[i - 1].len : o - 1; }
  return e;
}
// Tile number on the Hilbert curve -> x, y at one zoom.
function xy(id, z) {
  let base = 0; for (let i = 0; i < z; i++) base += 4 ** i;
  let t = id - base, x = 0, y = 0;
  if (t < 0 || t >= 4 ** z) return null;
  for (let s = 1; s < 2 ** z; s *= 2) {
    const rx = 1 & Math.floor(t / 2), ry = 1 & (t ^ rx);
    if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; }
    x += s * rx; y += s * ry; t = Math.floor(t / 4);
  }
  return [x, y];
}
function* tiles(entries) {
  for (const e of entries) {
    if (e.run === 0) yield* tiles(dir(read(H.leafOff + e.off, e.len)));
    else for (let k = 0; k < e.run; k++) { const c = xy(e.id + k, H.maxZoom); if (c) yield { c, off: H.dataOff + e.off, len: e.len }; }
  }
}
const zig = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
function* points(buf) {                              // features of the "pois" layer of one vector tile
  const r = reader(buf);
  while (!r.end) {
    const t = r.v(), len = r.v(), end = r.p + len;
    if (t >> 3 === 3) {
      const l = reader(buf.subarray(r.p, end)); let name = '', extent = 4096; const keys = [], vals = [], feats = [];
      while (!l.end) {
        const k = l.v(), f = k >> 3;
        if ((k & 7) === 0) { const v = l.v(); if (f === 5) extent = v; continue; }
        if ((k & 7) !== 2) throw new Error('wire ' + k);
        const n = l.v(), sub = l.b.subarray(l.p, l.p + n); l.p += n;
        if (f === 1) name = sub.toString('utf8'); else if (f === 2) feats.push(sub); else if (f === 3) keys.push(sub.toString('utf8'));
        else if (f === 4) { const s = reader(sub), kk = s.v(); if ((kk >> 3) === 1) { const m = s.v(); vals.push(sub.subarray(s.p, s.p + m).toString('utf8')); } else if ((kk & 7) === 0) vals.push(s.v()); else vals.push(null); }
      }
      if (name === 'pois') for (const fb of feats) {
        const s = reader(fb), tags = [], geom = []; let type = 0;
        while (!s.end) { const k = s.v(); if (k >> 3 === 3) type = s.v(); else if ((k & 7) === 0) s.v(); else { const n = s.v(), e2 = s.p + n; while (s.p < e2) (k >> 3 === 2 ? tags : geom).push(s.v()); } }
        if (type !== 1 || geom.length < 3) continue;
        const props = {}; for (let i = 0; i + 1 < tags.length; i += 2) props[keys[tags[i]]] = vals[tags[i + 1]];
        yield { props, x: zig(geom[1]) / extent, y: zig(geom[2]) / extent };
      }
    }
    r.p = end;
  }
}
const all = [], kinds = {};
for (const t of tiles(dir(read(H.rootOff, H.rootLen)))) {
  for (const f of points(unzip(read(t.off, t.len), H.tc))) {
    if (f.x < 0 || f.x >= 1 || f.y < 0 || f.y >= 1) continue;          // the same point is repeated in the margin of neighbours
    kinds[f.props.kind] = (kinds[f.props.kind] || 0) + 1;
    const n = 2 ** H.maxZoom, lng = (t.c[0] + f.x) / n * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (t.c[1] + f.y) / n))) * 180 / Math.PI;
    all.push({ kind: f.props.kind, name: f.props['name:tr'] || f.props.name || '', en: f.props['name:en'] || '', lng: Math.round(lng * 1e5) / 1e5, lat: Math.round(lat * 1e5) / 1e5 });
  }
}
if (process.argv[2] === '--kinds') {
  console.log(Object.entries(kinds).sort((a, b) => b[1] - a[1]).map((x) => x.join(' ')).join(', '));
  for (const k of ['police', 'hospital', 'clinic', 'doctors', 'pharmacy', 'townhall', 'embassy', 'fire_station', 'toilets', 'military']) console.log(k, all.filter((x) => x.kind === k).length, all.filter((x) => x.kind === k).slice(0, 12).map((x) => x.name).join(' | '));
  process.exit(0);
}
// What a traveller in trouble can really use. Police guard posts at residences, family doctors, hair clinics and the
// like are left out; a point without a name is kept only for toilets.
const has = (re) => (f) => re.test(f.name) || re.test(f.en);
const NOT_POLICE = /lojman|nokta|okul|eğitim|müze|hatıra|anıt|emekli|kantin|otopark|polisevi|moral|spor|trafik|school|kıyı emniyet|milli emniyet|zabıta|polis ?evi|laborat|süslü|topkapı sarayı|cibali|çocuk|devriye|koruma|köprü|ekipler amir|güven tim/i;
const NOT_HOSPITAL = /aile sağ|sağlık ocağı|saç|diş|dental|göz|estetik|veteriner|hayvan|poli̇?kli|check|ruh sağ|ruh ve sinir|psikiyatri|meslek hast|ayak|böbrek|diyabet|eski |göğüs|kalp ve damar|onkoloji|cerrahi tıp|semt pol|güzellik|laborat|görüntü|diyaliz|psikoloj|fizik ted|clinic|klinik|otopark|hair/i;
const groups = {
  tourist: all.filter((f) => f.kind === 'police' && has(/turizm polis|tourism police|tourist police/i)(f)),
  police: all.filter((f) => f.kind === 'police' && f.name && !/turizm polis|tourism police|tourist police/i.test(f.name) && has(/polis|emniyet|karakol|police|amirliği/i)(f) && !NOT_POLICE.test(f.name) && !/jandarma/i.test(f.name)),
  gendarme: all.filter((f) => f.kind !== 'bus_stop' && has(/jandarma.*(karakol|komutanl)|gendarm/i)(f) && !/koruma|lojman|okul|eğitim|müze|durak|kışla|komando/i.test(f.name)),
  hospital: all.filter((f) => f.kind === 'hospital' && has(/hastane|hospital|tıp fakültesi|medical park|medicana|memorial|acıbadem|liv |medipol/i)(f) && !NOT_HOSPITAL.test(f.name)),
  pharmacy: all.filter((f) => f.kind === 'pharmacy' && f.name),
  toilet: all.filter((f) => f.kind === 'toilets')
};
const out = [];
for (const [g, list] of Object.entries(groups)) {
  const kept = [];
  for (const f of list) {
    // The same building is often drawn twice (point and area).
    if (kept.some((k) => Math.abs(k.lat - f.lat) < 0.0012 && Math.abs(k.lng - f.lng) < 0.0016 && (g === 'toilet' ? Math.abs(k.lat - f.lat) < 0.0002 : k.name.slice(0, 8) === f.name.slice(0, 8)))) continue;
    kept.push(f); out.push([g, f.name, f.lng, f.lat]);
  }
  console.log(g, kept.length, '|', kept.slice(0, 400).map((k) => k.name).filter((x, i) => g !== 'pharmacy' && g !== 'toilet').join('; ').slice(0, process.argv[2] === '-v' ? 9000 : 300));
}
// The map file's own date (README, "Haritayı güncellemek").
const json = JSON.stringify({ updated: '2026-11-24', source: 'OpenStreetMap (ODbL)', points: out });
fs.writeFileSync(path.join(root, 'data/safety.json'), json);
console.log('data/safety.json', Math.round(json.length / 1024) + ' KB');
