import { expect, it } from 'vitest';
import {
  activeLoadout, choose, chooseCore, chooseModule, loadInventory, offer, offerCore, offerModule,
} from './inventory';

it('achète, équipe et améliore sans redébiter une arme débloquée', () => {
  const first = loadInventory(null);
  expect(choose(first, 'laser')).toBe(first);
  const unlocked = choose({ ...first, coins: 69 }, 'laser');
  expect(unlocked).toMatchObject({ coins: 45, active: 'laser', levels: { laser: 1 } });
  const improved = choose(unlocked, 'laser');
  expect(improved).toMatchObject({ coins: 0, levels: { laser: 2 } });
  const equipped = choose(improved, 'cannon');
  expect(equipped.active).toBe('cannon');
  expect(choose(equipped, 'laser')).toEqual(improved);
  expect(loadInventory(JSON.stringify(improved))).toEqual(improved);
});

it('refuse le dépassement du niveau maximum et préserve le solde', () => {
  const stock = loadInventory('{"coins":240,"levels":{"cannon":3}}');
  expect(offer(stock, 'cannon').enabled).toBe(false);
  expect(choose(stock, 'cannon')).toBe(stock);
});

it('rétablit un équipement utilisable si le stockage est corrompu', () => {
  for (const data of ['{}', '{', 'null', '{"levels":{"rocket":4,"cannon":0},"coins":-120,"active":"rocket"}',
    '{"levels":{"laser":1.1},"active":"toString","coins":"1000"}',
    '{"equippedModules":["magnet","magnet","wingman"],"unlockedModules":{"magnet":"yes"},"activeCore":"chrono"}']) {
    expect(loadInventory(data)).toEqual(loadInventory(null));
  }
});

it('compose un build avec deux modules maximum, remplacement FIFO et noyau spécial', () => {
  let stock = { ...loadInventory(null), coins: 180 };
  stock = choose(stock, 'tesla');
  expect(stock.active).toBe('tesla');

  stock = chooseModule(stock, 'magnet');
  stock = chooseModule(stock, 'dynamo');
  expect(stock.equippedModules).toEqual(['magnet', 'dynamo']);
  expect(offerModule(stock, 'magnet').label).toBe('Retirer');

  // Acheter un 3e module remplace automatiquement le plus ancien sans bloquer le joueur.
  stock = chooseModule(stock, 'overclock');
  expect(stock.equippedModules).toEqual(['dynamo', 'overclock']);
  expect(offerModule(stock, 'magnet').label).toBe('Remplacer');

  // Retirer libère un emplacement, puis rééquiper ne coûte rien.
  const balance = stock.coins;
  stock = chooseModule(stock, 'dynamo');
  expect(stock.equippedModules).toEqual(['overclock']);
  stock = chooseModule(stock, 'magnet');
  expect(stock.equippedModules).toEqual(['overclock', 'magnet']);
  expect(stock.coins).toBe(balance);

  // Débloquer et équiper un noyau spécial.
  stock = chooseCore(stock, 'pulsar');
  expect(stock.activeCore).toBe('pulsar');
  expect(offerCore(stock, 'pulsar').enabled).toBe(false);
  expect(activeLoadout(stock)).toEqual({
    weapon: 'tesla',
    level: 1,
    modules: ['overclock', 'magnet'],
    core: 'pulsar',
  });
  expect(loadInventory(JSON.stringify(stock))).toEqual(stock);
});
