import { expect, test, type Page } from '@playwright/test';
import type { Flight } from '../src/sim/flight';
import type { viewport } from '../src/arcade/scene';

declare global {
  interface Window { __flight?: () => Flight | undefined; __viewport: typeof viewport }
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Pluie de Chats' })).toBeVisible();
});

test('musique et bruitages se règlent et se mémorisent séparément', async ({ page }) => {
  const audio = page.getByRole('button', { name: 'Son', exact: true });
  const music = page.getByRole('button', { name: 'Musique', exact: true });
  await expect(music).toHaveAttribute('aria-pressed', 'true');
  await audio.click();
  await page.reload();
  await expect(audio).toHaveAttribute('aria-pressed', 'false');
  await expect(music).toHaveAttribute('aria-pressed', 'true');
  await music.click();
  await expect(audio).toHaveAttribute('aria-pressed', 'false');
  await audio.click();
  await page.reload();
  await expect(audio).toHaveAttribute('aria-pressed', 'true');
  await expect(music).toHaveAttribute('aria-pressed', 'false');
});

test('aide, armurerie au clavier, pause et retour', async ({ page }) => {
  await page.getByRole('button', { name: /Comment jouer/i }).click();
  const dialog = page.locator('#panel');
  await expect(dialog).toContainText('supernova');
  await dialog.getByRole('button', { name: /^jouer$/i }).click();
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#score')).toHaveText(/^[1-9]/, { timeout: 15000 });
  await page.keyboard.press('b');
  await expect(page.locator('#armory')).toBeVisible();
  await expect(page.locator('#item-spread button')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('#armory')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveAccessibleName('En pause');
  const tick = await page.evaluate(() => window.__flight!()!.tick);
  await page.locator('#shop-panel').click();
  await expect(page.locator('#armory')).toBeVisible();
  await page.locator('#close-shop').click();
  await expect(dialog).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  // Le jeu relâche les touches au redimensionnement, qui peut arriver après l'appui suivant.
  await page.waitForFunction(() => window.__viewport().w === 1024);
  await page.keyboard.down('ArrowRight');
  await page.keyboard.up('ArrowRight');
  expect(await page.evaluate(() => window.__flight!()!.tick)).toBe(tick);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => window.__flight!()!.ship.x < -1);
  await page.keyboard.up('ArrowLeft');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('button', { name: /Retour/ }).click();
  await expect(page.locator('#menu')).toBeVisible();
});

test('alerte avant la chute, perte de vie expliquée, bilan et redémarrage', async ({ page }) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.locator('#play').click();
  const dialog = page.locator('#panel');
  let warned = false, explained = false;
  // La durée du vol se mesure sur l'horloge du jeu, même avec le rendu logiciel en CI.
  for (let frame = 0; frame < 200 && !(await dialog.isVisible()); frame++) {
    await page.clock.fastForward(100);
    if (!explained) {
      const info = await page.evaluate(() => {
        const controls = document.querySelector('.bottom')!.getBoundingClientRect();
        const circles = Array.from(document.querySelectorAll('#warnings > div'));
        return {
          visible: circles.length > 0,
          aboveControls: circles.every(c => c.getBoundingClientRect().bottom < controls.top),
          lives: window.__flight!()!.lives,
        };
      });
      expect(info.aboveControls).toBe(true);
      if (info.visible && info.lives === 3) warned = true;
      if (info.lives === 2) {
        expect(warned).toBe(true);
        await expect(page.locator('#loss')).toBeVisible();
        await expect(page.locator('#loss-cause')).toHaveText('Chaton manqué');
        await expect(page.locator('#loss')).toContainText('−1 vie');
        explained = true;
      }
    }
  }
  expect(explained).toBe(true);
  await expect(dialog).toHaveAccessibleName('Fin du vol');
  const missed = await page.evaluate(() => window.__flight!()!.lostLives.filter(c => c === 'miss').length);
  await expect(page.locator('#causes')).toContainText(missed + ' chaton');
  const best = await page.locator('#total').innerText();
  expect(Number(best.replace(/\s/g, ''))).toBeGreaterThanOrEqual(100);
  await page.locator('#shop-panel').click();
  await expect(page.locator('#armory')).toBeVisible();
  await page.locator('#close-shop').click();
  await expect(page.locator('#total')).toHaveText(best);
  await page.getByRole('button', { name: /rejouer/i }).click();
  await expect(page.locator('#lives')).toHaveAccessibleName('3 vies');
  await expect(page.locator('#loss')).toBeHidden();
  await expect(page.locator('#warnings > div')).toHaveCount(0);
  await expect(page.locator('#score')).toHaveText('0');
  await page.reload();
  await expect(page.locator('#best')).toHaveText(best);
});

async function rescueCats(page: Page, until: (state: Flight) => boolean) {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.locator('#play').tap();
  // Une décision par dixième de seconde, sur les positions visibles uniquement.
  const { w, centerY, unit } = await page.evaluate(() => window.__viewport());
  for (let i = 0; i < 180; i++) {
    const state = await page.evaluate(() => window.__flight!()!);
    if (state.ended || until(state)) return state;
    const cat = state.drops.find(d => d.kind === 'cat' && d.y <= 7);
    if (cat) {
      await page.touchscreen.tap(w / 2 + cat.x * unit, centerY - Math.min(cat.y, -3) * unit);
    }
    await page.clock.fastForward(100);
  }
  throw new Error('Objectif du vol tactile non atteint');
}

test.describe('vol tactile', () => {
  test.use({ hasTouch: true });
  test('attrape les chatons puis déclenche la supernova', async ({ page }) => {
    await rescueCats(page, s => s.charge === 100);
    const gauge = page.getByRole('meter', { name: 'Supernova' });
    const call = page.locator('#call');
    await expect(gauge).toHaveAttribute('aria-valuenow', '100');
    await expect(call).toHaveText(/Touche l’écran !|Clique ou Espace !/);
    const before = await page.evaluate(() => window.__flight!()!);
    expect(before.caught).toBeGreaterThan(0);
    // Le bas de l'écran, sous le vaisseau : là où repose le doigt.
    await page.touchscreen.tap(before.ship.x > 0 ? 30 : 360, 800);
    await page.clock.fastForward(100);
    await expect(page.locator('#banner')).toHaveText(/^(Supernova|Boss vaincu) ! \+\d/);
    await expect(call).toBeHidden();
    await expect(gauge).toHaveAttribute('aria-valuenow', '0');
    // Le toucher déclenche la supernova sans envoyer le vaisseau sous le doigt.
    const after = await page.evaluate(() => window.__flight!()!.ship);
    expect(Math.sign(after.x)).toBe(Math.sign(before.ship.x));
  });

  test('achète le Triple feu avec les gains du vol et le garde au prochain départ', async ({ page }) => {
    const shop = page.locator('#armory');
    const wallet = shop.locator('[data-wallet]');
    const spread = page.locator('#item-spread button');
    const launch = page.locator('#launch');
    await expect(page.locator('#shop-menu [data-wallet]')).toHaveText('0');
    const earned = await rescueCats(page, s => s.wave === 2);
    expect(earned.coins).toBeGreaterThanOrEqual(12);
    await expect(shop).toBeVisible();
    await expect(wallet).toHaveText(String(earned.coins));
    await expect(spread).toHaveAccessibleName(/Acheter.*Triple feu.*12 pièces/);
    await spread.tap();
    const balance = String(earned.coins - 12);
    await expect(wallet).toHaveText(balance);
    await expect(page.locator('#item-spread .grade')).toContainText('Équipé');
    await page.clock.fastForward(1000);
    expect(await page.evaluate(() => window.__flight!()!.tick)).toBe(earned.tick);

    await launch.tap();
    await expect(shop).toBeHidden();
    // Un projectile disparaît dès l'impact, parfois bien avant la salve suivante.
    let resumed = earned;
    for (let i = 0; i < 15; i++) {
      await page.clock.fastForward(100);
      resumed = await page.evaluate(() => window.__flight!()!);
      if (resumed.shots.some(shot => shot.kind === 'spread')) break;
    }
    expect(resumed.tick).toBeGreaterThan(earned.tick);
    expect(resumed).toMatchObject({ seed: earned.seed, weapon: 'spread', weaponLevel: 1 });
    expect(resumed.shots.some(shot => shot.kind === 'spread')).toBe(true);

    await page.locator('#shop-flight').tap();
    const saved = String(resumed.coins - 12);
    await expect(wallet).toHaveText(saved);
    await page.locator('#item-cannon button').tap();
    await expect(spread).toHaveAccessibleName(/Équiper.*Triple feu/);
    await spread.tap();
    await expect(wallet).toHaveText(saved);
    await page.reload();
    await expect(page.locator('#shop-menu [data-wallet]')).toHaveText(saved);
    await page.locator('#shop-menu').tap();
    await expect(page.locator('#item-spread .grade')).toContainText('Équipé');
    await launch.tap();
    expect(await page.evaluate(() => window.__flight!()!)).toMatchObject({
      wave: 1, weapon: 'spread', weaponLevel: 1,
    });
  });
});

test.describe('glissement tactile natif', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('pilote depuis un point décalé, même après rotation', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Les gestes multi-points CDP nécessitent Chromium.');
    const session = await page.context().newCDPSession(page);
    const at = async (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => {
      await session.send('Input.dispatchTouchEvent', {
        type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
      });
      for (let frame = 0; frame < 3; frame++) await page.clock.fastForward(100);
      return page.evaluate(() => window.__flight!()!.ship);
    };
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 2000));
    await page.locator('#play').tap();
    const initial = await page.evaluate(() => window.__flight!()!.ship);
    expect(await at('touchStart', 55, 275)).toEqual(initial);
    const dragged = await at('touchMove', 136, 215);
    expect(dragged.x).toBeGreaterThan(initial.x + 2);
    expect(dragged.y).toBeGreaterThan(initial.y + 1);
    expect(await at('touchEnd')).toMatchObject({ x: dragged.x, y: dragged.y });
    // Le décor suit le vaisseau sans élargir la page ni pousser Pause hors de l'écran.
    expect(await page.evaluate(() => window.innerWidth)).toBe(390);
    await expect(page.locator('#pause')).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 844, height: 390 });
    const rotated = await at('touchStart', 740, 195);
    expect(rotated.x).toBeGreaterThan(0);
    const moved = await at('touchMove', 585, 235);
    expect(moved.x).toBeLessThan(rotated.x - 3);
    expect(moved.y).toBeLessThan(rotated.y);
    await at('touchEnd');
    await page.locator('#shop-flight').tap();
    await expect(page.locator('#armory')).toBeVisible();
  });

  test('un second doigt déclenche la supernova sans interrompre le pilotage', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Les gestes multi-points CDP nécessitent Chromium.');
    // Une fois le geste connu, l'appel se contente de nommer la supernova.
    await page.evaluate(() => localStorage.setItem('pluie-de-chats:nova', '1'));
    await page.reload();
    await rescueCats(page, s => s.charge === 100);
    await expect(page.locator('#call')).toHaveText('NOVA !');
    const session = await page.context().newCDPSession(page);
    const fingers = async (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: { x: number; y: number; id: number }[]) => {
      await session.send('Input.dispatchTouchEvent', { type, touchPoints });
      await page.clock.fastForward(50);
      return page.evaluate(() => window.__flight!()!);
    };
    // Un doigt posé longtemps puis relevé pilote, il ne déclenche rien.
    await fingers('touchStart', { x: 195, y: 760, id: 1 });
    await page.clock.fastForward(350);
    expect((await fingers('touchEnd')).charge).toBe(100);

    const { x } = (await fingers('touchStart', { x: 195, y: 760, id: 1 })).ship;
    const step = x > 0 ? -30 : 30;
    const steered = await fingers('touchMove', { x: 195 + step, y: 760, id: 1 });
    expect(steered.charge).toBe(100);
    const second = { x: 330, y: 500, id: 2 };
    await fingers('touchStart', { x: 195 + step, y: 760, id: 1 }, second);
    const held = await fingers('touchMove', { x: 195 + 3 * step, y: 760, id: 1 }, second);
    expect(Math.sign(held.ship.x - steered.ship.x)).toBe(Math.sign(step));
    expect(held.charge).toBe(100);
    // Au relevé, seul le second doigt compte comme un toucher bref.
    expect((await fingers('touchEnd')).charge).toBeLessThan(100);
  });
});

test('un sauvetage au dernier instant reste lisible en mouvement réduit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 2000));
  await page.locator('#play').click();
  await page.clock.fastForward(20);
  const { w, unit, centerY } = await page.evaluate(() => window.__viewport());
  // Laisser passer le premier chat à côté de l’aile, puis revenir au ras du sol.
  await page.mouse.move(w / 2 - 2.6 * unit, centerY + 7.6 * unit);
  for (let i = 0; i < 15; i++) await page.clock.fastForward(100);
  await page.clock.fastForward(80);
  expect(await page.evaluate(() => window.__flight!()!.drops.some(d => d.id === 1))).toBe(true);
  await page.mouse.move(w / 2, centerY + 7.6 * unit);
  await page.clock.fastForward(100);
  await page.clock.fastForward(50);
  const reward = page.locator('[data-cat="1"]');
  await expect(reward).toContainText('In extremis !');
  await expect(reward).toContainText('+100');
  expect(await reward.evaluate(el => el.getAnimations().length)).toBe(0);
  await page.clock.fastForward(600);
  await expect(reward).toHaveCount(0);
});

test('compose un build complet (arme, modules et noyau) et l’applique en vol', async ({ page }) => {
  await page.evaluate(() => {
    localStorage.setItem('pluie-de-chats:armurerie', JSON.stringify({
      coins: 160,
      levels: { cannon: 1 },
      active: 'cannon',
    }));
  });
  await page.reload();
  await page.locator('#shop-menu').click();
  await expect(page.locator('#armory')).toBeVisible();

  await page.locator('#item-tesla button').click();
  await expect(page.locator('#build-bar')).toContainText('Arc Tesla');

  await page.locator('#tab-modules').click();
  await page.locator('#mod-magnet button').click();
  await page.locator('#mod-overclock button').click();
  await expect(page.locator('#mod-count')).toHaveText('2/2');
  await expect(page.locator('#build-bar')).toContainText('Aimant stellaire');
  await expect(page.locator('#build-bar')).toContainText('Surcharge ×8');

  await page.locator('#tab-cores').click();
  await page.locator('#core-pulsar button').click();
  await expect(page.locator('#build-bar')).toContainText('Pulsar doré');

  await page.locator('#launch').click();
  await expect(page.locator('#stage')).toBeVisible();
  await expect(page.locator('#lives')).toHaveAccessibleName('2 vies');
  const state = await page.evaluate(() => window.__flight!()!);
  expect(state).toMatchObject({
    weapon: 'tesla',
    weaponLevel: 1,
    modules: ['magnet', 'overclock'],
    core: 'pulsar',
    lives: 2,
    maxLives: 2,
  });
});
