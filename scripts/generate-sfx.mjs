// node scripts/generate-sfx.mjs catch star   |   node scripts/generate-sfx.mjs --all
// Les prises brutes restent en local pour ajuster le montage sans repayer (--remix).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const output = new URL('../public/audio/', import.meta.url);
const bank = JSON.parse(await readFile(new URL('manifest.json', output), 'utf8'));
const remix = process.argv.includes('--remix');
const ids = process.argv.slice(2).filter(arg => arg !== '--remix');
const all = ids.length === 1 && ids[0] === '--all';
const selected = all ? bank.effects : bank.effects.filter(effect => ids.includes(effect.id));
if (!selected.length || (!all && selected.length !== ids.length)) {
  throw new Error('Préciser --all ou des identifiants du manifeste, séparés par des espaces.');
}
const cache = join(tmpdir(), 'pluie-de-chats-sfx');
await mkdir(cache, { recursive: true });
execFileSync('ffmpeg', ['-version']);

async function generate({ id, prompt, duration }) {
  if (!process.env.ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY manquante');
  const response = await fetch('https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_128', {
    method: 'POST',
    headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: prompt, duration_seconds: duration, model_id: bank.model,
      prompt_influence: bank.promptInfluence,
    }),
    signal: AbortSignal.timeout(90_000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(`${id} — ElevenLabs HTTP ${response.status} (${error?.detail?.status ?? 'erreur API'})`);
  }
  console.log(id, 'character-cost', response.headers.get('character-cost') ?? 'inconnu');
  return Buffer.from(await response.arrayBuffer());
}

for (const effect of selected) {
  const raw = join(cache, effect.id + '.mp3');
  if (!remix) await writeFile(raw, await generate(effect));
  const { stderr } = spawnSync('ffmpeg', ['-i', raw, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  const peak = Number(stderr.match(/max_volume: (-?[\d.]+) dB/)?.[1]);
  if (!Number.isFinite(peak)) throw new Error(`${effect.id} — niveau de crête introuvable`);
  const filters = [
    `volume=${effect.peakDb - peak}dB`,
    'silenceremove=start_periods=1:start_threshold=-47dB:start_duration=0.003:start_silence=0.003',
    'areverse', 'silenceremove=start_periods=1:start_threshold=-50dB:start_duration=0.003:start_silence=0.02',
    'afade=t=in:d=0.018', 'areverse',
  ];
  // L'encodage dans un fichier seekable inscrit le délai de l'encodeur dans
  // l'en-tête MP3. Web Audio peut ainsi supprimer le silence qui précède l'attaque.
  const encoded = join(cache, effect.id + '-mix.mp3');
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-i', raw, '-af', filters.join(','), '-ar', '44100', '-c:a', 'libmp3lame',
    '-b:a', '128k', encoded,
  ]);
  const mp3 = await readFile(encoded);
  if (mp3.length < 1000) throw new Error(`${effect.id} — prise vide ou trop courte`);
  await writeFile(new URL(effect.id + '.mp3', output), mp3);
}
