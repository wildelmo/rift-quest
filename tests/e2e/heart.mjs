// Follow the moving aperture with a single pointer. Unlike a controller, a
// mouse cannot rotate the craft independently of its position on the screen.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { launch } from './harness.mjs';

const server = await preview({
  configFile: false, build: { outDir: resolve(process.argv[2] || 'dist') },
  preview: { port: 4784, host: '127.0.0.1', strictPort: true },
});
const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(() => {
    let queue = [];
    window.requestAnimationFrame = cb => queue.push(cb);
    window.advance = steps => {
      window.__rift.options.substeps = steps;
      const callbacks = queue;
      queue = [];
      for (const cb of callbacks) cb(performance.now());
    };
  });
  await page.goto(server.resolvedUrls.local[0] + '?mute&god&autostart&boss&seed=503&substeps=1');
  await page.waitForFunction(() => !!window.__rift, null, { polling: 50 });
  await page.evaluate(async () => {
    const { options, startDesktop } = window.__rift;
    options.phase = 2;
    await startDesktop();
    window.advance(840);
  });
  await page.mouse.move(480, 265);
  await page.mouse.down();
  const result = await page.evaluate(() => {
    const { game, renderer, room, camera } = window.__rift;
    const boss = game.boss;
    if (boss.phase !== 'heart' || !boss.corePart.vulnerable) throw Error('Expected the open Heart');
    const p = boss.root.position.clone();
    let inside = 0;
    for (let i = 0; i < 60; i++) {
      // The intersection of the eye axis and the default flight plane.
      p.copy(boss.root.position).addScaledVector(boss.eyeDir, -boss.root.position.z / boss.eyeDir.z);
      room.arena.localToWorld(p).project(camera);
      renderer.domElement.dispatchEvent(new PointerEvent('pointermove', {
        isPrimary: true, pointerId: 1, pointerType: 'mouse', button: -1, buttons: 1,
        clientX: (1 + p.x) * innerWidth / 2, clientY: (1 - p.y) * innerHeight / 2,
      }));
      window.advance(8);
      if (boss.inEye(game.ship.pos)) inside++;
    }
    return { inside, damage: boss.corePart.maxHp - boss.corePart.hp };
  });
  await page.mouse.up();
  console.log('Heart pointer tracking', result);
  assert.deepEqual(errors, []);
  assert.ok(result.inside >= 56, 'Pointer can reach the moving opening');
  assert.ok(result.damage > 140, 'Eight seconds on target should land at least most of the twin shots');
  const finale = await page.evaluate(() => {
    const { game, options } = window.__rift;
    options.god = false;
    const lives = game.ship.lives;
    game.boss.corePart.kill();
    game.ship.invuln = 0;
    game.shipHit();
    window.advance(400);
    return {
      lost: lives - game.ship.lives, enemies: game.enemies.filter(e => e.alive).length,
      lasers: game.lasers.items.length, bullets: game.bullets.count,
    };
  });
  assert.deepEqual(finale, { lost: 0, enemies: 0, lasers: 0, bullets: 0 });
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
