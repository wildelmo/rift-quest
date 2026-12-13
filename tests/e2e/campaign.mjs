// Build first. Run all checks or isolate a case with
// node tests/e2e/campaign.mjs [dist] [desktop|drill|flight|touch|quest]
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { launch } from './harness.mjs';

async function choose(page, label, touch = false) {
  const { x, y } = await page.evaluate(label => {
    const { game, menuItemScreen } = window.__rift;
    const i = game.menu.items.findIndex(item => item.label.startsWith(label));
    if (!game.menu.visible || i < 0) throw Error('Missing action ' + label);
    return menuItemScreen(i);
  }, label);
  const { width, height } = page.viewportSize();
  assert.ok(x > 0 && x < width && y > 0 && y < height, label + ' is off screen');
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function grab(page, touch = false) {
  await page.waitForFunction(() => window.__rift.game.diffBar.visible && !window.__rift.overlayVisible);
  const { x, y } = await page.evaluate(() => window.__rift.shipScreen());
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.waitForFunction(() => window.__rift.game.state === 'playing' && !window.__rift.game.snap);
}

// Use a stationary cluster inside the pulse and outside the cockpit. The
// reflection ceiling must hold even if more than six arrive on one frame.
async function deflect(page, press) {
  await page.evaluate(() => {
    const { game } = window.__rift;
    if (!game.deflector.ready) throw Error('Deflector unavailable on launch');
    const { x, y, z } = game.ship.pos;
    for (let i = 0; i < 8; i++) game.bullets.spawn(x + 0.06, y, z, 0, 0, 0, 'small', { force: true });
  });
  await press();
  await page.waitForFunction(() => window.__rift.game.deflector.reflected > 0);
  assert.deepEqual(await page.evaluate(() => {
    const { deflector, shots, bullets, stats } = window.__rift.game;
    return [deflector.reflected, shots.live.filter(s => s.kind === 'return').length,
      bullets.count, stats.bombsUsed, deflector.charge < 1];
  }), [6, 6, 0, 0, true], 'A pulse catches the entire cluster without consuming a bomb');
}

async function desktop(page, url) {
  await page.goto(url + '?mute&god&seed=913&substeps=1');
  await page.click('#btn-desktop');
  await grab(page);
  await deflect(page, () => page.keyboard.down('ShiftLeft'));
  // Leave Shift held through the entire recharge. No auto-repeat.
  await page.evaluate(() => { window.__rift.options.substeps = 60; });
  await page.waitForFunction(() => {
    const g = window.__rift.game;
    return g.time - g.stats.started > 7;
  });
  await page.keyboard.down('ShiftLeft'); // OS-generated repeat
  assert.ok(await page.evaluate(() => window.__rift.game.deflector.ready));
  await page.keyboard.up('ShiftLeft');

  // Survive the first wave and leave the card chooser open through at
  // least 20 seconds' worth of fixed updates without making a selection.
  await page.evaluate(() => { window.__rift.options.substeps = 240; });
  await page.waitForFunction(() => window.__rift.game.state === 'upgrade' && window.__rift.game.menu.visible);
  const elapsed = await page.evaluate(async () => {
    const { game, options } = window.__rift;
    const t = game.time;
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    options.substeps = 12;
    return game.time - t;
  });
  assert.equal(elapsed, 0, 'The flight clock must freeze during selection');
  assert.deepEqual(await page.evaluate(() => {
    const { state, mods, menu } = window.__rift.game;
    return [state, mods, menu.items.map(it => it.label)];
  }), ['upgrade', [], ['PULSE LANCE', 'GUARD WING']]);
  await choose(page, 'GUARD WING');
  await page.waitForFunction(() => window.__rift.game.state === 'playing' && window.__rift.game.waveIndex === 1);
  assert.deepEqual(await page.evaluate(() => window.__rift.game.mods), ['guard']);

  // Force a last-life loss to exercise checkpoint handling on the real menu.
  await page.evaluate(() => {
    const { game } = window.__rift;
    Object.assign(game.ship, { lives: 1, shield: false, invuln: 0 });
    game.shipHit();
    game.options.substeps = 60;
  });
  await page.waitForFunction(() => {
    const { game } = window.__rift;
    return game.state === 'gameover' && game.restReady && game.menu.visible;
  });
  await page.evaluate(() => { window.__rift.options.substeps = 1; });
  await choose(page, 'CONTINUE');
  await page.waitForFunction(() => window.__rift.game.state === 'playing');
  assert.deepEqual(await page.evaluate(() => {
    const { stageIndex, waveIndex, mods, continues } = window.__rift.game;
    return [stageIndex, waveIndex, mods, continues];
  }), [0, 1, ['guard'], 1]);
  const pause = async () => {
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.__rift.game.state === 'paused' && window.__rift.game.menu.visible);
  };
  await pause();
  await choose(page, 'RESTART');
  await page.waitForFunction(() => window.__rift.game.state === 'playing');
  assert.deepEqual(await page.evaluate(() => {
    const { waveIndex, mods, continues } = window.__rift.game;
    return [waveIndex, mods, continues];
  }), [0, [], 0]);
  await pause();
  await choose(page, 'EXIT');
  await page.waitForFunction(() => window.__rift.overlayVisible);

  // The launcher's phase selector must take the player into the requested
  // encounter, not just change the text on a button.
  await page.click('#practice-open');
  await page.selectOption('#practice-stage', '1');
  await page.selectOption('#phase', '1');
  await page.click('#drills button:last-child');
  await grab(page);
  await page.evaluate(() => { window.__rift.options.substeps = 120; });
  await page.waitForFunction(() => window.__rift.game.boss?.phase === 'nova');
  assert.deepEqual(await page.evaluate(() => {
    const { stageIndex, options, mods, log } = window.__rift.game;
    return [stageIndex, options.practice, mods, log.flights];
  }), [1, true, [], 0]);
}

async function flight(page, url) {
  await page.addInitScript(() => {
    // Verify the real stage asset is ready before the Next Stage action.
    const transfer = ImageBitmapRenderingContext.prototype.transferFromImageBitmap;
    ImageBitmapRenderingContext.prototype.transferFromImageBitmap = function (bitmap) {
      const size = [bitmap.width, bitmap.height];
      transfer.call(this, bitmap);
      window.solarSky = size;
    };
  });
  await page.goto(url + '?bot&god&mute&seed=913&substeps=240');
  await page.waitForFunction(() => !!window.__rift);
  // Observe each simulation tick, including transitions shorter than a frame.
  await page.evaluate(() => {
    const { game } = window.__rift;
    const update = game.update;
    window.sections = new Set();
    game.update = function (dt, input) {
      update.call(this, dt, input);
      window.sections.add(this.waveLabel);
      window.sections.add(this.boss?.phase);
      for (const e of this.enemies) {
        if (e.kind === 'solarch' || e.kind === 'cinder') window.sections.add(e.kind);
      }
    };
  });
  await page.click('#btn-desktop');
  async function win(required, count) {
    await page.waitForFunction(() => {
      const { game } = window.__rift;
      return (game.state === 'victory' && game.restReady && game.menu.visible)
        || game.time - game.stats.started > 900 || game.state === 'gameover';
    }, null, { timeout: 300000 });
    const report = await page.evaluate(() => {
      const { game, renderer } = window.__rift;
      return {
        state: game.state, sections: [...window.sections], mods: game.mods, records: game.log.flights,
        score: game.score, stage: game.stageIndex,
        menu: game.menu.items.map(it => it.label), contextLost: renderer.getContext().isContextLost(),
      };
    });
    assert.equal(report.state, 'victory', JSON.stringify(report));
    for (const section of required) assert.ok(report.sections.includes(section), 'Missed ' + section);
    assert.equal(report.contextLost, false);
    assert.equal(report.records, 0, 'Autopilot altered player records');
    assert.equal(report.mods.length, count);
    assert.equal(new Set(report.mods).size, count);
    return report;
  }

  const one = await win(['WAVE 1', 'WAVE 2', 'WAVE 3', 'WAVE 4', 'crown', 'lattice', 'heart'], 3);
  assert.equal(one.stage, 0);
  await page.waitForFunction(() => window.solarSky);
  assert.deepEqual(await page.evaluate(() => window.solarSky), [2304, 768]);
  assert.ok(one.menu.some(label => label.startsWith('NEXT STAGE')));
  assert.ok(one.menu.some(label => label.startsWith('RESTART')));
  // The bot has no mouse. Dispatch the same action as the results menu.
  const inherited = await page.evaluate(() => {
    const { game } = window.__rift;
    window.sections.clear();
    game._menuSpec()[1].find(it => it.label.startsWith('NEXT STAGE')).action('right');
    return [game.stageIndex, game.mods, game.score];
  });
  assert.deepEqual(inherited, [1, one.mods, one.score]);
  await page.waitForFunction(() => window.__rift.game.mods.length === 4);
  const retry = await page.evaluate(() => {
    const { game } = window.__rift;
    game._pause();
    window.sections.clear();
    game._menuSpec()[1].find(it => it.label.startsWith('RESTART')).action('right');
    return [game.stageIndex, game.waveIndex, game.mods, game.score];
  });
  assert.deepEqual(retry, [1, 0, one.mods, one.score], 'Stage retry must keep only the imported upgrades');
  const two = await win(['WAVE 1', 'WAVE 2', 'WAVE 3', 'cinder', 'solarch', 'THE HELIX', 'orbit', 'nova'], 5);
  assert.equal(two.stage, 1);
  assert.deepEqual(two.mods.slice(0, 3), one.mods);
  assert.ok(!two.menu.some(label => label.startsWith('NEXT STAGE')));
  const replay = await page.evaluate(() => {
    const { game } = window.__rift;
    game._menuSpec()[1].find(it => it.label.startsWith('PLAY AGAIN')).action('right');
    return [game.stageIndex, game.waveIndex, game.mods, game.score];
  });
  assert.deepEqual(replay, [0, 0, [], 0], 'A fresh campaign starts with no inherited progress');
  console.log('Solar Wake', two.sections, two.mods);
}

async function touch(page, url) {
  await page.goto(url + '?stage=2&god&mute&seed=913&substeps=1');
  await page.tap('#btn-desktop');
  await grab(page, true);
  await deflect(page, () => page.tap('#touch-deflect'));
  await page.waitForSelector('#touch-deflect:disabled');
  const lives = await page.evaluate(() => {
    const { game } = window.__rift;
    game.offerUpgrade(0);
    return game.ship.lives;
  });
  await page.waitForSelector('#touch-controls', { state: 'hidden' });
  await choose(page, 'REPAIR', true);
  await page.waitForSelector('#touch-deflect:visible');
  assert.deepEqual(await page.evaluate(() => {
    const { stageIndex, mods, ship } = window.__rift.game;
    return [stageIndex, mods, ship.lives, ship.shield];
  }), [1, ['repair'], lives + 1, true]);
}

async function quest(page, url) {
  const iwer = await readFile(new URL('../../node_modules/iwer/build/iwer.min.js', import.meta.url), 'utf8');
  await page.addInitScript({ content: iwer + `
    window.quest = new IWER.XRDevice(IWER.metaQuest3);
    window.quest.installRuntime({ forceInstall: true });
  ` });
  await page.goto(url + '?mute&god');
  await page.click('#btn-ar');
  await page.waitForFunction(() => {
    const { renderer, game } = window.__rift;
    return renderer.xr.isPresenting && renderer.xr.getSession()?.inputSources.length === 2 && game.state === 'title';
  });
  await page.evaluate(() => {
    const { room, game } = window.__rift;
    const p = room.arena.localToWorld(game.ship.pos.clone());
    window.quest.controllers.right.position.set(p.x, p.y, p.z);
    window.quest.controllers.right.updateButtonValue('squeeze', 1);
  });
  await page.waitForFunction(() => {
    const { game } = window.__rift;
    return game.state === 'playing' && game.heldHand === 'right' && !game.snap;
  });
  await deflect(page, () => page.evaluate(() => window.quest.controllers.left.updateButtonValue('trigger', 1)));
  // Bring up the first card pair early. Releasing the ship to point must
  // neither spend a card nor put a defenseless pilot back into combat.
  await page.evaluate(() => {
    window.__rift.game.offerUpgrade(0);
    window.quest.controllers.left.updateButtonValue('trigger', 0);
    window.quest.controllers.right.updateButtonValue('squeeze', 0);
  });
  await page.waitForFunction(() => {
    const { game } = window.__rift;
    return game.state === 'upgrade' && !game.heldHand && game.menu.visible;
  });
  await page.evaluate(() => {
    const p = window.__rift.game.menu.itemWorldPos(0);
    window.quest.controllers.left.position.set(p.x, p.y, p.z + 0.55);
    window.quest.controllers.left.updateButtonValue('trigger', 1);
  });
  await page.waitForFunction(() => window.__rift.game.state === 'paused');
  assert.deepEqual(await page.evaluate(() => window.__rift.game.mods), ['lance']);
  await page.evaluate(() => window.__rift.renderer.xr.getSession().end());
}

async function drill(page, url) {
  await page.goto(url + '?mute');
  await page.click('#practice-open');
  await page.check('#bomb-assist');
  await page.selectOption('#practice-stage', '1');
  await page.click('#deflect-drill');
  await grab(page);
  // Dispatch Shift at the three actual HUD cues, even on a slow renderer.
  const lives = await page.evaluate(() => {
    const { game, options } = window.__rift;
    const show = game.hud.showHint.bind(game.hud);
    game.hud.showHint = (text, ...args) => {
      show(text, ...args);
      if (text === 'TAP SHIFT NOW') {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ShiftLeft' }));
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ShiftLeft' }));
      }
    };
    options.substeps = 36;
    return game.ship.lives;
  });
  await page.waitForFunction(() => window.__rift.game.restReady && window.__rift.game.menu.visible);
  assert.deepEqual(await page.evaluate(() => {
    const { game, options } = window.__rift;
    options.substeps = 0;
    return [game.hud.panelData.rows[1][1], game.score, game.ship.lives, game.log.flights,
      options.practice, options.drill, options.bombAssist, game.bullets.count];
  }), ['9 / 9', 9000, lives, 0, true, true, false, 0]);
  await choose(page, 'START CAMPAIGN');
  await page.waitForFunction(() => window.__rift.game.state === 'playing');
  assert.deepEqual(await page.evaluate(() => {
    const { game, options } = window.__rift;
    return [game.waveIndex, game.stageIndex, game.score, game.log.flights, options.drill, options.practice, options.bombAssist];
  }), [0, 0, 0, 0, false, false, false]);
}

const cases = { desktop, drill, flight, touch, quest };
const selected = process.argv[3] ? [process.argv[3]] : Object.keys(cases);
const server = await preview({
  configFile: false, build: { outDir: resolve(process.argv[2] || 'dist') },
  preview: { port: 5197, host: '127.0.0.1', strictPort: false },
});
const browser = await launch();
try {
  for (const name of selected) {
    const hasTouch = name === 'touch';
    const viewport = hasTouch ? { width: 390, height: 844 } : { width: 640, height: 400 };
    const page = await browser.newPage({ viewport, hasTouch });
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    try {
      await cases[name](page, server.resolvedUrls.local[0]);
      assert.deepEqual(errors, []);
      console.log('Campaign OK', name);
    } catch (error) {
      console.error(errors, await page.evaluate(() => {
        const g = window.__rift?.game;
        return g && { state: g.state, wave: g.waveLabel, phase: g.boss?.phase, mods: g.mods, t: g.time };
      }));
      throw error;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
