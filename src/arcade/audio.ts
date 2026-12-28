import type { Weapon } from '../sim/flight';
import { id as track, duration, pad } from './music.json';

const effects = ['click', 'catch', 'star', 'bomb', 'nova', 'ready'] as const;
type Effect = typeof effects[number];

let context: AudioContext | undefined;
let enabled = true;
let generation = 0;
const samples = new Map<string, Promise<AudioBuffer | null>>();
const active = new Set<AudioScheduledSourceNode>();
const lastPlayed = new Map<Effect, number>();

async function load(ctx: AudioContext, id: string): Promise<AudioBuffer | null> {
  try {
    const response = await fetch(`${import.meta.env.BASE_URL}audio/${id}.mp3`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await ctx.decodeAudioData(await response.arrayBuffer());
  } catch (error) {
    // Un échec réseau reste local à cet effet. Le prochain geste relancera le chargement.
    samples.delete(id);
    console.warn(`Son indisponible (${id})`, error);
    return null;
  }
}

const levels = { menu: .35, playing: .48, shop: .3, paused: .12, over: .28, hidden: 0 };
type MusicState = keyof typeof levels;
let state: MusicState = 'menu';
let musicEnabled = true;
let music: { source: AudioBufferSourceNode; gain: GainNode; origin: number } | undefined;
let playhead = 0;

function mix(): void {
  const ctx = context;
  if (!ctx) return;
  if (!musicEnabled || state === 'hidden') {
    if (music) {
      playhead = (ctx.currentTime - music.origin) % duration;
      music.gain.gain.setTargetAtTime(0, ctx.currentTime, .005);
      music.source.stop(ctx.currentTime + .03);
      music = undefined;
    }
    return;
  }
  if (music) {
    music.gain.gain.setTargetAtTime(levels[state], ctx.currentTime, .065);
    return;
  }
  if (!samples.has(track)) samples.set(track, load(ctx, track));
  void samples.get(track)!.then(buffer => {
    if (!buffer || music || !musicEnabled || state === 'hidden') return;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.loop = true;
    // Les marges contiennent les extrémités opposées de la boucle. Le délai
    // d'encodage éventuel du décodeur ne peut donc introduire de blanc.
    source.loopStart = pad;
    source.loopEnd = pad + duration;
    source.connect(gain).connect(ctx.destination);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.setTargetAtTime(levels[state], now, .026);
    music = { source, gain, origin: now - playhead };
    source.start(now, pad + playhead);
  });
}

export function setMusicEnabled(on: boolean): void {
  musicEnabled = on;
  mix();
}

export function setMusicState(next: MusicState): void {
  state = next;
  mix();
}

export function unlockAudio(): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    if (context.state !== 'running') void context.resume().catch(() => {});
    for (const id of effects) {
      if (!samples.has(id)) samples.set(id, load(context, id));
    }
    mix();
  } catch {
    // Certains navigateurs bloquent le contexte, même après une interaction.
  }
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  if (on) return;
  generation++;
  for (const source of active) source.stop();
  active.clear();
  lastPlayed.clear();
}

// Des impulsions courtes et discrètes laissent la place aux sons de sauvetage.
const shots = {
  cannon: [680, 185, .082],
  spread: [420, 112, .13],
  laser: [1320, 195, .2],
  rocket: [84, 380, .24],
} as const;

export function playShot(weapon: Weapon): void {
  const ctx = context;
  if (!ctx || !enabled || ctx.state !== 'running') return;
  const [start, end, length] = shots[weapon];
  const pulse = ctx.createOscillator(), volume = ctx.createGain();
  const t = ctx.currentTime;
  pulse.type = weapon === 'spread' || weapon === 'rocket' ? 'triangle' : 'sine';
  pulse.frequency.setValueAtTime(start, t);
  pulse.frequency.exponentialRampToValueAtTime(end, t + length);
  volume.gain.setValueAtTime(0, t);
  volume.gain.linearRampToValueAtTime(.048, t + .004);
  volume.gain.exponentialRampToValueAtTime(.0001, t + length);
  pulse.connect(volume).connect(ctx.destination);
  active.add(pulse);
  pulse.onended = () => active.delete(pulse);
  pulse.start(t);
  pulse.stop(t + length);
}

export function playSound(id: Effect, level = 1): void {
  const ctx = context, sample = samples.get(id);
  if (!enabled || !ctx || !sample) return;
  const request = generation, start = performance.now();
  void sample.then(buffer => {
    if (!buffer || request !== generation || performance.now() - start > 250) return;
    // Les jumeaux et la supernova peuvent envoyer plusieurs prises au même tick.
    const last = lastPlayed.get(id) ?? -Infinity;
    if (ctx.currentTime - last < 0.045) return;
    lastPlayed.set(id, ctx.currentTime);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    if (id === 'catch') source.playbackRate.value = 0.94 + Math.random() * 0.2;
    if (level === 1) source.connect(ctx.destination);
    else {
      const volume = ctx.createGain();
      volume.gain.value = level;
      source.connect(volume).connect(ctx.destination);
    }
    active.add(source);
    source.onended = () => active.delete(source);
    source.start();
  });
}
