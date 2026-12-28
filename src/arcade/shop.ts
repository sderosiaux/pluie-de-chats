import { catalog, choose, loadInventory, offer, weapons } from './inventory';
import type { Weapon } from '../sim/flight';
import { get, button, count } from './hud';
import { read, write } from './storage';
import { playSound } from './audio';

const key = 'pluie-de-chats:armurerie';
const visited = 'pluie-de-chats:escale';
let offered = read(visited) === '1';
const panel = get<HTMLDialogElement>('armory');
const status = get('shop-status');
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const coin = '<svg class="coin" aria-hidden="true"><use href="#coin"/></svg>';
let inventory = loadInventory(read(key));
let localOnly = false;

export function loadout() {
  return { weapon: inventory.active, level: inventory.levels[inventory.active] };
}

function refreshBars(): void {
  for (const el of document.querySelectorAll('[data-wallet]')) {
    el.textContent = count(inventory.coins);
  }
  for (const item of document.querySelectorAll<HTMLImageElement>('[data-gear]')) {
    const url = `${import.meta.env.BASE_URL}arcade/${inventory.active}.png`;
    if (item.getAttribute('src') !== url) item.src = url;
  }
  const weapon = catalog[inventory.active].name;
  button('shop-flight').setAttribute('aria-label', `Armurerie, ${inventory.coins} pièces. ${weapon} niveau ${loadout().level}`);
  const canBuy = weapons.some(w => {
    const { enabled, cost } = offer(inventory, w);
    return enabled && cost > 0;
  });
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
    buy.setAttribute('aria-label', `${label} · ${catalog[id].name}` + (cost ? `, ${cost} pièces` : ''));
  }
  get('store-warning').hidden = !localOnly;
}

function select(id: Weapon): void {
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

export function openShop(cta: string, wave?: number): void {
  if (wave) {
    offered = true;
    write(visited, '1');
  }
  button('launch').textContent = cta;
  status.textContent = wave ? `Vague ${wave - 1} terminée !` : inventory.coins < catalog.cannon.costs[1]
    ? 'Sauve des chats pour gagner des pièces.' : 'Tu gardes tes armes entre les vols.';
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
  card.innerHTML = `<div class="gun-art"><img src="${import.meta.env.BASE_URL}arcade/${id}.png" alt=""></div>
    <h3>${gun.name}</h3><span class="grade"></span><p></p><button class="purchase"></button>`;
  card.querySelector('button')!.onclick = () => select(id);
  get('stock').append(card);
}
window.addEventListener('storage', e => {
  if (e.key !== key || localOnly) return;
  inventory = loadInventory(e.newValue);
  refreshBars();
  if (panel.open) refreshShop();
});
refreshBars();
