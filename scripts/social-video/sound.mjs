// The soundtrack: bowl at the start, a soft swoosh per camera move, a marimba note per reveal.
//   node sound.mjs <topic>   → sound.wav. Needs ffmpeg. Timings mirror scene.html's.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const KIT = import.meta.dirname, name = process.argv[2], OUT = path.join(KIT, '../cache/social-video', name);
const topic = JSON.parse(fs.readFileSync(path.join(KIT, 'topics', `${name}.json`), 'utf8'));
const R = 48000, INTRO = 2, STEP = 1.7, END_AT = INTRO + 7 * STEP + 2.6, N = Math.round((END_AT + 4.2) * R);
const db = (x) => 10 ** (x / 20);
// Mixed here sample by sample: ffmpeg's own delay-and-mix left a silent gap.
function load(file, filter = 'anull') {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(KIT, 'sounds', file), '-af', filter, '-ac', '2', '-ar', String(R), '-f', 'f32le', 'pipe:1'], { maxBuffer: 1e9 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}

const left = new Float64Array(N), right = new Float64Array(N);
let seed = 7;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
function swoosh(at, length, gain) {
  let a = 0, b = 0, c = 0;
  const first = Math.round(at * R);
  for (let i = 0; i < length * R && first + i < N; i++) {
    if (first + i < 0) continue;
    const u = i / R / length, e = Math.sin(Math.PI * u ** 0.8) ** 2.6, k = 0.018 + 0.05 * e;
    a += k * (noise() - a); c += k * 1.6 * (a - c); b += 0.008 * (c - b);
    left[first + i] += gain * e * (c - b); right[first + i] += gain * e * (c - b);
  }
}
for (let i = 0; i < 8; i++) swoosh(INTRO + i * STEP - 0.22, 1.05, 0.55);
swoosh(END_AT - 0.25, 1.35, 0.6);
for (const [from, to, delay] of [[left, right, 0.113], [right, left, 0.149]]) {
  const k = Math.round(delay * R), dry = from.slice();
  for (let j = 1; j < 5; j++) for (let i = j * k; i < N; i++) (j % 2 ? to : from)[i] += dry[i - j * k] * 0.26 * 0.6 ** (j - 1);
}

const fx = new Float32Array(N * 2);
function put(x, at, peak, offset, length, pan) {
  const s = Math.round(offset * R), n = Math.min(Math.round(length * R), x.length / 2 - s), o = Math.round(at * R);
  let p = 0;
  for (let i = 0; i < n * 2; i++) p = Math.max(p, Math.abs(x[s * 2 + i]));
  for (let i = 0; i < n && o + i < N; i++) {
    const e = Math.min(1, i / 240, (n - i) / 1200);
    for (const c of [0, 1]) fx[(o + i) * 2 + c] += (x[(s + i) * 2 + c] / p) * peak * e * (1 + (c ? pan : -pan));
  }
}
if (topic.gull) {
  const hit = INTRO + 3 * STEP + 1.12;
  put(load('gull-call.mp3'), hit - 0.66, 0.17, 0, 0.3, 0.3);
  put(load('thud.mp3', 'lowpass=f=900'), hit - 0.01, 0.34, 0, 0.3, -0.2);
  put(load('wing-flap.mp3'), hit + 0.05, 0.1, 0, 0.5, -0.3);
  put(load('gull-trill.mp3'), hit + 0.5, 0.15, 0.14, 0.52, -0.4);
}

const SWOOSH_GAIN = 0.4825; // set by ear with the owner
const bowl = load('bowl.flac'), marimba = load('marimba.flac'), mix = new Float32Array(N * 2), bowlAt = 0.1 * R;
let peak = 0;
for (let i = 0; i < N; i++) for (const c of [0, 1]) {
  const j = i * 2 + c, fade = Math.min(1, Math.max(0, (i / R - 1.4) / 0.1));
  const v = (i >= bowlAt ? bowl[(i - bowlAt) * 2 + c] || 0 : 0) + (c ? right : left)[i] * SWOOSH_GAIN * fade + (marimba[j] || 0) * db(7) + fx[j];
  mix[j] = v; peak = Math.max(peak, Math.abs(v));
}
const gain = Math.min(1.15, 0.8 / peak);
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'sound.raw'), Buffer.from(mix.map((v) => v * gain).buffer));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(R), '-ac', '2', '-i', path.join(OUT, 'sound.raw'), path.join(OUT, 'sound.wav')]);
fs.rmSync(path.join(OUT, 'sound.raw'));
console.log('sound.wav', (N / R).toFixed(1), 's, peak', (peak * gain).toFixed(2));
