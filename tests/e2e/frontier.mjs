// Play the released browser build with normal damage output. God mode protects
// only the autopilot. Every phase must be cleared through the actual colliders.
import assert from 'node:assert/strict';
import { CAMPAIGN } from '../../src/game/campaign.js';
import { launch, openGame, serve } from './harness.mjs';

const damage = process.env.RIFT_DAMAGE === '1';
const start = Number(process.argv[2] || 3);
const count = Number(process.argv[3] || CAMPAIGN.length - start + 1);
const server = await serve();
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.url,
    'capture&bot&seed=527&mute&substeps=960&stage=' + start + (damage ? '' : '&god'), { width: 960, height: 540 });
  page.setDefaultTimeout(90000);
  await page.evaluate(capture => {
    const { game } = window.__rift;
    const tick = game.update.bind(game);
    window.trace = [];
    game.update = (dt, input) => {
      if (window.freeze) return;
      tick(dt, input);
      const b = game.boss, w = game.world;
      const row = window.trace[game.stageIndex] ??= { phases: [], max: 0, retries: 0, losses: 0, start: game.time };
      if (game.state === 'gameover' && game.restReady && !game.options.god) {
        row.retries++;
        row.losses += game.stats.deaths;
        const wave = game.continueFrom, phase = game.bossStartPhase;
        game._menuSpec()[1].find(item => item.label.startsWith('CONTINUE')).action('right');
        if (game.score || game.waveIndex !== wave || game.bossStartPhase !== phase) throw Error('Lost checkpoint');
      }
      const label = w.phases.some(p => p.name.toLowerCase() === b?.phase) ? b.phase : game.waveLabel;
      if (!row.phases.includes(label)) row.phases.push(label);
      row.max = Math.max(row.max, game.bullets.count);
      if (capture && !row.seen && (b ? b.activePhase && b.time >= 4 :
        game.waveIndex === w.waves.length - 1 && game.bullets.count >= 20 &&
        (w.song !== 'drift' || game.pickups.some(p => p.route && p.pos.z > -0.54)))) {
        row.seen = true;
        window.freeze = true;
      }
      if (game.time - row.start >= 900) throw Error('Stalled at ' + label);
    };
  }, !!process.env.CAPTURE);
  await page.click('#btn-desktop');
  for (let i = start - 1; i < start - 1 + count; i++) {
    const w = CAMPAIGN[i];
    const ready = () => page.waitForFunction(() => {
      const { game } = window.__rift;
      return window.freeze || (game.state === 'victory' && game.restReady);
    }, null, { timeout: 180000 });
    try {
      await ready();
      if (await page.evaluate(() => window.freeze)) {
        await page.screenshot({ path: process.env.CAPTURE + '/' + w.song + '-flight.png' });
        await page.evaluate(() => { window.freeze = false; });
        await ready();
      }
    } catch (err) {
      console.error(errors.slice(0, 2), await page.evaluate(() => window.trace));
      throw err;
    }
    const row = await page.evaluate(() => {
      const { game, renderer } = window.__rift;
      return { ...window.trace[game.stageIndex], index: game.stageIndex, deaths: game.stats.deaths, score: game.score, mods: game.mods,
        time: Math.round(game.time - window.trace[game.stageIndex].start), lost: renderer.getContext().isContextLost(),
        records: game.log.flights, next: game.menu.items.some(item => item.label.startsWith('NEXT STAGE')) };
    });
    console.log(w.name, row.phases.join(' / '), row.time + 's', 'peak', row.max, row.score, 'losses', row.losses + row.deaths, 'continues', row.retries);
    assert.deepEqual(errors.slice(0, 2), []);
    assert.equal(row.index, i);
    assert.equal(row.next, i + 1 < CAMPAIGN.length);
    assert.equal(row.lost, false);
    assert.equal(row.records, 0);
    assert.ok(row.max > 0 && row.max < 1400);
    for (const id of [...w.waves.map(wave => 'WAVE ' + wave.id), ...w.phases.map(p => p.name.toLowerCase())]) {
      assert.ok(row.phases.includes(id), 'missed ' + id);
    }
    if (i === CAMPAIGN.length - 1 || i + 1 < start - 1 + count) {
      const entry = await page.evaluate(() => {
        const { game } = window.__rift;
        const link = game.following ? 'NEXT STAGE' : 'PLAY AGAIN';
        game._menuSpec()[1].find(item => item.label.startsWith(link)).action('right');
        return [game.stageIndex, game.waveIndex, game.mods, game.score];
      });
      if (row.next) assert.deepEqual(entry, [i + 1, 0, row.mods, row.score]);
      else assert.deepEqual(entry, [start - 1, 0, start > 2 ? row.mods : [], 0]);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
