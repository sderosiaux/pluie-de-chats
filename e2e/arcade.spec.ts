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
    const nova = page.locator('#nova');
    await expect(nova).toBeEnabled();
    expect(await page.evaluate(() => window.__flight!()!.caught)).toBeGreaterThan(0);
    await nova.tap();
    await page.clock.fastForward(100);
    await expect(page.locator('#banner')).toHaveText(/^Supernova ! \+\d/);
    await expect(nova).toBeDisabled();
    await expect(page.locator('#power')).toHaveText('0 %');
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
});
