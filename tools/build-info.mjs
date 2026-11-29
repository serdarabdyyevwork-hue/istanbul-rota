// Builds data/info.json: official website and Wikipedia page titles of the places that have a Wikidata item (the items
// in data/photos.json). Only links are stored; the app loads a short Wikipedia text when it is online and names it.
//   node tools/build-info.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const photos = JSON.parse(fs.readFileSync(path.join(root, 'data/photos.json'), 'utf8')).places;
const ids = JSON.parse(fs.readFileSync(path.join(root, 'data/istanbul.json'), 'utf8')).places.map((p) => p.id);
const LANGS = ['tr', 'en', 'ru', 'de', 'ar', 'fr', 'es'];
const UA = { 'User-Agent': 'rota-info-builder/1.0 (offline build script)' };
// Looked at by hand: a different Arnavutköy, unofficial or dead pages, and pages that moved.
const SITE = {
  arnavutkoy: null, fenerbahce: null, camlica: null, kapalicarsi: null,
  pera: 'https://www.peramuzesi.org.tr/', rahmikoc: 'https://www.rmk-museum.org.tr/',
  dolmabahce: 'https://www.millisaraylar.gov.tr/', beylerbeyi: 'https://www.millisaraylar.gov.tr/', kucuksu: 'https://www.millisaraylar.gov.tr/'
};
// Wikipedia pages put right by hand (the item is a pier or a building next to the place); null = none.
const WIKI = { bebek: { tr: 'Bebek, Beşiktaş', en: 'Bebek, Istanbul' }, validebag: null };
const qids = [...new Set(ids.map((i) => photos[i] && photos[i].qid).filter(Boolean))], ents = {};
for (let i = 0; i < qids.length; i += 50) {
  const r = await fetch('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|sitelinks&ids=' + qids.slice(i, i + 50).join('|'), { headers: UA });
  Object.assign(ents, (await r.json()).entities);
}
const out = {};
for (const id of ids) {
  const e = ents[photos[id] && photos[id].qid]; if (!e) continue;
  const x = {}, c = ((e.claims || {}).P856 || []).filter((v) => v.rank !== 'deprecated').map((v) => v.mainsnak.datavalue && v.mainsnak.datavalue.value)[0];
  let site = id in SITE ? SITE[id] : c;
  if (site) {
    site = site.replace(/^http:/, 'https:');
    try { const r = await fetch(site, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }); console.log(id, r.status, site); if (r.status === 404 || r.status === 410) site = null; }
    catch (err) { console.log(id, 'no answer', site); site = null; }
  }
  if (site) x.s = site;
  const w = {}; if (WIKI[id] !== null) LANGS.forEach((l) => { const s = (e.sitelinks || {})[l + 'wiki']; if (s) w[l] = s.title; });
  if (WIKI[id]) Object.keys(w).forEach((l) => delete w[l]), Object.assign(w, WIKI[id]);
  if (Object.keys(w).length) x.w = w;
  if (x.s || x.w) out[id] = x;
}
fs.writeFileSync(path.join(root, 'data/info.json'), JSON.stringify(out));
console.log(Object.keys(out).length + ' places, ' + Object.values(out).filter((x) => x.s).length + ' with an official site');
Object.entries(out).forEach(([k, v]) => console.log(k, '|', v.w && (v.w.tr || v.w.en), v.s ? '| ' + v.s : ''));
