// Render a deterministic effects layer in isolation. Counting instances alone
// misses inverted winding, where a live projectile has a hitbox but no pixels.
import assert from 'node:assert/strict';
import { launch, openGame, serve } from './harness.mjs';

const server = await serve(4795);
let browser;
try {
  browser = await launch();
  const { page, errors } = await openGame(browser, server.url, 'mute&capture', { width: 512, height: 512 });
  const result = await page.evaluate(() => {
    const { renderer, game, THREE } = window.__rift;
    renderer.setAnimationLoop(null);
    const { bullets, shots, lasers } = game;
    const gl = renderer.getContext();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0);
    const camera = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
    scene.add(bullets.sprites.mesh, shots.sprites.mesh, lasers.mesh);
    bullets.clear();
    shots.clear();
    lasers.clear();
    const z = -0.36;
    const ship = { x: 0, y: -0.5, z: 0, active: false };
    for (const vx of [-0.32, 0, 0.32]) {
      bullets.spawn(vx / 3, 0.08, z, vx, 0.12, 0.4, 'rice', { force: true });
      shots.spawn({ x: vx / 3, y: -0.08, z, vx, vy: 0, vz: -2 });
      const beam = lasers.add(l => {
        l.origin.set(vx / 3, -0.04, z);
        l.dir.set(0, 1, 0);
      }, { length: 0.08, width: 0.014 });
      beam.t = 0.2;
      beam.state = 'fire';
    }
    shots.update(0.02, game.fx);
    const draw = () => {
      shots.render();
      bullets.render(ship);
      lasers.render();
      renderer.render(scene, camera);
    };
    draw(); // Allocate buffers. Measure only incremental uploads on subsequent frames.
    let bytes = 0;
    const upload = gl.bufferSubData;
    gl.bufferSubData = function (target, offset, data, start, length) {
      bytes += length === undefined ? data.byteLength : length * data.BYTES_PER_ELEMENT;
      return upload.apply(this, arguments);
    };
    draw();
    const activeBytes = bytes;
    const sample = (x, y, z) => {
      const p = new THREE.Vector3(x, y, z).project(camera);
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor((1 + p.x) * gl.drawingBufferWidth / 2),
        Math.floor((1 + p.y) * gl.drawingBufferHeight / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return Math.max(pixel[0], pixel[1], pixel[2]);
    };
    const brightness = [
      ...bullets.live.map(b => sample(b.x, b.y, b.z)),
      ...shots.live.map(s => sample(s.x, s.y, s.z)),
      ...lasers.items.map(l => sample(l.origin.x, 0, z)),
    ];
    const { calls, triangles } = renderer.info.render;
    const background = sample(0, 0.15, z);
    bullets.clear();
    shots.clear();
    lasers.clear();
    bytes = 0;
    draw();
    gl.bufferSubData = upload;
    return { calls, triangles, brightness, background, activeBytes, idleBytes: bytes,
      idle: renderer.info.render.calls, glError: gl.getError() };
  });
  assert.deepEqual(errors, []);
  assert.equal(result.glError, 0);
  assert.equal(result.background, 0);
  assert.equal(result.brightness.length, 9);
  assert.ok(result.brightness.every(value => value > 120), JSON.stringify(result));
  assert.ok(result.calls <= 3, 'at most one draw per effects layer');
  assert.ok(result.triangles <= 18, 'one quad per item');
  assert.ok(result.activeBytes > 0 && result.activeBytes <= 9 * 16 * 4, 'upload at most 16 floats per live item');
  assert.equal(result.idleBytes, 0);
  assert.equal(result.idle, 0);
  console.log('EFFECTS OK', result);
} finally {
  await browser?.close();
  server.close();
}
