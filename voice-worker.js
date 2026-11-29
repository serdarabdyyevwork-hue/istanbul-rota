// The guide cat's voice, made on this device (no server, works offline). Started by cat.js once the voice pack is saved.
// In:  {id, text, lang, more} (more: further text of this id follows)          Out: {ready} · {id, i, n, wav (Float32Array), rate} per sentence · {id, end} · {id, error} · {fatal}
// The text steps and the synthesis loop follow Supertonic's own JavaScript example (MIT, (c) Supertone Inc.).
'use strict';
var CACHE = 'rota-voice-v1', STEPS = 5, SPEED = 0.88 / Math.pow(2, 1.5 / 12), PAD = 0.22;   // played 1.5 semitones higher, so made slower; a calm pace
var ort, S = {}, cfg, indexer, ttl, dp, latest = 0;

function saved(path) {
  return caches.open(CACHE).then(function (c) { return c.match(new URL(path, self.location.href).href); })
    .then(function (r) { if (!r) throw new Error('missing ' + path); return r; });
}
function json(path) { return saved(path).then(function (r) { return r.json(); }); }
function bytes(path) { return saved(path).then(function (r) { return r.arrayBuffer(); }); }

// Turns a packed file (see tools/build-voice-pack.mjs) back into the ONNX bytes.
function unpack(buf) {
  var v = new DataView(buf), hl = v.getUint32(4, true);
  var h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl))), out = new Uint8Array(h.size), p = 8 + hl, o = 0;
  h.seg.forEach(function (g) {
    var n = g[1];
    if (g[0] === 0) { out.set(new Uint8Array(buf, p, n), o); p += n; } else {
      var c = n / 4, nb = Math.ceil(c / 64), sc = new Float32Array(buf.slice(p, p + nb * 4)), q = new Int8Array(buf, p + nb * 4, c), f = new Float32Array(c);
      for (var i = 0; i < c; i++) f[i] = q[i] * sc[i >> 6];
      out.set(new Uint8Array(f.buffer), o); p += nb * 4 + c;
    }
    o += n;
  });
  return out;
}

async function load() {
  var pack = await json('voice/pack.json');
  var lib = pack.files.map(function (f) { return f[0]; }).filter(function (n) { return /^https:/.test(n); });
  var blob = async function (end, type) {
    var u = lib.filter(function (n) { return n.slice(-end.length) === end; })[0];
    return URL.createObjectURL(new Blob([await bytes(u)], { type: type }));
  };
  importScripts(await blob('.min.js', 'text/javascript'));
  ort = self.ort;
  ort.env.wasm.numThreads = self.crossOriginIsolated && navigator.hardwareConcurrency > 3 ? 2 : 1;      // more than two stalls on a busy device
  ort.env.wasm.wasmPaths = { mjs: await blob('.mjs', 'text/javascript'), wasm: await blob('.wasm', 'application/wasm') };
  cfg = await json('voice/tts.json'); indexer = await json('voice/unicode_indexer.json');
  var st = await json('voice/style-2.json');
  ttl = new ort.Tensor('float32', Float32Array.from(st.style_ttl.data.flat(Infinity)), st.style_ttl.dims);
  dp = new ort.Tensor('float32', Float32Array.from(st.style_dp.data.flat(Infinity)), st.style_dp.dims);
  // One after another, the biggest first: the memory it needed while loading is reused by the others.
  var names = ['vector_estimator', 'vocoder', 'text_encoder', 'duration_predictor'];
  for (var i = 0; i < names.length; i++) {
    S[names[i]] = await ort.InferenceSession.create(unpack(await bytes('voice/' + names[i] + '.bin')), { executionProviders: ['wasm'], enableCpuMemArena: false });
  }
}

// ---------- Text ----------
var SWAP = { '–': '-', '‑': '-', '—': '-', '_': ' ', '“': '"', '”': '"', '‘': "'", '’': "'", '´': "'", '`': "'", '[': ' ', ']': ' ', '|': ' ', '/': ' ', '#': ' ', '→': ' ', '←': ' ', '*': ' ', '•': ' ', '<': ' ', '>': ' ', '₺': ' TL ' };
function clean(text, lang) {
  text = text.normalize('NFKD').replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u{FE0F}]+/gu, '');
  text = text.replace(/[–‑—_“”‘’´`[\]|/#→←*•<>₺]/g, function (c) { return SWAP[c]; }).replace(/[♥☆♡©\\]/g, '').replace(/@/g, ' at ');
  text = text.replace(/ ([,.!?;:'])/g, '$1').replace(/"{2,}/g, '"').replace(/'{2,}/g, "'").replace(/\s+/g, ' ').trim();
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  text = text.replace(/!+/g, '.').replace(/\.{2,}/g, '.');           // an exclamation mark makes this voice sound stern
  if (!/[.!?;:,'")\]}…»]$/.test(text)) text += '.';
  return '<' + lang + '>' + text + '</' + lang + '>';
}
// Sentence by sentence, so the first one can be heard while the rest is being made.
function sentences(text) {
  var out = [];
  text.replace(/([.!?…؟])\s+/g, '$1\n').split('\n').forEach(function (s) {
    s = s.trim(); if (!s) return;
    while (s.length > 180) {
      var cut = Math.max(s.lastIndexOf(', ', 180), s.lastIndexOf('; ', 180)); if (cut < 60) cut = s.lastIndexOf(' ', 180); if (cut < 60) cut = 180;
      out.push(s.slice(0, cut + 1).trim()); s = s.slice(cut + 1).trim();
    }
    if (out.length && (out[out.length - 1].length < 25 || s.length < 20) && out[out.length - 1].length + s.length < 180) out[out.length - 1] += ' ' + s; else if (s) out.push(s);
  });
  return out;
}

// ---------- Speech ----------
async function speak(text, lang, alive) {
  var ids = []; text = clean(text, lang);
  if (!text) return null;
  for (var i = 0; i < text.length; i++) { var v = indexer[text.charCodeAt(i)]; if (v !== undefined && v >= 0) ids.push(BigInt(v)); }
  var n = ids.length, F = function (a, d) { return new ort.Tensor('float32', a, d); };
  var idT = new ort.Tensor('int64', BigInt64Array.from(ids), [1, n]), maskT = F(new Float32Array(n).fill(1), [1, 1, n]);
  var dur = (await S.duration_predictor.run({ text_ids: idT, style_dp: dp, text_mask: maskT })).duration.data[0] / SPEED;
  var emb = (await S.text_encoder.run({ text_ids: idT, style_ttl: ttl, text_mask: maskT })).text_emb;
  var sr = cfg.ae.sample_rate, len = Math.floor(dur * sr), chunk = cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor;
  var L = Math.floor((len + chunk - 1) / chunk), D = cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor, x = new Float32Array(D * L);
  for (i = 0; i < x.length; i++) x[i] = Math.sqrt(-2 * Math.log(Math.max(1e-10, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
  var lm = F(new Float32Array(L).fill(1), [1, 1, L]), total = F(new Float32Array([STEPS]), [1]);
  var began = Date.now();
  for (var k = 0; k < STEPS; k++) {
    if (!alive()) return null;
    x = (await S.vector_estimator.run({ noisy_latent: F(x, [1, D, L]), text_emb: emb, style_ttl: ttl, text_mask: maskT, latent_mask: lm, total_step: total, current_step: F(new Float32Array([k]), [1]) })).denoised_latent.data;
  }
  var wav = (await S.vocoder.run({ latent: F(x, [1, D, L]) })).wav_tts.data, out = new Float32Array(Math.min(len, wav.length) + Math.round(sr * PAD));
  out.set(wav.subarray(0, Math.min(len, wav.length)));
  var rt = (Date.now() - began) / (dur * 1000);
  return { wav: out, rate: sr, rt: rt };
}

function crest(a) { var p = 0, e = 0, n = 0, i; for (i = 0; i < a.length; i++) p = Math.max(p, Math.abs(a[i])); for (i = 0; i < a.length; i++) if (Math.abs(a[i]) > p * 0.02) { e += a[i] * a[i]; n++; } return 20 * Math.log10(p / Math.sqrt(e / Math.max(1, n) || 1)); }
var ready = load().then(function () { postMessage({ ready: true }); }, function (e) { postMessage({ fatal: String(e && e.message || e).slice(0, 200) }); throw e; });
ready.catch(function () {});
var queue = ready.catch(function () {});
self.onmessage = function (e) {
  var m = e.data; latest = m.id;                        // a newer request (or a stop: no text) ends the older one
  if (!m.text && !m.close) return;
  queue = queue.then(async function () {
    var alive = function () { return latest === m.id; };
    try {
      await ready;
      var parts = sentences(m.text || '');
      var c = parts.length && parts[0].length > 110 ? parts[0].indexOf(', ', 40) : -1;      // a short first piece is heard sooner
      if (c > 0 && c < 100) parts.splice(0, 1, parts[0].slice(0, c + 1), parts[0].slice(c + 2));
      for (var i = 0; i < parts.length && alive(); i++) {
        var r = await speak(parts[i], m.lang, alive);
        // Fewer than 5 steps sound like a robot, so the steps never go down. A piece that still came out rough
        // (single peaks far above the rest) is made once more.
        if (r && alive() && crest(r.wav) > 21) r = await speak(parts[i], m.lang, alive) || r;
        if (r && alive()) postMessage({ id: m.id, i: i, n: parts.length, wav: r.wav, rate: r.rate, rt: r.rt }, [r.wav.buffer]);
      }
      if (alive() && !m.more) postMessage({ id: m.id, end: true });
    } catch (err) { if (alive()) postMessage({ id: m.id, error: String(err && err.message || err).slice(0, 200) }); }
  });
};
