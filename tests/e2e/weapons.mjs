// Play up to an actual wave break, then check hover, skip, carry and retry
// on the released game objects. Advance the pickups on the same simulation clock.
import assert from 'node:assert/strict';
import { launch, openGame, serve } from './harness.mjs';

const server = await serve();
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.url, 'stage=3&capture&bot&seed=527&god&substeps=480&mute');
  await page.evaluate(() => {
    const g = window.__rift.game, tick = g.update.bind(g);
    g.update = (dt, input) => {
      if (window.ready) return;
      tick(dt, input);
      const drop = g.pickups.find(p => p.offer?.combat && p.alive && p.t >= 1.05);
      if (drop && !window.combat) {
        window.combat = [];
        // Confirm the first enemy reward changes the current gun in flight.
        g.ship.pos.copy(drop.lane);
        for (let i = 0; i < 12 && drop.alive; i++) drop.update(1 / 60);
        window.combat.push(g.ship.weapon, drop.alive, g.waveIndex);
      } else if (drop && window.combat?.length === 3) {
        g.ship.pos.copy(drop.lane);
        for (let i = 0; i < 12 && drop.alive; i++) drop.update(1 / 60);
        window.combat.push(drop.type, g.ship.weaponBoost > 0);
      }
      window.ready = g.pickups.some(p => p.offer && !p.offer.combat && p.t >= 1.22);
    };
  });
  await page.click('#btn-desktop');
  await page.waitForFunction(() => window.ready, null, { timeout: 90000 });
  if (process.env.CAPTURE) await page.screenshot({ path: process.env.CAPTURE + '/swap-flight.png' });
  assert.deepEqual(await page.evaluate(() => window.combat), ['swarm', false, 0, 'swarm+', true]);
  const result = await page.evaluate(() => {
    const g = window.__rift.game;
    const outcomes = [];
    const pair = () => g.pickups.filter(p => p.offer && p.alive);
    function choose(which) {
      const drops = pair();
      outcomes.push(drops.map(p => p.type));
      const target = drops.find(p => p.type === which);
      g.ship.pos.set(0, 0, 0);
      for (const p of drops) p.update(1 / 60);
      if (target) g.ship.pos.copy(target.lane);
      for (let i = 0; i < 330; i++) for (const p of drops) if (p.alive) p.update(1 / 60);
      if (drops.some(p => p.alive || p.group.parent)) throw Error('Pickup leaked');
      outcomes.push(g.ship.weapon);
    }
    choose('rail');
    const end = () => {
      g.endWave(g.waves[0]);
      for (let i = 0; i < 75; i++) g.scheduler.update(1 / 60);
    };
    end();
    choose(null);
    end();
    choose('swarm');
    g.state = 'victory';
    g.nextStage('right');
    outcomes.push(g.ship.weapon);
    g.ship.equip('rail');
    g.startGame(0, true);
    outcomes.push(g.ship.weapon);
    g.restart('right');
    outcomes.push(g.ship.weapon);
    end();
    choose('classic');
    return outcomes;
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(result, [
    ['rail', 'classic'], 'rail', ['swarm', 'classic'], 'rail', ['swarm', 'classic'], 'swarm',
    'swarm', 'rail', 'swarm', ['rail', 'classic'], 'classic',
  ]);
  console.log('Weapon choices, skip, stage carry, continue, restart and return to Classic OK');
} finally {
  await browser.close();
  await server.close();
}
