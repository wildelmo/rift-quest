// Exercises the human flow with the desktop rig: title -> grab -> pause/resume -> game over -> continue.
import { serve, launch, openGame } from './harness.mjs';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const out = 'tests/e2e/out';
mkdirSync(out, { recursive: true });
const server = await serve();
const browser = await launch();
const state = (page) => page.evaluate(() => window.__rift.game.state);
try {
  const { page, errors } = await openGame(browser, server.url, 'mute&wave=2', { width: 800, height: 500 });
  await page.screenshot({ path: `${out}/flow-0-menu.png` });
  await page.evaluate(() => window.__rift.startDesktop());
  await page.waitForTimeout(1500);
  assert.equal(await state(page), 'title');
  await page.screenshot({ path: `${out}/flow-1-title.png` });
  // pick HARD, then NORMAL, from the big buttons under the title
  for (const [i, key] of [[2, 'hard'], [1, 'normal']]) {
    const d = await page.evaluate((k) => window.__rift.diffScreen(k), i);
    await page.mouse.move(d.x, d.y);
    await page.waitForTimeout(500);
    await page.mouse.down();
    await page.waitForTimeout(300);
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__rift.game.diffBar.current), key, `difficulty ${key} selected`);
    assert.equal(await page.evaluate(() => window.__rift.game.state), 'title', 'choosing difficulty does not start the game');
  }
  // grab: click on the canvas near the resting ship
  const sp = await page.evaluate(() => window.__rift.shipScreen());
  await page.mouse.move(sp.x, sp.y);
  await page.waitForTimeout(400);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForFunction(() => window.__rift.game.state === 'playing', null, { timeout: 10000 });
  assert.equal(await page.evaluate(() => window.__rift.game.waveIndex), 1, 'starts at requested wave');
  await page.waitForTimeout(2500);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__rift.game.state === 'paused', null, { timeout: 5000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/flow-2-paused.png` });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__rift.game.state === 'playing', null, { timeout: 5000 });
  // Right click while firing must still deploy a bomb, even if the entire
  // click happens between frames.
  const bombsBefore = await page.evaluate(() => window.__rift.game.ship.bombs);
  await page.mouse.down();
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await page.waitForFunction(() => window.__rift.game.stats.bombsUsed === 1 && window.__rift.game.ship.firingNow);
  await page.mouse.up();
  await page.waitForFunction(() => !window.__rift.game.ship.firingNow);
  assert.equal(await page.evaluate(() => window.__rift.game.ship.bombs), bombsBefore - 1, 'bomb used');
  // lose every ship
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => { const g = window.__rift.game; g.ship.invuln = 0; g.ship.dead = false; g.ship.shield = false; g.shipHit(); });
    await page.waitForTimeout(400);
  }
  await page.waitForFunction(() => window.__rift.game.state === 'gameover', null, { timeout: 15000 });
  await page.waitForFunction(() => window.__rift.game.restReady, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}/flow-3-gameover.png` });
  // pick CONTINUE on the game-over menu with the mouse pointer
  const clickItem = async (label) => {
    const pos = await page.evaluate((l) => { const r = window.__rift; const s = r.menuItemScreen(0); return r.menuItemScreen(s.labels.findIndex((x) => x.startsWith(l))); }, label);
    await page.mouse.move(pos.x, pos.y);
    await page.waitForTimeout(600);
    await page.mouse.down();
    await page.waitForTimeout(300);
    await page.mouse.up();
  };
  await clickItem('CONTINUE');
  await page.waitForFunction(() => window.__rift.game.state === 'playing', null, { timeout: 8000 });
  const after = await page.evaluate(() => ({ wave: window.__rift.game.waveIndex, lives: window.__rift.game.ship.lives, score: window.__rift.game.score }));
  assert.equal(after.wave, 1, 'continue resumes the same wave');
  assert.equal(after.lives, 3);
  // B opens the pause menu while holding the ship; EXIT GAME returns to the start screen
  await page.keyboard.press('KeyB');
  await page.waitForFunction(() => window.__rift.game.state === 'paused' && window.__rift.game.menu.visible, null, { timeout: 5000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/flow-4-menu.png` });
  await clickItem('EXIT');
  await page.waitForFunction(() => window.__rift.overlayVisible && window.__rift.game.state === 'title', null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__rift.game.audio.music.playing), false, 'music stopped on exit');
  if (errors.length) throw new Error('page errors:\n' + errors.join('\n'));
  console.log('FLOW OK');
} catch (e) {
  console.log('FLOW FAILED', e.stack);
  process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
