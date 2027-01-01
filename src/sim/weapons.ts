import { DT, TICK_HZ } from './constants';
import type { Drone, Drop, Flight } from './flight';

export type Weapon = 'cannon' | 'spread' | 'laser' | 'rocket';

export interface Shot {
  id: number;
  kind: Weapon;
  level: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
}

export const SHOT_ORIGIN_Y = 1.15;
export const laserWidth = (level: number) => 0.8 + 0.35 * (level - 1);

const cooldown = {
  cannon: [50, 39, 31],
  spread: [74, 63, 52],
  laser: [110, 95, 81],
  rocket: [118, 101, 85],
};

export function equip(s: Flight, weapon: Weapon, level: number): void {
  // Changer d'arme ne réarme pas le canon. Le tir en cours conserve son niveau.
  s.weapon = weapon;
  s.weaponLevel = Number.isFinite(level) ? Math.min(3, Math.max(1, Math.trunc(level))) : 1;
}

function fire(s: Flight): void {
  const { weapon: kind, weaponLevel: level, ship } = s;
  const emit = (vx: number, vy: number) => {
    s.shots.push({
      id: -s.nextId++, kind, level, x: ship.x, y: ship.y + SHOT_ORIGIN_Y, vx, vy,
      life: kind === 'laser' ? 16 + level * 3 : 2 * TICK_HZ,
    });
  };
  switch (kind) {
    case 'cannon':
      emit(0, 20 + level * 2);
      break;
    case 'spread': {
      const speed = 18 + level;
      // L'éventail couvre une fraction du terrain, y compris en portrait où
      // un angle fixe permettrait d'attraper tous les chats sans piloter.
      const side = speed * Math.min(0.4, s.width * 0.015);
      emit(-side, speed);
      emit(0, speed);
      emit(side, speed);
      break;
    }
    case 'laser':
      emit(0, 0);
      break;
    case 'rocket':
      emit(0, 7 + level);
      break;
  }
  s.nextShotTick = s.tick + cooldown[kind][level - 1];
}

type Target = Drone | Drop;

function active(target: Target): boolean {
  // Un objet encore dans l'animation d'arrivée ne doit pas exploser hors champ.
  if (target.y > 9 || target.y < -10) return false;
  if ('hp' in target) return target.hp > 0;
  if (target.popGuard && target.popGuard > 0) return false;
  return !target.shot && target.kind !== 'star';
}

function guide(s: Flight, shot: Shot): void {
  shot.vy = Math.min(12 + shot.level, shot.vy + 46 * DT);
  let target: Target | undefined;
  let best = Infinity;
  function consider(t: Target): void {
    if (!active(t)) return;
    // Les missiles contournent les orbes d'orage indestructibles pour viser une vraie cible.
    if ('kind' in t && t.kind === 'storm') return;
    const dx = Math.abs(t.x - shot.x), dy = t.y - shot.y;
    if (dy < 0 || dx > dy * 1.55 + 1) return;
    if ('kind' in t && t.kind === 'cat' && dx > s.width * 0.28) return;
    const cost = dy + dx * 0.8 + ('hp' in t ? 0 : t.kind === 'bomb' ? 5 : 14);
    if (cost < best) { best = cost; target = t; }
  }
  for (const d of s.drones) consider(d);
  for (const d of s.drops) consider(d);
  if (!target) return;
  // Viser devant le drone. Le virage est limité, le missile monte toujours.
  const time = (target.y - shot.y) / Math.max(1, shot.vy - target.vy);
  const dx = target.x + target.vx * time - shot.x;
  const vx = Math.min(18, Math.max(-18, dx / Math.max(time, 0.06)));
  shot.vx += Math.max(-1, Math.min(1, vx - shot.vx));
}

function intersects(shot: Shot, target: Target): boolean {
  if (!active(target)) return false;
  const boss = 'boss' in target && target.boss;
  const twinScale = boss && target.role === 'twins' ? 0.94 : 1;
  const bubbled = 'kind' in target && !!target.bubble;
  const rx = boss ? 2.2 * twinScale : 'hp' in target ? 1.12 : bubbled ? 1.06 : 0.86;
  const ry = boss ? 1.55 * twinScale : bubbled ? 1.06 : 0.86;
  const dx = target.x - shot.x, dy = target.y - shot.y;
  if (shot.kind === 'laser') {
    return dy >= -ry && Math.abs(dx) <= rx + laserWidth(shot.level) / 2;
  }
  const radius = shot.kind === 'spread' ? 0.23 : 0.3;
  const x = dx / (rx + radius), y = dy / (ry + (shot.kind === 'rocket' ? 0.55 : radius));
  return x * x + y * y <= 1;
}

function hit(s: Flight, shot: Shot, target: Target, fromBlast = false): void {
  if (!('hp' in target)) {
    if (target.kind === 'storm') {
      if (fromBlast) return;
      if (shot.kind === 'laser') {
        if (target.lastLaser === shot.id) return;
        target.lastLaser = shot.id;
      }
      s.events.push({
        type: 'impact', id: target.id, x: target.x, y: target.y, weapon: shot.kind, damage: 0,
        vx: shot.vx - target.vx, vy: shot.vy - target.vy,
      });
      return;
    }
    if (target.kind === 'cat' && target.bubble) {
      target.bubble = false;
      target.popGuard = shot.kind === 'laser' ? Math.max(10, shot.life + 1) : 10;
      s.events.push({
        type: 'pop', id: target.id, x: target.x, y: target.y,
        vx: shot.vx - target.vx, vy: shot.vy - target.vy,
      });
      return;
    }
    target.shot = shot;
    return;
  }
  if (shot.kind === 'laser') {
    // Le faisceau traverse les obstacles mais une cible ne prend qu'un impact par activation.
    if (target.lastLaser === shot.id) return;
    target.lastLaser = shot.id;
  }
  const heavy = shot.kind === 'laser' || shot.kind === 'rocket';
  const damage = heavy ? shot.level + 1 : shot.kind === 'cannon' && shot.level === 3 ? 2 : 1;
  target.hp -= damage;
  const dx = target.x - shot.x, dy = target.y - shot.y;
  s.events.push({ type: 'impact', id: target.id, x: target.x, y: target.y, weapon: shot.kind, damage,
    vx: shot.kind === 'rocket' ? dx * 6 : shot.vx - target.vx,
    vy: shot.kind === 'rocket' ? dy * 6 : shot.vy - target.vy });
  target.hit = 12;
}

function detonate(s: Flight, shot: Shot): void {
  const radius = 2.6 + (shot.level - 1) * Math.min(0.7, s.width * 0.04);
  const blast = (t: Target) => {
    const dx = t.x - shot.x, dy = t.y - shot.y;
    if (active(t) && dx * dx + dy * dy <= radius * radius) hit(s, shot, t, true);
  };
  for (const d of s.drones) blast(d);
  for (const d of s.drops) blast(d);
  s.events.push({ type: 'blast', variant: 2, id: shot.id, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy, points: 0, damage: false });
}

function impact(s: Flight, shot: Shot): boolean {
  // Les chats sont au premier plan. Un tir intercepté ne traverse pas le drone derrière eux.
  for (const targets of [s.drops, s.drones]) {
    for (const t of targets) {
      if (!intersects(shot, t)) continue;
      if (shot.kind === 'rocket') detonate(s, shot);
      else hit(s, shot, t);
      if (shot.kind !== 'laser') return true;
    }
  }
  return false;
}

export function updateShots(s: Flight): void {
  if (s.tick >= s.nextShotTick) fire(s);
  let keep = 0;
  for (const shot of s.shots) {
    if (shot.kind === 'laser') {
      shot.x = s.ship.x;
      shot.y = s.ship.y + SHOT_ORIGIN_Y;
    } else {
      if (shot.kind === 'rocket') guide(s, shot);
      shot.x += shot.vx * DT;
      shot.y += shot.vy * DT;
    }
    if (--shot.life <= 0 || shot.y > 11 || Math.abs(shot.x) > s.width / 2 + 0.7) continue;
    if (!impact(s, shot)) s.shots[keep++] = shot;
  }
  s.shots.length = keep;
}
