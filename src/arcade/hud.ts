import { TICK_HZ } from '../sim/constants';
import { EXIT, type DamageCause, type Flight, type FlightEvent } from '../sim/flight';
import { playSound } from './audio';
import { read, write } from './storage';
import { viewport } from './scene';

export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const button = (id: string) => get<HTMLButtonElement>(id);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const gauge = get('gauge'), call = get('call');
const NOVA = 'pluie-de-chats:nova';
let taught = read(NOVA) === '1';
let callWidth = 0;
export const novaTaught = () => taught;
const score = get('score'), combo = get('combo'), tip = get('tip');
const points = get('points'), banner = get('banner');
const hearts = get('lives');
const loss = get('loss'), warnings = get('warnings');
const damageLabels = {
  miss: ['Chaton manqué', 'chaton manqué', 'chatons manqués'],
  bomb: ['Bombe heurtée', 'bombe', 'bombes'],
  drone: ['Choc avec un drone', 'drone', 'drones'],
  boss: ['Choc avec le boss', 'boss', 'boss'],
} satisfies Record<DamageCause, string[]>;
const touch = matchMedia('(pointer: coarse)');
const format = new Intl.NumberFormat('fr-FR');
export const count = (value: number) => format.format(value);
let bannerTimer: number;
let fading: Animation | undefined;

export function clearHud(): void {
  clearTimeout(bannerTimer);
  fading?.cancel();
  points.replaceChildren();
  loss.hidden = true;
  warnings.replaceChildren();
  banner.textContent = '';
  tip.textContent = '';
}

export function showLosses(causes: DamageCause[]): void {
  get('causes').textContent = Array.from(new Set(causes), cause => {
    const n = causes.filter(c => c === cause).length;
    return n + ' ' + damageLabels[cause][n === 1 ? 1 : 2];
  }).join(' · ');
}

export function updateOverlay(s: Flight): void {
  updateWarnings(s);
  updateGauge(s);
}

function updateGauge(s: Flight): void {
  const { w, centerY, unit } = viewport();
  const x = w / 2 + s.ship.x * unit;
  gauge.style.transform = `translate(${x}px, ${centerY - s.ship.y * unit}px)`;
  gauge.style.setProperty('--size', Math.max(96, 4.8 * unit) + 'px');
  // Au bord de l'écran, l'appel se décale pour rester lisible en entier.
  const half = callWidth / 2 + 8;
  gauge.style.setProperty('--nudge', Math.max(half, Math.min(w - half, x)) - x + 'px');
}

// L'alerte suit la chute, y compris après une rotation. La protection et les
// pauses suivent l'horloge du vol, sans minuteur indépendant dans l'interface.
function updateWarnings(s: Flight): void {
  if (!s.invulnerable && !loss.hidden) loss.hidden = true;
  const { w, centerY, unit } = viewport();
  let shown = 0;
  for (const d of s.drops) {
    if (s.ended || d.kind !== 'cat' || d.y >= -3) continue;
    const remaining = (EXIT - d.y) / d.vy;
    if (remaining > 1.15 || remaining * TICK_HZ + 1 < s.invulnerable) continue;
    let marker = warnings.children[shown++] as HTMLElement | undefined;
    if (!marker) {
      marker = document.createElement('div');
      marker.innerHTML = '<span>SOS</span>';
      warnings.append(marker);
      hideTip();
    }
    marker.style.left = w / 2 + d.x * unit + 'px';
    marker.style.top = centerY - d.y * unit + 'px';
    marker.style.setProperty('--diameter', 2.35 * unit + 'px');
  }
  while (warnings.childElementCount > shown) warnings.lastElementChild!.remove();
}

function announce(message: string): void {
  banner.textContent = message;
  clearTimeout(bannerTimer);
  fading?.cancel();
  if (!reduced.matches) {
    fading = banner.animate([
      { opacity: 0, scale: '.65' }, { opacity: 1, scale: '1.08', offset: .12 },
      { opacity: 1, scale: '1', offset: .22 }, { opacity: 1, offset: .8 }, { opacity: 0 },
    ], 1250);
  }
  bannerTimer = window.setTimeout(() => banner.textContent = '', 1250);
}

function pop(x: number, y: number, label: string, color: string): void {
  const { unit, w, h, centerY } = viewport();
  const text = document.createElement('span');
  text.className = `points ${color}`;
  text.textContent = label;
  if (color === 'damage') text.append(loss.querySelector('svg')!.cloneNode(true));
  text.style.left = Math.max(46, Math.min(w - 46, w / 2 + x * unit)) + 'px';
  const safeTop = Math.min(200, Math.max(132, h * .215), h * .42);
  text.style.top = Math.max(safeTop, centerY - y * unit) + 'px';
  points.append(text);
  if (reduced.matches) {
    window.setTimeout(() => text.remove(), 520);
    return;
  }
  const animation = text.animate([
    { transform: 'translate(-50%, -60%) scale(.5)' },
    { transform: 'translate(-50%, -115%) scale(1.2)', offset: .2 },
    { transform: 'translate(-50%, -160%)', offset: .55, opacity: 1 },
    { transform: 'translate(-50%, -280%)', opacity: 0 },
  ], { duration: 780, easing: 'ease-out' });
  animation.onfinish = () => text.remove();
}

export function feedback(events: FlightEvent[]): void {
  const nova = events.some(e => e.type === 'nova');
  const boss = events.some(e => e.type === 'kill' && e.variant);
  if (nova) {
    const total = events.reduce((sum, e) => sum + ('points' in e ? e.points : 0), 0);
    points.replaceChildren();
    announce((boss ? 'Boss vaincu ! +' : 'Supernova ! +') + count(total));
    playSound('nova');
    if (!taught) {
      taught = true;
      write(NOVA, '1');
    }
  }
  for (const e of events) {
    switch (e.type) {
      case 'wave': if (!nova && !boss) announce(`Vague ${e.wave}` + (e.wave % 3 ? '' : ' · Boss !')); break;
      case 'ready': announce('Supernova prête !'); playSound('ready'); break;
      case 'bomb':
      case 'miss':
        if (e.damage) {
          if (e.type === 'bomb') playSound('bomb');
          get('loss-cause').textContent = damageLabels[e.cause][0];
          loss.hidden = false;
          pop(e.x, e.y, '−1', 'damage');
          if (!reduced.matches) hearts.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], 240);
        }
        break;
      case 'kill':
        if (!nova) {
          playSound('bomb');
          if (e.variant) announce('Boss vaincu !');
          pop(e.x, e.y, '+' + count(e.points), 'bonus');
        }
        break;
      case 'catch':
      case 'star':
      case 'blast':
        if (nova) break;
        if (e.points) pop(e.x, e.y, '+' + e.points, e.type === 'catch' ? '' : 'bonus');
        if (e.type === 'blast') playSound('bomb', .26);
        else playSound(e.type);
        break;
    }
  }
}

export function updateHud(s: Flight): void {
  score.textContent = count(s.score);
  get('wave').textContent = `Vague ${s.wave}`;
  hearts.setAttribute('aria-label', s.lives + (s.lives === 1 ? ' vie' : ' vies'));
  Array.from(hearts.children).forEach((heart, i) => heart.classList.toggle('lost', i >= s.lives));
  combo.hidden = s.combo < 2;
  combo.textContent = `Série ${s.combo}` + (s.multiplier > 1 ? ` · ×${s.multiplier}` : '');
  gauge.style.setProperty('--fill', String(s.charge));
  gauge.setAttribute('aria-valuenow', String(s.charge));
  const ready = s.charge === 100 && !s.ended;
  gauge.classList.toggle('ready', ready);
  if (call.hidden !== ready) return;
  call.hidden = !ready;
  const lesson = !taught && touch.matches;
  call.classList.toggle('lesson', lesson);
  call.querySelector('use')!.setAttribute('href', lesson ? '#finger' : '#bolt');
  call.querySelector('span')!.textContent = taught ? 'NOVA !' : lesson ? 'Touche l’écran !' : 'Clique ou Espace !';
  callWidth = call.offsetWidth;
}

export function showTip(): void {
  tip.textContent = touch.matches ? 'Glisse ici, sous le chat · Tir auto' : 'Souris ou flèches · Tir automatique';
}
export function hideTip(): void {
  if (tip.firstChild) tip.textContent = '';
}
