// Builds data/transit.json (bus, minibus and shared-taxi lines with their stops) and data/transit-geo.json (their
// paths) from İBB open data (data.ibb.gov.tr, İBB Open Data Licence 1.0, attribution required).
//
//   node tools/build-transit.mjs <folder with the downloaded files>
//
// Files (see README): routes.csv, trips.csv, stops.csv, stop_times.txt (from stop_times.zip), iett_lines.geojson,
// minibus_lines.geojson, minibus_stops.geojson, dolmus_lines.geojson, dolmus_stops.geojson.
// Kept: lines that pass within 900 m of at least one place of the app, cut to the map area.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src) { console.log('usage: node tools/build-transit.mjs <folder>'); process.exit(1); }
const S = (f) => path.join(src, f);
const places = JSON.parse(fs.readFileSync(path.join(root, 'data/istanbul.json'), 'utf8')).places;
const BOX = { w: 28.55, e: 29.35, s: 40.85, n: 41.25 };
const NEAR_M = 900, MIN_PLACES = 1, MIN_TRIPS = 8, BUS_DATE = process.env.BUS_DATE || '2026-03-17', MINI_DATE = process.env.MINI_DATE || '2026-11-04';

const KX = 111320 * Math.cos(41.03 * Math.PI / 180), KY = 110574;
const dist = (a, b) => Math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY);
const inBox = (c) => c[0] >= BOX.w && c[0] <= BOX.e && c[1] >= BOX.s && c[1] <= BOX.n;
const lines = (f) => readline.createInterface({ input: fs.createReadStream(f, 'utf8'), crlfDelay: Infinity });
const csv = (f) => fs.readFileSync(f, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean).slice(1).map((l) => l.split(';'));

// ---------- geometry helpers ----------
function simplify(pts, tol) {                       // Douglas–Peucker, metres
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop(); let bd = tol, bi = -1;
    for (let k = i + 1; k < j; k++) { const d = segDist(pts[k], pts[i], pts[j]).d; if (d > bd) { bd = d; bi = k; } }
    if (bi > 0) { keep[bi] = 1; stack.push([i, bi], [bi, j]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function segDist(p, a, b) {
  const ax = a[0] * KX, ay = a[1] * KY, dx = b[0] * KX - ax, dy = b[1] * KY - ay, px = p[0] * KX - ax, py = p[1] * KY - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy))) : 0;
  return { d: Math.hypot(px - t * dx, py - t * dy), t };
}
function cumul(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + dist(pts[i - 1], pts[i])); return c; }
// Where a stop lies along the path (metres), looking only from `from` metres on. Paths come back on themselves, so
// the first pass within 45 m of the stop counts; only without one, the nearest point.
function along(p, pts, cum, from) {
  let best = { d: Infinity, m: from }, pass = null;
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < from - 1) continue;
    const s = segDist(p, pts[i - 1], pts[i]), m = Math.max(from, cum[i - 1] + s.t * (cum[i] - cum[i - 1]));
    if (s.d < best.d) best = { d: s.d, m };
    if (s.d <= 45) { if (!pass || s.d < pass.d) pass = { d: s.d, m }; } else if (pass && s.d > 90) return pass;
  }
  return pass || best;
}
function encode(pts) {                              // Google polyline, 5 decimals
  let out = '', px = 0, py = 0;
  const num = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [x, y] of pts) { const X = Math.round(x * 1e5), Y = Math.round(y * 1e5); out += num(Y - py) + num(X - px); px = X; py = Y; }
  return out;
}
// Capital letters in the source: "KADIKÖY - TAKSİM" -> "Kadıköy - Taksim".
const nice = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr').replace(/(^|[\s\-–./(])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase('tr'))
  .replace(/\s*\(?\s*\d+\s*Araç[^)]*\)?/gi, '').trim();

// ---------- output store ----------
const stopList = [], stopIx = new Map(), out = [], geo = [];
function stopIndex(c, name) {
  const k = c[0].toFixed(4) + ',' + c[1].toFixed(4) + '|' + name;
  if (!stopIx.has(k)) { stopIx.set(k, stopList.length); stopList.push([Math.round(c[0] * 1e5) / 1e5, Math.round(c[1] * 1e5) / 1e5, name]); }
  return stopIx.get(k);
}
function servesPlaces(stops) {
  let n = 0;
  for (const p of places) { if (stops.some((s) => dist(s.c, [p.lng, p.lat]) <= NEAR_M)) n++; if (n >= MIN_PLACES) return true; }
  return false;
}
// kind: 'b' bus, 'm' minibus, 'd' shared taxi. times: {w,s,u:[departures, first, last]} (weekday, Saturday, Sunday; minutes).
// No durations: the arrival times and SURE in the source are only distance at one constant speed for every line.
function add(kind, no, name, pts, stops, times) {
  stops = stops.filter((s) => inBox(s.c));
  if (stops.length < 2 || !servesPlaces(stops)) return false;
  const shape = simplify(pts, 12);
  // Positions are measured on the simplified path the app will draw. Some paths are stored backwards: try both ways.
  const fit = (sh) => {
    const cum = cumul(sh), q = []; let from = 0;
    for (const s of stops) {
      const a = along(s.c, sh, cum, from);
      if (a.d > 120) continue;                      // the stop is not on this path
      from = a.m; q.push([s, Math.round(a.m / 10)]);
    }
    return q;
  };
  const back = shape.slice().reverse(), q1 = fit(shape), q2 = fit(back), q = q2.length > q1.length ? q2 : q1;
  const seq = q.map((x) => [stopIndex(x[0].c, x[0].name), x[1]]), drawn = q === q2 ? back : shape;
  if (seq.length < 2) return false;
  out.push([kind, no, name, seq.map((x) => x[0]), seq.map((x, i) => i ? x[1] - seq[i - 1][1] : x[1]), times || 0]);
  geo.push(encode(drawn));
  return true;
}

// ---------- İETT buses ----------
const stopsById = new Map();
const fixCoord = (v) => { const d = v.replace(/\D/g, ''); return Number(d.slice(0, 2) + '.' + d.slice(2)); };   // "410.191.700.005.564" -> 41.0191…
csv(S('stops.csv')).forEach((r) => stopsById.set(r[0], { c: [fixCoord(r[5]), fixCoord(r[4])], name: nice(r[2]) }));
const routes = new Map(csv(S('routes.csv')).map((r) => [r[0], { id: r[0], no: r[2], code: r[6], trips: { 0: 0, 6: 0, 7: 0 }, dep: { 0: [], 6: [], 7: [] }, rep: null }]));
const tripInfo = new Map();
for await (const l of lines(S('trips.csv'))) {
  const r = l.split(';'), rt = routes.get(r[1]);
  if (!rt || !(r[2] in rt.trips)) continue;
  rt.trips[r[2]]++; tripInfo.set(r[0], { rt, sv: r[2] });
  if (!rt.rep) rt.rep = r[0];
}
const withPath = new Set();
for await (const l of lines(S('iett_lines.geojson'))) { const m = /"GUZERGAH_KODU": "([^"]*)"/.exec(l); if (m) withPath.add(m[1]); }
// The same line and direction has many variants: keep the one or two that run most on weekdays.
const groups = new Map();
for (const rt of routes.values()) {
  if (rt.trips[0] + rt.trips[6] + rt.trips[7] === 0 || !withPath.has(rt.code)) continue;
  const m = /^(.*)_([DG])_/.exec(rt.code), key = rt.no + '|' + (m ? m[2] : '?');
  const g = groups.get(key) || groups.set(key, []).get(key); g.push(rt); rt.group = g;
}
const chosen = new Set();
for (const g of groups.values()) {
  g.sort((a, b) => b.trips[0] - a.trips[0] || b.trips[7] - a.trips[7]);
  g.filter((rt, i) => i === 0 || (i === 1 && rt.trips[0] >= MIN_TRIPS && rt.trips[0] >= g[0].trips[0] * 0.3)).forEach((rt) => chosen.add(rt));
}
const reps = new Map([...chosen].map((rt) => [rt.rep, []]));
const mins = (t) => { const p = t.split(':'); return +p[0] * 60 + +p[1]; };
for await (const l of lines(S('stop_times.txt'))) {
  const r = l.split(','); if (r.length < 4) continue;
  if (r[2] === '1') { const t = tripInfo.get(r[0]); if (t && t.rt.group && r[4]) t.rt.dep[t.sv].push(mins(r[4])); }
  const rep = reps.get(r[0]); if (rep) rep.push([+r[2], r[1]]);
}
const byCode = new Map([...chosen].map((rt) => [rt.code, rt]));
const stat = { bus: 0, busNoShape: new Set(byCode.keys()) };
for await (let l of lines(S('iett_lines.geojson'))) {
  l = l.trim().replace(/,$/, ''); if (!l.startsWith('{ "type": "Feature"')) continue;
  const m = /"GUZERGAH_KODU": "([^"]*)"/.exec(l); const rt = m && byCode.get(m[1]); if (!rt) continue;
  const f = JSON.parse(l); if (!f.geometry) continue;
  const pts = f.geometry.type === 'LineString' ? f.geometry.coordinates : f.geometry.coordinates.flat();
  stat.busNoShape.delete(m[1]);
  const seq = reps.get(rt.rep).sort((a, b) => a[0] - b[0]).map((x) => stopsById.get(x[1])).filter((s) => s && Number.isFinite(s.c[0]) && s.c[0] > 27 && s.c[0] < 31);
  // Departures of every variant of the line in this direction: evening buses often run as another variant.
  const times = {};
  for (const [sv, k] of [['0', 'w'], ['6', 's'], ['7', 'u']]) { const d = [...new Set(rt.group.flatMap((x) => x.dep[sv]))].sort((a, b) => a - b); if (d.length) times[k] = [d.length, d[0], d[d.length - 1]]; }
  const name = nice(f.properties.GUZERGAH_ADI).replace(/\s+-\s+/g, ' - ') || nice(f.properties.HAT_ADI);
  if (add('b', rt.no, name, pts.map((c) => [c[0], c[1]]), seq, times)) stat.bus++;
}

// ---------- minibuses and shared taxis (no timetable in the data) ----------
const readGeo = (f) => JSON.parse(fs.readFileSync(S(f), 'utf8')).features.filter((x) => x.geometry);
function viaLines(kind, file, stopFile, noKey, snap) {
  const stops = readGeo(stopFile).map((x) => ({ c: x.geometry.coordinates.slice(0, 2), name: nice(x.properties.DURAK_ADI) })).filter((s) => inBox(s.c));
  let n = 0;
  for (const f of readGeo(file)) {
    const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const part of parts) {
      const pts = part.map((c) => [c[0], c[1]]); if (pts.length < 2) continue;
      const cum = cumul(pts); if (cum[cum.length - 1] < 800) continue;
      const on = [];
      for (const s of stops) { const a = along(s.c, pts, cum, 0); if (a.d <= snap) on.push({ ...s, m: a.m }); }
      // These run without fixed stops on most roads: where the list has a gap, add "along the road" points.
      if (kind === 'd' || on.length < 2) for (let m = 0; m <= cum[cum.length - 1]; m += 400) {
        if (on.some((s) => Math.abs(s.m - m) < 250)) continue;
        let i = 1; while (i < cum.length - 1 && cum[i] < m) i++;
        const t = (m - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
        on.push({ c: [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])], name: '', m });
      }
      on.sort((a, b) => a.m - b.m);
      if (add(kind, String(f.properties[noKey] || '').trim(), nice(f.properties.HAT_ADI), pts, on, 0)) n++;
    }
  }
  return n;
}
stat.mini = viaLines('m', 'minibus_lines.geojson', 'minibus_stops.geojson', 'HATNO', 30);
stat.dolmus = viaLines('d', 'dolmus_lines.geojson', 'dolmus_stops.geojson', 'HAT_NO', 60);

const j1 = JSON.stringify({ busDate: BUS_DATE, miniDate: MINI_DATE, stops: stopList, lines: out });
const j2 = JSON.stringify(geo);
fs.writeFileSync(path.join(root, 'data/transit.json'), j1);
fs.writeFileSync(path.join(root, 'data/transit-geo.json'), j2);
console.log('bus', stat.bus, 'minibus', stat.mini, 'shared taxi', stat.dolmus, '| chosen routes', chosen.size, 'without a path', stat.busNoShape.size);
console.log('stops', stopList.length, '| lines with under 4 stops', out.filter((l) => l[3].length < 4).map((l) => l[1]).join(' '));
console.log('transit.json', Math.round(j1.length / 1024) + ' KB', 'transit-geo.json', Math.round(j2.length / 1024) + ' KB');
