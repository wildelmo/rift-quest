import assert from 'node:assert/strict';
import { launch, openGame, serve } from './harness.mjs';
import { CAMPAIGN } from '../../src/game/campaign.js';

const server = await serve();
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.url, 'god&seed=512&substeps=1', { width: 390, height: 844 });
  page.setDefaultTimeout(90000);
  await page.click('#practice-open');
  await page.click('#previous-world');
  assert.equal(await page.inputValue('#practice-stage'), String(CAMPAIGN.length - 1));
  for (const [i, w] of CAMPAIGN.entries()) {
    await page.click('#next-world');
    const [index, links, phases, wide, summary] = await page.evaluate(() => {
      const p = document.querySelector('#practice');
      const get = id => document.getElementById(id);
      return [get('practice-stage').selectedIndex, p.querySelectorAll('#drills button').length,
        p.querySelectorAll('#phase option').length, p.scrollWidth - p.clientWidth, get('brief').innerText];
    });
    assert.deepEqual([index, links, phases, wide, summary], [i, w.waves.length + Number(!!w.boss), w.phases.length, 0, w.brief]);
  }
  if (process.env.CAPTURE) {
    await page.screenshot({ path: process.env.CAPTURE + '/routes.png' });
    await page.setViewportSize({ width: 1050, height: 860 });
    await page.selectOption('#practice-stage', '2');
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.endsWith('glass.webp')));
    await page.screenshot({ path: process.env.CAPTURE + '/routes-desktop.png' });
    await page.selectOption('#practice-stage', '11');
  }
  await page.selectOption('#phase', '2');
  await page.click('#drills button:last-child');
  await page.waitForFunction(() => window.__rift.game.diffBar.visible);
  const ship = await page.evaluate(() => window.__rift.shipScreen());
  await page.mouse.click(ship.x, ship.y);
  await page.waitForFunction(() => window.__rift.game.state === 'playing');
  await page.evaluate(() => { window.__rift.options.substeps = 120; });
  await page.waitForFunction(() => window.__rift.game.boss?.phase === 'pulse');
  const data = await page.evaluate(async () => {
    const { game, options } = window.__rift;
    options.substeps = 1;
    await game.music.ready;
    return [options.practice, game.stageIndex, game.bossStartPhase, game.music.player?.key,
      Object.keys(game.music.stems), game.log.flights, game.ship.level];
  });
  assert.deepEqual(data, [true, 11, 2, 'zenith-boss', ['zenith', 'zenith-boss'], 0, 3]);
  assert.deepEqual(errors, []);
  console.log('Practice navigation, phase launch and live score OK', data);
} finally {
  await browser.close();
  await server.close();
}
