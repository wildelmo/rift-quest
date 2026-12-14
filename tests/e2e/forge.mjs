// Inspect the stage at gameplay events, not at fixed wall-clock times.
// Each event must be reached through the regular campaign runner.
import assert from 'node:assert/strict';
import { launch, openGame, serve } from './harness.mjs';

const server = await serve();
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.url,
    'capture&bot&seed=527&mute&stage=4&god&substeps=480', { width: 960, height: 540 });
  const events = ['hunter', 'wing', 'carrier', 'dive', 'doors', 'reactor', 'meltdown', 'intercept', 'rush'];
  await page.evaluate(events => {
    const { game } = window.__rift;
    const tick = game.update.bind(game);
    window.snap = '';
    let next = 0;
    game.update = (dt, input) => {
      if (window.snap) return;
      // Let the first hunter open its jaws, the cell arm and Anvil
      // attempt two rushes. Clear the fight normally after the second.
      const hold = game.state === 'playing' && next < events.length &&
        (events[next] === 'hunter' || game.boss.phase === 'meltdown' ||
          (game.waveIndex === 1 && events[next] === 'carrier'));
      if (hold) input.hands.right.trigger = 0;
      tick(dt, input);
      const active = kind => game.enemies.find(e => e.alive && e.kind === kind);
      const hunter = active('hunter'), cell = active('fuel'), core = active('reactor');
      const { wing, lock, time } = game.boss || {};
      const ready = {
        hunter: hunter?.mark.visible && hunter.t - hunter.lockedAt > 0.57,
        wing: wing?.mode === 'escort',
        carrier: cell?.primed && cell.t > 1.92,
        dive: wing?.mode === 'dive' && wing.t > 0.21,
        doors: active('hangar') && active('curtain') && hunter && hunter.t > 0.87,
        reactor: core && core.t > 2.12,
        meltdown: lock && !lock.fired && time - lock.start > 0.8,
        intercept: lock?.broken && time - lock.broken > 0.14,
        rush: lock?.fired && time - lock.fired > 0.62,
      };
      if (ready[events[next]]) window.snap = events[next++];
    };
  }, events);
  await page.click('#btn-desktop');
  for (const name of events) {
    await page.waitForFunction(() => window.snap || window.__rift.game.state === 'victory', null, { timeout: 60000 });
    assert.deepEqual(errors, []);
    assert.equal(await page.evaluate(() => window.snap), name);
    if (process.env.CAPTURE) await page.screenshot({ path: process.env.CAPTURE + '/' + name + '.png' });
    if (name === 'hunter' || name === 'carrier' || name === 'meltdown') {
      assert.ok(await page.evaluate(() => window.__rift.game.deflector.activate()));
    }
    await page.evaluate(() => { window.snap = ''; });
  }
  await page.waitForFunction(() => window.__rift.game.state === 'victory', null, { timeout: 60000 });
  assert.ok(await page.evaluate(() => !window.__rift.game.boss.wing));
  assert.deepEqual(errors, []);
  console.log('Ember Forge encounters OK');
} finally {
  await browser.close();
  await server.close();
}
