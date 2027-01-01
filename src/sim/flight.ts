import { DT, TICK_HZ } from './constants';
import { createRng } from './rng';
import { equip, launchPulsarBarrage, updateShots } from './weapons';
import type { Shot, Weapon } from './weapons';

export { equip } from './weapons';
export type { Shot, Weapon } from './weapons';

export type ModuleId = 'magnet' | 'dynamo' | 'aegis' | 'turbo' | 'wingman' | 'overclock';
export type CoreId = 'nova' | 'chrono' | 'pulsar';

export interface Loadout {
  weapon: Weapon;
  level: number;
  modules?: readonly ModuleId[];
  core?: CoreId;
}

export interface Point { x: number; y: number }
interface Body extends Point { vx: number; vy: number }

export interface FlightInput {
  target?: Point;
  dx?: number;
  dy?: number;
  nova?: boolean;
}

export type WaveTheme =
  | 'clair'
  | 'brise'
  | 'baron'
  | 'bulles'
  | 'orage'
  | 'volt'
  | 'cometes'
  | 'ciseaux'
  | 'jumeaux'
  | 'cyclone'
  | 'meteores'
  | 'bourrasque'
  | 'supercellule';

export type DroneRole = 'scout' | 'diver' | 'bomber' | 'baron' | 'volt' | 'twins';

export interface Drop extends Body {
  id: number;
  kind: 'cat' | 'bomb' | 'star' | 'storm';
  variant: number;
  bubble?: boolean;
  comet?: boolean;
  transmuted?: boolean;
  spawnTick?: number;
  popGuard?: number;
  lastLaser?: number;
  shot?: Shot;
  skimming?: boolean;
  grazed?: boolean;
}

export interface Drone extends Body {
  id: number;
  hp: number;
  maxHp: number;
  boss: boolean;
  role?: DroneRole;
  age: number;
  fireIn: number;
  volley: number;
  hit: number;
  lastLaser?: number;
}

export type DamageCause = 'miss' | 'bomb' | 'storm' | 'drone' | 'boss';

export interface Rescue extends Body {
  type: 'catch';
  id: number;
  variant: number;
  points: number;
  by: Weapon | 'ship' | 'nova';
  wing: number;
  late: boolean;
  twin?: number;
  bubbled?: boolean;
  comet?: boolean;
  promoted: boolean;
  multiplier: number;
}

export type FlightEvent =
  | Rescue
  | (Body & { type: 'pop'; id: number })
  | (Body & { type: 'graze'; id: number; charge: number; zapped?: boolean })
  | (Body & { type: 'impact'; id: number; weapon: Weapon | 'nova'; damage: number })
  | (Point & { type: 'arc'; id: number; toX: number; toY: number })
  | (Point & { type: 'shield'; savedCat: boolean; ready?: boolean })
  | (Point & { type: 'transmute'; id: number })
  | (Body & {
      type: 'star' | 'bomb' | 'miss' | 'blast' | 'kill';
      id: number;
      points: number;
      variant: number;
    } & ({ damage: true; cause: DamageCause } | { damage: false; cause?: never }))
  | (Point & { type: 'nova'; core?: CoreId })
  | (Point & { type: 'ready' })
  | { type: 'wave'; wave: number; theme: WaveTheme }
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
  modules: ModuleId[];
  core: CoreId;
  shield: boolean;
  shieldCharge: number;
  chronoTicks: number;
  nextWingmanTick: number;
  nextId: number;
  nextShotTick: number;
  kills: number;
  coins: number;
  tick: number;
  skyTick: number;
  wave: number;
  theme: WaveTheme;
  wind: number;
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
  maxLives: number;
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
const BASE_ROW_GAP = 4.6;
const ROWS_PER_WAVE = 12;
const ROW_SIZE = 3;
const COMET_HOVER_TICKS = 65;
const COMET_HOVER_RATIO = 0.24;
const COMET_DIVE_RATIO = 1.35;
const AEGIS_RECHARGE = 12;
const CHRONO_RATE = 0.28;
const HIT_GRACE = Math.round(1.6 * TICK_HZ);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

const VALID_MODULES: readonly ModuleId[] = ['magnet', 'dynamo', 'aegis', 'turbo', 'wingman', 'overclock'];
const VALID_CORES: readonly CoreId[] = ['nova', 'chrono', 'pulsar'];

export function equipLoadout(s: Flight, loadout: Loadout, atStart = false): void {
  equip(s, loadout.weapon, loadout.level);
  const picked: ModuleId[] = [];
  for (const m of loadout.modules ?? []) {
    if (VALID_MODULES.includes(m) && !picked.includes(m) && picked.length < 2) picked.push(m);
  }
  s.modules = picked;
  s.core = loadout.core && VALID_CORES.includes(loadout.core) ? loadout.core : 'nova';

  const overclock = picked.includes('overclock');
  s.maxLives = overclock ? 2 : 3;
  if (atStart) {
    s.lives = s.maxLives;
    s.shield = picked.includes('aegis');
    s.shieldCharge = 0;
  } else {
    s.lives = Math.min(s.lives, s.maxLives);
    if (!picked.includes('aegis')) s.shield = false;
  }
}

// Onde périodique C¹ sur [-1, 1] de période 1, purement polynomiale (sans Math.sin).
function smoothWave(t: number): number {
  const u = ((t % 1) + 1) % 1;
  if (u < 0.5) {
    const s = u * 2;
    return 4 * s * (1 - s);
  }
  const s = (u - 0.5) * 2;
  return -4 * s * (1 - s);
}

function smoothWaveSlope(t: number): number {
  const u = ((t % 1) + 1) % 1;
  return u < 0.5 ? 8 * (1 - 4 * u) : -8 * (1 - 4 * (u - 0.5));
}

export function wingmanPos(s: Flight): Point {
  const edge = s.width / 2 - 1;
  return {
    x: clamp(s.ship.x + 2.05 * smoothWave(s.tick / 192), -edge, edge),
    y: s.ship.y + 0.82,
  };
}

const FIXED_THEMES: readonly WaveTheme[] = [
  'clair', 'brise', 'baron',
  'bulles', 'orage', 'volt',
  'cometes', 'ciseaux', 'jumeaux',
];
const LATE_STORMS: readonly WaveTheme[] = ['cyclone', 'meteores', 'bourrasque', 'supercellule'];

export function themeOf(wave: number, seed: number): WaveTheme {
  if (wave <= FIXED_THEMES.length) return FIXED_THEMES[wave - 1];
  if (wave % 3 === 0) {
    const cycle = (wave / 3 - 1) % 3;
    return cycle === 0 ? 'baron' : cycle === 1 ? 'volt' : 'jumeaux';
  }
  // Pas deux averses identiques d'affilée dans les hautes altitudes.
  const rng = createRng(seed + 101);
  let current = rng.int(0, LATE_STORMS.length - 1);
  for (let w = 10; w <= wave; w++) {
    if (w % 3 !== 0) {
      current = (current + 1 + rng.int(0, LATE_STORMS.length - 2)) % LATE_STORMS.length;
    }
  }
  return LATE_STORMS[current];
}

function windOf(wave: number, theme: WaveTheme, seed: number): number {
  const sign = createRng(seed + wave * 53).pick([-1, 1]);
  switch (theme) {
    case 'brise': return sign * 0.58;
    case 'bulles': return sign * 0.36;
    case 'orage': return sign * 0.25;
    case 'volt': return sign * 0.45;
    case 'ciseaux': return sign * 0.85;
    case 'cyclone': return sign * 0.95;
    case 'bourrasque': return sign * 1;
    case 'supercellule': return sign * 1;
    default: return 0;
  }
}

// Progression continue : accueillante sur les premières averses, puis sans plafond précoce.
function baseSpeed(wave: number): number {
  if (wave <= 9) return 4.6 + (wave - 1) * 0.52;
  return Math.min(14.5, 8.76 + (wave - 9) * 0.36);
}

function rowGapOf(wave: number): number {
  if (wave <= 6) return BASE_ROW_GAP;
  return Math.max(3.35, BASE_ROW_GAP - (wave - 6) * 0.065);
}

type Formation =
  | 'solo' | 'twins' | 'star' | 'guard' | 'gate' | 'bait' | 'split' | 'slide'
  | 'storm_guard' | 'storm_gate' | 'storm_bait' | 'storm_slide' | 'ribbon' | 'slalom';
type Row = [lane: number, formation: Formation];

const INTRO: Row[] = [
  [0, 'solo'], [1, 'star'], [2, 'guard'], [1, 'twins'], [0, 'solo'], [-1, 'guard'],
  [-2, 'star'], [-1, 'twins'], [0, 'gate'], [2, 'guard'], [1, 'star'], [-1, 'twins'],
];

const BREEZE_ROUTES: Row[][] = [
  [[-1, 'twins'], [0, 'star'], [2, 'ribbon'], [1, 'guard'], [-1, 'twins'], [-2, 'bait']],
  [[1, 'star'], [2, 'twins'], [0, 'gate'], [-2, 'ribbon'], [-1, 'guard'], [1, 'split']],
  [[0, 'twins'], [-2, 'ribbon'], [-1, 'star'], [1, 'twins'], [2, 'guard'], [0, 'gate']],
];

const BUBBLE_ROUTES: Row[][] = [
  [[0, 'twins'], [2, 'ribbon'], [1, 'guard'], [-1, 'twins'], [-2, 'bait'], [0, 'gate']],
  [[-1, 'star'], [-2, 'twins'], [0, 'gate'], [2, 'ribbon'], [1, 'split'], [-1, 'guard']],
  [[1, 'twins'], [2, 'guard'], [0, 'star'], [-1, 'twins'], [-2, 'ribbon'], [1, 'slide']],
];

const STORM_ROUTES: Row[][] = [
  [[-1, 'storm_guard'], [0, 'storm_gate'], [2, 'slalom'], [1, 'twins'], [-2, 'storm_bait'], [-1, 'star']],
  [[2, 'slalom'], [1, 'storm_slide'], [0, 'storm_gate'], [-1, 'twins'], [-2, 'storm_guard'], [1, 'split']],
  [[0, 'storm_gate'], [-2, 'slalom'], [-1, 'storm_guard'], [1, 'star'], [2, 'storm_slide'], [0, 'twins']],
];

const COMET_ROUTES: Row[][] = [
  [[0, 'solo'], [2, 'slalom'], [-1, 'star'], [1, 'storm_guard'], [-2, 'ribbon'], [0, 'storm_gate']],
  [[-1, 'star'], [2, 'storm_bait'], [0, 'solo'], [-2, 'slalom'], [1, 'twins'], [-1, 'storm_slide']],
  [[1, 'solo'], [-2, 'ribbon'], [0, 'storm_gate'], [2, 'slalom'], [-1, 'star'], [1, 'storm_guard']],
];

const CROSS_ROUTES: Row[][] = [
  [[-2, 'storm_slide'], [2, 'ribbon'], [-1, 'split'], [2, 'slalom'], [-2, 'storm_bait'], [0, 'storm_gate']],
  [[2, 'slalom'], [-2, 'storm_slide'], [1, 'twins'], [-2, 'ribbon'], [1, 'storm_guard'], [0, 'gate']],
];

const BOSS_ROUTES: Row[][] = [
  [[-2, 'guard'], [-1, 'twins'], [0, 'star'], [1, 'guard'], [2, 'bait'], [1, 'twins']],
  [[0, 'gate'], [-1, 'star'], [1, 'twins'], [2, 'slalom'], [0, 'star'], [-2, 'ribbon']],
  [[-1, 'twins'], [-2, 'bait'], [0, 'storm_gate'], [1, 'star'], [2, 'storm_guard'], [0, 'twins']],
];

const waveOf = (row: number) => 1 + Math.floor(row / ROWS_PER_WAVE);

interface SlotPlan {
  kind: Drop['kind'];
  variant: number;
  bubble: boolean;
  comet: boolean;
  mode: 'lane' | 'offset' | 'edge' | 'neg_lane' | 'zero' | 'gate_left' | 'gate_right' | 'slalom_star' | 'slalom_storm' | 'guard_clamp';
  offset: number;
}

interface RowPlan {
  seed: number;
  row: number;
  wave: number;
  y0: number;
  speed: number;
  gap: number;
  mirror: number;
  lane: number;
  cometRow: boolean;
  sway: boolean;
  drift: number;
  slideToCenter: boolean;
  swayAmp: number;
  swayFreq: number;
  swayDir: number;
  slots: SlotPlan[];
}

function poolFor(theme: WaveTheme, wave: number): Row[][] {
  switch (theme) {
    case 'brise': return BREEZE_ROUTES;
    case 'bulles': return BUBBLE_ROUTES;
    case 'orage':
    case 'cyclone':
    case 'supercellule': return STORM_ROUTES;
    case 'cometes':
    case 'meteores': return COMET_ROUTES;
    case 'ciseaux':
    case 'bourrasque': return CROSS_ROUTES;
    default:
      return wave <= 3 ? [BOSS_ROUTES[0]] : BOSS_ROUTES;
  }
}

function buildRowPlan(seed: number, row: number): RowPlan {
  const beat = row % ROWS_PER_WAVE;
  const wave = waveOf(row);
  const theme = themeOf(wave, seed);
  const y0 = row < 3 ? -1 + row * BASE_ROW_GAP : ENTRY;
  const speed = baseSpeed(wave);
  const gap = rowGapOf(wave);
  const section = wave === 1 ? 0 : Math.floor(row / 6);
  const pattern = createRng(seed + section * 13);
  const mirror = pattern.pick([-1, 1]);
  const pool = poolFor(theme, wave);
  const [lane, formation] = wave === 1 ? INTRO[beat] : pattern.pick(pool)[beat % 6];
  const rng = createRng(seed + row);

  const hasBubbles = theme === 'bulles' || theme === 'volt' || theme === 'cyclone' ||
    theme === 'bourrasque' || theme === 'supercellule' || (theme === 'ciseaux' && beat % 3 === 1);
  const bubbleChance = theme === 'bulles' ? 0.72 : theme === 'volt' ? 0.45 : Math.min(0.65, 0.35 + wave * 0.015);

  const canComet = row >= 3 && (theme === 'cometes' || theme === 'meteores' || theme === 'supercellule' ||
    (theme === 'bourrasque' && beat % 4 === 2) || (wave >= 12 && theme === 'jumeaux' && beat % 5 === 2));
  const cometEligible = formation === 'solo' || formation === 'star' || formation === 'guard' || formation === 'storm_guard';
  const cometRow = canComet && cometEligible && (theme === 'cometes' ? beat % 2 === 0 : beat % 3 === 0);

  const slots: SlotPlan[] = [];
  const addCat = (mode: SlotPlan['mode'], offset = 0, allowBubble = true, isComet = false) => {
    const variant = row > 0 ? rng.int(0, 4) : 0;
    const bubble = !isComet && allowBubble && hasBubbles && rng.next() < bubbleChance;
    slots.push({ kind: 'cat', variant, bubble, comet: isComet, mode, offset });
  };
  const addOther = (kind: Drop['kind'], mode: SlotPlan['mode'], offset = 0) => {
    slots.push({ kind, variant: 0, bubble: false, comet: false, mode, offset });
  };

  if (formation === 'slalom') {
    addCat('zero', 0, true, false);
    addOther('star', 'slalom_star', 0);
    addOther('storm', 'slalom_storm', 0);
  } else {
    addCat('lane', 0, true, cometRow);
    switch (formation) {
      case 'twins':
        addCat('offset', 2.35, true, false);
        break;
      case 'star':
        addOther('star', 'offset', 2.55);
        break;
      case 'guard': {
        const close = rng.next() < Math.min(0.8, (wave - 1) * 0.15);
        if (close) addOther('bomb', 'offset', rng.range(3.65, 5.9));
        else addOther('bomb', 'edge', rng.range(0.55, 1));
        break;
      }
      case 'storm_guard':
        addOther('storm', 'guard_clamp', rng.range(3.7, 5.6));
        break;
      case 'gate': {
        const roll = rng.next();
        addOther('bomb', 'gate_left', roll);
        addOther('bomb', 'gate_right', roll);
        break;
      }
      case 'storm_gate': {
        const roll = rng.next();
        const dualStorm = wave >= 10 || rng.next() < 0.5;
        addOther('storm', 'gate_left', roll);
        addOther(dualStorm ? 'storm' : 'bomb', 'gate_right', roll);
        break;
      }
      case 'bait':
        addOther('bomb', 'zero', 0);
        addOther('star', 'neg_lane', 0);
        break;
      case 'storm_bait':
        addOther('storm', 'zero', 0);
        addOther('star', 'neg_lane', 0);
        break;
      case 'slide':
        addOther('bomb', 'offset', 3.7);
        break;
      case 'storm_slide':
        addOther('storm', 'offset', 3.7);
        break;
      case 'split':
        addOther('star', 'zero', 0);
        addCat('neg_lane', 0, true, false);
        break;
      case 'ribbon':
        addCat('offset', 2.45, true, false);
        addOther(wave >= 11 && beat % 2 === 1 ? 'storm' : 'star', 'neg_lane', 0);
        break;
    }
  }

  const slideToCenter = formation === 'slide' || formation === 'storm_slide';
  const swayTheme = theme === 'brise' || theme === 'bulles' || theme === 'cyclone' ||
    (theme === 'supercellule' && row % 2 === 0) || (theme === 'volt' && beat % 2 === 0);
  const sway = !slideToCenter && !cometRow && row >= 3 && swayTheme;
  const crossTheme = theme === 'ciseaux' || theme === 'bourrasque' || (theme === 'supercellule' && row % 2 === 1);

  let drift = row === 0 ? 0 : rng.range(-1.5, 1.5);
  if (crossTheme && !slideToCenter) {
    drift = (row % 2 === 0 ? 1 : -1) * rng.range(4.2, 7.8);
  }
  const swayAmp = sway ? rng.range(2.1, theme === 'cyclone' || theme === 'supercellule' ? 4.4 : 3.3) : 0;
  const swayFreq = sway ? rng.range(0.85, 1.32) : 1;
  const swayDir = (row % 2 === 0 ? 1 : -1) * mirror;

  return {
    seed, row, wave, y0, speed, gap, mirror, lane, cometRow, sway, drift,
    slideToCenter, swayAmp, swayFreq, swayDir, slots,
  };
}

const planCache = new Array<RowPlan | undefined>(16);

function getRowPlan(seed: number, row: number): RowPlan {
  const index = row & 15;
  const cached = planCache[index];
  if (cached && cached.seed === seed && cached.row === row) return cached;
  const plan = buildRowPlan(seed, row);
  planCache[index] = plan;
  return plan;
}

function slotX0(plan: RowPlan, slot: SlotPlan, edge: number): number {
  const x = plan.mirror * plan.lane * edge / 2;
  const inward = x > 0 ? -1 : 1;
  switch (slot.mode) {
    case 'lane': return x;
    case 'neg_lane': return -x;
    case 'zero': return 0;
    case 'offset': return x + inward * slot.offset;
    case 'guard_clamp': return clamp(x + inward * Math.min(slot.offset, edge + Math.abs(x) - 0.15), -edge, edge);
    case 'edge': return inward * edge * slot.offset;
    case 'gate_left': {
      const lo = slot.kind === 'storm' ? 3.55 : 3.4;
      return -(lo + slot.offset * (Math.min(5.8, edge) - lo));
    }
    case 'gate_right': {
      const lo = slot.kind === 'storm' ? 3.55 : 3.4;
      return lo + slot.offset * (Math.min(5.8, edge) - lo);
    }
    case 'slalom_star': return x * 0.56;
    case 'slalom_storm': return -x * 0.88;
  }
}

function placeRowDrop(d: Drop, plan: RowPlan, slotIndex: number, width: number, elapsed: number, rate = 1): void {
  const edge = width / 2 - 1.25;
  let xMin = Infinity, xMax = -Infinity;
  let x0 = 0;
  for (let i = 0; i < plan.slots.length; i++) {
    const sx = slotX0(plan, plan.slots[i], edge);
    if (sx < xMin) xMin = sx;
    if (sx > xMax) xMax = sx;
    if (i === slotIndex) x0 = sx;
  }

  let y: number, vy: number;
  if (plan.cometRow) {
    const hoverSpeed = plan.speed * COMET_HOVER_RATIO;
    const diveSpeed = plan.speed * COMET_DIVE_RATIO;
    if (elapsed < COMET_HOVER_TICKS) {
      y = plan.y0 - hoverSpeed * (elapsed * DT);
      vy = -hoverSpeed;
    } else {
      const yHover = plan.y0 - hoverSpeed * (COMET_HOVER_TICKS * DT);
      y = yHover - diveSpeed * ((elapsed - COMET_HOVER_TICKS) * DT);
      vy = -diveSpeed;
    }
  } else {
    y = plan.y0 - plan.speed * (elapsed * DT);
    vy = -plan.speed;
  }

  const lo = -edge - xMin;
  const hi = edge - xMax;
  const u = (plan.y0 - y) / (2 * ENTRY);
  const duDt = (-vy * rate) / (2 * ENTRY);

  if (plan.sway) {
    const mid = (lo + hi) / 2;
    const half = (hi - lo) / 2;
    const swing = clamp(plan.swayAmp, 0, half * 0.82);
    const room = half - swing;
    const bias = clamp(plan.drift, mid - room, mid + room);
    const env = u < 1 ? u * (2 - u) : 1;
    const dEnv = u < 1 ? 2 * (1 - u) : 0;
    const w = plan.swayDir * smoothWave(plan.swayFreq * u);
    const dw = plan.swayDir * plan.swayFreq * smoothWaveSlope(plan.swayFreq * u);
    d.x = x0 + env * (bias + swing * w);
    d.vx = (dEnv * (bias + swing * w) + env * swing * dw) * duDt;
  } else {
    const rawDrift = plan.slideToCenter ? -(plan.mirror * plan.lane * edge / 2) : plan.drift;
    const drift = clamp(rawDrift, lo, hi);
    d.x = x0 + drift * u;
    d.vx = drift * duDt;
  }
  d.y = y;
  d.vy = vy * rate;
}

function nextRowDelayTicks(plan: RowPlan): number {
  const distance = plan.y0 + plan.gap - ENTRY;
  if (!plan.cometRow) return Math.round(distance * TICK_HZ / plan.speed);
  const hoverSpeed = plan.speed * COMET_HOVER_RATIO;
  const diveSpeed = plan.speed * COMET_DIVE_RATIO;
  const hoverDist = hoverSpeed * (COMET_HOVER_TICKS * DT);
  if (distance <= hoverDist) return Math.round(distance * TICK_HZ / hoverSpeed);
  return COMET_HOVER_TICKS + Math.round((distance - hoverDist) * TICK_HZ / diveSpeed);
}

function buildRow(s: Flight, row: number, spawnSkyTick: number): { drops: Drop[]; plan: RowPlan } {
  const plan = getRowPlan(s.seed, row);
  const rate = s.chronoTicks > 0 ? CHRONO_RATE : 1;
  const drops: Drop[] = [];
  for (let i = 0; i < plan.slots.length; i++) {
    const slot = plan.slots[i];
    const drop: Drop = {
      id: row * ROW_SIZE + i + 1,
      kind: slot.kind,
      variant: slot.kind === 'cat' ? slot.variant : 0,
      x: 0, y: plan.y0, vx: 0, vy: -plan.speed * rate,
      spawnTick: spawnSkyTick,
    };
    if (slot.bubble) drop.bubble = true;
    if (slot.comet) drop.comet = true;
    placeRowDrop(drop, plan, i, s.width, 0, rate);
    drops.push(drop);
  }
  return { drops, plan };
}

function spawnRow(s: Flight): void {
  const wave = waveOf(s.row);
  if (wave !== s.wave) {
    // Après la dernière rangée, le duel continue jusqu'à la chute du ou des boss.
    if (s.drones.some(d => d.boss)) return;
    s.wave = wave;
    s.theme = themeOf(wave, s.seed);
    s.wind = windOf(wave, s.theme, s.seed);
    s.events.push({ type: 'wave', wave, theme: s.theme });
  }
  reinforce(s, s.row % ROWS_PER_WAVE);
  const row = s.row++;
  const { drops, plan } = buildRow(s, row, s.skyTick);
  s.drops.push(...drops);
  s.nextRowTick = s.skyTick + nextRowDelayTicks(plan);
}

export function resizeFlight(s: Flight, width: number): void {
  if (s.width === width) return;
  const scale = (width / 2 - SHIP_HALF_WIDTH) / (s.width / 2 - SHIP_HALF_WIDTH);
  s.ship.x *= scale;
  s.ship.vx *= scale;
  const ratio = width / s.width;
  for (const shot of s.shots) shot.x *= ratio;
  for (const drone of s.drones) {
    const role = drone.role ?? (drone.boss ? 'baron' : 'scout');
    drone.x *= patrolEdge(width, drone.boss) / patrolEdge(s.width, drone.boss);
    drone.vx = Math.sign(drone.vx) * patrolSpeed(width, drone.boss, role);
  }
  s.width = width;
  const rate = s.chronoTicks > 0 ? CHRONO_RATE : 1;
  for (const d of s.drops) {
    if (d.skimming) d.skimming = false;
    if (d.id < 0 || d.spawnTick === undefined) {
      // Les projectiles des drones ou cibles aimantées suivent une balistique libre.
      d.x *= ratio;
      d.vx *= ratio;
      continue;
    }
    const row = Math.floor((d.id - 1) / ROW_SIZE);
    const slot = (d.id - 1) % ROW_SIZE;
    const plan = getRowPlan(s.seed, row);
    placeRowDrop(d, plan, slot, s.width, s.skyTick - d.spawnTick, rate);
  }
}

export function createFlight(width: number, seed: number): Flight {
  const theme = themeOf(1, seed);
  const s: Flight = {
    width, seed, ship: { x: 0, y: -6.5, vx: 0, vy: 0 }, drops: [],
    drones: [], shots: [], weapon: 'cannon', weaponLevel: 1,
    modules: [], core: 'nova', shield: false, shieldCharge: 0, chronoTicks: 0,
    nextWingmanTick: Math.round(0.45 * TICK_HZ),
    nextId: 1, nextShotTick: Math.round(0.36 * TICK_HZ), kills: 0, coins: 0,
    tick: 0, skyTick: 0, wave: 1, theme, wind: windOf(1, theme, seed), row: 0, nextRowTick: 0,
    score: 0, caught: 0, missed: 0, combo: 0, bestCombo: 0, multiplier: 1,
    charge: 0, lives: 3, maxLives: 3, lostLives: [], invulnerable: 0, ended: false, events: [],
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
function steer(p: number, v: number, goal: number, speed: number, stop?: number, boost = 1): number {
  const braking = goal * v < 0 || Math.abs(goal) < Math.abs(v);
  const step = speed * (braking ? .62 : .25 * boost);
  const move = (v + clamp(goal - v, -step, step)) * DT;
  if (stop !== undefined && (stop - p) * move >= 0 && Math.abs(move) >= Math.abs(stop - p)) return stop;
  return p + move;
}

function fly(s: Flight, input: FlightInput): void {
  const { ship } = s;
  const turbo = s.modules.includes('turbo');
  const mult = turbo ? 1.24 : 1;
  const horizontal = speedX(s.width) * mult;
  const vertical = SPEED_Y * mult;
  let dx = input.dx ?? 0, dy = input.dy ?? 0;
  const target = !dx && !dy && input.target ? clampTarget(s, input.target.x, input.target.y) : undefined;
  if (target) {
    dx = (target.x - ship.x) / (horizontal * DT);
    dy = (target.y - ship.y) / (vertical * DT);
  }
  const length = Math.max(1, Math.sqrt(dx * dx + dy * dy));
  const boost = turbo ? 1.3 : 1;
  const { x, y } = clampTarget(s,
    steer(ship.x, ship.vx, horizontal * dx / length, horizontal, target?.x, boost),
    steer(ship.y, ship.vy, vertical * dy / length, vertical, target?.y, boost));
  ship.vx = (x - ship.x) / DT;
  ship.vy = (y - ship.y) / DT;
  ship.x = x;
  ship.y = y;
}

function separation(s: Flight, drop: Drop): number {
  // Les bouts d'ailes attrapent les chats mais ne déclenchent ni bombes ni orbes.
  const hazard = drop.kind === 'bomb' || drop.kind === 'storm';
  const turbo = !hazard && s.modules.includes('turbo');
  const dx = (drop.x - s.ship.x) / (hazard ? 1.55 : turbo ? 2.82 : 2.35);
  const dy = (drop.y - s.ship.y) / (hazard ? 1.05 : turbo ? 1.82 : 1.55);
  return dx * dx + dy * dy;
}

function loseCombo(s: Flight, source: Drop | Drone): void {
  const { id, x, y, vx, vy } = source;
  const miss = 'kind' in source && source.kind === 'cat';
  if (s.invulnerable === 0 && s.shield) {
    s.shield = false;
    s.shieldCharge = 0;
    s.invulnerable = Math.round(0.85 * TICK_HZ);
    s.events.push({ type: 'shield', x: miss ? s.ship.x : x, y: miss ? s.ship.y : y, savedCat: miss });
    if (miss) collect(s, source, false);
    return;
  }
  const storm = 'kind' in source && source.kind === 'storm';
  const variant = 'variant' in source ? (storm ? 3 : source.variant) : Number(source.boss);
  const event = { type: miss ? 'miss' : 'bomb', id, x, y, variant, points: 0,
    vx: vx - s.ship.vx, vy: vy - s.ship.vy } as const;
  if (s.invulnerable === 0) {
    const cause: DamageCause = 'boss' in source ? (source.boss ? 'boss' : 'drone') : storm ? 'storm' : event.type;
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

const POINTS = { cat: 100, star: 250, bomb: 50, storm: 100 };
const COINS = { cat: 1, star: 3, bomb: 2, storm: 2 };

export function addCharge(s: Flight, amount: number): void {
  if (s.charge >= 100) return;
  s.charge = Math.min(100, s.charge + amount);
  if (s.charge === 100) s.events.push({ type: 'ready', x: s.ship.x, y: s.ship.y });
}

// Attendre la sortie de la zone pour ne jamais récompenser l'entrée dans un danger.
function skim(s: Flight, d: Drop, gap: number): boolean {
  if (d.grazed || s.invulnerable) {
    d.skimming = false;
    return false;
  }
  const dynamo = s.modules.includes('dynamo');
  const storm = d.kind === 'storm';
  const radius = (storm ? 1.38 : 1.3) * (dynamo ? 1.24 : 1);
  if (gap <= radius * radius) {
    d.skimming = true;
    return false;
  }
  if (!d.skimming) return false;
  d.grazed = true;
  const gain = (storm ? 8 : 5) * (dynamo ? 2 : 1);
  const amount = Math.min(gain, 100 - s.charge);
  s.events.push({ type: 'graze', id: d.id, x: d.x, y: d.y,
    vx: d.vx - s.ship.vx, vy: d.vy - s.ship.vy, charge: amount, zapped: dynamo });
  addCharge(s, amount);
  if (dynamo) {
    if (storm) {
      s.score += 100 * s.multiplier;
    } else {
      // La bobine voltaïque foudroie la bombe tout juste frôlée.
      s.events.push({ type: 'arc', id: d.id, x: s.ship.x, y: s.ship.y, toX: d.x, toY: d.y });
      const points = 100 * s.multiplier;
      s.score += points;
      s.coins += COINS.bomb + (s.modules.includes('overclock') ? 1 : 0);
      s.events.push({ type: 'blast', id: d.id, x: d.x, y: d.y, vx: d.vx, vy: d.vy, variant: 3, points, damage: false });
      return true;
    }
  }
  return false;
}

function collect(s: Flight, d: Drop, nova: boolean): void {
  const { id, x, y } = d;
  const cat = d.kind === 'cat';
  const storm = d.kind === 'storm';
  const byShip = !nova && !d.shot;
  const bubbled = cat && byShip && !!d.bubble;
  const comet = cat && !!d.comet;
  const overclock = s.modules.includes('overclock');
  const turbo = s.modules.includes('turbo');
  const magnet = s.modules.includes('magnet');
  const previous = s.multiplier;
  if (cat) {
    s.caught++;
    s.combo++;
    s.bestCombo = Math.max(s.bestCombo, s.combo);
    const maxMult = overclock ? 8 : 5;
    s.multiplier = Math.min(maxMult, 1 + Math.floor(s.combo / 5));
    if (s.modules.includes('aegis') && !s.shield) {
      s.shieldCharge++;
      if (s.shieldCharge >= AEGIS_RECHARGE) {
        s.shield = true;
        s.shieldCharge = 0;
        s.events.push({ type: 'shield', x: s.ship.x, y: s.ship.y, savedCat: false, ready: true });
      }
    }
  }
  const type = cat ? 'catch' : d.kind === 'star' ? 'star' : 'blast';
  const reward = type !== 'blast' || nova || !!d.shot;
  let basePoints = comet ? 250 : bubbled ? 200 : POINTS[d.kind];
  if (cat && byShip && turbo) basePoints = Math.round(basePoints * 1.5);
  let baseCoins = comet ? 3 : bubbled ? 2 : COINS[d.kind];
  if (d.kind === 'star' && magnet) baseCoins += 2;
  if (reward && overclock) baseCoins += 1;
  const points = reward ? basePoints * s.multiplier : 0;
  if (reward) s.coins += baseCoins;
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
    const rescue: Rescue = {
      type, id, x, y, variant: d.variant, points, vx, vy, by, wing, late, twin,
      promoted: previous < s.multiplier, multiplier: s.multiplier,
    };
    if (bubbled) rescue.bubbled = true;
    if (comet) rescue.comet = true;
    s.events.push(rescue);
    s.lastRescue = nova ? undefined : { id, tick: s.tick };
  } else {
    s.events.push({ type, id, x, y, vx, vy, variant: storm ? 3 : d.variant, points, damage: false });
  }
  if (!nova && type !== 'blast') {
    const shotCharge = s.wave <= 8 ? 10 : Math.max(5, 11 - Math.floor(s.wave / 3));
    let gain = !cat ? (d.transmuted ? 10 : 30) : bubbled ? 20 : comet ? 18 : d.shot ? shotCharge : 10;
    if (cat && byShip && turbo) gain += 4;
    addCharge(s, gain);
  }
}

function attractDrops(s: Flight): void {
  const magnet = s.modules.includes('magnet');
  const chrono = s.chronoTicks > 0;
  if (!magnet && !chrono) return;
  const radius = magnet ? 4.8 : 3.7;
  const rSq = radius * radius;
  const pullSpeed = magnet ? 12.5 : 9.5;
  for (const d of s.drops) {
    if (d.kind !== 'cat' && d.kind !== 'star') continue;
    if (d.y > 8.5) continue;
    const dx = s.ship.x - d.x, dy = s.ship.y - d.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > rSq || distSq < 0.01) continue;
    // Détache l'objet de sa rangée pour l'aspirer en douceur vers les ailes.
    d.spawnTick = undefined;
    const dist = Math.sqrt(distSq);
    const strength = pullSpeed * (1 - dist / (radius * 1.35));
    d.vx = dx / dist * strength + s.ship.vx * 0.25;
    d.vy = dy / dist * strength + Math.min(0, d.vy * 0.35);
  }
}

const patrolEdge = (width: number, boss: boolean) => width / 2 - (boss ? 2.5 : 1.35);
function patrolSpeed(width: number, boss: boolean, role: DroneRole = boss ? 'baron' : 'scout'): number {
  const base = clamp(width / (boss ? 6.5 : 5), 2.1, 5.5);
  if (role === 'volt') return Math.min(7.2, base * 1.32);
  if (role === 'twins') return Math.min(6.4, base * 1.15);
  if (role === 'diver') return Math.min(6.8, base * 1.24);
  if (role === 'bomber') return base * 0.84;
  return base;
}
const RETREAT = 5.5 * TICK_HZ;

function spawnDrone(s: Flight, role: DroneRole, boss: boolean, side: number, hp: number, fireDelay = 2): void {
  s.drones.push({
    id: -s.nextId++, boss, role, hp, maxHp: hp, hit: 0, age: 0, volley: 0,
    fireIn: Math.round(TICK_HZ * fireDelay),
    x: patrolEdge(s.width, boss) * side * 0.88, y: 10.5,
    vx: -side * patrolSpeed(s.width, boss, role), vy: -5,
  });
}

function reinforce(s: Flight, beat: number): void {
  const bossWave = s.wave % 3 === 0;
  const rng = createRng(s.seed + s.row);
  if (bossWave) {
    if (beat !== 0) return;
    for (const d of s.drones) d.age = RETREAT;
    const theme = themeOf(s.wave, s.seed);
    const side = rng.pick([-1, 1]);
    if (theme === 'jumeaux') {
      const twinHp = s.wave <= 9 ? 8 : 8 + (s.wave - 9);
      spawnDrone(s, 'twins', true, -1, twinHp, 1.55);
      spawnDrone(s, 'twins', true, 1, twinHp, 2.2);
      s.drones[s.drones.length - 1].x *= 0.45;
      if (s.wave >= 27) {
        spawnDrone(s, 'volt', true, side, twinHp + 6, 2.7);
        s.drones[s.drones.length - 1].x = 0;
      }
    } else if (theme === 'volt') {
      const hp = s.wave <= 6 ? 11 : 8 + Math.round(s.wave * 1.6);
      spawnDrone(s, 'volt', true, side, hp, 1.75);
    } else {
      const hp = s.wave <= 3 ? 6 + s.wave : 6 + Math.round(s.wave * 1.6);
      spawnDrone(s, 'baron', true, side, hp, 2);
    }
    return;
  }

  const every = s.wave < 4 ? 6 : s.wave < 8 ? 4 : s.wave < 14 ? 3 : 2;
  if (s.wave === 1 ? beat !== 4 && beat !== 10 : beat % every !== 1) return;

  const side = rng.pick([-1, 1]);
  const baseHp = 2 + Math.floor(s.wave / 3);
  let role: DroneRole = 'scout';
  if (s.wave >= 8 && (s.theme === 'ciseaux' || s.theme === 'meteores' || s.theme === 'supercellule') && beat % 2 === 1) {
    role = rng.next() < 0.55 ? 'bomber' : 'diver';
  } else if (s.wave >= 5 && (s.theme === 'orage' || s.theme === 'cyclone' || s.theme === 'bourrasque' || rng.next() < 0.5)) {
    role = 'diver';
  }
  const hp = role === 'bomber' ? baseHp + 2 : baseHp;
  spawnDrone(s, role, false, side, hp, Math.max(1.15, 2 - s.wave * 0.04));

  // Escadrilles coordonnées dans les hautes vagues.
  if (s.wave >= 13 && beat === 5 && s.drones.length < 4) {
    const wingRole: DroneRole = role === 'bomber' ? 'diver' : 'scout';
    spawnDrone(s, wingRole, false, -side, baseHp, 1.6);
  }
}

function advanceDrones(s: Flight, fullNova: boolean, skyRate: number): void {
  for (const d of s.drones) {
    if (d.hit > 0) d.hit--;
    if (fullNova) {
      // Les premiers boss cèdent en deux supernovas ; les boss d'élite exigent aussi le combat.
      const damage = d.boss ? Math.min(12, Math.ceil(d.maxHp / 2)) : d.hp;
      d.hp -= damage;
      if (d.hp > 0) {
        s.events.push({ type: 'impact', weapon: 'nova', id: d.id, damage,
          x: d.x, y: d.y, vx: d.x - s.ship.x, vy: d.y - s.ship.y });
      }
      d.hit = 12;
      d.fireIn = Math.max(d.fireIn, TICK_HZ);
    }
    d.age += skyRate;
    const role = d.role ?? (d.boss ? 'baron' : 'scout');
    const edge = patrolEdge(s.width, d.boss);
    d.x += d.vx * DT * skyRate;
    if (Math.abs(d.x) > edge) {
      d.x = Math.sign(d.x) * edge;
      d.vx *= -1;
    }
    const retreatTicks = role === 'bomber' ? RETREAT + TICK_HZ : RETREAT;
    if (!d.boss && d.age >= retreatTicks) {
      d.vy = 6;
    } else {
      const low = role === 'diver' ? 2.7 : role === 'volt' ? 3.7 : role === 'twins' ? 4.3 : 4.9;
      const high = role === 'diver' ? 6.9 : role === 'volt' ? 7.0 : 6.8;
      const climb = role === 'diver' ? 2.5 : role === 'volt' ? 2.1 : role === 'twins' ? 1.6 : 1.2;
      if (d.y <= low) d.vy = climb;
      if (d.y >= high && d.vy > 0) d.vy = -climb;
      d.fireIn -= skyRate;
    }
    d.y += d.vy * DT * skyRate;
  }
}

function launchHazard(s: Flight, d: Drone, side: number, kind: 'bomb' | 'storm' = 'bomb'): void {
  const x = clamp(d.x + side * 1.25, -(s.width / 2 - 1.15), s.width / 2 - 1.15);
  const y = d.y - 0.9;
  const speed = kind === 'storm'
    ? Math.min(9.5, 4.8 + 0.22 * s.wave)
    : Math.min(12.2, 5.3 + 0.31 * s.wave);
  const travel = Math.max(1, (y - s.ship.y) / speed);
  const maxVx = kind === 'storm' ? 3.2 : 5.6;
  const vx = clamp((s.ship.x - x) / travel, -maxVx, maxVx) + side * (kind === 'storm' ? 0.9 : 1.2);
  s.drops.push({ id: -s.nextId++, kind, x, y, vx, vy: -speed, variant: 0 });
}

function fireDrone(s: Flight, d: Drone): void {
  const role = d.role ?? (d.boss ? 'baron' : 'scout');
  const v = d.volley++;
  if (role === 'volt') {
    if (v % 2 === 0) {
      const flank = v % 4 === 0 ? -0.95 : 0.95;
      launchHazard(s, d, flank, 'storm');
      if (s.wave >= 15) launchHazard(s, d, -flank, 'bomb');
    } else {
      launchHazard(s, d, -1, 'bomb');
      launchHazard(s, d, 1, 'bomb');
    }
    d.fireIn = Math.round(TICK_HZ * Math.max(0.78, 1.48 - s.wave * 0.035));
    return;
  }
  if (role === 'twins') {
    if (s.wave >= 18 && v % 2 === 1) {
      launchHazard(s, d, -1.1, 'bomb');
      launchHazard(s, d, 1.1, 'storm');
    } else {
      const spread = v % 2 === 0 ? -0.85 : 0.85;
      launchHazard(s, d, spread, 'bomb');
    }
    d.fireIn = Math.round(TICK_HZ * Math.max(0.95, 1.85 - s.wave * 0.03));
    return;
  }
  if (d.boss) {
    if (v % 2 === 0) {
      launchHazard(s, d, -1, 'bomb');
      launchHazard(s, d, 1, 'bomb');
      if (s.wave >= 12) launchHazard(s, d, 0, v % 4 === 0 ? 'storm' : 'bomb');
    } else {
      launchHazard(s, d, 0, 'bomb');
    }
    if (s.wave >= 12 && v % 5 === 3 && s.drones.length < 3) {
      spawnDrone(s, 'diver', false, d.x > 0 ? -1 : 1, 3 + Math.floor(s.wave / 4), 1.3);
    }
    d.fireIn = Math.round(TICK_HZ * Math.max(0.75, 1.65 - s.wave * 0.045));
    return;
  }
  if (role === 'bomber') {
    launchHazard(s, d, -0.9, 'bomb');
    launchHazard(s, d, 0.9, 'bomb');
    if (s.wave >= 13 && v % 2 === 1) launchHazard(s, d, 0, 'storm');
    d.fireIn = Math.round(TICK_HZ * Math.max(1.05, 2.25 - s.wave * 0.045));
    return;
  }
  launchHazard(s, d, 0, 'bomb');
  const baseDelay = role === 'diver' ? 1.85 : 2.15;
  d.fireIn = Math.round(TICK_HZ * Math.max(0.72, baseDelay - s.wave * 0.05));
}

function resolveDrones(s: Flight, fullNova: boolean): void {
  const overclock = s.modules.includes('overclock');
  let keep = 0;
  for (const d of s.drones) {
    if (s.lives === 0) {
      s.drones[keep++] = d;
      continue;
    }
    if (d.hp <= 0) {
      const twin = d.role === 'twins';
      const points = (d.boss ? (twin ? 1000 : 1500) : d.role === 'bomber' ? 450 : 300) * s.multiplier;
      s.score += points;
      s.coins += (d.boss ? (twin ? 15 : 20) : d.role === 'bomber' ? 7 : 5) + (overclock ? 1 : 0);
      s.kills++;
      s.events.push({
        type: 'kill', id: d.id, variant: Number(d.boss), x: d.x, y: d.y,
        vx: d.vx, vy: d.vy, points, damage: false,
      });
      continue;
    }
    if (d.y > 11.5) continue;
    const scale = d.role === 'twins' ? 0.84 : 1;
    const dx = (s.ship.x - d.x) / ((d.boss ? 3 : 1.9) * scale);
    const dy = (s.ship.y - d.y) / ((d.boss ? 1.9 : 1.2) * scale);
    if (!fullNova && !s.invulnerable && dx * dx + dy * dy < 1) {
      loseCombo(s, d);
      if (!d.boss) continue;
    }
    if (d.fireIn <= 0 && s.lives > 0) fireDrone(s, d);
    s.drones[keep++] = d;
  }
  s.drones.length = keep;
}

export function stepFlight(s: Flight, input: FlightInput = {}): void {
  if (s.ended) return;
  if (s.invulnerable > 0) s.invulnerable--;
  fly(s, input);

  // Priorité au déclenchement spécial, même au tout dernier tick avant l'impact ou la sortie.
  const triggerSpecial = !!input.nova && s.charge === 100 && (s.drops.length > 0 || s.drones.length > 0);
  const fullNova = triggerSpecial && s.core === 'nova';
  const chronoBurst = triggerSpecial && s.core === 'chrono';
  const pulsarBurst = triggerSpecial && s.core === 'pulsar';

  if (triggerSpecial) {
    s.charge = 0;
    if (s.core === 'nova') s.events.push({ type: 'nova', x: s.ship.x, y: s.ship.y });
    else s.events.push({ type: 'nova', core: s.core, x: s.ship.x, y: s.ship.y });
  }
  if (chronoBurst) {
    s.chronoTicks = Math.round(4.5 * TICK_HZ);
    s.nextShotTick = Math.min(s.nextShotTick, s.tick);
  } else if (s.chronoTicks > 0) {
    s.chronoTicks--;
  }
  if (pulsarBurst) {
    for (const d of s.drops) {
      if ((d.kind === 'bomb' || d.kind === 'storm') && d.y <= 10.2) {
        d.kind = 'star';
        d.transmuted = true;
        d.bubble = false;
        d.skimming = false;
        d.grazed = false;
        d.spawnTick = undefined;
        d.vx = 0;
        d.vy = -3.2;
        s.events.push({ type: 'transmute', id: d.id, x: d.x, y: d.y });
      }
    }
    launchPulsarBarrage(s);
  }

  const skyRate = s.chronoTicks > 0 ? CHRONO_RATE : 1;
  advanceDrones(s, fullNova, skyRate);

  if (!fullNova) {
    const nextSkyTick = s.skyTick + skyRate;
    attractDrops(s);
    for (const d of s.drops) {
      if (d.popGuard && d.popGuard > 0) d.popGuard--;
      if (d.id > 0 && d.spawnTick !== undefined) {
        const row = Math.floor((d.id - 1) / ROW_SIZE);
        const slot = (d.id - 1) % ROW_SIZE;
        placeRowDrop(d, getRowPlan(s.seed, row), slot, s.width, nextSkyTick - d.spawnTick, skyRate);
      } else {
        const stepRate = d.id < 0 ? skyRate : 1;
        d.x += d.vx * DT * stepRate;
        d.y += d.vy * DT * stepRate;
      }
    }
    updateShots(s);
  }

  let keep = 0;
  for (const d of s.drops) {
    const urgentRescue = (chronoBurst && d.kind === 'cat' && d.y < -6.8) ||
      (pulsarBurst && d.kind === 'cat' && (d.y < -6.5 || (d.x - s.ship.x) * (d.x - s.ship.x) + (d.y - s.ship.y) * (d.y - s.ship.y) <= 5.5 * 5.5));
    if (s.lives === 0) {
      s.drops[keep++] = d;
    } else if (fullNova || urgentRescue || d.shot) {
      collect(s, d, fullNova || urgentRescue);
    } else if (d.y < EXIT || Math.abs(d.x) > s.width / 2 + 1) {
      if (d.kind === 'cat') loseCombo(s, d);
    } else {
      const gap = separation(s, d);
      const hazard = d.kind === 'bomb' || d.kind === 'storm';
      if (gap > 1) {
        const zapped = hazard && skim(s, d, gap);
        if (!zapped) s.drops[keep++] = d;
      } else if (hazard && s.invulnerable === 0) loseCombo(s, d);
      else collect(s, d, false);
    }
  }
  s.drops.length = keep;
  resolveDrones(s, fullNova);
  s.tick++;
  s.skyTick += skyRate;
  if (s.lives === 0) {
    s.ended = true;
    s.events.push({ type: 'end' });
  } else if (s.skyTick >= s.nextRowTick) {
    spawnRow(s);
  }
}

export function drainFlightEvents(s: Flight): FlightEvent[] {
  const events = s.events;
  s.events = [];
  return events;
}
