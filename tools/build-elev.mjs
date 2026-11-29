// Heights of the map area for flat walking routes: data/elev.bin (gzip). Source: NASA SRTM 1 arc second, public domain,
// tiles N40E028 N40E029 N41E028 N41E029 (.hgt.gz) from the AWS open data set "Terrain Tiles" (elevation-tiles-prod/skadi).
//   node tools/build-elev.mjs <folder with the .hgt.gz files>
// The surface is smoothed (roofs and trees make it noisy) and kept every 2 arc seconds (about 60 m).
// Format before gzip: int32 LE x0, y0 (arc seconds, west edge and north edge), step, width, height; then per row an
// int16 LE first value and int8 differences, all in half metres.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dir = process.argv[2];
const N = 3601, X0 = Math.round(28.5 * 3600), X1 = Math.round(29.4 * 3600), Y1 = Math.round(41.28 * 3600), Y0 = Math.round(40.82 * 3600), STEP = 2;
const T = {};
for (const la of [40, 41]) for (const lo of [28, 29]) T[la + ',' + lo] = zlib.gunzipSync(fs.readFileSync(path.join(dir, `N${la}E0${lo}.hgt.gz`)));
// Height at a whole arc second; the sea and gaps count as 0.
const at = (x, y) => {
  const lo = Math.min(29, Math.floor(x / 3600)), la = Math.min(41, Math.floor(y / 3600));
  const v = T[la + ',' + lo].readInt16BE(((la + 1) * 3600 - y) * N * 2 + (x - lo * 3600) * 2);
  return v < -100 || v > 900 ? 0 : Math.max(0, v);
};
const K = []; for (let i = -4; i <= 4; i++) K.push(Math.exp(-i * i / (2 * 1.6 * 1.6)));
const w = (X1 - X0) / STEP + 1, h = (Y1 - Y0) / STEP + 1, parts = [], head = Buffer.alloc(20);
[X0, Y1, STEP, w, h].forEach((v, i) => head.writeInt32LE(v, i * 4)); parts.push(head);
let max = 0, clipped = 0;
for (let r = 0; r < h; r++) {
  const row = Buffer.alloc(2 + w - 1); let prev = 0;
  for (let c = 0; c < w; c++) {
    let s = 0, k = 0;
    for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { const g = K[i + 4] * K[j + 4]; s += g * at(Math.max(28 * 3600, Math.min(30 * 3600 - 1, X0 + c * STEP + i)), Y1 - r * STEP + j); k += g; }
    const v = Math.round(s / k * 2); max = Math.max(max, v / 2);
    if (c === 0) { row.writeInt16LE(v, 0); prev = v; }
    else { const d = Math.max(-127, Math.min(127, v - prev)); if (d !== v - prev) clipped++; row.writeInt8(d, 1 + c); prev += d; }
  }
  parts.push(row);
}
const out = zlib.gzipSync(Buffer.concat(parts), { level: 9 });
fs.writeFileSync(path.join(root, 'data/elev.bin'), out);
console.log(w + 'x' + h, 'highest ' + max + ' m', 'clipped ' + clipped, (out.length / 1e3).toFixed(0) + ' KB');
