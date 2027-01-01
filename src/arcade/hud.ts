import { TICK_HZ } from '../sim/constants';
import { EXIT, type CoreId, type DamageCause, type Flight, type FlightEvent, type WaveTheme } from '../sim/flight';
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
const hearts = get('lives'), waveTheme = get('wave-theme');
const loss = get('loss'), warnings = get('warnings');
const damageLabels = {
  miss: ['Chaton manqué', 'chaton manqué', 'chatons manqués'],
  bomb: ['Bombe heurtée', 'bombe', 'bombes'],
  storm: ['Orbe d’orage heurté', 'orbe d’orage', 'orbes d’orage'],
  drone: ['Choc avec un drone', 'drone', 'drones'],
  boss: ['Choc avec le boss', 'boss', 'boss'],
} satisfies Record<DamageCause, string[]>;

const themeTitles: Record<WaveTheme, string> = {
  clair: 'Ciel clair',
  brise: 'Brise tournante',
  baron: 'Baron Ronron',
  bulles: 'Pluie de bulles',
  orage: 'Front d’orage',
  volt: 'Duchesse Volt',
  cometes: 'Pluie filante',
  ciseaux: 'Vents croisés',
  jumeaux: 'Les Jumeaux',
  cyclone: 'Cyclone de bulles',
  meteores: 'Pluie de météores',
  bourrasque: 'Bourrasque croisée',
  supercellule: 'Super-cellule',
};

const coreCalls: Record<CoreId, string> = {
  nova: 'NOVA !',
  chrono: 'CHRONO !',
  pulsar: 'PULSAR !',
};

function waveTitle(wave: number, theme: WaveTheme, full = false): string {
  const boss = wave % 3 === 0;
  const elite = boss && wave >= 12 ? (theme === 'jumeaux' ? ' Élites' : ' Élite') : '';
  const name = themeTitles[theme] + elite;
  return full && boss ? `${name} · Boss !` : name;
}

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
  waveTheme.hidden = true;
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

function pop(x: number, y: number, label: string, color: string, s: Flight, feat = '') {
  const { unit, w, h, centerY } = viewport();
  const text = document.createElement('span');
  text.className = `points ${color}`;
  text.textContent = label;
  if (feat) {
    const title = document.createElement('small');
    title.textContent = feat;
    text.prepend(title);
  }
  if (color === 'damage') text.append(loss.querySelector('svg')!.cloneNode(true));
  const font = Math.max(19, Math.min(40, Math.min(w, h) * .038));
  const margin = Math.max(44, font * Math.max((label.length + 1) * .43, feat.length * .31));
  let left = w / 2 + x * unit;
  const ship = w / 2 + s.ship.x * unit;
  const clearance = margin + Math.max(1.75 * unit, call.hidden ? 0 : callWidth / 2) + 8;
  if (Math.abs(left - ship) < clearance && y - s.ship.y < 3.8 && y - s.ship.y > -2) {
    left = ship + (ship < w / 2 ? clearance : -clearance);
  }
  text.style.left = Math.max(margin, Math.min(w - margin, left)) + 'px';
  const safeTop = Math.min(200, Math.max(132, h * .215), h * .42);
  // Les salves simultanées partagent parfois le même point de départ.
  // Empiler les libellés depuis leurs ancres sans mesurer le DOM animé.
  text.dataset.margin = String(margin);
  const anchor = parseFloat(text.style.left);
  let top = Math.max(safeTop, centerY - y * unit);
  const direction = top < h / 2 ? 1 : -1;
  const stride = font * 2.25;
  const neighbors = Array.from(points.children as HTMLCollectionOf<HTMLElement>)
    .filter(el => Math.abs(parseFloat(el.style.left) - anchor) < margin + Number(el.dataset.margin));
  for (let i = 0; i < neighbors.length; i++) {
    if (!neighbors.some(el => Math.abs(parseFloat(el.style.top) - top) < stride - 1)) break;
    top += direction * stride;
  }
  text.style.top = Math.min(h - font, Math.max(safeTop, top)) + 'px';
  points.append(text);
  if (reduced.matches) {
    window.setTimeout(() => text.remove(), 520);
    return text;
  }
  const animation = text.animate([
    { transform: 'translate(-50%, -60%) scale(.5)' },
    { transform: 'translate(-50%, -115%) scale(1.2)', offset: .2 },
    { transform: 'translate(-50%, -160%)', offset: .55, opacity: 1 },
    { transform: 'translate(-50%, -280%)', opacity: 0 },
  ], { duration: 780, easing: 'ease-out' });
  animation.onfinish = () => text.remove();
  return text;
}

export function feedback(events: FlightEvent[], s: Flight): void {
  const novaEvent = events.find(e => e.type === 'nova');
  const nova = !!novaEvent;
  const bossFallen = events.some(e => e.type === 'kill' && e.variant) && !s.drones.some(d => d.boss);
  if (novaEvent) {
    const total = events.reduce((sum, e) => sum + ('points' in e ? e.points : 0), 0);
    points.replaceChildren();
    if (novaEvent.core === 'chrono') {
      announce('Distorsion Chrono !' + (total ? ' +' + count(total) : ''));
    } else if (novaEvent.core === 'pulsar') {
      announce('Pulsar doré !' + (total ? ' +' + count(total) : ''));
    } else {
      announce((bossFallen ? 'Boss vaincu ! +' : 'Supernova ! +') + count(total));
    }
    if (!taught) {
      taught = true;
      write(NOVA, '1');
    }
  }
  for (const e of events) {
    switch (e.type) {
      case 'wave':
        if (!nova && !bossFallen) announce(`Vague ${e.wave} · ${waveTitle(e.wave, e.theme, true)}`);
        break;
      case 'ready': announce('Supernova prête !'); break;
      case 'bomb':
      case 'miss':
        if (e.damage) {
          get('loss-cause').textContent = damageLabels[e.cause][0];
          loss.hidden = false;
          pop(e.x, e.y, '−1', 'damage', s);
          if (!reduced.matches) hearts.animate([{ transform: 'scale(1.25)' }, { transform: 'scale(1)' }], 240);
        }
        break;
      case 'kill':
        if (!nova) {
          if (e.variant) announce(s.drones.some(d => d.boss) ? 'Encore un boss !' : 'Boss vaincu !');
          pop(e.x, e.y, '+' + count(e.points), 'bonus', s);
        }
        break;
      case 'shield':
        if (e.ready) pop(e.x, e.y, 'Égide prête !', 'skill', s);
        else pop(e.x, e.y, e.savedCat ? 'Sauvé !' : 'Bloqué !', 'skill', s, 'Égide !');
        break;
      case 'graze':
        pop(e.x, e.y, e.charge ? '+' + e.charge + ' %' : '', 'skill', s, e.zapped ? 'Voltaïque !' : 'Frôlé !');
        break;
      case 'catch': {
        if (nova) break;
        if ((e.wing || e.twin || e.bubbled) && !reduced.matches) {
          gauge.querySelector('svg')!.animate([
            { opacity: 1 }, { opacity: .08, offset: .12 }, { opacity: .08, offset: .8 }, { opacity: 1 },
          ], 520);
        }
        if (e.promoted && !reduced.matches) {
          combo.animate([{ transform: 'scale(1.3) rotate(-4deg)' }, { transform: 'scale(1)' }], 240);
        }
        const title = e.late ? 'In extremis !'
          : e.bubbled ? 'Bulle !'
          : e.comet ? 'Comète !'
          : e.twin ? 'Duo !'
          : e.promoted ? 'Série ×' + e.multiplier : '';
        const pair = e.twin ? points.querySelector<HTMLElement>('[data-cat="' + e.twin + '"]') : null;
        const total = e.points + Number(pair?.dataset.value ?? 0);
        pair?.remove();
        const label = pop(e.x, e.y, '+' + count(total), title ? 'skill' : '', s, title);
        label.dataset.cat = String(e.id);
        label.dataset.value = String(total);
        break;
      }
      case 'star':
      case 'blast':
        if (!nova && e.points) pop(e.x, e.y, '+' + e.points, 'bonus', s);
        break;
    }
  }
}

export function updateHud(s: Flight): void {
  score.textContent = count(s.score);
  get('wave').textContent = `Vague ${s.wave}`;
  waveTheme.hidden = s.wave === 1;
  if (!waveTheme.hidden) waveTheme.textContent = waveTitle(s.wave, s.theme);
  hearts.setAttribute('aria-label', s.lives + (s.lives === 1 ? ' vie' : ' vies'));
  Array.from(hearts.children).forEach((heart, i) => {
    (heart as HTMLElement).style.display = i >= s.maxLives ? 'none' : '';
    heart.classList.toggle('lost', i >= s.lives);
  });
  combo.hidden = s.combo < 2;
  const maxMult = s.modules.includes('overclock') ? 8 : 5;
  combo.classList.toggle('maximum', s.multiplier >= maxMult);
  combo.textContent = `Série ${s.combo}` + (s.multiplier > 1 ? ` · ×${s.multiplier}` : '');
  gauge.style.setProperty('--fill', String(s.charge));
  gauge.setAttribute('aria-valuenow', String(s.charge));
  const ready = s.charge === 100 && !s.ended;
  gauge.classList.toggle('ready', ready);
  const label = taught ? coreCalls[s.core] : (!taught && touch.matches) ? 'Touche l’écran !' : 'Clique ou Espace !';
  if (call.hidden === ready && call.querySelector('span')!.textContent !== label) {
    call.querySelector('span')!.textContent = label;
    callWidth = call.offsetWidth;
  }
  if (call.hidden !== ready) return;
  call.hidden = !ready;
  const lesson = !taught && touch.matches;
  call.classList.toggle('lesson', lesson);
  call.querySelector('use')!.setAttribute('href', lesson ? '#finger' : '#bolt');
  call.querySelector('span')!.textContent = label;
  callWidth = call.offsetWidth;
}

export function showTip(): void {
  tip.textContent = touch.matches ? 'Glisse ici, sous le chat · Tir auto' : 'Souris ou flèches · Tir automatique';
}
export function hideTip(): void {
  if (tip.firstChild) tip.textContent = '';
}
