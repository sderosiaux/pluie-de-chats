import { DT, TICK_HZ } from './constants';
import { createRng } from './rng';
import { updateShots } from './weapons';
import type { Shot, Weapon } from './weapons';

export { equip } from './weapons';
export type { Shot, Weapon } from './weapons';

export interface Point { x: number; y: number }
interface Body extends Point { vx: number; vy: number }

export interface FlightInput {
  target?: Point;
  dx?: number;
  dy?: number;
  nova?: boolean;
}

export interface Drop extends Body {
  id: number;
  kind: 'cat' | 'bomb' | 'star';
  variant: number;
  shot?: Shot;
  skimming?: boolean;
  grazed?: boolean;
}

export interface Drone extends Body {
  id: number;
  hp: number;
  maxHp: number;
  boss: boolean;
  age: number;
  fireIn: number;
  volley: number;
  hit: number;
  lastLaser?: number;
}

export type DamageCause = 'miss' | 'bomb' | 'drone' | 'boss';

export interface Rescue extends Body {
  type: 'catch';
  id: number;
  variant: number;
  points: number;
  by: Weapon | 'ship' | 'nova';
  wing: number;
  late: boolean;
  twin?: number;
  promoted: boolean;
  multiplier: number;
}

export type FlightEvent =
  | Rescue
  | (Body & { type: 'graze'; id: number; charge: number })
  | (Body & { type: 'impact'; id: number; weapon: Weapon | 'nova'; damage: number })
  | (Body & {
      type: 'star' | 'bomb' | 'miss' | 'blast' | 'kill';
      id: number;
      points: number;
      variant: number;
    } & ({ damage: true; cause: DamageCause } | { damage: false; cause?: never }))
  | (Point & { type: 'nova' })
  | (Point & { type: 'ready' })
  | { type: 'wave'; wave: number }
  | { type: 'end' };

export interface Flight {
  width: number;
  seed: number;
  ship: Body;
  drops: Drop[];
  drones: Drone[];
  shots: Shot[];
  weapon: Weapon;
  weaponLevel: number;
  nextId: number;
  nextShotTick: number;
  kills: number;
  coins: number;
  tick: number;
  wave: number;
  row: number;
  nextRowTick: number;
  score: number;
  caught: number;
  missed: number;
  combo: number;
  bestCombo: number;
  multiplier: number;
  lastRescue?: { id: number; tick: number };
  charge: number;
  lives: number;
  lostLives: DamageCause[];
  invulnerable: number;
  ended: boolean;
  events: FlightEvent[];
}

const ENTRY = 10.9;
export const EXIT = -10;
export const speedX = (width: number) => Math.max(15, width * .96);
export const SPEED_Y = 17;
const SHIP_HALF_WIDTH = 1.7;
const ROW_GAP = 4.6;
const HIT_GRACE = Math.round(1.6 * TICK_HZ);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Une rangée = une décision de trajectoire. Les chiffres forment un chemin sur cinq
// couloirs. Les étoiles tentent le détour, les jumelles récompensent un passage centré.
type Row = [lane: number, formation: 'solo' | 'twins' | 'star' | 'guard' | 'gate' | 'bait' | 'split' | 'slide'];
const INTRO: Row[] = [
  [0, 'solo'], [1, 'star'], [2, 'guard'], [1, 'twins'], [0, 'solo'], [-1, 'guard'],
  [-2, 'star'], [-1, 'twins'], [0, 'gate'], [2, 'guard'], [1, 'star'], [-1, 'twins'],
];
const ROUTES: Row[][] = [
  [[-2, 'guard'], [-1, 'twins'], [0, 'gate'], [1, 'guard'], [2, 'bait'], [1, 'twins']],
  [[0, 'gate'], [-1, 'guard'], [1, 'star'], [2, 'twins'], [0, 'gate'], [-2, 'bait']],
  [[-1, 'twins'], [-2, 'bait'], [-1, 'guard'], [1, 'twins'], [2, 'guard'], [0, 'star']],
  [[2, 'bait'], [1, 'guard'], [0, 'star'], [-1, 'twins'], [0, 'gate'], [2, 'guard']],
];

const CROSSINGS: Row[][] = [
  [[-2, 'slide'], [0, 'gate'], [1, 'split'], [2, 'guard'], [1, 'twins'], [0, 'star']],
  [[1, 'split'], [2, 'slide'], [1, 'star'], [-1, 'guard'], [-2, 'slide'], [0, 'gate']],
];

const waveOf = (row: number) => 1 + Math.floor(row / INTRO.length);

// Chaque rangée réserve trois identifiants, même si elle ne compte qu'un chat.
// Après rotation de l'écran, on peut ainsi replacer les survivants de la rangée.
const ROW_SIZE = 3;

function buildRow(s: Flight, row: number): Drop[] {
  const beat = row % INTRO.length;
  const wave = waveOf(row);
  const y = row < 3 ? -1 + row * ROW_GAP : ENTRY;
  const section = wave === 1 ? 0 : Math.floor(row / ROUTES[0].length);
  const pattern = createRng(s.seed + section);
  const mirror = pattern.pick([-1, 1]);
  const pool = wave >= 3 && (section % 2 === 1 || wave % 3 === 0) ? CROSSINGS : ROUTES;
  const [lane, formation] = wave === 1 ? INTRO[beat] : pattern.pick(pool)[beat % ROUTES[0].length];
  const rng = createRng(s.seed + row);
  const speed = Math.min(9.5, 4.6 + (wave - 1) * 0.52);
  const edge = s.width / 2 - 1.25;
  const x = mirror * lane * edge / 2;
  const inward = x > 0 ? -1 : 1;
  const drops: Drop[] = [];
  const add = (kind: Drop['kind'], x: number) => {
    const variant = kind === 'cat' && row > 0 ? rng.int(0, 4) : 0;
    drops.push({ id: row * ROW_SIZE + drops.length + 1, kind, variant, x, y, vx: 0, vy: -speed });
  };
  add('cat', x);
  switch (formation) {
    case 'twins':
      add('cat', x + inward * 2.35);
      break;
    case 'star':
      add('star', x + inward * 2.55);
      break;
    case 'guard': {
      // Premiers vols : montrer le danger dans l'autre moitié de l'écran avant
      // d'installer des obstacles sur la trajectoire d'approche du chat.
      const close = rng.next() < Math.min(0.8, (wave - 1) * 0.15);
      add('bomb', close ? x + inward * rng.range(3.65, 5.9) : inward * edge * rng.range(0.55, 1));
      break;
    }
    case 'gate': {
      const gap = rng.range(3.4, Math.min(5.8, edge));
      add('bomb', -gap);
      add('bomb', gap);
      break;
    }
    case 'bait':
      add('bomb', 0);
      add('star', -x);
      break;
    case 'slide':
      add('bomb', x + inward * 3.7);
      break;
    case 'split':
      add('star', 0);
      add('cat', -x);
      break;
  }

  // Une dérive commune conserve un passage sûr entre deux bombes jusqu'en bas.
  let drift = formation === 'slide' ? -x : row === 0 ? 0 : rng.range(-1.5, 1.5);
  for (const d of drops) drift = clamp(drift, -edge - d.x, edge - d.x);
  for (const d of drops) d.vx = drift * speed / (2 * ENTRY);
  return drops;
}

function spawnRow(s: Flight): void {
  const wave = waveOf(s.row);
  if (wave !== s.wave) {
    // Après la dernière rangée, le duel continue jusqu'à la chute du boss.
    if (s.drones.some(d => d.boss)) return;
    s.wave = wave;
    s.events.push({ type: 'wave', wave });
  }
  reinforce(s, s.row % INTRO.length);
  const drops = buildRow(s, s.row++);
  s.drops.push(...drops);
  const { y, vy } = drops[0];
  s.nextRowTick = s.tick + Math.round((y + ROW_GAP - ENTRY) * TICK_HZ / -vy);
}

export function resizeFlight(s: Flight, width: number): void {
  if (s.width === width) return;
  const scale = (width / 2 - SHIP_HALF_WIDTH) / (s.width / 2 - SHIP_HALF_WIDTH);
  s.ship.x *= scale;
  s.ship.vx *= scale;
  const ratio = width / s.width;
  for (const shot of s.shots) shot.x *= ratio;
  for (const drone of s.drones) {
    drone.x *= patrolEdge(width, drone.boss) / patrolEdge(s.width, drone.boss);
    drone.vx = Math.sign(drone.vx) * patrolSpeed(width, drone.boss);
  }
  s.width = width;
  for (const d of s.drops) {
    if (d.skimming) d.skimming = false;
    if (d.id < 0) {
      // Les bombes des drones suivent une balistique libre, sans rangée.
      d.x *= ratio;
      d.vx *= ratio;
      continue;
    }
    const row = Math.floor((d.id - 1) / ROW_SIZE);
    const start = buildRow(s, row)[(d.id - 1) % ROW_SIZE];
    d.vx = start.vx;
    d.x = start.x + d.vx * (d.y - start.y) / d.vy;
  }
}

export function createFlight(width: number, seed: number): Flight {
  const s: Flight = {
    width, seed, ship: { x: 0, y: -6.5, vx: 0, vy: 0 }, drops: [],
    drones: [], shots: [], weapon: 'cannon', weaponLevel: 1,
    nextId: 1, nextShotTick: Math.round(0.36 * TICK_HZ), kills: 0, coins: 0,
    tick: 0, wave: 1, row: 0, nextRowTick: 0,
    score: 0, caught: 0, missed: 0, combo: 0, bestCombo: 0, multiplier: 1,
    charge: 0, lives: 3, lostLives: [], invulnerable: 0, ended: false, events: [],
  };
  // Pas d'écran vide au départ, le premier chat descend droit sur le pilote.
  for (let i = 0; i < 3; i++) spawnRow(s);
  return s;
}

export function clampTarget(s: Flight, x: number, y: number): Point {
  const limit = s.width / 2 - SHIP_HALF_WIDTH;
  return { x: clamp(x, -limit, limit), y: clamp(y, -7.5, 6.5) };
}

// Un démarrage en quatre ticks, un freinage plus court. Le pointeur reste
// une butée, même en plein virage ou quand le doigt s'arrête brusquement.
function steer(p: number, v: number, goal: number, speed: number, stop?: number): number {
  const braking = goal * v < 0 || Math.abs(goal) < Math.abs(v);
  const step = speed * (braking ? .62 : .25);
  const move = (v + clamp(goal - v, -step, step)) * DT;
  if (stop !== undefined && (stop - p) * move >= 0 && Math.abs(move) >= Math.abs(stop - p)) return stop;
  return p + move;
}

function fly(s: Flight, input: FlightInput): void {
  const { ship } = s;
  const horizontal = speedX(s.width);
  let dx = input.dx ?? 0, dy = input.dy ?? 0;
  const target = !dx && !dy && input.target ? clampTarget(s, input.target.x, input.target.y) : undefined;
  if (target) {
    dx = (target.x - ship.x) / (horizontal * DT);
    dy = (target.y - ship.y) / (SPEED_Y * DT);
  }
  const length = Math.max(1, Math.sqrt(dx * dx + dy * dy));
  const { x, y } = clampTarget(s,
    steer(ship.x, ship.vx, horizontal * dx / length, horizontal, target?.x),
    steer(ship.y, ship.vy, SPEED_Y * dy / length, SPEED_Y, target?.y));
  ship.vx = (x - ship.x) / DT;
  ship.vy = (y - ship.y) / DT;
  ship.x = x;
  ship.y = y;
}

function separation(ship: Point, drop: Drop): number {
  // Les bouts d'ailes attrapent les chats mais ne déclenchent pas les bombes.
  const bomb = drop.kind === 'bomb';
  const dx = (drop.x - ship.x) / (bomb ? 1.55 : 2.35);
  const dy = (drop.y - ship.y) / (bomb ? 1.05 : 1.55);
  return dx * dx + dy * dy;
}

function loseCombo(s: Flight, source: Drop | Drone): void {
  const { id, x, y, vx, vy } = source;
  const variant = 'variant' in source ? source.variant : Number(source.boss);
  const miss = 'kind' in source && source.kind === 'cat';
  const event = { type: miss ? 'miss' : 'bomb', id, x, y, variant, points: 0,
    vx: vx - s.ship.vx, vy: vy - s.ship.vy } as const;
  if (s.invulnerable === 0) {
    const cause = 'boss' in source ? (source.boss ? 'boss' : 'drone') : event.type;
    s.lives--;
    s.lostLives.push(cause);
    s.invulnerable = HIT_GRACE;
    s.events.push({ ...event, damage: true, cause });
  } else {
    s.events.push({ ...event, damage: false });
  }
  if (miss) s.missed++;
  s.combo = 0;
  s.multiplier = 1;
  s.lastRescue = undefined;
}

const POINTS = { cat: 100, star: 250, bomb: 50 };
const COINS = { cat: 1, star: 3, bomb: 2 };

function charge(s: Flight, amount: number): void {
  if (s.charge >= 100) return;
  s.charge = Math.min(100, s.charge + amount);
  if (s.charge === 100) s.events.push({ type: 'ready', x: s.ship.x, y: s.ship.y });
}

// Attendre la sortie de la zone pour ne jamais récompenser l'entrée dans une bombe.
function skim(s: Flight, d: Drop, gap: number): void {
  if (d.grazed || s.invulnerable) {
    d.skimming = false;
    return;
  }
  if (gap <= 1.3 * 1.3) d.skimming = true;
  else if (d.skimming) {
    d.grazed = true;
    const amount = Math.min(5, 100 - s.charge);
    s.events.push({ type: 'graze', id: d.id, x: d.x, y: d.y,
      vx: d.vx - s.ship.vx, vy: d.vy - s.ship.vy, charge: amount });
    charge(s, amount);
  }
}

function collect(s: Flight, d: Drop, nova: boolean): void {
  const { id, x, y, variant } = d;
  const cat = d.kind === 'cat';
  const previous = s.multiplier;
  if (cat) {
    s.caught++;
    s.combo++;
    s.bestCombo = Math.max(s.bestCombo, s.combo);
    s.multiplier = Math.min(5, 1 + Math.floor(s.combo / 5));
  }
  const type = cat ? 'catch' : d.kind === 'star' ? 'star' : 'blast';
  const reward = type !== 'blast' || nova || !!d.shot;
  const points = reward ? POINTS[d.kind] * s.multiplier : 0;
  if (reward) s.coins += COINS[d.kind];
  s.score += points;
  const by = nova ? 'nova' : d.shot?.kind ?? 'ship';
  const collider = d.shot ?? s.ship;
  const vx = d.vx - collider.vx, vy = d.vy - collider.vy;
  if (type === 'catch') {
    const last = s.lastRescue;
    const twin = !nova && last && s.tick - last.tick <= .16 * TICK_HZ &&
      Math.floor((id - 1) / ROW_SIZE) === Math.floor((last.id - 1) / ROW_SIZE) ? last.id : undefined;
    const offset = x - s.ship.x;
    const wing = by === 'ship' && Math.abs(offset) > 1.05 ? Math.sign(offset) : 0;
    const late = by === 'ship' && d.vy < 0 && y - EXIT <= -.32 * d.vy;
    s.events.push({ type, id, x, y, variant, points, vx, vy, by, wing, late, twin,
      promoted: previous < s.multiplier, multiplier: s.multiplier });
    s.lastRescue = nova ? undefined : { id, tick: s.tick };
  } else s.events.push({ type, id, x, y, vx, vy, variant, points, damage: false });
  if (!nova && type !== 'blast') charge(s, cat ? 10 : 30);
}

const patrolEdge = (width: number, boss: boolean) => width / 2 - (boss ? 2.5 : 1.35);
const patrolSpeed = (width: number, boss: boolean) => clamp(width / (boss ? 6.5 : 5), 2.1, 5.5);
const RETREAT = 5 * TICK_HZ;

function reinforce(s: Flight, beat: number): void {
  const boss = s.wave % 3 === 0;
  if (boss) {
    if (beat !== 0) return;
    for (const d of s.drones) d.age = RETREAT;
  } else {
    const every = s.wave < 4 ? 6 : s.wave < 7 ? 4 : 3;
    if (s.wave === 1 ? beat !== 4 && beat !== 10 : beat % every !== 1) return;
  }
  const side = createRng(s.seed + s.row).pick([-1, 1]);
  const hp = boss ? Math.min(24, 6 + s.wave) : Math.min(5, 2 + Math.floor(s.wave / 4));
  s.drones.push({
    id: -s.nextId++, boss, hp, maxHp: hp, hit: 0, age: 0, volley: 0, fireIn: TICK_HZ * 2,
    x: patrolEdge(s.width, boss) * side * 0.9, y: 10.5,
    vx: -side * patrolSpeed(s.width, boss), vy: -5,
  });
}

function advanceDrones(s: Flight, nova: boolean): void {
  for (const d of s.drones) {
    if (d.hit > 0) d.hit--;
    if (nova) {
      const damage = d.boss ? Math.ceil(d.maxHp / 2) : d.hp;
      d.hp -= damage;
      if (d.hp > 0) {
        s.events.push({ type: 'impact', weapon: 'nova', id: d.id, damage,
          x: d.x, y: d.y, vx: d.x - s.ship.x, vy: d.y - s.ship.y });
      }
      d.hit = 12;
      d.fireIn = Math.max(d.fireIn, TICK_HZ);
    }
    d.age++;
    const edge = patrolEdge(s.width, d.boss);
    d.x += d.vx * DT;
    if (Math.abs(d.x) > edge) {
      d.x = Math.sign(d.x) * edge;
      d.vx *= -1;
    }
    if (!d.boss && d.age >= RETREAT) {
      d.vy = 6;
    } else {
      // Approche rapide puis patrouille en zigzag dans le haut du terrain.
      if (d.y <= 4.9) d.vy = 1.2;
      if (d.y >= 6.8 && d.vy > 0) d.vy = -1.2;
      d.fireIn--;
    }
    d.y += d.vy * DT;
  }
}

function launchBomb(s: Flight, d: Drone, side: number): void {
  const x = d.x + side * 1.25, y = d.y - 0.9;
  const speed = Math.min(9, 5.3 + 0.31 * s.wave);
  const travel = Math.max(1, (y - s.ship.y) / speed);
  const vx = clamp((s.ship.x - x) / travel, -5, 5) + side * 1.2;
  s.drops.push({ id: -s.nextId++, kind: 'bomb', x, y, vx, vy: -speed, variant: 0 });
}

function resolveDrones(s: Flight, nova: boolean): void {
  let keep = 0;
  for (const d of s.drones) {
    if (s.lives === 0) {
      s.drones[keep++] = d;
      continue;
    }
    if (d.hp <= 0) {
      const points = (d.boss ? 1500 : 300) * s.multiplier;
      s.score += points;
      s.coins += d.boss ? 20 : 5;
      s.kills++;
      s.events.push({
        type: 'kill', id: d.id, variant: Number(d.boss), x: d.x, y: d.y,
        vx: d.vx, vy: d.vy, points, damage: false,
      });
      continue;
    }
    if (d.y > 11.5) continue;
    const dx = (s.ship.x - d.x) / (d.boss ? 3 : 1.9);
    const dy = (s.ship.y - d.y) / (d.boss ? 1.9 : 1.2);
    if (!nova && !s.invulnerable && dx * dx + dy * dy < 1) {
      loseCombo(s, d);
      if (!d.boss) continue;
    }
    if (d.fireIn <= 0 && s.lives > 0) {
      if (d.boss && d.volley++ % 2 === 0) {
        launchBomb(s, d, -1);
        launchBomb(s, d, 1);
      } else launchBomb(s, d, 0);
      d.fireIn = Math.round(TICK_HZ * Math.max(1, (d.boss ? 1.65 : 2.15) - s.wave * 0.05));
    }
    s.drones[keep++] = d;
  }
  s.drones.length = keep;
}

export function stepFlight(s: Flight, input: FlightInput = {}): void {
  if (s.ended) return;
  if (s.invulnerable > 0) s.invulnerable--;
  fly(s, input);
  // Priorité au sauvetage, même au tout dernier tick avant l'impact ou la sortie.
  const nova = !!input.nova && s.charge === 100 && (s.drops.length > 0 || s.drones.length > 0);
  if (nova) {
    s.charge = 0;
    s.events.push({ type: 'nova', x: s.ship.x, y: s.ship.y });
  }
  advanceDrones(s, nova);
  if (!nova) {
    for (const d of s.drops) {
      d.x += d.vx * DT;
      d.y += d.vy * DT;
    }
    updateShots(s);
  }
  let keep = 0;
  for (const d of s.drops) {
    if (s.lives === 0) {
      s.drops[keep++] = d;
    } else if (nova || d.shot) {
      collect(s, d, nova);
    } else if (d.y < EXIT || Math.abs(d.x) > s.width / 2 + 1) {
      if (d.kind === 'cat') loseCombo(s, d);
    } else {
      const gap = separation(s.ship, d);
      if (gap > 1) {
        if (d.kind === 'bomb') skim(s, d, gap);
        s.drops[keep++] = d;
      } else if (d.kind === 'bomb' && s.invulnerable === 0) loseCombo(s, d);
      else collect(s, d, false);
    }
  }
  s.drops.length = keep;
  resolveDrones(s, nova);
  s.tick++;
  if (s.lives === 0) {
    s.ended = true;
    s.events.push({ type: 'end' });
  } else if (s.tick >= s.nextRowTick) {
    spawnRow(s);
  }
}

export function drainFlightEvents(s: Flight): FlightEvent[] {
  const events = s.events;
  s.events = [];
  return events;
}
