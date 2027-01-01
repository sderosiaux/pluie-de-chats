import { NOVA_PULL } from './timing';
import type { Flight, FlightEvent, Weapon } from '../sim/flight';
import { id as track, duration, pad } from './music.json';

const effects = ['click', 'star', 'bomb', 'nova', 'ready'] as const;
type Effect = typeof effects[number] | 'catch';

// Dans l'ordre des robes. Le début de chaque prise est calé sur l'attaque
// du miaulement et les niveaux tiennent compte du timbre de chaque chat.
const meows = [
  { id: 'catch-trill',  pitch: .98, offset: .012, volume: 1,   treble: -2 },
  { id: 'catch-maow',   pitch: .84, offset: .032, volume: .73, treble: -4 },
  { id: 'catch-chirp',  pitch: .91, offset: .022, volume: .88, treble: -3 },
  { id: 'catch-murmur', pitch: .94, offset: .056, volume: .94, treble: -2 },
  { id: 'catch',        pitch: .68, offset: .015, volume: .92, treble: -6 },
];
const recentMeows: typeof meows = [];
const clips = [...effects, ...meows.map(voice => voice.id)];

let context: AudioContext | undefined;
let enabled = true;
let generation = 0;
const samples = new Map<string, Promise<AudioBuffer | null>>();
const active = new Set<AudioScheduledSourceNode>();
const nextAllowed = new Map<string, number>();
let sounds: GainNode | undefined;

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
let music: {
  source: AudioBufferSourceNode; gain: GainNode; origin: number;
  body: BiquadFilterNode; air: BiquadFilterNode; echo: GainNode; duck: GainNode;
} | undefined;
// Attaque de grosse caisse mesurée dans la boucle de 128 temps de Ciel en fête.
const beat = duration / 128, downbeat = .11;
let heat = 0, boss = false, playhead = 0;

function arrange(ctx: AudioContext) {
  if (!music) return;
  const t = ctx.currentTime;
  const playing = state === 'playing';
  const drive = playing ? heat : 0;
  const battle = playing && boss;
  music.gain.gain.setTargetAtTime(levels[state] - .06 * drive, t, .065);
  music.body.gain.setTargetAtTime((battle ? 3.2 : 0) + drive * 1.7, t, .21);
  music.air.gain.setTargetAtTime(playing ? drive * 4 - 1 : -3, t, .24);
  music.echo.gain.setTargetAtTime(playing ? (battle ? .14 : .085) * drive : 0, t, .25);
}

export function mixFlight(s: Flight) {
  const next = (s.multiplier - 1) / 4;
  const duel = s.drones.some(d => d.boss);
  if (next === heat && duel === boss) return;
  heat = next;
  boss = duel;
  if (context) arrange(context);
}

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
    arrange(ctx);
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
    const body = ctx.createBiquadFilter(), air = ctx.createBiquadFilter();
    body.type = 'lowshelf';
    body.frequency.value = 165;
    air.type = 'highshelf';
    air.frequency.value = 3800;
    const echo = ctx.createGain(), delay = ctx.createDelay(), duck = ctx.createGain();
    echo.gain.value = 0;
    delay.delayTime.value = beat * .75;
    source.connect(body).connect(air).connect(gain).connect(duck).connect(ctx.destination);
    air.connect(delay).connect(echo).connect(gain);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    music = { source, gain, body, air, echo, duck, origin: now - playhead };
    arrange(ctx);
    source.start(now, pad + playhead);
  });
}

export function setMusicEnabled(on: boolean): void {
  musicEnabled = on;
  mix();
}

export function setMusicState(next: MusicState): void {
  if (context && next !== 'playing') {
    for (const bus of [sounds, music?.duck]) {
      bus?.gain.cancelScheduledValues(context.currentTime);
      bus?.gain.setTargetAtTime(1, context.currentTime, .01);
    }
    if (state === 'playing') stopSounds();
  }
  state = next;
  mix();
}

export function unlockAudio(): void {
  if (typeof AudioContext === 'undefined') return;
  try {
    context ??= new AudioContext({ latencyHint: 'interactive' });
    if (!sounds) {
      sounds = context.createGain();
      sounds.connect(context.destination);
    }
    if (context.state !== 'running') void context.resume().catch(() => {});
    for (const id of clips) {
      if (!samples.has(id)) samples.set(id, load(context, id));
    }
    mix();
  } catch {
    // Certains navigateurs bloquent le contexte, même après une interaction.
  }
}

export function setSoundEnabled(on: boolean): void {
  enabled = on;
  if (!on) stopSounds();
}

function stopSounds() {
  generation++;
  for (const source of active) source.stop();
  active.clear();
  nextAllowed.clear();
}

// N'écarter que les prises effectivement entendues. La robe reste prioritaire
// sauf si elle ferait répéter l'un des deux derniers miaulements.
function chooseMeow(coat: number) {
  const available = meows.filter(voice => samples.has(voice.id));
  const fresh = available.filter(voice => !recentMeows.includes(voice));
  if (fresh.includes(meows[coat])) return meows[coat];
  if (fresh.length) return fresh[Math.floor(Math.random() * fresh.length)];
  return recentMeows.find(voice => available.includes(voice));
}

interface Voice {
  volume?: number;
  rate?: number;
  pan?: number;
  delay?: number;
  group?: string;
  coat?: number;
}

export function playSound(id: Effect, { volume = 1, rate = 1, pan = 0, delay = 0, group = id, coat = 0 }: Voice = {}): void {
  const ctx = context, output = sounds;
  if (!enabled || !ctx || !output) return;
  const voice = id === 'catch' ? chooseMeow(coat) : undefined;
  const sample = samples.get(voice?.id ?? id);
  if (!sample) return;
  const request = generation, start = ctx.currentTime;
  void sample.then(buffer => {
    if (!buffer || request !== generation || ctx.currentTime - start > .25) return;
    const when = Math.max(ctx.currentTime, start + delay);
    if (when < (nextAllowed.get(group) ?? 0)) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const level = ctx.createGain();
    const offset = voice?.offset ?? 0;
    const speed = voice ? voice.pitch * (.97 + Math.random() * .06) : rate;
    source.playbackRate.value = speed;
    if (voice) {
      recentMeows.push(voice);
      if (recentMeows.length > 2) recentMeows.shift();
      const warmth = ctx.createBiquadFilter();
      warmth.type = 'highshelf';
      warmth.frequency.value = 2000;
      warmth.gain.value = voice.treble;
      source.connect(warmth).connect(level);
      level.gain.setValueAtTime(0, when);
      level.gain.linearRampToValueAtTime(volume * voice.volume, when + .008);
    } else {
      level.gain.value = volume;
      source.connect(level);
    }
    // Même un miaulement grave et long doit finir avant le suivant.
    nextAllowed.set(group, when + (voice ? Math.max(.4, (buffer.duration - offset) / speed) : .042));
    if (pan && ctx.createStereoPanner) {
      const space = ctx.createStereoPanner();
      space.pan.value = Math.max(-.8, Math.min(.8, pan));
      level.connect(space).connect(output);
    } else level.connect(output);
    active.add(source);
    source.onended = () => active.delete(source);
    source.start(when, offset);
  });
}

// Prises locales réutilisées à des vitesses différentes. Le tir automatique
// reste sous le niveau des sauvetages et des avertissements.
export function playShot(weapon: Weapon, pan: number, level: number): void {
  const pitch = 1 + .025 * (level - 1) + (Math.random() - .5) * .065;
  const group = 'shot';
  switch (weapon) {
    case 'cannon':
      playSound('click', { group, pan, rate: 1.56 * pitch, volume: .42 });
      break;
    case 'spread':
      for (const side of [-1, 1]) {
        playSound('click', { group: group + side, pan: pan + side * .21, rate: (.98 + .11 * side) * pitch,
          volume: .38, delay: side < 0 ? 0 : .018 });
      }
      break;
    case 'tesla':
      playSound('click', { group, pan, rate: 2.08 * pitch, volume: .38 });
      playSound('star', { group: 'spark', pan, rate: 1.92 * pitch, volume: .16, delay: .015 });
      break;
    case 'laser':
      playSound('ready', { group, pan, rate: 1.72 * pitch, volume: .22 });
      break;
    case 'boomerang':
      playSound('ready', { group, pan, rate: 1.18 * pitch, volume: .24 });
      break;
    case 'rocket':
      playSound('bomb', { group, pan, rate: 1.75 * pitch, volume: .12 });
      playSound('ready', { group: 'ignition', pan, rate: .67 * pitch, volume: .14, delay: .035 });
      break;
  }
}

function supernova() {
  if (!context) return;
  const now = context.currentTime;
  const release = now + NOVA_PULL;
  for (const bus of [sounds, music?.duck]) {
    if (!bus) continue;
    const gain = bus.gain;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(1, now);
    gain.linearRampToValueAtTime(0, release - .1);
    if (bus === music?.duck && music) {
      const origin = music.origin + downbeat;
      const beatIn = origin + beat * Math.ceil((release + .18 - origin) / beat);
      gain.setValueAtTime(0, beatIn - .025);
      gain.linearRampToValueAtTime(1, beatIn);
    } else gain.setValueAtTime(1, release);
  }
  playSound('nova', { delay: NOVA_PULL, volume: .91 });
}

export function soundEvents(events: FlightEvent[], width: number) {
  const novaEvent = events.find(e => e.type === 'nova');
  if (novaEvent && (!novaEvent.core || novaEvent.core === 'nova')) return supernova();
  if (novaEvent?.core === 'chrono') {
    playSound('ready', { group: 'chrono1', rate: .82, volume: .75 });
    playSound('star', { group: 'chrono2', rate: 1.5, volume: .5, delay: .08 });
  } else if (novaEvent?.core === 'pulsar') {
    playSound('nova', { group: 'pulsar1', rate: 1.32, volume: .65 });
    for (const [i, r] of [1, 1.25, 1.5].entries()) {
      playSound('star', { group: 'pulsar-chime' + i, rate: r, volume: .42, delay: .05 + i * .06 });
    }
  }
  for (const e of events) {
    if (!('x' in e)) continue;
    const pan = 1.25 * e.x / width;
    const variation = 1 + (Math.random() - .5) * .075;
    switch (e.type) {
      case 'catch': {
        const volume = e.late ? .94 : e.by === 'ship' ? .88 : .74;
        playSound('catch', { coat: e.variant, pan, volume });
        if (e.twin) {
          for (const ratio of [1, 1.25, 1.5]) {
            playSound('star', { group: 'duo' + ratio, rate: ratio, volume: .29, pan, delay: .18 });
          }
        } else if (e.bubbled) {
          playSound('click', { group: 'pop', rate: 2.15 * variation, volume: .38, pan });
          playSound('star', { group: 'bubble', rate: 1.72 * variation, volume: .36, pan, delay: .05 });
        } else if (e.comet) {
          playSound('star', { group: 'comet1', rate: 1.34 * variation, volume: .34, pan, delay: .04 });
          playSound('star', { group: 'comet2', rate: 1.68 * variation, volume: .32, pan, delay: .11 });
        } else if (e.late || e.promoted) {
          playSound('star', { group: 'tier', rate: variation, volume: .5, pan, delay: .07 });
        }
        break;
      }
      case 'arc':
        playSound('click', { group: 'arc', rate: 2.25 * variation, volume: .26, pan });
        break;
      case 'shield':
        playSound(e.ready ? 'ready' : 'star', { group: 'shield', rate: e.ready ? 1.3 : .88, volume: .62, pan });
        break;
      case 'pop':
        playSound('click', { group: 'pop', rate: 2.15 * variation, volume: .42, pan });
        playSound('star', { group: 'pop-chime', rate: 1.85 * variation, volume: .26, pan, delay: .02 });
        break;
      case 'impact':
        if (e.damage === 0) playSound('click', { group: 'deflect', rate: 2.38 * variation, pan, volume: .3 });
        else playSound('click', { group: 'impact', rate: .76 * variation, pan, volume: .35 + .1 * e.damage });
        break;
      case 'kill':
        playSound('bomb', { group: 'kill', rate: e.variant ? .76 : 1.14 * variation, volume: e.variant ? .88 : .56, pan });
        if (e.variant) playSound('bomb', { group: 'cascade', rate: 1.32, volume: .42, pan, delay: .18 });
        break;
      case 'graze': playSound('star', { group: 'graze', rate: 1.65 * variation, volume: .45, pan }); break;
      case 'star': playSound('star', { rate: variation, pan }); break;
      case 'ready': playSound('ready'); break;
      case 'blast': playSound('bomb', { group: 'blast', volume: .26, rate: 1.28 * variation, pan }); break;
      case 'bomb':
        if (e.damage) playSound('bomb', { pan, rate: .92 * variation });
        break;
    }
  }
}
