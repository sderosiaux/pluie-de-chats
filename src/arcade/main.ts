import { DT, TICK_HZ } from '../sim/constants';
import { clampTarget, createFlight, drainFlightEvents, equip, resizeFlight, stepFlight } from '../sim/flight';
import type { Flight, FlightInput } from '../sim/flight';
import { SkyScene, viewport } from './scene';
import { playShot, playSound, setMusicEnabled, setMusicState, setSoundEnabled, unlockAudio } from './audio';
import { earn, firstStop, loadout, openShop } from './shop';
import { read, write } from './storage';
import { button, clearHud, count, feedback, get, hideTip, novaTaught, showLosses, showTip, updateHud, updateOverlay } from './hud';

const panel = get<HTMLDialogElement>('panel');
const armory = get<HTMLDialogElement>('armory');
const music = button('music');
const canvas = get<HTMLCanvasElement>('stage');
const play = button('play'), action = button('action'), back = button('back');
const full = button('full'), sound = button('sound'), pause = button('pause');
const shopFlight = button('shop-flight');
const menu = get('menu'), flight = get('flight');
const input: FlightInput = {};
const keys = new Set<string>();
const RECORD = 'pluie-de-chats:record';
const MUSIC = 'pluie-de-chats:musique';
const SOUND = 'pluie-de-chats:son';
const reduced = matchMedia('(prefers-reduced-motion: reduce)');

function readBest(): number {
  const n = Number(read(RECORD));
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

let best = readBest();
let audible = read(SOUND) !== 'off';
let musical = read(MUSIC) !== 'off';
let scene: SkyScene | undefined;
let run: Flight | undefined;
type ShopOrigin = 'menu' | 'playing' | 'paused' | 'over';
type Mode = ShopOrigin | 'shop' | 'help' | 'unavailable';
let mode: Mode = 'menu';
let shopOrigin: ShopOrigin = 'menu';
let animation = 0;
let previous: number | undefined;
let accumulator = 0;
let endDelay = 0;
let slow = 0;
let steered = false;
// Un seul doigt pilote. Tous peuvent déclencher la supernova d'un toucher bref.
let pilot: { id: number; x: number; y: number; moved: boolean } | undefined;
const touches = new Map<number, { x: number; y: number; start: number; still: boolean }>();

function changeMode(next: Mode): void {
  mode = next;
  setMusicState(document.hidden ? 'hidden' : next === 'help' || next === 'unavailable' ? 'menu' : next);
  const audioBar = get('pause-audio');
  audioBar.hidden = mode !== 'paused';
  if (mode === 'paused') audioBar.append(music, sound);
  else if (music.parentElement === audioBar) full.parentElement!.prepend(music, sound);
}

function setMusic(on: boolean): void {
  setMusicEnabled(on);
  musical = on;
  music.setAttribute('aria-pressed', String(on));
  music.title = on ? 'Couper la musique' : 'Activer la musique';
  music.querySelector('use')!.setAttribute('href', on ? '#tune' : '#silent');
}

function setSound(on: boolean): void {
  setSoundEnabled(on);
  audible = on;
  sound.setAttribute('aria-pressed', String(on));
  sound.title = on ? 'Couper les bruitages' : 'Activer les bruitages';
  sound.querySelector('use')!.setAttribute('href', on ? '#loud' : '#muted');
}

function switchScreen(inGame: boolean): void {
  menu.hidden = inGame;
  flight.hidden = !inGame;
  pause.hidden = shopFlight.hidden = !inGame;
  full.hidden = inGame || !document.fullscreenEnabled;
}

function resetInput(): void {
  keys.clear();
  pilot = undefined;
  touches.clear();
  input.dx = input.dy = 0;
  input.target = undefined;
  input.nova = false;
}

function home(): void {
  panel.close();
  changeMode('menu');
  run = undefined;
  scene?.reset();
  resetInput();
  clearHud();
  get('best').textContent = count(best);
  switchScreen(false);
  play.focus({ preventScroll: true });
}

function modal(kind: 'help' | 'paused' | 'over' | 'unavailable'): void {
  cancelAnimationFrame(animation);
  changeMode(kind);
  resetInput();
  const [title, label] = {
    paused: ['En pause', 'Reprendre'],
    over: ['Fin du vol', 'Rejouer'],
    help: ['Comment jouer ?', 'Jouer'],
    unavailable: ['Vol indisponible', 'Réessayer'],
  }[kind];
  get('heading').textContent = title;
  get('rules').hidden = kind !== 'help';
  get('results').hidden = kind !== 'over';
  button('shop-panel').hidden = kind !== 'over' && kind !== 'paused';
  get('message').hidden = kind !== 'unavailable';
  action.textContent = label;
  back.textContent = kind === 'help' ? 'Fermer' : 'Retour à l’accueil';
  if (!panel.open) panel.showModal();
  action.focus({ preventScroll: true });
}

function finish(s: Flight): void {
  best = Math.max(readBest(), best);
  const record = s.score > best;
  if (record) {
    best = s.score;
    write(RECORD, String(best));
  }
  get('total').textContent = count(s.score);
  get('personal-best').textContent = record ? 'Nouveau record !' : 'Record • ' + count(best);
  get('income').textContent = '+' + count(s.coins);
  get('kills').textContent = String(s.kills);
  get('rescues').textContent = String(s.caught);
  get('streak').textContent = String(s.bestCombo);
  get('level').textContent = String(s.wave);
  showLosses(s.lostLives);
  modal('over');
}

function resume(): void {
  panel.close();
  changeMode('playing');
  const { weapon, level } = loadout();
  if (run) equip(run, weapon, level);
  previous = undefined;
  canvas.focus({ preventScroll: true });
  animation = requestAnimationFrame(frame);
}

function start(): void {
  panel.close();
  resetInput();
  clearHud();
  switchScreen(true);
  try {
    scene ??= new SkyScene(canvas);
    scene.reset();
    scene.resize();
    run = createFlight(viewport().width, crypto.getRandomValues(new Uint32Array(1))[0]);
    const { weapon, level } = loadout();
    equip(run, weapon, level);
    scene.render(run, 0);
  } catch (error) {
    console.error(error);
    run = undefined;
    get('message').textContent = 'Le rendu 3D nécessite WebGL 2. Active l’accélération graphique du navigateur et réessaie.';
    switchScreen(false);
    modal('unavailable');
    return;
  }
  steered = false;
  accumulator = endDelay = slow = 0;
  updateHud(run);
  updateOverlay(run);
  showTip();
  resume();
}

function pauseGame(): void {
  if (mode !== 'playing' || !run) return;
  if (run.ended) finish(run);
  else modal('paused');
}

function shop(wave?: number): void {
  if (mode === 'shop' || mode === 'unavailable' || mode === 'help' || (mode === 'playing' && run?.ended)) return;
  shopOrigin = mode;
  cancelAnimationFrame(animation);
  resetInput();
  panel.close();
  changeMode('shop');
  const labels = { menu: 'Jouer', playing: 'Reprendre', paused: 'Reprendre', over: 'Rejouer' };
  openShop(wave ? `Vague ${wave}` : labels[shopOrigin], wave);
}

function leaveShop(launch: boolean): void {
  armory.close();
  if (shopOrigin === 'playing' || (shopOrigin === 'paused' && launch)) resume();
  else if (launch) start();
  else if (shopOrigin === 'menu') changeMode('menu');
  else modal(shopOrigin);
}

for (const id of ['shop-menu', 'shop-flight', 'shop-panel']) button(id).onclick = () => shop();
button('launch').onclick = () => leaveShop(true);
button('close-shop').onclick = () => leaveShop(false);
armory.oncancel = e => {
  e.preventDefault();
  leaveShop(false);
};

function frame(now: number): void {
  if (mode !== 'playing' || !run || !scene) return;
  const dt = previous === undefined ? 0 : Math.min(.1, (now - previous) / 1000);
  previous = now;
  slow = Math.max(0, slow - dt);
  accumulator += dt * (slow > 0 ? .42 : 1);
  const s = run;
  const { coins, wave, nextShotTick } = s;
  while (accumulator >= DT && !s.ended) {
    stepFlight(s, input);
    input.nova = false;
    accumulator -= DT;
  }
  if (nextShotTick !== s.nextShotTick) playShot(s.weapon);
  if (s.coins > coins) earn(s.coins - coins);
  if (s.events.length) {
    const events = drainFlightEvents(s);
    for (const event of events) {
      scene.event(event);
      if (!reduced.matches && (event.type === 'bomb' || event.type === 'nova')) slow = .25;
      // La première charge laisse le temps d'apprendre le geste.
      if (event.type === 'ready' && !novaTaught()) slow = 2.5;
    }
    feedback(events);
    updateHud(s);
  }
  if (input.target || input.dx || input.dy) steered = true;
  if (steered || s.tick > TICK_HZ * 3) hideTip();
  updateOverlay(s);
  scene.render(s, dt);
  if (!s.ended && steered && s.wave !== wave && firstStop()) return shop(s.wave);
  if (s.ended) {
    endDelay += dt;
    if (endDelay >= .68) return finish(s);
  }
  animation = requestAnimationFrame(frame);
}

function aim(e: PointerEvent): void {
  const { unit, w, centerY } = viewport();
  input.target = { x: (e.clientX - w / 2) / unit, y: (centerY - e.clientY) / unit };
}

canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', e => {
  if (mode !== 'playing') return;
  canvas.setPointerCapture(e.pointerId);
  if (e.pointerType === 'mouse') {
    if (!keys.size) aim(e);
    if (e.button === 0) input.nova = true;
    return;
  }
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY, start: e.timeStamp, still: true });
  if (pilot || keys.size) return;
  pilot = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  input.target = undefined;
});
canvas.addEventListener('pointermove', e => {
  if (mode !== 'playing' || !run) return;
  if (e.pointerType === 'mouse') {
    if (!keys.size) aim(e);
    return;
  }
  // Un doigt pressé tremble : le toucher tolère plus d'écart que le pilotage.
  const contact = touches.get(e.pointerId);
  if (contact && Math.hypot(e.clientX - contact.x, e.clientY - contact.y) > 12) contact.still = false;
  if (pilot?.id !== e.pointerId || keys.size) return;
  // Le doigt peut repartir de n'importe où, même au bord de l'écran.
  const dx = e.clientX - pilot.x, dy = e.clientY - pilot.y;
  if (!pilot.moved && Math.hypot(dx, dy) < 4) return;
  const { unit } = viewport();
  const from = input.target ?? run.ship;
  input.target = clampTarget(run, from.x + dx * 1.3 / unit, from.y - dy * 1.15 / unit);
  pilot.moved = true;
  pilot.x = e.clientX;
  pilot.y = e.clientY;
});
canvas.addEventListener('pointerup', e => {
  const contact = touches.get(e.pointerId);
  const steering = pilot?.id === e.pointerId ? pilot : undefined;
  if (contact?.still && e.timeStamp - contact.start < 300) {
    if (run?.charge === 100) input.nova = true;
    else if (steering && !steering.moved && !keys.size) aim(e);
  }
  if (steering) pilot = undefined;
});
canvas.addEventListener('lostpointercapture', e => {
  touches.delete(e.pointerId);
  if (pilot?.id === e.pointerId) {
    pilot = undefined;
    input.target = undefined;
  }
});

const directions = {
  left: ['ArrowLeft', 'a', 'q'], right: ['ArrowRight', 'd'],
  up: ['ArrowUp', 'w', 'z'], down: ['ArrowDown', 's'],
};
const held = (names: string[]) => Number(names.some(k => keys.has(k)));
function direction(e: KeyboardEvent): void {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (!Object.values(directions).some(names => names.includes(key))) return;
  e.preventDefault();
  if (e.type === 'keydown') {
    keys.add(key);
    input.target = undefined;
  } else keys.delete(key);
  input.dx = held(directions.right) - held(directions.left);
  input.dy = held(directions.up) - held(directions.down);
}
window.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (mode === 'menu' && e.target === document.body && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    if (!e.repeat) play.click();
    return;
  }
  if (mode !== 'playing') return;
  if (e.key === 'Escape' || e.key === 'p') {
    e.preventDefault();
    if (!e.repeat) pauseGame();
  } else if (e.key.toLowerCase() === 'b') {
    e.preventDefault();
    if (!e.repeat) shop();
  } else if (e.key === ' ') {
    e.preventDefault();
    if (!e.repeat) input.nova = true;
  } else direction(e);
});
window.addEventListener('keyup', e => { if (mode === 'playing') direction(e); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseGame();
  changeMode(mode);
});
window.addEventListener('blur', pauseGame);
window.addEventListener('resize', () => {
  if (run && scene) {
    resetInput();
    scene.resize();
    resizeFlight(run, viewport().width);
    updateOverlay(run);
    scene.render(run, 0);
  }
});
canvas.addEventListener('webglcontextlost', () => {
  if (mode === 'menu' || mode === 'help') return;
  armory.close();
  pauseGame();
  get('message').textContent = 'Le navigateur a interrompu la 3D. Recharge la page pour relancer le jeu.';
  modal('unavailable');
  action.textContent = 'Recharger';
});
document.addEventListener('click', e => {
  if (e.target instanceof Element && e.target.closest('button:not(#sound):not(#music)')) {
    unlockAudio();
    playSound('click');
  }
}, true);
play.onclick = start;
pause.onclick = pauseGame;
button('help').onclick = () => modal('help');
action.onclick = () => {
  if (mode === 'paused') resume();
  else if (mode === 'unavailable') location.reload();
  else start();
};
back.onclick = home;
panel.oncancel = e => {
  e.preventDefault();
  if (mode === 'paused') {
    unlockAudio();
    resume();
  } else home();
};
music.onclick = () => {
  setMusic(!musical);
  unlockAudio();
  write(MUSIC, musical ? 'on' : 'off');
};
sound.onclick = () => {
  setSound(!audible);
  unlockAudio();
  if (audible) playSound('click');
  write(SOUND, audible ? 'on' : 'off');
};
full.onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch { full.hidden = true; }
};
document.addEventListener('fullscreenchange', () => {
  const wide = !!document.fullscreenElement;
  full.title = wide ? 'Quitter le plein écran' : 'Plein écran';
  full.setAttribute('aria-label', full.title);
  full.querySelector('use')!.setAttribute('href', wide ? '#shrink' : '#expand');
});
window.addEventListener('storage', e => {
  if (e.key === MUSIC) setMusic(read(MUSIC) !== 'off');
  if (e.key === SOUND) setSound(read(SOUND) !== 'off');
  if (e.key === RECORD) {
    best = Math.max(best, readBest());
    get('best').textContent = count(best);
  }
});

for (const [x, y, size] of [[7, 26, 1.1], [35, 12, .75], [46, 18, 1], [4, 54, .7], [39, 64, 1.3],
  [43, 69, .56], [14, 66, .9], [53, 8, .68], [77, 9, 1], [92, 74, .7], [98, 40, .9], [66, 81, .92]]) {
  const star = document.createElement('i');
  star.style.cssText = `left:${x}%;top:${y}%;font-size:${size}em;animation-delay:-${x % 5}s`;
  get('sparkles').append(star);
}
setSound(audible);
setMusic(musical);
get('best').textContent = count(best);
switchScreen(false);

if (import.meta.env.VITE_DEBUG === '1') {
  Object.assign(window, { __flight: () => run && structuredClone(run), __viewport: viewport });
}
