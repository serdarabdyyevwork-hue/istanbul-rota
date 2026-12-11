// Builds data/rail-exits.json: the street entrances of metro, Marmaray and other rail stations, from OpenStreetMap
// (railway=subway_entrance / train_station_entrance), kept only when within 300 m of a station in data/rail.json.
// The app starts and ends walks at the entrance nearest the other end instead of the station's centre.
// Run when the network changes: node tools/build-exits.mjs   (data © OpenStreetMap contributors, ODbL)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rail = JSON.parse(fs.readFileSync(path.join(root, 'data/rail.json'), 'utf8'));
const km = (a, b) => {
  const R = 6371, rad = Math.PI / 180, dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const q = '[out:json][timeout:120];(node["railway"~"^(subway_entrance|train_station_entrance)$"](40.75,27.95,41.6,29.95););out;';
const servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
let r;
for (const u of servers) { r = await fetch(u, { method: 'POST', body: 'data=' + encodeURIComponent(q),
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'aigato-build-exits/1.0' } }).catch(() => ({ ok: false, status: 'net' })); if (r.ok) { const t = await r.text(); try { r.json = JSON.parse(t); break; } catch { console.warn(u, t.slice(0, 200).replace(/\s+/g, ' ')); r = { ok: false, status: 'bad answer' }; continue; } } console.warn(u, r.status); }
if (!r.ok) { console.error('overpass', r.status); process.exit(1); }
const nodes = r.json.elements;
const st = rail.lines.flatMap((l) => (l.type && /Tramvay|Teleferik/.test(l.type.tr)) ? [] : l.stations.map((s) => s.c));
const r5 = (x) => Math.round(x * 1e5) / 1e5;
const seen = new Set(), out = [];
for (const n of nodes) {
  const c = [r5(n.lon), r5(n.lat)], k = c.join();
  if (seen.has(k) || !st.some((s) => km(s, c) < 0.3)) continue;
  seen.add(k); out.push(c);
}
out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
if (out.length < 100) { console.error('only', out.length, 'entrances: not written'); process.exit(1); }   // a failed or partial answer must not wipe the file
fs.writeFileSync(path.join(root, 'data/rail-exits.json'), JSON.stringify({ src: 'OpenStreetMap contributors (ODbL)', at: new Date().toISOString().slice(0, 10), e: out }) + '\n');
console.log(nodes.length, 'entrances in OSM,', out.length, 'near stations -> data/rail-exits.json');
