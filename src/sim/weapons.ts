import { DT, TICK_HZ } from './constants';
import { addCharge, EXIT, wingmanPos } from './flight';
import type { Drone, Drop, Flight } from './flight';

export type Weapon = 'cannon' | 'spread' | 'laser' | 'rocket' | 'tesla' | 'boomerang';

export interface Shot {
  id: number;
  kind: Weapon;
  level: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  wingman?: boolean;
  hitUp?: number[];
  hitDown?: number[];
}

export const SHOT_ORIGIN_Y = 1.15;
export const laserWidth = (level: number) => 0.8 + 0.35 * (level - 1);

const cooldown: Record<Weapon, readonly [number, number, number]> = {
  cannon: [50, 39, 31],
  spread: [74, 63, 52],
  tesla: [64, 52, 42],
  laser: [110, 95, 81],
  boomerang: [76, 65, 54],
  rocket: [118, 101, 85],
};

export function equip(s: Flight, weapon: Weapon, level: number): void {
  // Changer d'arme ne réarme pas le canon. Le tir en cours conserve son niveau.
  s.weapon = weapon;
  s.weaponLevel = Number.isFinite(level) ? Math.min(3, Math.max(1, Math.trunc(level))) : 1;
}

function effectiveCooldown(s: Flight, base: number): number {
  let ticks = s.modules.includes('overclock') ? Math.round(base * 0.74) : base;
  if (s.chronoTicks > 0) ticks = Math.max(10, Math.round(ticks * 0.5));
  return ticks;
}

function fire(s: Flight): void {
  const { weapon: kind, weaponLevel: level, ship } = s;
  const emit = (vx: number, vy: number, life = 2 * TICK_HZ) => {
    const shot: Shot = {
      id: -s.nextId++, kind, level, x: ship.x, y: ship.y + SHOT_ORIGIN_Y, vx, vy,
      life: kind === 'laser' ? 16 + level * 3 : life,
    };
    if (kind === 'boomerang') {
      shot.hitUp = [];
      shot.hitDown = [];
    }
    s.shots.push(shot);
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
    case 'tesla':
      emit(0, 21 + level * 1.5);
      break;
    case 'laser':
      emit(0, 0);
      break;
    case 'boomerang': {
      const life = Math.round(2.8 * TICK_HZ);
      if (level === 3) {
        emit(-2.3, 25.8, life);
        emit(2.3, 25.8, life);
      } else {
        emit(0, 23 + level * 1.2, life);
      }
      break;
    }
    case 'rocket':
      emit(0, 7 + level);
      break;
  }
  s.nextShotTick = s.tick + effectiveCooldown(s, cooldown[kind][level - 1]);
}

function fireWingman(s: Flight): void {
  const origin = wingmanPos(s);
  let chosen: Target | undefined;
  let bestScore = Infinity;
  for (const d of s.drops) {
    if (!active(d) || d.kind === 'storm') continue;
    if (d.kind === 'cat') {
      // Priorité aux chatons bas déjà libérés de leur bulle.
      const score = d.y + (d.bubble ? 9 : -6);
      if (score < bestScore) { bestScore = score; chosen = d; }
    } else if (d.kind === 'bomb' && d.y < 3.5) {
      const score = 6 + Math.abs(d.x - origin.x) + d.y;
      if (score < bestScore) { bestScore = score; chosen = d; }
    }
  }
  for (const d of s.drones) {
    if (!active(d)) continue;
    const score = 1 + Math.abs(d.x - origin.x) * 0.35;
    if (score < bestScore) { bestScore = score; chosen = d; }
  }
  if (!chosen) {
    s.nextWingmanTick = s.tick + 12;
    return;
  }
  const dx = chosen.x - origin.x, dy = chosen.y - origin.y;
  const dist = Math.max(0.1, Math.sqrt(dx * dx + dy * dy));
  const speed = 22;
  s.shots.push({
    id: -s.nextId++, kind: 'cannon', level: 1, wingman: true,
    x: origin.x, y: origin.y, vx: speed * dx / dist, vy: speed * dy / dist,
    life: Math.round(1.6 * TICK_HZ),
  });
  s.nextWingmanTick = s.tick + effectiveCooldown(s, 84);
}

export function launchPulsarBarrage(s: Flight): void {
  const level = Math.max(2, s.weaponLevel);
  for (const vx of [-7.2, -3.6, 0, 3.6, 7.2]) {
    s.shots.push({
      id: -s.nextId++, kind: 'rocket', level,
      x: s.ship.x, y: s.ship.y + SHOT_ORIGIN_Y, vx, vy: 9.5,
      life: 2 * TICK_HZ,
    });
  }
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
  const radius = shot.kind === 'boomerang' ? 0.72 + 0.07 * shot.level
    : shot.wingman ? 0.24
    : shot.kind === 'spread' ? 0.23 : 0.32;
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
  const bonus = s.modules.includes('overclock') ? 1 : 0;
  let base = 1;
  if (!shot.wingman) {
    if (shot.kind === 'laser' || shot.kind === 'rocket') base = shot.level + 1;
    else if (shot.kind === 'boomerang') base = shot.level >= 2 ? 2 : 1;
    else if ((shot.kind === 'cannon' || shot.kind === 'tesla') && shot.level === 3) base = 2;
  }
  const damage = base + bonus;
  target.hp -= damage;
  const dx = target.x - shot.x, dy = target.y - shot.y;
  s.events.push({ type: 'impact', id: target.id, x: target.x, y: target.y, weapon: shot.kind, damage,
    vx: shot.kind === 'rocket' ? dx * 6 : shot.vx - target.vx,
    vy: shot.kind === 'rocket' ? dy * 6 : shot.vy - target.vy });
  target.hit = 12;
}

function chainLightning(s: Flight, shot: Shot, first: Target): void {
  const visited = [first.id];
  let fromX = first.x, fromY = first.y;
  let relay = !('hp' in first) && first.kind === 'storm';
  if (relay) addCharge(s, 3);
  const bounces = 1 + shot.level;
  const baseReach = Math.min(4.2 + 0.35 * shot.level, s.width * (0.21 + 0.022 * shot.level));
  for (let step = 0; step < bounces; step++) {
    const reach = baseReach + (relay ? 1.8 : 0);
    const maxDistSq = reach * reach;
    let nextTarget: Target | undefined;
    let bestCost = Infinity;
    const consider = (t: Target) => {
      if (!active(t) || visited.includes(t.id)) return;
      const dx = t.x - fromX, dy = t.y - fromY;
      const distSq = dx * dx + dy * dy;
      if (distSq > maxDistSq) return;
      const weight = 'hp' in t ? 0.75 : t.kind === 'storm' ? 1.15 : 1;
      const cost = distSq * weight;
      if (cost < bestCost) { bestCost = cost; nextTarget = t; }
    };
    for (const d of s.drones) consider(d);
    for (const d of s.drops) consider(d);
    if (!nextTarget) break;
    visited.push(nextTarget.id);
    s.events.push({
      type: 'arc', id: shot.id, x: fromX, y: fromY, toX: nextTarget.x, toY: nextTarget.y,
    });
    hit(s, shot, nextTarget);
    relay = !('hp' in nextTarget) && nextTarget.kind === 'storm';
    if (relay) addCharge(s, 3);
    fromX = nextTarget.x;
    fromY = nextTarget.y;
  }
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
      if (shot.kind === 'boomerang') {
        const seen = shot.vy >= 0 ? (shot.hitUp ??= []) : (shot.hitDown ??= []);
        if (seen.includes(t.id)) continue;
        seen.push(t.id);
        hit(s, shot, t);
        continue;
      }
      if (shot.kind === 'rocket') detonate(s, shot);
      else if (shot.kind === 'tesla') {
        hit(s, shot, t);
        chainLightning(s, shot, t);
      } else hit(s, shot, t);
      if (shot.kind !== 'laser') return true;
    }
  }
  return false;
}

export function updateShots(s: Flight): void {
  if (s.tick >= s.nextShotTick) fire(s);
  if (s.modules.includes('wingman') && s.tick >= s.nextWingmanTick) fireWingman(s);
  let keep = 0;
  for (const shot of s.shots) {
    if (shot.kind === 'laser') {
      shot.x = s.ship.x;
      shot.y = s.ship.y + SHOT_ORIGIN_Y;
    } else if (shot.kind === 'boomerang') {
      shot.vy -= 24 * DT;
      if (shot.vy < 4) {
        const pull = (s.ship.x - shot.x) * 3.6 - shot.vx;
        shot.vx += Math.max(-0.6, Math.min(0.6, pull));
      }
      shot.x += shot.vx * DT;
      shot.y += shot.vy * DT;
      if (shot.vy < -2) {
        const dx = shot.x - s.ship.x, dy = shot.y - s.ship.y;
        if (dx * dx + dy * dy <= 1.65 * 1.65) continue;
      }
    } else {
      if (shot.kind === 'rocket') guide(s, shot);
      shot.x += shot.vx * DT;
      shot.y += shot.vy * DT;
    }
    const maxY = shot.kind === 'boomerang' ? 12.5 : 11;
    if (--shot.life <= 0 || shot.y > maxY || shot.y < EXIT - 1.5 || Math.abs(shot.x) > s.width / 2 + 1.2) continue;
    if (!impact(s, shot)) s.shots[keep++] = shot;
  }
  s.shots.length = keep;
}
