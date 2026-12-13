// Build first. Compare two builds or profile one, e.g.
// CHROMIUM_PATH=/usr/bin/chromium node tests/e2e/profile.mjs /tmp/rift-base/dist dist
// Run on an idle machine. This measures desktop SwiftShader with sound muted.
// No headset frame rate or GPU time can be inferred from the browser timings.
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { launch } from './harness.mjs';

// Use RIFT_SOLAR=1 for standalone measurements of the second stage.
const scenes = process.env.RIFT_SOLAR === '1' ? [
  { name: 'Eclipse Tide', query: 'stage=2&wave=2', seek: 960, aim: [320, 175], phase: 'dormant', label: 'WAVE 2' },
  { name: 'The Helix', query: 'stage=2&boss', seek: 900, aim: [320, 172], phase: 'orbit', label: 'THE HELIX' },
] : [
  { name: 'Spiral Garden', query: 'wave=2', seek: 480, aim: [380, 180], phase: 'dormant', label: 'WAVE 2' },
  { name: 'The Gyre', query: 'boss', seek: 960, aim: [320, 172], phase: 'crown', label: 'THE GYRE' },
];
const viewport = { width: 640, height: 400 };
const frames = 48;

// Keep the title loop from consuming a variable number of seeded effects before
// play. Resume native RAF before the first simulation/render callback runs.
function pauseAtBoot() {
  const nativeRAF = window.requestAnimationFrame;
  const pending = [];
  window.requestAnimationFrame = fn => pending.push(fn);
  window.resumeFrames = () => {
    window.requestAnimationFrame = nativeRAF;
    pending.forEach(fn => requestAnimationFrame(fn));
  };
  let seed = 412;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

// Executed entirely inside the page to keep automation latency off the hot path.
async function record({ seek, frames }) {
  const { game, options, renderer } = window.__rift;
  const gl = renderer.getContext();
  const info = renderer.info;
  // A broken scene must time out even if the renderer stops scheduling callbacks.
  const timeout = new Promise((_, reject) => setTimeout(() => reject(Error('Profile timed out')), 90000));
  const nextFrame = () => Promise.race([new Promise(requestAnimationFrame), timeout]);
  window.resumeFrames();
  const start = game.time;
  await nextFrame(); // seek using the game's fixed-step playback
  if (Math.abs((game.time - start) * 60 - seek) > 0.001) throw Error('Fixed-step seek failed');
  options.substeps = 1;

  // Include every renderer pass, even the room rendered before clearDepth().
  info.autoReset = false;
  let updateMs = 0, submitMs = 0;
  const update = game.update.bind(game);
  const render = renderer.render.bind(renderer);
  game.update = (dt, input) => {
    const t = performance.now();
    update(dt, input);
    updateMs += performance.now() - t;
  };
  renderer.render = (scene, camera) => {
    const t = performance.now();
    render(scene, camera);
    submitMs += performance.now() - t;
  };
  for (let i = 0; i < 12; i++) await nextFrame(); // warm shaders and drain the initial queue

  const rows = [];
  const t0 = game.time;
  let last = performance.now();
  for (let i = 0; i < frames; i++) {
    info.reset();
    updateMs = submitMs = 0;
    await nextFrame();
    const now = performance.now();
    const { calls, triangles } = info.render;
    rows.push({
      intervalMs: now - last, updateMs, submitMs, calls, triangles,
      shots: game.shots.live.length, bullets: game.bullets.count, enemies: game.enemies.filter(e => e.alive).length,
      phase: game.boss.phase, label: game.waveLabel, state: game.state,
      ship: game.ship.pos.toArray().map(n => Math.round(n * 1000)),
    });
    last = now;
  }
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('Invalid WebGL frame');
  if (Math.abs((game.time - t0) * 60 - frames) > 0.001) throw Error('Frame count mismatch');
  return { rows, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight };
}

function stats(rows, key) {
  const values = rows.map(r => r[key]).sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  const median = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
  return { mean: +mean.toFixed(3), median: +median.toFixed(3), p95: +p95.toFixed(3) };
}

async function profile(browser, dir) {
  const outDir = resolve(dir);
  await access(resolve(outDir, 'index.html'));
  const server = await preview({
    configFile: false, build: { outDir }, logLevel: 'error',
    preview: { host: '127.0.0.1', strictPort: true, port: 5196 },
  });
  const result = [];
  try {
    for (const scene of scenes) {
      const query = scene.query + '&seed=412&god&mute&autostart&substeps=' + scene.seek;
      const page = await browser.newPage({ viewport });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      await page.addInitScript(pauseAtBoot);
      await page.goto(server.resolvedUrls.local[0] + '?' + query);
      await page.waitForFunction(() => !!window.__rift?.game, null, { polling: 50 });
      await page.evaluate(async () => {
        const { game, camera, startDesktop } = window.__rift;
        await startDesktop();
        // God mode already protects the test pilot. Skip the temporary spawn effect
        // so its particles cannot advance the seeded wave RNG between revisions.
        game.ship.invuln = 0;
        camera.updateMatrixWorld();
      });
      await page.mouse.move(...scene.aim);
      await page.mouse.down();
      const { rows, width, height } = await page.evaluate(record, { seek: scene.seek, frames });
      await page.close();
      assert.deepEqual(errors, []);
      assert.deepEqual({ width, height }, viewport);
      assert.equal(rows.length, frames);
      for (const r of rows) {
        assert.equal(r.state, 'playing');
        assert.equal(r.phase, scene.phase);
        assert.equal(r.label, scene.label);
        assert.ok(r.calls > 0 && r.triangles > 0 && r.intervalMs > 0, 'Missing frame');
        assert.ok(r.bullets > 0 && r.shots > 0 && (r.phase === 'orbit' || r.enemies > 0), 'Missing combat activity');
      }
      const metrics = Object.fromEntries(['intervalMs', 'updateMs', 'submitMs', 'calls', 'triangles', 'shots', 'bullets', 'enemies']
        .map(key => [key, stats(rows, key)]));
      assert.ok(metrics.submitMs.mean > 0 && metrics.updateMs.mean > 0, 'No measured CPU activity');
      console.log(JSON.stringify({ dir, scene: scene.name, frames, metrics }));
      result.push({ metrics, rows });
    }
    return result;
  } finally {
    await server.close();
  }
}

const dirs = process.argv.slice(2);
if (!dirs.length) dirs.push('dist');
assert.ok(dirs.length <= 2, 'Usage: node tests/e2e/profile.mjs [baselineDir] [distDir]');
const browser = await launch();
try {
  console.log('Chromium ' + browser.version() + ' SwiftShader, 640×400. Intervals include browser scheduling. Update and render submission measure main-thread wall time, including possible stalls.');
  const base = await profile(browser, dirs[0]);
  if (dirs[1]) {
    const next = await profile(browser, dirs[1]);
    for (const [i, scene] of scenes.entries()) {
      const mismatches = next[i].rows.filter((row, j) => {
        const ref = base[i].rows[j];
        return row.shots !== ref.shots || row.bullets !== ref.bullets || row.enemies !== ref.enemies ||
          row.ship.some((v, k) => v !== ref.ship[k]);
      });
      if (mismatches.length) {
        console.error(scene.name + ': different projectile count, enemy count or ship position on ' + mismatches.length + ' frames. Skipping deltas.');
        process.exitCode = 1;
        continue;
      }
      const changes = {};
      for (const key of ['intervalMs', 'updateMs', 'submitMs', 'calls', 'triangles']) {
        changes[key] = +((next[i].metrics[key].mean / base[i].metrics[key].mean - 1) * 100).toFixed(1);
      }
      console.log(JSON.stringify({ scene: scene.name, meanChangePercent: changes }));
    }
  }
} finally {
  await browser.close();
}
