// Names the guide cat understands besides the app's own places: data/names.json, read from our map file (OpenStreetMap, ODbL).
//   node tools/build-names.mjs
// {n: [[name, kind, lng * 1e4, lat * 1e4, other spellings?]]}; kind: 1 quarter, 2 public place (hospital, university, mall,
// museum, station, park ...), 3 mosque or hotel, 4 restaurant or cafe.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fd = fs.openSync(path.join(root, 'maps/istanbul.pmtiles'), 'r'), rd = (o, n) => { const b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, o); return b; };
const head = rd(0, 127), u = (o) => Number(head.readBigUInt64LE(o)), leaf = u(40), data = u(56);
const vi = (b, p) => { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c & 128); return [r, p]; };
function dir(b) {
  b = zlib.gunzipSync(b); let p = 0, n, v, id = 0; [n, p] = vi(b, p); const e = [];
  for (let i = 0; i < n; i++) { [v, p] = vi(b, p); id += v; e.push({ id }); }
  for (const k of ['run', 'len']) for (let i = 0; i < n; i++) [e[i][k], p] = vi(b, p);
  for (let i = 0; i < n; i++) { [v, p] = vi(b, p); e[i].off = v === 0 ? e[i - 1].off + e[i - 1].len : v - 1; }
  return e;
}
const tiles = []; (function walk(o, l) { for (const e of dir(rd(o, l))) if (e.run === 0) walk(leaf + e.off, e.len); else tiles.push(e); })(u(8), u(16));
let Z15 = 0; for (let k = 0; k < 15; k++) Z15 += 4 ** k;
function xy(id) {                                   // Hilbert curve position -> tile
  let t = id - Z15, x = 0, y = 0;
  for (let s = 1; s < 32768; s *= 2) {
    const rx = 1 & Math.floor(t / 2), ry = 1 & (t ^ rx);
    if (ry === 0) { if (rx === 1) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; }
    x += s * rx; y += s * ry; t = Math.floor(t / 4);
  }
  return [x, y];
}
const td = new TextDecoder();
function fields(b, s, e, fn) { let p = s, k, v; while (p < e) { [k, p] = vi(b, p); const f = Math.floor(k / 8), w = k & 7; if (w === 0) { [v, p] = vi(b, p); fn(f, v, 0); } else if (w === 2) { [v, p] = vi(b, p); fn(f, p, v); p += v; } else p += w === 5 ? 4 : 8; } }
const list = (b, s, n) => { const o = []; let p = s, v; while (p < s + n) { [v, p] = vi(b, p); o.push(v); } return o; };
const KIND = { hospital: 2, university: 2, college: 2, mall: 2, museum: 2, attraction: 2, stadium: 2, castle: 2, monument: 2, memorial: 2, ferry_terminal: 2, station: 2, bus_station: 2, aerodrome: 2, airport: 2, marina: 2, theatre: 2, arts_centre: 2, zoo: 2, aquarium: 2, theme_park: 2, beach: 2, park: 2, library: 2, viewpoint: 2, artwork: 0, tower: 2, lighthouse: 2, marketplace: 2, place_of_worship: 3, hotel: 3, hostel: 3, restaurant: 4, cafe: 4 };
const SPELL = ['name:en', 'name:ru', 'name:ar', 'name:de', 'name:fr', 'name:es'], seen = new Map();
for (const e of tiles) {
  if (e.id < Z15) continue;
  const b = zlib.gunzipSync(rd(data + e.off, e.len)), [tx, ty] = xy(e.id);
  fields(b, 0, b.length, (f, s, n) => {
    if (f !== 3) return;
    let layer = '', ext = 4096; const keys = [], vals = [], fe = [];
    fields(b, s, s + n, (f2, s2, n2) => { if (f2 === 1) layer = td.decode(b.subarray(s2, s2 + n2)); else if (f2 === 2) fe.push([s2, n2]); else if (f2 === 3) keys.push(td.decode(b.subarray(s2, s2 + n2))); else if (f2 === 4) { let v = null; fields(b, s2, s2 + n2, (f3, s3, n3) => { v = f3 === 1 ? td.decode(b.subarray(s3, s3 + n3)) : s3; }); vals.push(v); } else if (f2 === 5) ext = s2; });
    if (layer !== 'places' && layer !== 'pois') return;
    for (const [x, l] of fe) {
      let tags = [], geo = [], type = 0; fields(b, x, x + l, (f2, s2, n2) => { if (f2 === 2) tags = list(b, s2, n2); else if (f2 === 3) type = s2; else if (f2 === 4) geo = list(b, s2, n2); });
      const o = {}; for (let i = 0; i < tags.length; i += 2) o[keys[tags[i]]] = vals[tags[i + 1]];
      const k = layer === 'places' ? (/^(country|region)$/.test(o.kind) ? 0 : 1) : KIND[o.kind] || 0;
      if (!k || type !== 1 || !o.name || geo.length < 3 || String(o.name).length < 3) continue;
      const z = (v) => (v >>> 1) ^ -(v & 1), gx = (tx + z(geo[1]) / ext) / 32768, gy = (ty + z(geo[2]) / ext) / 32768;
      const lng = gx * 360 - 180, lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * gy))) * 180 / Math.PI;
      if (lng < 28.5 || lng > 29.4 || lat < 40.8 || lat > 41.3) continue;
      const name = String(o.name).replace(/\s+/g, ' ').trim(), id = name.toLocaleLowerCase('tr'), near = (seen.get(id) || []).find((q) => q[1] === k && Math.hypot((q[2] / 1e4 - lng) * 84, (q[3] / 1e4 - lat) * 111) < (k === 1 ? 1.2 : 0.4));
      if (near) continue;
      const alt = [...new Set(SPELL.map((a) => o[a]).filter((a) => a && a !== name))];
      const row = [name, k, Math.round(lng * 1e4), Math.round(lat * 1e4)]; if (alt.length) row.push(alt);
      if (!seen.has(id)) seen.set(id, []); seen.get(id).push(row);
    }
  });
}
// Branches of chains are no goal of their own: a cafe or restaurant name that occurs more than three times is left out.
const rows = [...seen.values()].flatMap((r) => (r[0][1] === 4 && r.length > 3 ? [] : r)).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0], 'tr'));
fs.writeFileSync(path.join(root, 'data/names.json'), JSON.stringify({ n: rows }));
const c = {}; rows.forEach((r) => { c[r[1]] = (c[r[1]] || 0) + 1; });
console.log(rows.length, JSON.stringify(c), (fs.statSync(path.join(root, 'data/names.json')).size / 1e3).toFixed(0) + ' KB');
