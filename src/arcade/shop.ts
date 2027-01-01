import {
  activeLoadout, catalog, choose, chooseCore, chooseModule, coreCatalog, cores,
  loadInventory, MAX_MODULES, moduleCatalog, modules, offer, offerCore, offerModule, weapons,
} from './inventory';
import type { CoreId, Loadout, ModuleId, Weapon } from '../sim/flight';
import { get, button, count } from './hud';
import { read, write } from './storage';
import { playSound } from './audio';

const key = 'pluie-de-chats:armurerie';
const visited = 'pluie-de-chats:escale';
let offered = read(visited) === '1';
const panel = get<HTMLDialogElement>('armory');
const status = get('shop-status');
const buildBar = get('build-bar');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const coin = '<svg class="coin" aria-hidden="true"><use href="#coin"/></svg>';
let inventory = loadInventory(read(key));
let localOnly = false;
type ShopTab = 'weapons' | 'modules' | 'cores';
let activeTab: ShopTab = 'weapons';

const iconUrl = (id: string) => `${import.meta.env.BASE_URL}arcade/${id}.png`;

export function loadout(): Loadout {
  return activeLoadout(inventory);
}

function affordableIn(tab: ShopTab): boolean {
  if (tab === 'weapons') return weapons.some(w => { const o = offer(inventory, w); return o.enabled && o.cost > 0; });
  if (tab === 'modules') return modules.some(m => { const o = offerModule(inventory, m); return o.enabled && o.cost > 0; });
  return cores.some(c => { const o = offerCore(inventory, c); return o.enabled && o.cost > 0; });
}

function switchTab(next: ShopTab): void {
  activeTab = next;
  const mapping: [ShopTab, string, string][] = [
    ['weapons', 'tab-weapons', 'stock'],
    ['modules', 'tab-modules', 'stock-modules'],
    ['cores', 'tab-cores', 'stock-cores'],
  ];
  for (const [id, tabId, panelId] of mapping) {
    const selected = id === next;
    button(tabId).setAttribute('aria-selected', String(selected));
    get(panelId).hidden = !selected;
  }
}

function refreshBuildBar(): void {
  const gun = catalog[inventory.active];
  const lvl = inventory.levels[inventory.active];
  const core = coreCatalog[inventory.activeCore];
  const slots: { tab: ShopTab; label: string; icon?: string; empty?: boolean }[] = [
    { tab: 'weapons', label: `${gun.name} · N.${lvl}`, icon: inventory.active },
    ...[0, 1].map(i => {
      const m = inventory.equippedModules[i];
      return m
        ? { tab: 'modules' as const, label: moduleCatalog[m].name, icon: m }
        : { tab: 'modules' as const, label: `+ Module ${i + 1}`, empty: true };
    }),
    { tab: 'cores', label: core.name, icon: inventory.activeCore },
  ];
  buildBar.replaceChildren(...slots.map(slot => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'build-slot' + (slot.empty ? ' empty' : '') + (activeTab === slot.tab ? ' current' : '');
    chip.innerHTML = (slot.icon ? `<img src="${iconUrl(slot.icon)}" alt="">` : '<i aria-hidden="true">+</i>') +
      `<span>${slot.label}</span>`;
    chip.onclick = () => {
      switchTab(slot.tab);
      refreshBuildBar();
    };
    return chip;
  }));
}

function refreshBars(): void {
  for (const el of document.querySelectorAll('[data-wallet]')) {
    el.textContent = count(inventory.coins);
  }
  for (const item of document.querySelectorAll<HTMLImageElement>('[data-gear]')) {
    const url = iconUrl(inventory.active);
    if (item.getAttribute('src') !== url) item.src = url;
  }
  const weapon = catalog[inventory.active].name;
  const modCount = inventory.equippedModules.length;
  const modSuffix = modCount ? `, ${modCount} module${modCount > 1 ? 's' : ''}` : '';
  button('shop-flight').setAttribute(
    'aria-label',
    `Armurerie, ${inventory.coins} pièces. ${weapon} niveau ${inventory.levels[inventory.active]}${modSuffix}`,
  );
  const canBuy = affordableIn('weapons') || affordableIn('modules') || affordableIn('cores');
  button('shop-flight').classList.toggle('affordable', canBuy);
}

function save(): void {
  localOnly = !write(key, JSON.stringify(inventory));
  refreshBars();
}

export function earn(amount: number): void {
  if (amount <= 0) return;
  inventory = { ...inventory, coins: inventory.coins + amount };
  save();
  if (!reduced.matches) {
    const wallet = button('shop-flight').querySelector('.wallet')!;
    wallet.animate([{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], 180);
  }
}

function refreshShop(): void {
  for (const id of weapons) {
    const card = get('item-' + id);
    const level = inventory.levels[id];
    const active = inventory.active === id;
    const gun = catalog[id];
    const { enabled, cost, label } = offer(inventory, id);
    card.classList.toggle('equipped', active);
    card.querySelector('.grade')!.textContent = (active ? 'Équipé · ' : '') + (level ? `Niv. ${level}/${gun.costs.length}` : 'À débloquer');
    card.querySelector('p')!.textContent = active && cost && enabled ? gun.upgrade : gun.power;
    const buy = card.querySelector('button')!;
    buy.disabled = !enabled;
    buy.innerHTML = cost ? label + coin + cost : label;
    buy.setAttribute('aria-label', `${label} · ${gun.name}` + (cost ? `, ${cost} pièces` : ''));
  }

  for (const id of modules) {
    const card = get('mod-' + id);
    const mod = moduleCatalog[id];
    const unlocked = inventory.unlockedModules[id];
    const equipped = inventory.equippedModules.includes(id);
    const { enabled, cost, label } = offerModule(inventory, id);
    card.classList.toggle('equipped', equipped);
    card.querySelector('.grade')!.textContent = equipped ? `Équipé · ${mod.tag}` : unlocked ? `Débloqué · ${mod.tag}` : mod.tag;
    const buy = card.querySelector('button')!;
    buy.disabled = !enabled;
    buy.innerHTML = cost ? label + coin + cost : label;
    buy.setAttribute('aria-label', `${label} · ${mod.name}` + (cost ? `, ${cost} pièces` : ''));
  }

  for (const id of cores) {
    const card = get('core-' + id);
    const core = coreCatalog[id];
    const unlocked = inventory.unlockedCores[id];
    const active = inventory.activeCore === id;
    const { enabled, cost, label } = offerCore(inventory, id);
    card.classList.toggle('equipped', active);
    card.querySelector('.grade')!.textContent = active ? `Équipé · ${core.tag}` : unlocked ? core.tag : `À débloquer · ${core.tag}`;
    const buy = card.querySelector('button')!;
    buy.disabled = !enabled;
    buy.innerHTML = cost ? label + coin + cost : label;
    buy.setAttribute('aria-label', `${label} · ${core.name}` + (cost ? `, ${cost} pièces` : ''));
  }

  get('mod-count').textContent = `${inventory.equippedModules.length}/${MAX_MODULES}`;
  button('tab-weapons').classList.toggle('has-offer', affordableIn('weapons'));
  button('tab-modules').classList.toggle('has-offer', affordableIn('modules'));
  button('tab-cores').classList.toggle('has-offer', affordableIn('cores'));
  refreshBuildBar();
  get('store-warning').hidden = !localOnly;
}

function selectWeapon(id: Weapon): void {
  const next = choose(inventory, id);
  if (next === inventory) return;
  const paid = next.coins !== inventory.coins;
  inventory = next;
  save();
  refreshShop();
  if (paid) playSound('star');
  status.textContent = `${catalog[id].name} · niveau ${inventory.levels[id]}`;
  button('launch').focus({ preventScroll: true });
}

function selectModule(id: ModuleId): void {
  const wasEquipped = inventory.equippedModules.includes(id);
  const next = chooseModule(inventory, id);
  if (next === inventory) return;
  const paid = next.coins !== inventory.coins;
  inventory = next;
  save();
  refreshShop();
  if (paid) playSound('star');
  status.textContent = wasEquipped
    ? `${moduleCatalog[id].name} retiré`
    : `${moduleCatalog[id].name} équipé (${inventory.equippedModules.length}/${MAX_MODULES})`;
}

function selectCore(id: CoreId): void {
  const next = chooseCore(inventory, id);
  if (next === inventory) return;
  const paid = next.coins !== inventory.coins;
  inventory = next;
  save();
  refreshShop();
  if (paid) playSound('star');
  status.textContent = `Noyau actif : ${coreCatalog[id].name}`;
  button('launch').focus({ preventScroll: true });
}

export function openShop(cta: string, wave?: number): void {
  if (wave) {
    offered = true;
    write(visited, '1');
  }
  switchTab('weapons');
  button('launch').textContent = cta;
  status.textContent = wave ? `Vague ${wave - 1} terminée !` : inventory.coins < catalog.cannon.costs[1]
    ? 'Sauve des chats pour financer tes armes et modules.' : 'Combine 1 arme, 2 modules et 1 noyau spécial.';
  refreshShop();
  panel.showModal();
  panel.scrollTop = 0;
}

export function firstStop(): boolean {
  return !offered && inventory.levels.spread === 0 && inventory.active === 'cannon' && inventory.coins >= catalog.spread.costs[0];
}

for (const id of weapons) {
  const gun = catalog[id];
  const card = document.createElement('article');
  card.id = 'item-' + id;
  card.innerHTML = `<div class="gun-art"><img src="${iconUrl(id)}" alt=""></div>
    <h3>${gun.name}</h3><span class="grade"></span><p></p><button class="purchase"></button>`;
  card.querySelector('button')!.onclick = () => selectWeapon(id);
  get('stock').append(card);
}

for (const id of modules) {
  const mod = moduleCatalog[id];
  const card = document.createElement('article');
  card.id = 'mod-' + id;
  card.innerHTML = `<div class="gun-art"><img src="${iconUrl(id)}" alt=""></div>
    <h3>${mod.name}</h3><span class="grade"></span><p>${mod.power}</p><button class="purchase"></button>`;
  card.querySelector('button')!.onclick = () => selectModule(id);
  get('stock-modules').append(card);
}

for (const id of cores) {
  const core = coreCatalog[id];
  const card = document.createElement('article');
  card.id = 'core-' + id;
  card.innerHTML = `<div class="gun-art"><img src="${iconUrl(id)}" alt=""></div>
    <h3>${core.name}</h3><span class="grade"></span><p>${core.power}</p><button class="purchase"></button>`;
  card.querySelector('button')!.onclick = () => selectCore(id);
  get('stock-cores').append(card);
}

button('tab-weapons').onclick = () => { switchTab('weapons'); refreshBuildBar(); };
button('tab-modules').onclick = () => { switchTab('modules'); refreshBuildBar(); };
button('tab-cores').onclick = () => { switchTab('cores'); refreshBuildBar(); };

window.addEventListener('storage', e => {
  if (e.key !== key || localOnly) return;
  inventory = loadInventory(e.newValue);
  refreshBars();
  if (panel.open) refreshShop();
});
refreshBars();
