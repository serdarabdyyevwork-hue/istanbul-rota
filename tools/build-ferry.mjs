// Builds data/ferry.json (ferry piers and lines: Şehir Hatları, İDO, Turyol) from İBB open data,
// "Public Transport GTFS Data" (data.ibb.gov.tr, İBB Open Data Licence 1.0, attribution required).
//
//   node tools/build-ferry.mjs <folder with routes.csv, trips.csv, stops.csv, stop_times.csv>
//
// Kept: ferry routes (route_type 4) except sightseeing tours and festival boats. For each route and direction the
// most common stop order is kept, with the minutes from the first pier and the departures a day (first, last, count).
// Output: { updated, source, piers: [[name, lng, lat]], lines: [[operator, name, [pier...], [minute...], first, last, count]] }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/build-ferry.mjs <folder>'); process.exit(1); }
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const AREA = { w: 28.5, e: 29.45, s: 40.8, n: 41.3 };
const OPS = { 6: 'Şehir Hatları', 20: 'İDO', 48: 'Turyol' };

// İBB files come in Windows Turkish (cp1254) or UTF-8: whichever reads without broken Turkish letters.
function read(name) {
  const b = fs.readFileSync(path.join(dir, name)), u = b.toString('utf8');
  const text = /�|Ä°|Ã‡|Åž/.test(u) ? new TextDecoder('windows-1254').decode(b) : u;
  return text.replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
}
// Plain CSV with quotes (names may hold commas).
function cells(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out;
}
function table(name) {
  const lines = read(name), head = cells(lines[0]);
  return lines.slice(1).map((l) => { const x = cells(l), o = {}; head.forEach((h, i) => { o[h] = x[i]; }); return o; });
}
const mins = (t) => { const [h, m, s] = String(t).split(':').map(Number); return h * 60 + m + (s || 0) / 60; };
const titleCase = (s) => s.toLocaleLowerCase('tr').replace(/(^|[\s\-(/])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('tr'));

const routes = table('routes.csv').filter((r) => r.route_type === '4' && OPS[r.agency_id] && !/TUR|FEST/i.test(r.route_long_name));
const routeOf = new Map(routes.map((r) => [r.route_id, r]));
const trips = table('trips.csv').filter((t) => routeOf.has(t.route_id));
const tripRoute = new Map(trips.map((t) => [t.trip_id, t.route_id]));
const stops = new Map(table('stops.csv').map((s) => [s.stop_id, s]));

const seq = new Map();   // trip -> [[order, stop, arrival, departure]]
for (const l of read('stop_times.csv').slice(1)) {
  const x = cells(l);   // trip_id, arrival_time, departure_time, stop_id, stop_sequence
  if (!tripRoute.has(x[0])) continue;
  (seq.get(x[0]) || seq.set(x[0], []).get(x[0])).push([+x[4], x[3], mins(x[1]), mins(x[2])]);
}

const piers = [], pierIdx = new Map();
function pier(id) {
  if (pierIdx.has(id)) return pierIdx.get(id);
  const s = stops.get(id);
  if (!s) return -1;
  const lat = +s.stop_lat, lng = +s.stop_lon;
  if (!(lng > AREA.w && lng < AREA.e && lat > AREA.s && lat < AREA.n)) return -1;
  const name = s.stop_name.replace(/\s*(ŞH\.?|İDO|IDO|\(?Turyol\)?|İskelesi)\s*$/i, '').trim();
  pierIdx.set(id, piers.length); piers.push([name, +lng.toFixed(5), +lat.toFixed(5)]);
  return piers.length - 1;
}

const lines = [];
for (const r of routes) {
  const pats = new Map();   // stop order -> { s: stop times of one trip, starts: departure minutes }
  for (const t of trips.filter((t) => t.route_id === r.route_id)) {
    const s = (seq.get(t.trip_id) || []).sort((a, b) => a[0] - b[0]);
    if (s.length < 2) continue;
    const key = s.map((x) => x[1]).join('>');
    const p = pats.get(key) || pats.set(key, { s, starts: new Set() }).get(key);
    p.starts.add(Math.round(s[0][3]));
  }
  // The most used stop order in each direction (the first and last pier tell the direction).
  const best = new Map();
  for (const p of pats.values()) {
    const dirKey = p.s[0][1] + '>' + p.s[p.s.length - 1][1];
    if (!best.has(dirKey) || p.starts.size > best.get(dirKey).starts.size) best.set(dirKey, p);
  }
  for (const p of best.values()) {
    const ids = p.s.map((x) => pier(x[1]));
    if (ids.some((i) => i < 0)) continue;
    const t0 = p.s[0][3], at = p.s.map((x, i) => Math.max(0, Math.round((i ? x[2] : x[3]) - t0)));
    const starts = [...p.starts].sort((a, b) => a - b);
    lines.push([OPS[r.agency_id], titleCase(r.route_long_name), ids, at, starts[0], starts[starts.length - 1], starts.length]);
  }
}
const out = { updated: new Date().toISOString().slice(0, 10), source: 'İBB Açık Veri, Public Transport GTFS Data (İBB Açık Veri Lisansı)', piers, lines };
fs.writeFileSync(path.join(root, 'data', 'ferry.json'), JSON.stringify(out));
console.log(piers.length + ' piers, ' + lines.length + ' line directions, ' + (JSON.stringify(out).length / 1024).toFixed(0) + ' KB');
for (const l of lines) console.log(l[0].padEnd(13), l[1].slice(0, 45).padEnd(45), l[2].map((i) => piers[i][0]).join(' > ').slice(0, 110), '|', l[3].join(','), '|', l[6] + '/day');
