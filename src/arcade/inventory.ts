import type { CoreId, Loadout, ModuleId, Weapon } from '../sim/flight';

export const MAX_MODULES = 2;

export const weapons = ['cannon', 'spread', 'tesla', 'laser', 'boomerang', 'rocket'] as const satisfies readonly Weapon[];
export const catalog = {
  cannon: {
    name: 'Canon à ions',
    power: 'Tir rapide en ligne droite',
    upgrade: 'Cadence accrue · 2 dégâts au niv. 3',
    costs: [0, 10, 34],
  },
  spread: {
    name: 'Triple feu',
    power: 'Trois tirs en éventail',
    upgrade: 'Salves plus rapides',
    costs: [12, 32, 65],
  },
  tesla: {
    name: 'Arc Tesla',
    power: 'Éclair en chaîne · relais sur l’orage',
    upgrade: 'Plus de rebonds et de portée',
    costs: [20, 44, 82],
  },
  laser: {
    name: 'Laser plasma',
    power: 'Transperce toute la colonne',
    upgrade: 'Rayon plus large et puissant',
    costs: [24, 45, 85],
  },
  boomerang: {
    name: 'Chakram solaire',
    power: 'Fauche à l’aller et au retour',
    upgrade: 'Plus vif · double disque au niv. 3',
    costs: [30, 56, 98],
  },
  rocket: {
    name: 'Missiles',
    power: 'Guidage et explosion en zone',
    upgrade: 'Explosions plus puissantes',
    costs: [38, 65, 120],
  },
} as const satisfies Record<Weapon, { name: string; power: string; upgrade: string; costs: readonly number[] }>;

export const modules = ['magnet', 'dynamo', 'turbo', 'aegis', 'wingman', 'overclock'] as const satisfies readonly ModuleId[];
export const moduleCatalog = {
  magnet: {
    name: 'Aimant stellaire',
    tag: 'Collecte',
    power: 'Attire chats et étoiles proches · +2 pièces par étoile',
    cost: 22,
  },
  dynamo: {
    name: 'Bobine voltaïque',
    tag: 'Frôlement',
    power: 'Zone élargie, charge ×2 et foudroie les bombes frôlées',
    cost: 26,
  },
  turbo: {
    name: 'Ailes vives',
    tag: 'Voltige',
    power: 'Vitesse +24 %, ailes élargies · +50 % pts au vaisseau',
    cost: 28,
  },
  aegis: {
    name: 'Dôme Égide',
    tag: 'Survie',
    power: 'Bloque 1 choc ou chat manqué · recharge en 12 chats',
    cost: 34,
  },
  wingman: {
    name: 'Drone Ronron',
    tag: 'Escorte',
    power: 'Mini-drone allié qui sauve les SOS et vise les boss',
    cost: 42,
  },
  overclock: {
    name: 'Surcharge ×8',
    tag: 'Risque',
    power: '2 vies max · cadence +35 %, dégâts +1, pièces +1 et série ×8',
    cost: 48,
  },
} as const satisfies Record<ModuleId, { name: string; tag: string; power: string; cost: number }>;

export const cores = ['nova', 'chrono', 'pulsar'] as const satisfies readonly CoreId[];
export const coreCatalog = {
  nova: {
    name: 'Supernova solaire',
    tag: 'Sauvetage total',
    power: 'Sauve tous les chats et pulvérise les dangers à l’écran',
    call: 'NOVA !',
    cost: 0,
  },
  chrono: {
    name: 'Distorsion Chrono',
    tag: 'Maître du temps',
    power: 'Ralentit le ciel 4,5 s · cadence doublée et aimant actif',
    call: 'CHRONO !',
    cost: 36,
  },
  pulsar: {
    name: 'Pulsar doré',
    tag: 'Alchimie & barrage',
    power: 'Change bombes et orbes en étoiles d’or + 5 missiles',
    call: 'PULSAR !',
    cost: 46,
  },
} as const satisfies Record<CoreId, { name: string; tag: string; power: string; call: string; cost: number }>;

export interface Inventory {
  coins: number;
  levels: Record<Weapon, number>;
  active: Weapon;
  unlockedModules: Record<ModuleId, boolean>;
  equippedModules: ModuleId[];
  unlockedCores: Record<CoreId, boolean>;
  activeCore: CoreId;
}

export function loadInventory(raw: string | null): Inventory {
  const stock: Inventory = {
    coins: 0,
    levels: { cannon: 1, spread: 0, tesla: 0, laser: 0, boomerang: 0, rocket: 0 },
    active: 'cannon',
    unlockedModules: { magnet: false, dynamo: false, turbo: false, aegis: false, wingman: false, overclock: false },
    equippedModules: [],
    unlockedCores: { nova: true, chrono: false, pulsar: false },
    activeCore: 'nova',
  };
  if (!raw) return stock;
  try {
    const data = JSON.parse(raw);
    if (Number.isSafeInteger(data?.coins) && data.coins > 0) stock.coins = data.coins;
    for (const w of weapons) {
      const level = data?.levels?.[w];
      if (Number.isInteger(level) && level > 0 && level <= catalog[w].costs.length) stock.levels[w] = level;
      if (data?.active === w && stock.levels[w] > 0) stock.active = w;
    }
    for (const m of modules) {
      if (data?.unlockedModules?.[m] === true) stock.unlockedModules[m] = true;
    }
    if (Array.isArray(data?.equippedModules)) {
      for (const item of data.equippedModules) {
        if (modules.includes(item) && stock.unlockedModules[item as ModuleId] &&
          !stock.equippedModules.includes(item as ModuleId) && stock.equippedModules.length < MAX_MODULES) {
          stock.equippedModules.push(item as ModuleId);
        }
      }
    }
    for (const c of cores) {
      if (c !== 'nova' && data?.unlockedCores?.[c] === true) stock.unlockedCores[c] = true;
      if (data?.activeCore === c && stock.unlockedCores[c]) stock.activeCore = c;
    }
  } catch { /* Un inventaire illisible ne bloque pas le premier vol. */ }
  return stock;
}

export function activeLoadout(stock: Inventory): Loadout {
  return {
    weapon: stock.active,
    level: stock.levels[stock.active],
    modules: stock.equippedModules,
    core: stock.activeCore,
  };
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
  return { ...stock, levels, active: id, coins: stock.coins - cost };
}

export function offerModule(stock: Inventory, id: ModuleId) {
  const unlocked = stock.unlockedModules[id];
  const equipped = stock.equippedModules.includes(id);
  if (equipped) return { label: 'Retirer', cost: 0, enabled: true };
  if (unlocked) {
    const full = stock.equippedModules.length >= MAX_MODULES;
    return { label: full ? 'Remplacer' : 'Équiper', cost: 0, enabled: true };
  }
  const cost = moduleCatalog[id].cost;
  return { label: 'Acheter', cost, enabled: stock.coins >= cost };
}

export function chooseModule(stock: Inventory, id: ModuleId): Inventory {
  const { cost, enabled } = offerModule(stock, id);
  if (!enabled) return stock;
  if (stock.equippedModules.includes(id)) {
    return { ...stock, equippedModules: stock.equippedModules.filter(m => m !== id) };
  }
  const unlockedModules = cost > 0 ? { ...stock.unlockedModules, [id]: true } : stock.unlockedModules;
  const nextEquipped = stock.equippedModules.length >= MAX_MODULES
    ? [...stock.equippedModules.slice(1), id]
    : [...stock.equippedModules, id];
  return {
    ...stock,
    coins: stock.coins - cost,
    unlockedModules,
    equippedModules: nextEquipped,
  };
}

export function offerCore(stock: Inventory, id: CoreId) {
  const unlocked = stock.unlockedCores[id];
  if (unlocked && stock.activeCore === id) return { label: 'Équipé', cost: 0, enabled: false };
  if (unlocked) return { label: 'Équiper', cost: 0, enabled: true };
  const cost = coreCatalog[id].cost;
  return { label: 'Acheter', cost, enabled: stock.coins >= cost };
}

export function chooseCore(stock: Inventory, id: CoreId): Inventory {
  const { cost, enabled } = offerCore(stock, id);
  if (!enabled) return stock;
  const unlockedCores = cost > 0 ? { ...stock.unlockedCores, [id]: true } : stock.unlockedCores;
  return {
    ...stock,
    coins: stock.coins - cost,
    unlockedCores,
    activeCore: id,
  };
}
