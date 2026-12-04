// Builds one plain web page per place (Turkish and English) so search engines can find the app:
// someone who searches "Topkapı Sarayı salı açık mı" lands on yer/topkapi.html, which opens the app at that place.
//   yer/<id>.html, yer/<id>.en.html, yer/index.html, sitemap.xml (send it once in Google Search Console;
//   robots.txt would not help: crawlers read it only at the root of github.io, which this site does not own)
// Run after data/istanbul.json changes:  node tools/build-pages.mjs
import fs from 'node:fs';
import assert from 'node:assert';

const BASE = 'https://serdarabdyyevwork-hue.github.io/istanbul-rota/';
const root = new URL('..', import.meta.url);
const data = JSON.parse(fs.readFileSync(new URL('data/istanbul.json', root), 'utf8'));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const DAYS = { tr: ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
const T = {
  tr: { file: (id) => id + '.html', title: (n) => n + ', İstanbul: saatler, giriş ücreti', city: 'İstanbul', shut: 'Kapalı:', closed: 'Kapalı günler', fees: 'Giriş', check: 'doğrulanacak', checked: 'son kontrol', visit: 'Gezme süresi', min: 'dk', open: 'Uygulamada aç: harita, yol tarifi, internetsiz rota', near: 'Yakındaki yerler', all: 'Tüm yerler', map: 'Haritada gör', src: 'kaynak', lead: 'Ücretsiz İstanbul gezi rehberi: internetsiz harita, rota, ulaşım.', other: 'English' },
  en: { file: (id) => id + '.en.html', title: (n) => n + ', Istanbul: hours, tickets', city: 'Istanbul', shut: 'Closed on', closed: 'Closed on', fees: 'Tickets', check: 'to be verified', checked: 'last checked', visit: 'Time to visit', min: 'min', open: 'Open in the app: map, directions, offline route', near: 'Nearby places', all: 'All places', map: 'See on the map', src: 'source', lead: 'Free Istanbul travel guide: offline map, routes, transport.', other: 'Türkçe' }
};
const tx = (o, l) => (o && (o[l] || o.en || o.tr)) || '';
const km = (a, b) => { const r = (x) => x * Math.PI / 180, h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
const ID = /^[a-z0-9-]+$/;
const places = data.places.filter((p) => ID.test(p.id));
const OG_IMG = BASE + (fs.existsSync(new URL('icons/icon-512.png', root)) ? 'icons/icon-512.png' : 'icons/icon-192.png');
const SUFFIX = ' | Rota İstanbul';
// Cut at a word boundary to <= max chars, with "…" only when cut; the assert keeps it from ending mid-word.
function clip(s, max = 155) {
  s = s.replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const head = s.slice(0, max).replace(/\s+\S*$/, '').replace(/[\s,.;:–-]+$/, '');
  assert(head.length < max && s.startsWith(head) && /[\s,.;:–-]/.test(s[head.length]), 'mid-word cut: ' + head);
  return head + '…';
}

const CSS = 'body{font:16px/1.5 system-ui,sans-serif;max-width:680px;margin:0 auto;padding:16px;color:#1d1d1f}a{color:#0b57d0}.cat{display:inline-block;color:#fff;border-radius:6px;padding:2px 8px;font-size:14px}.btn{display:inline-block;background:#0b57d0;color:#fff;padding:12px 16px;border-radius:10px;text-decoration:none;margin:12px 0}li{margin:4px 0}small{color:#666}';

function page(p, l) {
  const t = T[l], other = l === 'tr' ? 'en' : 'tr', name = tx(p.name, l), cat = data.categories[p.cat] || {};
  const fees = (p.fees || []).map((f) => `<li>${esc(tx(f, l))}${f.verified ? '' : ` <small>(${t.check})</small>`}${f.checked ? ` <small>(${t.checked} ${esc(f.checked)}${f.source ? `, <a href="${esc(f.source)}" rel="nofollow noopener">${t.src}</a>` : ''})</small>` : ''}</li>`).join('');
  const near = places.filter((q) => q.id !== p.id).map((q) => [km(p, q), q]).sort((a, b) => a[0] - b[0]).slice(0, 6)
    .map(([d, q]) => `<li><a href="${T[l].file(q.id)}">${esc(tx(q.name, l))}</a> <small>${d < 1 ? Math.round(d * 1000) + ' m' : d.toFixed(1) + ' km'}</small></li>`).join('');
  const closed = p.closedDays && p.closedDays.length ? `${t.shut} ${p.closedDays.map((d) => DAYS[l][d]).join(', ')}.` : '';
  // Tourists search the foreign-visitor price, so that fee goes first; the opening hours come from the note.
  const pf = p.fees || [], fee = pf.find((f) => /yabancı|foreign/i.test((f.tr || '') + (f.en || ''))) || pf[0];
  const hours = (tx(p.note, l).match(/\d{1,2}[:.]\d{2}\s*[–-]\s*\d{1,2}[:.]\d{2}/) || [''])[0];
  const first = fee ? [hours, tx(fee, l)].filter(Boolean).join('. ') : tx(p.note, l);
  const desc = clip([`${name}, ${p.district}, ${t.city}.`, closed, first].filter(Boolean).join(' '));
  const title = t.title(name).length + SUFFIX.length <= 60 ? t.title(name) + SUFFIX : t.title(name);
  const url = BASE + 'yer/' + t.file(p.id);
  const ld = { '@context': 'https://schema.org', '@type': p.cat === 'otel' ? 'Hotel' : 'TouristAttraction', name, description: tx(p.note, l), address: { '@type': 'PostalAddress', addressLocality: p.district + ', İstanbul', addressCountry: 'TR' }, geo: { '@type': 'GeoCoordinates', latitude: p.lat, longitude: p.lng }, ...(p.web ? { url: p.web } : {}) };
  return `<!DOCTYPE html>
<html lang="${l}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:image" content="${OG_IMG}">
<link rel="alternate" hreflang="${l}" href="${BASE}yer/${t.file(p.id)}"><link rel="alternate" hreflang="${other}" href="${BASE}yer/${T[other].file(p.id)}"><link rel="alternate" hreflang="x-default" href="${BASE}yer/${T.en.file(p.id)}">
<link rel="icon" href="../icons/icon-192.png"><style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head><body>
<p><a href="../">Rota İstanbul</a> · <a href="${l === 'tr' ? 'index.html' : 'index.html#en'}">${t.all}</a> · <a href="${T[other].file(p.id)}" hreflang="${other}">${t.other}</a></p>
<span class="cat" style="background:${esc(cat.color || '#555')}">${esc(tx(cat, l))} · ${esc(p.district)}</span>
<h1>${esc(name)}</h1>
<p>${esc(tx(p.note, l))}</p>
${p.closedDays && p.closedDays.length ? `<p><b>${t.closed}:</b> ${p.closedDays.map((d) => DAYS[l][d]).join(', ')}</p>` : ''}
${fees ? `<h2>${t.fees}</h2><ul>${fees}</ul>` : ''}
${p.visitMin ? `<p><b>${t.visit}:</b> ~${p.visitMin} ${t.min}</p>` : ''}
<a class="btn" href="../?yer=${p.id}">${t.open}</a>
<p><a href="https://www.openstreetmap.org/?mlat=${p.lat}&amp;mlon=${p.lng}#map=17/${p.lat}/${p.lng}" rel="noopener">${t.map}</a></p>
<h2>${t.near}</h2><ul>${near}</ul>
<p><small>${t.lead}</small></p>
</body></html>
`;
}

fs.mkdirSync(new URL('yer/', root), { recursive: true });
for (const f of fs.readdirSync(new URL('yer/', root))) if (f.endsWith('.html')) fs.unlinkSync(new URL('yer/' + f, root));   // places that were removed
const urls = [BASE];
for (const p of places) for (const l of ['tr', 'en']) {
  fs.writeFileSync(new URL('yer/' + T[l].file(p.id), root), page(p, l));
  urls.push(BASE + 'yer/' + T[l].file(p.id));
}
const list = (l) => places.slice().sort((a, b) => tx(a.name, l).localeCompare(tx(b.name, l), l)).map((p) => `<li><a href="${T[l].file(p.id)}">${esc(tx(p.name, l))}</a> <small>${esc(tx(data.categories[p.cat], l))} · ${esc(p.district)}</small></li>`).join('');
fs.writeFileSync(new URL('yer/index.html', root), `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>İstanbul'da gezilecek yerler: saat ve ücretler | Rota İstanbul</title>
<meta name="description" content="İstanbul'da ${places.length} yer: açılış saatleri, giriş ücretleri, kapalı günler ve nasıl gidilir.">
<link rel="canonical" href="${BASE}yer/index.html"><style>${CSS}</style></head><body>
<p><a href="../">Rota İstanbul</a></p>
<h1>İstanbul'da gezilecek yerler</h1><ul>${list('tr')}</ul>
<h1 id="en" lang="en">Places to visit in Istanbul</h1><ul lang="en">${list('en')}</ul>
</body></html>
`);
urls.push(BASE + 'yer/index.html');
const day = (data.updated || new Date().toISOString()).slice(0, 10);
fs.writeFileSync(new URL('sitemap.xml', root), '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map((u) => `<url><loc>${u}</loc><lastmod>${day}</lastmod></url>`).join('\n') + '\n</urlset>\n');
console.log(places.length + ' places, ' + (urls.length) + ' urls');
