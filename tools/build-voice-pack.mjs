// Packs the cat's voice model (Supertonic 3, Open RAIL-M) for the browser: voice/*.bin, about a quarter of its size.
//   node tools/build-voice-pack.mjs <model dir> [dir to write the rebuilt model to, for listening tests]
// Large float32 weights become int8 in blocks of 64 with one float32 scale each; voice-worker.js turns them back into
// float32 ONNX files in memory. Everything else in the files is kept byte for byte.
// Format: 'RVP1', uint32 header length, header JSON {size, seg: [[kind, length in the rebuilt file] ...]}, then the data
// (kind 0: raw bytes; kind 1: for n floats, ceil(n/64) float32 scales followed by n int8 values).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [model, check] = process.argv.slice(2);
if (!model) { console.log('usage: node tools/build-voice-pack.mjs <model dir> [check dir]'); process.exit(1); }
const BLOCK = 64, MIN = 16384;                       // tensors smaller than this many bytes stay as they are

// Walks protobuf messages and collects [offset, length] of every large float32 raw_data inside TensorProto messages.
function varint(b, p) { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c & 128); return [r, p]; }
function fields(b, s, e, fn) {
  let p = s;
  while (p < e) {
    let k; [k, p] = varint(b, p); const f = Math.floor(k / 8), w = k & 7;
    if (w === 0) { let v; [v, p] = varint(b, p); fn(f, w, v, 0); }
    else if (w === 2) { let n; [n, p] = varint(b, p); fn(f, w, p, n); p += n; }
    else if (w === 5) p += 4; else if (w === 1) p += 8; else throw new Error('wire type ' + w);
  }
}
function tensor(b, s, n, out) {
  let type = 0, raw = null;
  fields(b, s, s + n, (f, w, v, len) => { if (f === 2 && w === 0) type = v; if (f === 9 && w === 2) raw = [v, len]; });
  if (type === 1 && raw && raw[1] >= MIN && raw[1] % 4 === 0) out.push(raw);
}
function graph(b, s, n, out) {
  fields(b, s, s + n, (f, w, v, len) => {
    if (f === 5 && w === 2) tensor(b, v, len, out);                                  // initializer
    if (f === 1 && w === 2) fields(b, v, v + len, (f2, w2, v2, l2) => {              // node -> attribute -> tensor / subgraph
      if (f2 === 5 && w2 === 2) fields(b, v2, v2 + l2, (f3, w3, v3, l3) => {
        if (f3 === 5 && w3 === 2) tensor(b, v3, l3, out);
        if (f3 === 6 && w3 === 2) graph(b, v3, l3, out);
      });
    });
  });
}
function pack(b) {
  const big = [];
  fields(b, 0, b.length, (f, w, v, len) => { if (f === 7 && w === 2) graph(b, v, len, big); });
  big.sort((x, y) => x[0] - y[0]);
  const seg = [], parts = []; let p = 0, floats = 0;
  for (const [o, n] of big) {
    if (o > p) { seg.push([0, o - p]); parts.push(b.subarray(p, o)); }
    const src = new Float32Array(Uint8Array.prototype.slice.call(b, o, o + n).buffer), nb = Math.ceil(src.length / BLOCK);
    const sc = new Float32Array(nb), q = new Int8Array(src.length);
    for (let i = 0; i < nb; i++) {
      let m = 0; const e = Math.min(src.length, (i + 1) * BLOCK);
      for (let j = i * BLOCK; j < e; j++) m = Math.max(m, Math.abs(src[j]));
      sc[i] = m / 127;
      if (m) for (let j = i * BLOCK; j < e; j++) q[j] = Math.max(-127, Math.min(127, Math.round(src[j] / sc[i])));
    }
    seg.push([1, n]); parts.push(Buffer.from(sc.buffer), Buffer.from(q.buffer)); floats += n; p = o + n;
  }
  if (p < b.length) { seg.push([0, b.length - p]); parts.push(b.subarray(p)); }
  const head = Buffer.from(JSON.stringify({ size: b.length, seg })), len = Buffer.alloc(4); len.writeUInt32LE(head.length);
  return { buf: Buffer.concat([Buffer.from('RVP1'), len, head, ...parts]), floats };
}
function unpack(b) {
  const hl = b.readUInt32LE(4), h = JSON.parse(b.toString('utf8', 8, 8 + hl)), out = Buffer.alloc(h.size); let p = 8 + hl, o = 0;
  for (const [k, n] of h.seg) {
    if (k === 0) { b.copy(out, o, p, p + n); p += n; } else {
      const c = n / 4, nb = Math.ceil(c / BLOCK);
      for (let i = 0; i < c; i++) out.writeFloatLE(b.readInt8(p + nb * 4 + i) * b.readFloatLE(p + Math.floor(i / BLOCK) * 4), o + i * 4);
      p += nb * 4 + c;
    }
    o += n;
  }
  return out;
}
const out = path.join(root, 'voice'); fs.mkdirSync(out, { recursive: true });
if (check) fs.mkdirSync(path.join(check, 'onnx'), { recursive: true });
let total = 0;
for (const n of ['duration_predictor', 'text_encoder', 'vector_estimator', 'vocoder']) {
  const b = fs.readFileSync(path.join(model, 'onnx', n + '.onnx')), { buf, floats } = pack(b);
  fs.writeFileSync(path.join(out, n + '.bin'), buf); total += buf.length;
  console.log(n, (b.length / 1e6).toFixed(1) + ' MB ->', (buf.length / 1e6).toFixed(1) + ' MB', 'weights ' + (floats / b.length * 100).toFixed(0) + '%');
  if (check) fs.writeFileSync(path.join(check, 'onnx', n + '.onnx'), unpack(buf));
}
for (const f of ['onnx/tts.json', 'onnx/unicode_indexer.json', 'LICENSE']) {
  if (!fs.existsSync(path.join(model, f))) { console.log('missing: ' + f); continue; }
  fs.copyFileSync(path.join(model, f), path.join(out, path.basename(f)));
  if (check && f.startsWith('onnx/')) fs.copyFileSync(path.join(model, f), path.join(check, f));
}
// The cat's voice: the calm, gentle F5 with some of the lively F2.
const style = (n) => JSON.parse(fs.readFileSync(path.join(model, 'voice_styles', n + '.json'), 'utf8')), A = style('F5'), B = style('F2');
const mix = (a, b) => Array.isArray(a) ? a.map((x, i) => mix(x, b[i])) : Math.round((a * 0.65 + b * 0.35) * 1e5) / 1e5;
fs.writeFileSync(path.join(out, 'style-2.json'), JSON.stringify({ style_ttl: { dims: A.style_ttl.dims, data: mix(A.style_ttl.data, B.style_ttl.data) }, style_dp: { dims: A.style_dp.dims, data: mix(A.style_dp.data, B.style_dp.data) } }));
fs.writeFileSync(path.join(out, 'NOTICE.txt'), `The .bin files here are a modified copy of the Supertonic 3 speech model by Supertone Inc.
Changes: the large float32 weights were stored as int8 in blocks of 64 (tools/build-voice-pack.mjs) and are restored in the browser;
style-2.json is a mix of the model's voices F5 and F2.
Licence: BigScience Open RAIL-M, see LICENSE in this folder. Anyone who uses or passes on these files must follow its use
restrictions (Attachment A) and pass them on. Speech made with it is machine generated and is labelled so in the app.
`);
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('base64');
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/';      // MIT; the hashes are jsDelivr's published ones
fs.writeFileSync(path.join(out, 'pack.json'), JSON.stringify({
  v: 2,
  files: ['duration_predictor.bin', 'text_encoder.bin', 'vocoder.bin', 'vector_estimator.bin', 'tts.json', 'unicode_indexer.json', 'style-2.json'].map((n) => ['voice/' + n, fs.statSync(path.join(out, n)).size, sha(path.join(out, n))]).concat([
    [ORT + 'ort.wasm.min.js', 50196, '+uzgfoT6qQAfUQS75OXHCGHQbLI3ag3qH6CtM6Z63IE='],
    [ORT + 'ort-wasm-simd-threaded.mjs', 24381, '4T9/lPxRtMpysS+use6V9Kzm37yJObxxiqvcCifEKZs='],
    [ORT + 'ort-wasm-simd-threaded.wasm', 14239897, 'M5jBDQfSKb2Rs2RUjhMODlGo5XBLiMfAg+u+t4hC3uI=']])
}, null, 1) + '\n');
console.log('total ' + (total / 1e6).toFixed(1) + ' MB in voice/');
