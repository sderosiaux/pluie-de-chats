import { expect, it } from 'vitest';
import { choose, loadInventory, offer } from './inventory';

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
    '{"levels":{"laser":1.1},"active":"toString","coins":"1000"}']) {
    expect(loadInventory(data)).toEqual(loadInventory(null));
  }
});
