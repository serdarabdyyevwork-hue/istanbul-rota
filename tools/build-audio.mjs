// Makes the spoken phrasebook: one small mp3 per Turkish sentence in data/istanbul.json -> audio/tr/<hash>.mp3,
// and the list of those files in sw.js (so they work offline).
//
//   node tools/build-audio.mjs <helper.mjs> <model dir> [--all]
//
// helper.mjs: nodejs/helper.js of github.com/supertone-inc/supertonic (MIT), next to an installed onnxruntime-node.
// model dir:  the onnx/ and voice_styles/ folders of huggingface.co/Supertone/supertonic-3 (Open RAIL-M).
// Needs ffmpeg. Only missing sentences are made unless --all is given; files of removed sentences are deleted.
// The file name is a hash of the sentence, so a changed sentence never plays an old recording (app.js: audioName).
// The licence asks for a notice that the voice is machine generated: app.js, text 'aiVoice'.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const VOICE = 'F2', SPEED = 0.95, STEPS = 12;
const [helper, model, flag] = process.argv.slice(2);
if (!helper || !model) { console.log('usage: node tools/build-audio.mjs <helper.mjs> <model dir> [--all]'); process.exit(1); }

function audioName(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return ('0000000' + h.toString(16)).slice(-8);
}

const phrases = JSON.parse(fs.readFileSync(path.join(root, 'data/istanbul.json'), 'utf8')).help.phraseGroups.flatMap((g) => g.phrases.map((p) => p.tr));
const names = new Map(phrases.map((t) => [audioName(t), t]));
if (names.size !== new Set(phrases).size) { console.error('two sentences share a file name'); process.exit(1); }

const out = path.join(root, 'audio/tr');
fs.mkdirSync(out, { recursive: true });
fs.readdirSync(out).forEach((f) => { if (f.endsWith('.mp3') && !names.has(f.slice(0, -4))) fs.unlinkSync(path.join(out, f)); });

const todo = [...names].filter(([n]) => flag === '--all' || !fs.existsSync(path.join(out, n + '.mp3')));
if (todo.length) {
  const { loadTextToSpeech, loadVoiceStyle, writeWavFile } = await import(pathToFileURL(path.resolve(helper)));
  const tts = await loadTextToSpeech(path.join(model, 'onnx'));
  const style = loadVoiceStyle([path.join(model, 'voice_styles', VOICE + '.json')]);
  const tmp = path.join(os.tmpdir(), 'rota-audio-' + process.pid + '.wav');
  for (const [name, text] of todo) {
    const spoken = text.replace(/ \/ /g, ', ');   // "Evet / Hayır": a pause, not one word
    const r = await tts.call(spoken, 'tr', style, STEPS, SPEED);
    writeWavFile(tmp, r.wav.slice(0, Math.floor(tts.sampleRate * r.duration[0])), tts.sampleRate);
    // Same loudness for every sentence, no silence at the start, mono, small.
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', tmp, '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,loudnorm=I=-16:TP=-1.5:LRA=11,apad=pad_dur=0.15', '-ac', '1', '-ar', '24000', '-b:a', '48k', path.join(out, name + '.mp3')]);
    console.log(name, r.duration[0].toFixed(1) + ' s', text);
  }
  fs.unlinkSync(tmp);
}

const swf = path.join(root, 'sw.js');
const sw = fs.readFileSync(swf, 'utf8');
if (!/const AUDIO = \[/.test(sw)) { console.error('sw.js has no AUDIO list'); process.exit(1); }
const list = [...names.keys()].sort();
fs.writeFileSync(swf, sw.replace(/const AUDIO = \[[^\]]*\];/, 'const AUDIO = [' + list.map((n) => "'" + n + "'").join(', ') + '];'));
const size = fs.readdirSync(out).reduce((a, f) => a + fs.statSync(path.join(out, f)).size, 0);
console.log(todo.length + ' made, ' + list.length + ' in all, ' + Math.round(size / 1024) + ' KB');
