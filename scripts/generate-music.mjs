// --generate appelle Lyria une fois. --remix réutilise la prise locale sans frais.
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = new URL('../public/audio/', import.meta.url);
const metadata = new URL('../src/arcade/music.json', import.meta.url);
const track = JSON.parse(await readFile(metadata, 'utf8'));
const source = join(tmpdir(), `pluie-de-chats-${track.id}.wav`);

async function generate() {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY manquante');
  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json', 'Api-Revision': '2026-05-20',
      'x-goog-api-key': process.env.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      model: track.model, input: track.prompt, store: false,
      response_format: { type: 'audio', mime_type: 'audio/wav' },
    }),
    signal: AbortSignal.timeout(300_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(`Lyria HTTP ${response.status} (${result.error?.code})`);
  const audio = result.steps?.flatMap(step => step.content ?? []).find(c => c.type === 'audio');
  if (!audio?.data) throw new Error(`Piste absente (${result.status})`);
  await writeFile(source, Buffer.from(audio.data, 'base64'));
  console.log('Prise', source, audio.mime_type);
}

if (!['--generate', '--remix'].includes(process.argv[2])) throw new Error('Préciser --generate ou --remix');
execFileSync('ffmpeg', ['-version']);
if (process.argv[2] === '--generate') await generate();

// Les refrains de cette prise commencent à 15 et 75 secondes. En cas de nouvelle
// génération, recaler start et duration sur les reprises avant de relancer --remix.
const rate = 48000, channels = 2;
const frames = Math.round(track.duration * rate);
const pad = Math.round(track.pad * rate);
const blend = Math.round(.07 * rate);
const decoded = execFileSync('ffmpeg', [
  '-v', 'error', '-ss', String(track.start), '-i', source,
  '-t', String(track.duration + .1), '-ac', String(channels), '-ar', String(rate), '-f', 'f32le', '-',
], { maxBuffer: 100 << 20 });
const samples = new Float32Array(decoded.buffer, decoded.byteOffset, decoded.byteLength / 4);
if (samples.length < channels * (frames + blend)) throw new Error('Prise trop courte pour cette boucle');

// Le fondu se termine avant le coup de grosse caisse. Le raccord est la vraie
// suite du dernier échantillon, y compris pour les décodeurs qui gardent le délai MP3.
for (let i = 0; i < blend; i++) {
  const t = Math.PI / 2 * i / blend;
  for (let ch = 0; ch < channels; ch++) {
    const at = i * channels + ch;
    samples[at] = samples[at] * Math.sin(t) + samples[at + frames * channels] * Math.cos(t);
  }
}
const loop = new Float32Array((frames + 2 * pad) * channels);
loop.set(samples.subarray((frames - pad) * channels, frames * channels));
loop.set(samples.subarray(0, frames * channels), pad * channels);
loop.set(samples.subarray(0, pad * channels), (frames + pad) * channels);
const input = Buffer.from(loop.buffer);
const args = ['-hide_banner', '-nostats', '-f', 'f32le', '-ar', String(rate), '-ac', String(channels), '-i', '-'];
const report = spawnSync('ffmpeg', [...args, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { input }).stderr.toString();
const lufs = Number(report.match(/Integrated loudness:\s+I:\s+(-?[\d.]+) LUFS/)?.[1]);
const peak = Number(report.match(/True peak:\s+Peak:\s+(-?[\d.]+)/)?.[1]);
const gain = Math.min(-16 - lufs, -2 - peak);
if (!Number.isFinite(gain)) throw new Error('Mesure du volume impossible');
const target = fileURLToPath(new URL(`${track.id}.mp3`, folder));
execFileSync('ffmpeg', [...args, '-af', `volume=${gain}dB`, '-c:a', 'libmp3lame', '-b:a', '160k', '-y', target], { input });
console.log(track.id, track.duration, 's', 'gain', gain.toFixed(1), 'dB');
