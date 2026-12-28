import type { Weapon } from '../sim/flight';

export const weapons = ['cannon', 'spread', 'laser', 'rocket'] as const satisfies readonly Weapon[];
export const catalog = {
  cannon: { name: 'Canon à ions', power: 'Tir rapide en ligne droite', upgrade: 'Cadence et vitesse de tir', costs: [0, 10, 34] },
  spread: { name: 'Triple feu', power: 'Trois tirs en éventail', upgrade: 'Salves plus rapides', costs: [12, 32, 65] },
  laser: { name: 'Laser plasma', power: 'Transperce toute la colonne', upgrade: 'Rayon plus large et puissant', costs: [24, 45, 85] },
  rocket: { name: 'Missiles', power: 'Guidage et explosion en zone', upgrade: 'Explosions plus puissantes', costs: [38, 65, 120] },
} as const;

export interface Inventory {
  coins: number;
  levels: Record<Weapon, number>;
  active: Weapon;
}

export function loadInventory(raw: string | null): Inventory {
  const stock: Inventory = { coins: 0, levels: { cannon: 1, spread: 0, laser: 0, rocket: 0 }, active: 'cannon' };
  if (!raw) return stock;
  try {
    const data = JSON.parse(raw);
    if (Number.isSafeInteger(data?.coins) && data.coins > 0) stock.coins = data.coins;
    for (const w of weapons) {
      const level = data?.levels?.[w];
      if (Number.isInteger(level) && level > 0 && level <= catalog[w].costs.length) stock.levels[w] = level;
      if (data?.active === w && stock.levels[w] > 0) stock.active = w;
    }
  } catch { /* Un inventaire illisible ne bloque pas le premier vol. */ }
  return stock;
}

export function offer(stock: Inventory, id: Weapon) {
  const level = stock.levels[id];
  const price = catalog[id].costs[level];
  if (level && id !== stock.active) return { label: 'Équiper', cost: 0, enabled: true };
  if (price === undefined) return { label: 'Niveau max', cost: 0, enabled: false };
  return { label: level ? 'Améliorer' : 'Acheter', cost: price, enabled: stock.coins >= price };
}

export function choose(stock: Inventory, id: Weapon): Inventory {
  const { cost, enabled } = offer(stock, id);
  if (!enabled) return stock;
  const levels = { ...stock.levels };
  if (cost > 0) levels[id]++;
  return { levels, active: id, coins: stock.coins - cost };
}
