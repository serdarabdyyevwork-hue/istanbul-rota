// Real photos of the places, from Wikimedia Commons only (free licences, author and licence kept).
//
//   node tools/build-photos.mjs            -> looks up every place and writes data/photos.json
//   node tools/build-photos.mjs ayasofya   -> only these places (the rest of photos.json is kept)
//
// How a place finds its photos:
//   1. Its Wikidata item: tools/photos-overrides.json gives it by hand ("ayasofya": "Q12506"),
//      otherwise the Turkish and English names are searched on Wikidata and the item must lie near the place.
//   2. The item's own pictures (image, view, night view, interior, aerial view), then free photos from
//      its Commons category until there are 3.
//   3. "files" in the overrides file picks exact Commons files; null skips the place (no photo, never a fake one).
// Photos are stored in data/photos.json, not istanbul.json, so the assistant's prompt stays small.
// The app shows them only when the phone is online.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'rota-photo-builder/1.0 (offline build script)';
const MAX = 4;
const THUMB = 500, LARGE = 960;     // Wikimedia's standard thumbnail widths
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Answers are kept for a day in the temp folder, so running the script again is quick and gentle on Wikimedia.
const CACHE_DIR = path.join(os.tmpdir(), 'rota-photo-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });
let last = 0;
async function api(host, params) {
  const u = new URL('https://' + host + '/w/api.php');
  Object.entries({ format: 'json', formatversion: 2, ...params }).forEach(([k, v]) => u.searchParams.set(k, v));
  const cf = path.join(CACHE_DIR, crypto.createHash('sha1').update(u.href).digest('hex') + '.json');
  if (fs.existsSync(cf) && Date.now() - fs.statSync(cf).mtimeMs < 86400000) return JSON.parse(fs.readFileSync(cf, 'utf8'));
  for (let i = 0; i < 6; i++) {
    const wait = last + 2500 - Date.now();     // slow and steady: faster requests get throttled for a minute
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let r;
    try { r = await fetch(u, { headers: { 'User-Agent': UA } }); } catch (e) { await sleep(3000); continue; }
    if (r.ok) { const j = await r.json(); fs.writeFileSync(cf, JSON.stringify(j)); return j; }
    const ra = Number(r.headers.get('retry-after')) || 10 * (i + 1);
    process.stderr.write('  (' + r.status + ', waiting ' + ra + ' s)\n');
    await sleep(ra * 1000 + 500);
  }
  throw new Error('API failed: ' + u);
}
function km(a, b) {
  const R = 6371, r = (x) => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const claim = (e, p) => ((e.claims || {})[p] || []).map((c) => c.mainsnak && c.mainsnak.datavalue && c.mainsnak.datavalue.value).filter(Boolean);
// Big things (forests, islands, beaches, districts) can have their Wikidata point far from ours.
const RADIUS = { doga: 4, plaj: 4, semt: 3, sakin: 3, aktivite: 3, kiralama: 3, iskele: 1.5 };

async function findItem(p) {
  const ids = new Set();
  for (const [text, language] of [[p.name.tr, 'tr'], [p.name.en, 'en']]) {
    const s = await api('www.wikidata.org', { action: 'wbsearchentities', search: text.replace(/\s*\(.*?\)\s*/g, ' ').trim(), language, uselang: language, type: 'item', limit: 8 });
    (s.search || []).forEach((x) => ids.add(x.id));
  }
  if (!ids.size) return null;
  const ents = await api('www.wikidata.org', { action: 'wbgetentities', ids: [...ids].slice(0, 50).join('|'), props: 'claims' });
  let best = null, rank = 0;
  const order = [...ids];
  for (const e of order.map((id) => (ents.entities || {})[id]).filter(Boolean)) {
    rank++;
    const c = claim(e, 'P625')[0];
    if (!c) continue;
    const d = km({ lat: p.lat, lng: p.lng }, { lat: c.latitude, lng: c.longitude });
    if (d > (RADIUS[p.cat] || 1)) continue;
    const score = rank * 0.5 + d - (claim(e, 'P18').length ? 1 : 0);   // search order matters most
    if (!best || score < best.score) best = { id: e.id, score, d };
  }
  return best && best.id;
}

async function itemFiles(qid) {
  const ents = await api('www.wikidata.org', { action: 'wbgetentities', ids: qid, props: 'claims' });
  const e = ents.entities[qid];
  if (!e) return { files: [], cat: null };
  // image, night view, interior, aerial view (not P8517 "view": that is the view FROM the place, e.g. Topkapı from Galata Tower)
  const files = ['P18', 'P3451', 'P5775', 'P8592'].flatMap((pp) => claim(e, pp));
  return { files: [...new Set(files)], cat: claim(e, 'P373')[0] || null };
}

// Photos only: no maps, plans, logos, drawings, scans of old prints, flags or coats of arms.
const SKIP = /(map|plan|logo|coat[ _]of|flag|seal|emblem|drawing|engraving|sketch|diagram|lithograph|painting|postcard|stamp|coin|banknote|ticket|plaque|inscription|tughra|calligraph|menu|screenshot|chart|location|kartpostal|harita|panorama|lccn|\b1[0-9]{3}\b)/i;
async function categoryFiles(cat) {
  const r = await api('commons.wikimedia.org', { action: 'query', list: 'categorymembers', cmtitle: 'Category:' + cat, cmtype: 'file', cmlimit: 60 });
  return (r.query ? r.query.categorymembers : []).map((m) => m.title.replace(/^File:/, ''))
    .filter((f) => /\.(jpe?g)$/i.test(f) && !SKIP.test(f));
}

const strip = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
async function fileInfo(files) {
  if (!files.length) return [];
  const r = await api('commons.wikimedia.org', { action: 'query', prop: 'imageinfo', titles: files.map((f) => 'File:' + f).join('|'),
    iiprop: 'url|size|extmetadata|mime', iiurlwidth: LARGE, iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl' });
  const pages = (r.query && r.query.pages) || [];
  const byTitle = {};
  pages.forEach((pg) => { byTitle[pg.title] = pg; });
  (r.query && r.query.normalized || []).forEach((n) => { if (byTitle[n.to]) byTitle[n.from] = byTitle[n.to]; });
  return files.map((f) => byTitle['File:' + f]).filter(Boolean).map((pg) => {
    const ii = pg.imageinfo && pg.imageinfo[0];
    if (!ii || !/^image\/(jpeg|png|webp)$/.test(ii.mime)) return null;
    const m = ii.extmetadata || {};
    const license = strip(m.LicenseShortName && m.LicenseShortName.value);
    if (!license || /fair use|non-free/i.test(license)) return null;
    const big = (ii.thumburl || ii.url).split('?')[0];   // drop Wikimedia's tracking parameters
    return {
      file: pg.title.replace(/^File:/, ''), w: ii.width, h: ii.height,
      u: big, t: big.replace('/' + LARGE + 'px-', '/' + THUMB + 'px-'),
      page: ii.descriptionshorturl || ii.descriptionurl,
      author: strip(m.Artist && m.Artist.value).slice(0, 120) || 'Wikimedia Commons',
      license, licenseUrl: (m.LicenseUrl && m.LicenseUrl.value) || ''
    };
  }).filter(Boolean);
}

async function photosFor(p, ov) {
  let qid = typeof ov === 'string' ? ov : ov && ov.qid;
  if (ov && ov.files) return { qid: qid || null, photos: (await fileInfo(ov.files)).slice(0, MAX) };
  if (!qid) qid = await findItem(p);
  if (!qid) return { qid: null, photos: [] };
  const { files, cat } = await itemFiles(qid);
  let photos = await fileInfo(files.slice(0, MAX));
  if (photos.length < MAX && cat) {
    // A category also holds photos of neighbours and close-ups (mushrooms in a forest...): the file name must name the place.
    const GENERIC = /^(camii|cami|mosque|museum|muzesi|muze|park|parki|sarayi|palace|kulesi|tower|iskele|iskelesi|pier|beach|plaji|istanbul|carsi|carsisi|bazaar|the|and|ve)$/;
    const fold = (x) => x.toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
    const words = [...new Set(fold(p.name.tr + ' ' + p.name.en + ' ' + cat).split(/[^a-z0-9]+/))].filter((w) => w.length >= 4 && !GENERIC.test(w));
    const more = (await categoryFiles(cat)).filter((f) => !files.includes(f) && words.some((w) => fold(f).includes(w)));
    const extra = (await fileInfo(more.slice(0, 40)))
      // Landscape, sharp enough photos; most pictures in a category are of the place itself.
      .filter((x) => x.w >= 1000 && x.w >= x.h * 1.15);
    photos = photos.concat(extra.slice(0, MAX - photos.length));
  }
  return { qid, photos };
}

const data = JSON.parse(fs.readFileSync(path.join(root, 'data', 'istanbul.json'), 'utf8'));
const ovFile = path.join(root, 'tools', 'photos-overrides.json');
const overrides = fs.existsSync(ovFile) ? JSON.parse(fs.readFileSync(ovFile, 'utf8')) : {};
delete overrides._note;
const outFile = path.join(root, 'data', 'photos.json');
const prev = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { places: {} };
const only = process.argv.slice(2);
const out = { updated: new Date().toISOString().slice(0, 10), source: 'Wikimedia Commons (free licences). Built by tools/build-photos.mjs.', places: only.length ? prev.places : {} };

for (const p of data.places) {
  if (only.length && !only.includes(p.id)) continue;
  const ov = overrides[p.id];
  if (ov === null) { delete out.places[p.id]; console.log('skip  ' + p.id); continue; }
  try {
    const r = await photosFor(p, ov);
    if (r.photos.length) out.places[p.id] = { qid: r.qid, photos: r.photos.map(({ w, h, file, ...x }) => x) };
    else delete out.places[p.id];
    fs.writeFileSync(outFile, JSON.stringify(out, null, 1));   // saved after every place, so a stop loses nothing
    console.log((r.photos.length + '').padEnd(2) + ' ' + p.id.padEnd(26) + (r.qid || '-').padEnd(11) + r.photos.map((x) => x.file).join(' | '));
  } catch (e) {
    console.log('ERR ' + p.id + ' ' + e.message);
    if (prev.places[p.id]) out.places[p.id] = prev.places[p.id];
  }
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(Object.keys(out.places).length + ' of ' + data.places.length + ' places have photos -> data/photos.json');
