import { describe, expect, it } from 'vitest';
import { TICK_HZ } from './constants';
import { clampTarget, createFlight, drainFlightEvents, equip, equipLoadout, EXIT, resizeFlight, stepFlight, themeOf } from './flight';
import type { Drone, Drop, Flight, FlightInput, Weapon } from './flight';

function drop(kind: Drop['kind'], id = 1, x = 0, y = -6.5): Drop {
  return { kind, id, variant: 0, x, y, vx: 0, vy: -5 };
}

function advance(s: Flight, ticks: number, input: FlightInput = {}): void {
  for (let i = 0; i < ticks && !s.ended; i++) stepFlight(s, input);
}

describe('Pilotage', () => {
  it('rejoint le pointeur sans téléportation et donne la priorité au clavier', () => {
    const s = createFlight(20, 12);
    const target = { x: 4, y: 3 };
    stepFlight(s, { target });
    expect(s.ship.x).toBeGreaterThan(0);
    expect(s.ship.x).toBeLessThan(1);
    advance(s, TICK_HZ, { target });
    expect(s.ship).toEqual({ ...target, vx: 0, vy: 0 });
    advance(s, 2 * TICK_HZ, { target, dx: -1, dy: 1 });
    expect(s.ship).toMatchObject({ x: -8.3, y: 6.5 });
    expect(clampTarget(s, -100, 40)).toEqual({ x: s.ship.x, y: s.ship.y });
  });

  it('repositionne les objets restants après rotation, sans perdre les espacements', () => {
    const s = createFlight(34, 33);
    advance(s, TICK_HZ);
    expect(s.caught).toBe(1);
    const before = structuredClone(s.drops);
    resizeFlight(s, 11);
    const narrow = createFlight(11, 33);
    advance(narrow, TICK_HZ);
    expect(s.drops).toHaveLength(narrow.drops.length);
    for (const [i, d] of s.drops.entries()) {
      expect(d.id).toBe(narrow.drops[i].id);
      expect(d.x).toBeCloseTo(narrow.drops[i].x, 10);
      expect(d.vx).toBe(narrow.drops[i].vx);
    }
    resizeFlight(s, 34);
    for (const [i, d] of s.drops.entries()) expect(d.x).toBeCloseTo(before[i].x, 10);
  });
});

describe('Risques et récompenses', () => {
  it.each(['miss', 'bomb', 'drone', 'boss'] as const)('attribue une seule perte de vie à la cause %s', cause => {
    const s = createFlight(24, 16);
    expect(s.lostLives).toEqual([]);
    s.drops = [];
    if (cause === 'miss') s.drops.push(drop('cat', 1, 8, EXIT));
    else if (cause === 'bomb') s.drops.push(drop('bomb'));
    else {
      s.ship.y = 6;
      s.drones.push({ ...drone(0), boss: cause === 'boss' });
    }
    advance(s, 2);
    expect(s.lives).toBe(2);
    expect(s.lostLives).toEqual([cause]);
    expect(drainFlightEvents(s)).toMatchObject([
      { type: cause === 'miss' ? 'miss' : 'bomb', damage: true, cause },
    ]);
  });

  it('attrape en bout d’aile, épargne une bombe frôlée et évite le double dégât', () => {
    const s = createFlight(24, 46);
    s.drops = [drop('cat', 1, 2), drop('bomb', 2, -2)];
    stepFlight(s);
    expect(s).toMatchObject({ caught: 1, score: 100, charge: 10, lives: 3 });
    expect(s.drops.map(d => d.id)).toEqual([2]);
    s.drops = [drop('bomb', 3), drop('cat', 4, 8, -9.99), drop('star', 5, 0, -9.99)];
    stepFlight(s);
    expect(s).toMatchObject({ lives: 2, missed: 1, combo: 0, bestCombo: 1, multiplier: 1 });
    const events = drainFlightEvents(s);
    expect(events).toMatchObject([
      { type: 'catch', points: 100 }, { type: 'bomb', damage: true, cause: 'bomb' }, { type: 'miss', damage: false },
    ]);
    expect(events[2]).not.toHaveProperty('cause');
    expect(s.lostLives).toEqual(['bomb']);
    expect(drainFlightEvents(s)).toEqual([]);
  });

  it('ne comptabilise que les vies réellement perdues, dans l’ordre, jusqu’à la fin du vol', () => {
    const s = arena('cannon');
    for (const danger of [drop('bomb'), drop('cat', 2, 8, EXIT), drop('bomb', 3)]) {
      advance(s, s.invulnerable);
      s.drops.push(danger);
      stepFlight(s);
      expect(s.lostLives).toHaveLength(3 - s.lives);
    }
    expect(s.ended).toBe(true);
    stepFlight(s);
    expect(s.lostLives).toEqual(['bomb', 'miss', 'bomb']);
  });

  it('augmente le multiplicateur à chaque palier de 5 et annonce la charge une seule fois', () => {
    const s = createFlight(24, 5);
    for (let i = 1; i <= 7; i++) {
      s.drops = [drop('cat', i)];
      stepFlight(s, { nova: true });
    }
    expect(s).toMatchObject({ multiplier: 2, score: 1000, charge: 70 });
    s.drops = [drop('star', 8)];
    stepFlight(s);
    expect(s).toMatchObject({ score: 1500, charge: 100, combo: 7 });
    for (let i = 9; i < 29; i++) {
      s.drops = [drop('cat', i)];
      stepFlight(s);
    }
    expect(s.multiplier).toBe(5);
    expect(s.events.filter(e => e.type === 'catch' && e.promoted)).toMatchObject([
      { multiplier: 2 }, { multiplier: 3 }, { multiplier: 4 }, { multiplier: 5 },
    ]);
    expect(s.events.filter(e => e.type === 'ready')).toHaveLength(1);
    expect(s.events.some(e => e.type === 'nova')).toBe(false);
  });

  it('la supernova prime sur la collision et sur la sortie, sans se recharger elle-même', () => {
    const s = createFlight(24, 5);
    s.charge = 100;
    s.drops = [drop('bomb'), drop('cat', 2, 8, -9.99), drop('star', 3, 10, 3)];
    stepFlight(s, { nova: true });
    expect(s).toMatchObject({ score: 400, charge: 0, lives: 3, caught: 1, drops: [] });
    expect(s.events.map(e => e.type)).toEqual(['nova', 'blast', 'catch', 'star']);
  });

  it('la dernière vie fige immédiatement la partie, y compris les points', () => {
    const s = createFlight(24, 42);
    s.lives = 1;
    s.drops = [drop('bomb'), drop('cat', 2)];
    stepFlight(s);
    expect(s).toMatchObject({ ended: true, score: 0, lives: 0 });
    expect(s.events.map(e => e.type)).toEqual(['bomb', 'end']);
    const end = structuredClone(s);
    stepFlight(s, { dx: 1, nova: true });
    expect(s).toEqual(end);
  });
});

// Décide environ 7 fois par seconde sur les seules positions visibles, sans prédiction.
function pilot(width: number, seed: number): Flight {
  const s = createFlight(width, seed);
  let input: FlightInput = {};
  while (!s.ended && s.tick < TICK_HZ * 60) {
    if (s.tick % 16 === 0) {
      const first = s.drops.find(d => d.kind === 'cat' && d.y < 8);
      const danger = s.drops.some(d => d.kind === 'bomb' && d.y < 4 && Math.abs(d.x - s.ship.x) < 2);
      const crowded = s.drops.filter(d => d.kind === 'cat').length >= 4;
      input = {
        target: first && { x: first.x, y: Math.min(first.y, -3) },
        nova: s.charge === 100 && (danger || crowded),
      };
    }
    stepFlight(s, input);
    input.nova = false;
  }
  return s;
}

describe('Averses', () => {
  it('une même graine produit les mêmes trajectoires et événements', () => {
    expect(pilot(22, 442)).toEqual(pilot(22, 442));
    expect(createFlight(22, 441).drops).not.toEqual(createFlight(22, 442).drops);
  });

  it('les formations restent séparées à pleine vitesse et après une rotation', () => {
    const s = createFlight(11, 111);
    const ticks = 120 * TICK_HZ;
    s.invulnerable = ticks; // Observer aussi les vagues tardives sans les vider par supernova.
    let minGap = Infinity, minMargin = Infinity;
    for (let i = 0; i < ticks; i++) {
      if (i % (7 * TICK_HZ) === 0) resizeFlight(s, s.width === 11 ? 34 : 11);
      stepFlight(s);
      // Les bombes tirées par les drones traversent les rangées en visant le pilote.
      const formation = s.drops.filter(d => d.id > 0);
      for (let j = 0; j < formation.length; j++) {
        const d = formation[j];
        minMargin = Math.min(minMargin, s.width / 2 - Math.abs(d.x));
        for (let k = 0; k < j; k++) {
          const other = formation[k];
          minGap = Math.min(minGap, Math.hypot(d.x - other.x, d.y - other.y));
        }
      }
    }
    expect(s.wave).toBeGreaterThan(11);
    expect(minGap).toBeGreaterThan(1.8);
    expect(minMargin).toBeGreaterThan(0.9);
  });

  it.each([11, 21, 34])('largeur %i : piloter et déclencher une supernova bat nettement l’immobilité', width => {
    for (let seed = 0; seed < 12; seed++) {
      const idle = createFlight(width, seed);
      advance(idle, 20 * TICK_HZ);
      expect(idle.ended).toBe(true);
      const active = pilot(width, seed);
      expect(active.wave).toBeGreaterThanOrEqual(2);
      expect(active.events.some(e => e.type === 'nova')).toBe(true);
      expect(active.caught).toBeGreaterThan(2 * idle.caught);
      expect(active.score).toBeGreaterThan(2 * idle.score);
    }
  });

  it('un pilote qui se déplace seulement à l’horizontale peut financer sa première arme', () => {
    for (const width of [11, 21, 34]) {
      for (let seed = 0; seed < 12; seed++) {
        const s = createFlight(width, seed);
        while (s.wave === 1 && !s.ended && s.tick < 15 * TICK_HZ) {
          const cat = s.drops.find(d => d.kind === 'cat' && d.y < 7);
          const target = cat && { x: cat.x, y: s.ship.y };
          advance(s, Math.min(18, s.nextRowTick - s.tick), { target });
        }
        expect(s.wave).toBe(2);
        expect(s.coins).toBeGreaterThanOrEqual(12);
      }
    }
  });
});

const weapons: Weapon[] = ['cannon', 'spread', 'tesla', 'laser', 'boomerang', 'rocket'];

function arena(weapon: Weapon): Flight {
  const s = createFlight(24, 5);
  equip(s, weapon, 1);
  s.drops = [];
  s.nextRowTick = 10 * TICK_HZ;
  s.nextShotTick = 0;
  return s;
}

function drone(x: number, hp = 2): Drone {
  return {
    id: -99, hp, maxHp: hp, x, y: 6, vx: 0, vy: 0,
    age: TICK_HZ, boss: false, hit: 0, fireIn: TICK_HZ, volley: 0,
  };
}

describe('Arsenal', () => {
  it('débute avec une courte fenêtre sans tir et sauve le premier chat en moins d’une seconde', () => {
    const s = createFlight(24, 1);
    advance(s, TICK_HZ * 0.3);
    expect(s).toMatchObject({ shots: [], weapon: 'cannon', weaponLevel: 1, coins: 0 });
    advance(s, TICK_HZ * 0.3);
    expect(s).toMatchObject({ caught: 1, coins: 1, score: 100 });
    const event = s.events.find(e => e.type === 'catch');
    expect(event && 'y' in event && event.y).toBeGreaterThan(s.ship.y + 2);
    advance(s, TICK_HZ);
    expect(s.drones).toHaveLength(1);
    expect(s.drones[0].vx).not.toBe(0);
  });

  it('le canon s’arrête au premier obstacle et les étoiles se prennent en vol', () => {
    const s = arena('cannon');
    s.drops = [drop('star', 1, 0, -2), drop('bomb', 2, 0, 0), drop('cat', 3, 0, 3)];
    advance(s, 30);
    expect(s.shots).toHaveLength(0);
    expect(s.drops.map(d => d.kind)).toEqual(['star', 'cat']);
    expect(s).toMatchObject({ score: 50, coins: 2, caught: 0, charge: 0 });
    advance(s, 16, { dy: 1 });
    expect(s).toMatchObject({ score: 300, coins: 5, charge: 30 });
  });

  it('la salve tire dans trois directions et changer d’arme ne saute pas la recharge', () => {
    const s = arena('spread');
    stepFlight(s);
    expect(s.shots.map(b => Math.sign(b.vx))).toEqual([-1, 0, 1]);
    const next = s.nextShotTick;
    equip(s, 'rocket', 3);
    stepFlight(s);
    expect(s.nextShotTick).toBe(next);
    expect(s.shots.every(b => b.kind === 'spread' && b.level === 1)).toBe(true);
    advance(s, next - s.tick + 1);
    expect(s.shots.map(b => b.kind)).toEqual(['spread', 'spread', 'spread', 'rocket']);
    expect(s.shots[3].level).toBe(3);
  });

  it('le laser traverse la colonne et suit le pilote, sans toucher le même drone deux fois', () => {
    const s = arena('laser');
    s.drones.push(drone(0, 4));
    s.drops = [drop('cat', 1, 0, -2), drop('bomb', 2, 0, 2), drop('cat', 3, 2, 4)];
    stepFlight(s);
    expect(s).toMatchObject({ caught: 1, coins: 3, drones: [{ hp: 2, hit: 12 }] });
    advance(s, 7, { dx: 1 });
    expect(s.shots[0].x).toBe(s.ship.x);
    expect(s).toMatchObject({ caught: 2, coins: 4, drones: [{ hp: 2 }] });
    advance(s, 18);
    expect(s.shots).toHaveLength(0);
  });

  it('un missile poursuit un drone décalé et libère le chat voisin par explosion', () => {
    const s = arena('rocket');
    s.drones.push(drone(4));
    s.drops = [{ ...drop('cat', 1, 5.7, 6), vy: 0 }, { ...drop('star', 2, 3.6, 5), vy: 0 }];
    advance(s, 12);
    expect(s.shots[0].vx).toBeGreaterThan(0);
    advance(s, 94);
    expect(s).toMatchObject({ kills: 1, caught: 1, coins: 6, drops: [{ kind: 'star' }] });
    expect(s.events.filter(e => e.type === 'kill')).toHaveLength(1);
  });

  it.each(weapons)('%s : les améliorations accélèrent chaque recharge', weapon => {
    const intervals = [1, 2, 3].map(level => {
      const s = arena(weapon);
      equip(s, weapon, level);
      stepFlight(s);
      return s.nextShotTick;
    });
    expect(intervals[2]).toBeLessThan(intervals[1]);
    expect(intervals[1]).toBeLessThan(intervals[0]);
  });
});

describe('Drones et boss', () => {
  it('un drone mobile largue des bombes dirigées et le redimensionnement conserve leur mouvement', () => {
    const s = arena('cannon');
    const d = drone(7);
    d.vx = -2;
    s.drones.push(d);
    advance(s, TICK_HZ);
    expect(d.x).toBeCloseTo(5);
    expect(s.drops).toHaveLength(1);
    const bomb = s.drops[0];
    expect(bomb.kind).toBe('bomb');
    expect(bomb.vx).toBeLessThan(0);
    const { x, vx, y } = bomb;
    resizeFlight(s, 12);
    expect(bomb).toMatchObject({ x: x / 2, vx: vx / 2, y });
    expect(d.x).toBeLessThan(12 / 2);
    stepFlight(s);
    expect(bomb.y).toBeLessThan(y);
  });

  it('la supernova détruit les drones mais laisse un duel contre le boss avant la vague suivante', () => {
    const s = arena('cannon');
    s.row = 24;
    s.nextRowTick = 1;
    stepFlight(s);
    expect(s.wave).toBe(3);
    const boss = s.drones[0];
    expect(boss.boss).toBe(true);
    const other = drone(-3);
    s.drones.push(other);
    s.drops = [drop('star', 1), drop('bomb', 2)];
    s.charge = 100;
    stepFlight(s, { nova: true });
    expect(s).toMatchObject({ kills: 1, coins: 10, charge: 0, drones: [{ boss: true }] });
    expect(boss.hp).toBeGreaterThan(0);
    expect(boss.hp).toBeLessThanOrEqual(boss.maxHp / 2);
    s.row = 36;
    s.nextRowTick = s.tick + 1;
    stepFlight(s);
    expect(s.wave).toBe(3);
    s.charge = 100;
    stepFlight(s, { nova: true });
    expect(s).toMatchObject({ wave: 4, kills: 2, coins: 30, drones: [] });
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'kill', variant: 1 }));
  });

  it.each(weapons)('%s au niveau maximum ne permet pas de survivre sans bouger', weapon => {
    for (const width of [11, 21, 34]) {
      for (let seed = 0; seed < 8; seed++) {
        const s = createFlight(width, seed);
        equip(s, weapon, 3);
        advance(s, 45 * TICK_HZ);
        expect(s.ended).toBe(true);
      }
    }
  });
});

describe('Pilotage et figures', () => {
  it('accélère dès le premier tick, freine en deux ticks et ne dépasse jamais la cible', () => {
    const s = arena('cannon');
    stepFlight(s, { dx: 1 });
    const first = s.ship.vx;
    expect(first).toBeGreaterThan(0);
    advance(s, 3, { dx: 1 });
    expect(s.ship.vx).toBeCloseTo(first * 4);
    const right = s.ship.x;
    stepFlight(s);
    expect(s.ship.x).toBeGreaterThan(right);
    stepFlight(s);
    expect(s.ship.vx).toBe(0);
    advance(s, 5, { dx: -1 });
    const target = { x: s.ship.x - .01, y: s.ship.y };
    stepFlight(s, { target });
    expect(s.ship.x).toBe(target.x);
    stepFlight(s, { target });
    expect(s.ship.vx).toBe(0);
  });

  it('ne récompense le frôlement qu’à la sortie, une seule fois et dans la limite de la jauge', () => {
    const s = createFlight(24, 1);
    const bomb = drop('bomb', 1, 1.7, -6.5);
    s.drops = [bomb];
    s.charge = 95;
    stepFlight(s);
    expect(s.events).toHaveLength(0);
    advance(s, 24);
    expect(s).toMatchObject({ charge: 100, lives: 3, score: 0 });
    expect(drainFlightEvents(s)).toMatchObject([{ type: 'graze', charge: 5 }, { type: 'ready' }]);
    s.charge = 0;
    bomb.vy = 5;
    advance(s, 45);
    expect(s.charge).toBe(0);
    expect(s.events).toHaveLength(0);
  });

  it('ne récompense ni une collision ni un passage sous protection', () => {
    const s = createFlight(24, 4);
    s.drops = [drop('bomb', 1, 0, -5.25), drop('bomb', 2, 1.8, -6)];
    advance(s, 36);
    expect(s.lives).toBe(2);
    expect(s.charge).toBe(0);
    expect(s.events.map(e => e.type)).toEqual(['bomb']);
  });

  it('distingue les deux ailes, les jumeaux et le dernier instant avant la sortie', () => {
    const s = createFlight(24, 2);
    s.ship.y = -7.5;
    s.drops = [drop('cat', 1, -1.18, -8.6), drop('cat', 2, 1.18, -8.6)];
    stepFlight(s);
    expect(s.events).toMatchObject([
      { type: 'catch', wing: -1, by: 'ship', late: true, multiplier: 1 },
      { type: 'catch', wing: 1, twin: 1, late: true, multiplier: 1 },
    ]);
    expect(s.score).toBe(200);
  });

  it('ne confond pas un sauvetage au laser ou par NOVA avec une figure de pilotage', () => {
    const s = arena('laser');
    s.drops = [drop('cat', 1, 1.1, -1), drop('cat', 2, -2, -9.6)];
    stepFlight(s);
    s.charge = 100;
    stepFlight(s, { nova: true });
    expect(s.events.filter(e => e.type === 'catch')).toMatchObject([
      { by: 'laser', wing: 0, late: false }, { by: 'nova', wing: 0, late: false, twin: undefined },
    ]);
    expect(s.charge).toBe(0);
  });

  it('attribue la cause storm à un orbe d’orage heurté', () => {
    const s = createFlight(24, 16);
    s.drops = [drop('storm')];
    stepFlight(s);
    expect(s.lives).toBe(2);
    expect(s.lostLives).toEqual(['storm']);
    expect(drainFlightEvents(s)).toMatchObject([{ type: 'bomb', damage: true, cause: 'storm', variant: 3 }]);
  });

  it('ne produit qu’un impact par cible et par rayon continu', () => {
    const s = arena('laser');
    s.drones.push(drone(0, 6));
    advance(s, 15);
    expect(s.events.filter(e => e.type === 'impact')).toMatchObject([
      { id: -99, damage: 2, weapon: 'laser' },
    ]);
  });
});

describe('Évolution, météo et nouveaux défis', () => {
  it('déploie neuf premières vagues distinctes puis alterne les tempêtes sans répétition immédiate', () => {
    const firstNine = Array.from({ length: 9 }, (_, i) => themeOf(i + 1, 77));
    expect(new Set(firstNine).size).toBe(9);
    expect(firstNine).toEqual([
      'clair', 'brise', 'baron', 'bulles', 'orage', 'volt', 'cometes', 'ciseaux', 'jumeaux',
    ]);
    for (let seed = 1; seed <= 12; seed++) {
      let previous = '';
      for (let wave = 10; wave <= 30; wave++) {
        const theme = themeOf(wave, seed);
        if (wave % 3 !== 0) {
          expect(theme).not.toBe(previous);
          previous = theme;
        }
      }
    }
  });

  it('une bulle absorbe un premier tir mais récompense une capture directe au vaisseau', () => {
    const byShot = arena('laser');
    byShot.drops = [{ ...drop('cat', 1, 0, 2), bubble: true }];
    stepFlight(byShot);
    expect(byShot.caught).toBe(0);
    expect(byShot.drops[0].bubble).toBe(false);
    expect(drainFlightEvents(byShot)).toMatchObject([{ type: 'pop', id: 1 }]);
    // Le même rayon laser ne capture pas le chaton tout juste libéré de sa bulle.
    advance(byShot, 15);
    expect(byShot.caught).toBe(0);
    // La salve suivante (recharge de 110 ticks au niveau 1) le sauve normalement.
    advance(byShot, 96);
    expect(byShot.caught).toBe(1);

    const byShip = createFlight(24, 9);
    byShip.drops = [{ ...drop('cat', 2, 0, -6.5), bubble: true }];
    stepFlight(byShip);
    expect(byShip).toMatchObject({ caught: 1, score: 200, coins: 2, charge: 20 });
    expect(drainFlightEvents(byShip)).toMatchObject([{ type: 'catch', id: 2, bubbled: true, points: 200 }]);
  });

  it('les orbes d’orage résistent aux armes, laissent filtrer le laser, chargent au frôlement et cèdent à la NOVA', () => {
    const cannonRun = arena('cannon');
    cannonRun.drops = [drop('storm', 1, 0, 0), drop('cat', 2, 0, 3)];
    advance(cannonRun, 35);
    expect(cannonRun.drops.map(d => d.kind)).toEqual(['storm', 'cat']);
    expect(cannonRun.events).toContainEqual(expect.objectContaining({ type: 'impact', id: 1, damage: 0 }));

    const laserRun = arena('laser');
    laserRun.drops = [drop('storm', 1, 0, 0), drop('cat', 2, 0, 3)];
    stepFlight(laserRun);
    expect(laserRun.caught).toBe(1);
    expect(laserRun.drops.map(d => d.kind)).toEqual(['storm']);

    const rocketRun = arena('rocket');
    rocketRun.drops = [{ ...drop('storm', 1, 0, 2), vy: 0 }, { ...drop('cat', 2, 2.2, 5), vy: 0 }];
    advance(rocketRun, 20);
    expect(rocketRun.shots[0].vx).toBeGreaterThan(0);

    const grazeRun = createFlight(24, 3);
    grazeRun.drops = [drop('storm', 1, 1.75, -6.5)];
    advance(grazeRun, 26);
    expect(grazeRun.charge).toBe(8);

    grazeRun.charge = 100;
    grazeRun.drops = [drop('storm', 3, 0, 1)];
    stepFlight(grazeRun, { nova: true });
    expect(grazeRun).toMatchObject({ score: 100, coins: 2, drops: [] });
  });

  it('les chatons comètes s’annoncent en haut avant de plonger et rapportent un bonus', () => {
    const s = createFlight(24, 14);
    s.drops = [];
    s.wave = 7;
    s.row = 72; // Début de la vague 7 (Pluie filante).
    s.nextRowTick = 1;
    stepFlight(s);
    const comet = s.drops.find(d => d.comet);
    expect(comet).toBeDefined();
    const hoverVy = comet!.vy;
    expect(Math.abs(hoverVy)).toBeLessThan(3);
    advance(s, 70, { dx: -1 });
    expect(Math.abs(comet!.vy)).toBeGreaterThan(Math.abs(hoverVy) * 4);

    const catchRun = createFlight(24, 8);
    catchRun.drops = [{ ...drop('cat', 1, 0, -6.5), comet: true }];
    stepFlight(catchRun);
    expect(catchRun).toMatchObject({ caught: 1, score: 250, coins: 3, charge: 18 });
    expect(drainFlightEvents(catchRun)).toMatchObject([{ type: 'catch', comet: true, points: 250 }]);
  });

  it('varie les boss (Volt en vague 6, Jumeaux en vague 9) et renforce les boss d’élite face à la NOVA', () => {
    const voltWave = arena('cannon');
    voltWave.row = 60;
    voltWave.nextRowTick = 1;
    stepFlight(voltWave);
    expect(voltWave.wave).toBe(6);
    expect(voltWave.drones).toMatchObject([{ boss: true, role: 'volt' }]);
    advance(voltWave, 2 * TICK_HZ);
    expect(voltWave.drops.some(d => d.kind === 'storm')).toBe(true);

    const twinWave = arena('cannon');
    twinWave.row = 96;
    twinWave.nextRowTick = 1;
    stepFlight(twinWave);
    expect(twinWave.wave).toBe(9);
    expect(twinWave.drones).toHaveLength(2);
    expect(twinWave.drones.every(d => d.boss && d.role === 'twins')).toBe(true);
    // Abattre un seul jumeau ne termine pas la vague 9.
    twinWave.drones[0].hp = 0;
    twinWave.row = 108;
    twinWave.nextRowTick = twinWave.tick + 1;
    stepFlight(twinWave);
    expect(twinWave.wave).toBe(9);
    expect(twinWave.drones).toHaveLength(1);

    const eliteWave = arena('cannon');
    eliteWave.row = 132; // Vague 12 : Baron Élite.
    eliteWave.nextRowTick = 1;
    stepFlight(eliteWave);
    expect(eliteWave.wave).toBe(12);
    for (let n = 0; n < 2; n++) {
      eliteWave.charge = 100;
      stepFlight(eliteWave, { nova: true });
    }
    // Deux supernovas ne suffisent plus à éliminer un boss d'élite sans combattre.
    expect(eliteWave.drones[0].hp).toBeGreaterThan(0);
  });

  it('l’escalade finit par submerger même un pilote actif équipé au niveau maximum bien avant la vague 100', () => {
    for (const weapon of weapons) {
      const s = createFlight(22, 2026);
      equip(s, weapon, 3);
      let input: FlightInput = {};
      while (!s.ended && s.wave < 100) {
        if (s.tick % 12 === 0) {
          const urgent = s.drops
            .filter(d => d.kind === 'cat' && d.y < 8.5)
            .sort((a, b) => a.y - b.y)[0];
          const threats = s.drops.filter(d => (d.kind === 'bomb' || d.kind === 'storm') &&
            Math.abs(d.y - s.ship.y) < 3.2 && Math.abs(d.x - s.ship.x) < 2.5);
          let goalX = urgent ? urgent.x : 0;
          if (threats.length) {
            const push = threats[0].x >= s.ship.x ? -3.4 : 3.4;
            goalX += push;
          }
          input = {
            target: { x: goalX, y: urgent?.bubble ? Math.min(2, Math.max(-5.5, urgent.y)) : -6.2 },
            nova: s.charge === 100 && (threats.length > 0 || s.drops.filter(d => d.kind === 'cat').length >= 4),
          };
        }
        stepFlight(s, input);
        input.nova = false;
      }
      expect(s.ended).toBe(true);
      expect(s.wave).toBeGreaterThanOrEqual(4);
      expect(s.wave).toBeLessThan(45);
    }
  });
});

describe('Builds, armes avancées, modules et noyaux spéciaux', () => {
  it('l’Arc Tesla rebondit en chaîne et utilise les orbes d’orage comme relais conducteurs', () => {
    const s = arena('tesla');
    equip(s, 'tesla', 2);
    // L'orbe en (0, 0) sert de relais vers le chaton éloigné en (5.2, 1.5), hors de portée sans relais.
    s.drops = [
      { ...drop('storm', 1, 0, 0), vy: 0 },
      { ...drop('cat', 2, 5.2, 1.5), vy: 0 },
      { ...drop('bomb', 3, 7.6, 2.2), vy: 0 },
    ];
    advance(s, 30);
    expect(s.caught).toBe(1);
    expect(s.drops.map(d => d.kind)).toEqual(['storm']);
    expect(s.charge).toBeGreaterThanOrEqual(13); // +3 % du relais d'orage + 10 % du chat sauvé.
    expect(s.events.filter(e => e.type === 'arc').length).toBeGreaterThanOrEqual(2);
  });

  it('le Chakram solaire éclate une bulle à l’aller puis sauve le chaton au retour', () => {
    const s = arena('boomerang');
    s.drops = [{ ...drop('cat', 1, 0, 0.5), vy: 0, bubble: true }];
    advance(s, 35);
    expect(s.drops[0].bubble).toBe(false);
    expect(s.caught).toBe(0);
    // Le disque culmine à hauteur des boss puis redescend en sauvant le chaton libéré.
    advance(s, 185);
    expect(s.caught).toBe(1);

    const dual = arena('boomerang');
    equip(dual, 'boomerang', 3);
    stepFlight(dual);
    expect(dual.shots).toHaveLength(2);
    expect(Math.sign(dual.shots[0].vx)).toBe(-Math.sign(dual.shots[1].vx));
  });

  it('les modules Aimant, Bobine, Ailes vives, Drone Ronron, Égide et Surcharge transforment le vol', () => {
    // Aimant stellaire : aspire une étoile décalée et ajoute +2 pièces bonus.
    const mag = createFlight(24, 7);
    equipLoadout(mag, { weapon: 'cannon', level: 1, modules: ['magnet'] }, true);
    mag.drops = [{ ...drop('star', 1, 3.9, -6.2), vy: -1 }];
    mag.nextShotTick = 500;
    advance(mag, 55);
    expect(mag.coins).toBe(5);

    // Bobine voltaïque : double la charge de frôlement et foudroie la bombe frôlée.
    const dyn = createFlight(24, 7);
    equipLoadout(dyn, { weapon: 'cannon', level: 1, modules: ['dynamo'] }, true);
    dyn.drops = [drop('bomb', 1, 1.85, -6.5)];
    dyn.nextShotTick = 500;
    advance(dyn, 30);
    expect(dyn).toMatchObject({ charge: 10, coins: 2, score: 100, drops: [] });

    // Dôme Égide : sauve un chaton manqué sans briser la série, puis se recharge en 12 sauvetages.
    const aegis = createFlight(24, 7);
    equipLoadout(aegis, { weapon: 'cannon', level: 1, modules: ['aegis'] }, true);
    aegis.combo = 6;
    aegis.multiplier = 2;
    expect(aegis.shield).toBe(true);
    aegis.drops = [drop('cat', 1, 8, EXIT - 0.1)];
    stepFlight(aegis);
    expect(aegis).toMatchObject({ lives: 3, shield: false, caught: 1, combo: 7 });
    advance(aegis, aegis.invulnerable);
    for (let i = 2; i < 14; i++) {
      aegis.drops = [drop('cat', i)];
      stepFlight(aegis);
    }
    expect(aegis.shield).toBe(true);

    // Surcharge ×8 + Ailes vives : 2 vies max, +50 % points au vaisseau, dégâts +1 et série jusqu'à ×8.
    const hot = createFlight(24, 7);
    equipLoadout(hot, { weapon: 'cannon', level: 1, modules: ['overclock', 'turbo'] }, true);
    expect(hot).toMatchObject({ lives: 2, maxLives: 2 });
    hot.combo = 35;
    hot.drops = [drop('cat', 1)];
    stepFlight(hot);
    expect(hot.multiplier).toBe(8);
    expect(hot.score).toBe(150 * 8);
    expect(hot.coins).toBe(2);

    // Drone Ronron : sauve de lui-même un chaton éloigné hors de l'axe du vaisseau.
    const buddy = createFlight(24, 7);
    equipLoadout(buddy, { weapon: 'cannon', level: 1, modules: ['wingman'] }, true);
    buddy.nextShotTick = 999;
    buddy.nextRowTick = 9999;
    buddy.drops = [{ ...drop('cat', 1, 6.5, -2), vy: -1 }];
    advance(buddy, 90);
    expect(buddy.caught).toBe(1);
  });

  it('Distorsion Chrono ralentit le ciel sans casser la rotation, et Pulsar doré transmute les dangers', () => {
    const chrono = createFlight(34, 33);
    equipLoadout(chrono, { weapon: 'cannon', level: 1, core: 'chrono' }, true);
    chrono.charge = 100;
    const yBefore = chrono.drops[1].y;
    stepFlight(chrono, { nova: true });
    expect(chrono.chronoTicks).toBeGreaterThan(500);
    advance(chrono, 60);
    const slowedDrop = yBefore - chrono.drops[0].y;
    // Le déplacement vertical sous Chrono est nettement ralenti et supporte la rotation.
    expect(slowedDrop).toBeLessThan(2);
    const snapshot = structuredClone(chrono.drops);
    resizeFlight(chrono, 12);
    resizeFlight(chrono, 34);
    for (const [i, d] of chrono.drops.entries()) expect(d.x).toBeCloseTo(snapshot[i].x, 10);

    const pulsar = createFlight(24, 19);
    equipLoadout(pulsar, { weapon: 'cannon', level: 1, modules: ['magnet'], core: 'pulsar' }, true);
    pulsar.charge = 100;
    pulsar.drones.push(drone(3, 5));
    pulsar.drops = [drop('bomb', 1, -2.5, -4), drop('storm', 2, 2.5, -4)];
    stepFlight(pulsar, { nova: true });
    expect(pulsar.drops.every(d => d.kind === 'star' && d.transmuted)).toBe(true);
    expect(pulsar.shots.filter(b => b.kind === 'rocket')).toHaveLength(5);
    // L'Aimant stellaire aspire ensuite les étoiles fraîchement transmutées.
    advance(pulsar, 45);
    expect(pulsar.drops).toHaveLength(0);
    expect(pulsar.score).toBeGreaterThanOrEqual(500);
  });
});
