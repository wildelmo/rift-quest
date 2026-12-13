import assert from 'node:assert/strict';
import { launch, serve } from './harness.mjs';

const server = await serve(4796);
const browser = await launch();
try {
  for (const touch of [false, true]) {
    const viewport = touch ? { width: 390, height: 844 } : { width: 960, height: 540 };
    const page = await browser.newPage({ viewport, hasTouch: touch });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    await page.goto(server.url);
    await page.waitForFunction(() => !!window.__rift);
    const press = selector => touch ? page.tap(selector) : page.click(selector);
    const state = value => page.waitForFunction(v => window.__rift.game.state === v, value);
    const exit = async () => {
      const { x, y } = await page.evaluate(() => {
        const r = window.__rift;
        return r.menuItemScreen(r.game.menu.items.findIndex(it => it.label.startsWith('EXIT')));
      });
      if (touch) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
      await page.waitForFunction(() => window.__rift.overlayVisible);
      assert.equal(await page.evaluate(() => window.__rift.game.music.playing), false);
    };
    assert.equal(await page.evaluate(() => {
      const menu = document.getElementById('overlay');
      return menu.scrollHeight <= menu.clientHeight + 1 && menu.scrollWidth <= menu.clientWidth + 1;
    }), true, 'launcher fits viewport');
    // The hangar borrows the game canvas. Check the actual CSS size too,
    // since stale fullscreen dimensions can put the preview outside the modal.
    const craft = () => page.evaluate(() => window.__rift.game.ship.craft);
    assert.equal(await craft(), 'kestrel');
    await press('#hangar-open');
    await page.waitForFunction(() => {
      const target = document.getElementById('turntable');
      const canvas = target.querySelector('canvas');
      return canvas && canvas.clientWidth === target.clientWidth && canvas.clientHeight === target.clientHeight;
    });
    const canvas = page.locator('#turntable canvas');
    const firstAngle = await canvas.screenshot();
    await page.focus('#turntable');
    await page.keyboard.press('ArrowLeft');
    assert.notDeepEqual(await canvas.screenshot(), firstAngle, 'rotation changes the preview');
    await press('#hangar [data-craft=lancet]');
    assert.equal(await craft(), 'kestrel', 'preview leaves the active ship alone');
    await press('#equip');
    await page.waitForSelector('#app canvas');
    assert.equal(await craft(), 'lancet');
    await press('#guide-open');
    await press('#guide-xr');
    assert.ok(await page.isVisible('#keys-xr'));
    await page.keyboard.press('Escape');
    await press('#config-open');
    await press('#reduce');
    await page.selectOption('#quality', 'fast');
    await press('#silence');
    await press('#config .icon');
    await page.reload();
    await page.waitForFunction(() => !!window.__rift);
    assert.equal(await craft(), 'lancet');
    await press('#hangar-open');
    await press('#hangar [data-craft=kestrel]');
    await press('#equip');
    await page.waitForSelector('#app canvas');
    assert.equal(await craft(), 'kestrel');
    await press('#config-open');
    assert.equal(await page.inputValue('#quality'), 'fast');
    assert.ok(await page.isChecked('#silence'));
    assert.ok(await page.isChecked('#reduce'));
    await press('#config .icon');
    await press('#practice-open');
    await press('#bomb-assist');
    await page.selectOption('#phase', '2');
    await press('#drills button:last-child');
    await page.waitForFunction(() => window.__rift.game.diffBar.visible);
    const ship = await page.evaluate(() => window.__rift.shipScreen());
    if (touch) await page.touchscreen.tap(ship.x, ship.y);
    else await page.mouse.click(ship.x, ship.y);
    await state('playing');
    assert.deepEqual(await page.evaluate(() => {
      const { game, renderer } = window.__rift;
      return [game.options.practice, game.waveIndex, game.bossStartPhase, renderer.getPixelRatio()];
    }), [true, 4, 2, 0.85]);
    if (touch) {
      await page.waitForFunction(y => window.__rift.shipScreen().y < y - 40, ship.y);
      await press('#touch-bomb');
      await page.waitForFunction(() => window.__rift.game.stats.bombsUsed === 1);
      await press('#touch-pause');
    } else {
      assert.deepEqual(await page.evaluate(() => {
        const g = window.__rift.game;
        const ship = g.ship;
        ship.invuln = 0;
        ship.shield = true;
        g.shipHit();
        const shieldFirst = !ship.shield && g.stats.bombsUsed === 0;
        ship.invuln = 0;
        g.shipHit();
        g.shipHit();
        return [shieldFirst, g.stats.bombsUsed, ship.bombs, g.stats.deaths];
      }), [true, 1, 0, 0]);
      await page.keyboard.press('Escape');
    }
    await state('paused');
    await page.waitForFunction(() => window.__rift.game.menu.visible);
    const time = await page.evaluate(() => window.__rift.game.time);
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => window.__rift.game.time), time, 'pause freezes time');
    await exit();
    await press('#log-open');
    assert.equal(await page.locator('#medals .earned').count(), 0);
    await press('#log .icon');
    await press('#btn-desktop');
    await page.waitForFunction(() => window.__rift.game.diffBar.visible && !window.__rift.overlayVisible);
    assert.deepEqual(await page.evaluate(() => {
      const { practice, wave, phase, bombAssist } = window.__rift.options;
      return [practice, wave, phase, bombAssist];
    }), [false, 0, 0, false]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('Launcher OK', touch ? 'touch' : 'mouse');
  }
} finally {
  await browser.close();
  server.close();
}
