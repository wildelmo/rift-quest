// Inspect the stage at gameplay events, not at fixed wall-clock times.
// Each event must be reached through the regular campaign runner.
import assert from 'node:assert/strict';
import { launch, openGame, serve } from './harness.mjs';

const server = await serve();
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.url,
    'capture&bot&seed=527&mute&stage=4&god&substeps=480', { width: 960, height: 540 });
  await page.evaluate(() => {
    const { game } = window.__rift;
    const tick = game.update.bind(game);
    window.snap = '';
    window.seen = [];
    game.update = (dt, input) => {
      if (window.snap) return;
      // Let the first hunter open its jaws and the first cell arm.
      const hold = game.state === 'playing' && game.waveIndex < 2 && window.seen.length <= game.waveIndex;
      if (hold) input.hands.right.trigger = 0;
      tick(dt, input);
      const active = kind => game.enemies.find(e => e.alive && e.kind === kind);
      const hunter = active('hunter'), cell = active('fuel'), core = active('reactor');
      const ready = [
        hunter?.mark.visible && hunter.t - hunter.lockedAt > 0.57,
        cell?.primed && cell.t > 1.92,
        active('hangar') && active('curtain') && hunter && hunter.t > 0.87,
        core && core.t > 2.12,
      ];
      if (ready[window.seen.length]) {
        window.snap = ['hunter', 'carrier', 'doors', 'reactor'][window.seen.length];
        window.seen.push(window.snap);
      }
    };
  });
  await page.click('#btn-desktop');
  for (const name of ['hunter', 'carrier', 'doors', 'reactor']) {
    await page.waitForFunction(() => window.snap || window.__rift.game.boss?.phase !== 'dormant', null, { timeout: 60000 });
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.snap), name);
    if (process.env.CAPTURE) await page.screenshot({ path: process.env.CAPTURE + '/' + name + '.png' });
    await page.evaluate(() => { window.snap = ''; });
  }
  console.log('Ember Forge encounters OK');
} finally {
  await browser.close();
  await server.close();
}
