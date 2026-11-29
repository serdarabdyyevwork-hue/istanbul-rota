// Escalators and lifts per station (how deep a station feels, and whether it is step free): data/rail-access.json
// Source: Metro İstanbul station service in İBB's open API (api.ibb.gov.tr/MetroIstanbul .../V2/GetStations).
//   node tools/build-access.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const rail = JSON.parse(fs.readFileSync(path.join(root, 'data/rail.json'), 'utf8'));
const r = await fetch('https://api.ibb.gov.tr/MetroIstanbul/api/MetroMobile/V2/GetStations');
if (!r.ok) throw new Error('HTTP ' + r.status);
const list = (await r.json()).Data, st = {}, miss = [];
const id = (s) => String(s).toUpperCase().replace(/İ/g, 'I').trim();
for (const l of rail.lines) l.stations.forEach((s, i) => {
  let best = null, bd = 0.35;
  for (const x of list) {
    if (id(x.LineName) !== id(l.id)) continue;
    const d = x.DetailInfo || {}, la = Number(d.Latitude), lo = Number(d.Longitude), km = Math.hypot((lo - s.c[0]) * 84, (la - s.c[1]) * 111);
    if (km < bd) { bd = km; best = d; }
  }
  if (best) st[l.id + ':' + i] = [Number(best.Escolator) || 0, Number(best.Lift) || 0]; else miss.push(l.id);
});
fs.writeFileSync(path.join(root, 'data/rail-access.json'), JSON.stringify({ date: new Date().toISOString().slice(0, 10), st }) + '\n');
const cnt = {}; miss.forEach((m) => { cnt[m] = (cnt[m] || 0) + 1; });
console.log(Object.keys(st).length, 'stations; no data:', JSON.stringify(cnt));
