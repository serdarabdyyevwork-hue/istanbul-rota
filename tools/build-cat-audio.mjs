// Records the guide cat's lines (data/cat.json) in a soft, slightly childlike machine voice: audio/cat/<lang>/<hash>.mp3
//   node tools/build-cat-audio.mjs <helper.mjs> <model dir> [lang ...]     (helper and model: see tools/build-audio.mjs)
// Only missing lines are made; files of removed lines are deleted.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMITONES = 1.5, SPEED = 0.88, STEPS = 10;      // the same voice as the voice pack (voice/style-2.json)
const [helper, model, ...only] = process.argv.slice(2);
if (!helper || !model) { console.log('usage: node tools/build-cat-audio.mjs <helper.mjs> <model dir> [lang ...]'); process.exit(1); }
const name = (t) => { let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return ('0000000' + h.toString(16)).slice(-8); };
const lines = Object.values(JSON.parse(fs.readFileSync(path.join(root, 'data/cat.json'), 'utf8')));
const { loadTextToSpeech, loadVoiceStyle, writeWavFile } = await import(pathToFileURL(path.resolve(helper)));
const tts = await loadTextToSpeech(path.join(model, 'onnx')), style = loadVoiceStyle([path.join(root, 'voice/style-2.json')]);
const tmp = path.join(os.tmpdir(), 'rota-cat-' + process.pid + '.wav'), k = 2 ** (SEMITONES / 12), sr = tts.sampleRate;
for (const l of only.length ? only : ['tr', 'en', 'ru', 'de', 'ar', 'fr', 'es']) {
  const dir = path.join(root, 'audio/cat', l); fs.mkdirSync(dir, { recursive: true });
  const want = new Map(lines.map((x) => [name(x[l]), x[l]]));
  fs.readdirSync(dir).forEach((f) => { if (!want.has(f.slice(0, -4))) fs.unlinkSync(path.join(dir, f)); });
  for (const [n, text] of want) {
    const f = path.join(dir, n + '.mp3'); if (fs.existsSync(f)) continue;
    const r = await tts.call(text.replace(/!+/g, '.'), l, style, STEPS, SPEED);
    writeWavFile(tmp, r.wav.slice(0, Math.floor(sr * r.duration[0])), sr);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-af', `silenceremove=start_periods=1:start_threshold=-50dB,asetrate=${Math.round(sr * k)},aresample=${sr},atempo=${(1 / k).toFixed(4)},highshelf=f=4500:g=-5,equalizer=f=2800:t=q:w=1:g=-2,loudnorm=I=-19:TP=-3,apad=pad_dur=0.15`, '-ac', '1', '-ar', '24000', '-b:a', '48k', f]);
    console.log(l, n, text);
  }
}
if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
console.log('DONE');
