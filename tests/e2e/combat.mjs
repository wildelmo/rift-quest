// node tests/e2e/combat.mjs [baselineDir] [distDir]
// Desktop WebGL resource counts for the opening squadron, not a headset FPS test.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { launch } from './harness.mjs';

// Step the production animation callback ourselves. This keeps startup latency
// and Playwright mouse delivery from advancing the wave or consuming randomness.
function clock() {
  let seed = 412;
  Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const callbacks = [];
  window.requestAnimationFrame = fn => callbacks.push(fn);
  window.step = () => callbacks.splice(0).forEach(fn => fn(performance.now()));
}

function record() {
  const { game: g, options, renderer } = window.__rift;
  const { info } = renderer;
  const gl = renderer.getContext();
  const rows = [], errors = [], resets = [];
  let hits = 0;
  const damage = g.onEnemyDamaged.bind(g);
  g.onEnemyDamaged = (enemy, dmg, point) => {
    if (enemy.kind === 'dart') {
      hits++;
      // Absolute distance from the reported impact to the collider surface.
      errors.push(1000 * Math.abs(point.distanceTo(enemy.pos) - enemy.radius));
    }
    damage(enemy, dmg, point);
  };

  // Advance through the entrance, then render every 60 Hz simulation tick
  // from 337 to 444 inclusive. Count both the room and the gameplay pass.
  window.step();
  options.substeps = 1;
  info.autoReset = false;
  for (let tick = 337; tick <= 444; tick++) {
    info.reset();
    window.step();
    if (Math.abs((g.time - g.stats.started) * 60 - tick) > 0.001) throw Error('Lost tick ' + tick);
    if (g.state !== 'playing' || g.waveLabel !== 'WAVE 1' || !g.shots.live.length) throw Error('Inactive flight');
    if (!info.render.calls || !info.render.triangles) throw Error('Missing WebGL frame');
    rows.push({
      calls: info.render.calls, triangles: info.render.triangles,
      particles: g.fx.live.length, debris: g.fx.debris.length,
      state: [hits, g.stats.kills, g.ship.volleys, g.score, g.shots.live.length, g.bullets.count,
        g.enemies.filter(e => e.alive).length, ...g.ship.pos.toArray().map(x => Math.round(x * 1000))],
    });
  }
  g.onEnemyDamaged = damage;

  // Repeat the same encounter in one context, drawing only a few frames on
  // retries. This checks resource retention after teardown, not JS heap size.
  for (let run = 0; run < 3; run++) {
    if (run) {
      g.restart('right');
      for (const steps of [360, 40, 44]) {
        options.substeps = steps;
        window.step();
      }
      if (!g.stats.kills) throw Error('No kills on restart');
    }
    g.toTitle();
    const wreckage = g.fx.panels && [...g.fx.panels.values()].some(b => b.pieces.length || b.mesh.count || b.mesh.visible);
    if (wreckage || g.enemies.length || g.fx.live.length || g.fx.debris.length || g.shots.live.length ||
        g.bullets.count || g.scheduler.tasks.length || g.fx.free.length !== g.fx.pool.length) {
      throw Error('Live objects after teardown');
    }
    resets.push({ ...info.memory, programs: info.programs.length, children: g.arena.children.length });
  }
  if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('WebGL error');
  return { rows, errors, resets };
}

function stats(values) {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { mean: +mean.toFixed(3), peak: +Math.max(...values).toFixed(3) };
}

async function measure(browser, dir, baseline = false) {
  const server = await preview({
    configFile: false, build: { outDir: resolve(dir) }, logLevel: 'error',
    preview: { host: '127.0.0.1', port: 5198 },
  });
  const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
  const failures = [];
  page.on('pageerror', e => failures.push(e.message));
  page.on('console', m => { if (m.type() === 'error') failures.push(m.text()); });
  try {
    await page.addInitScript(clock);
    await page.goto(server.resolvedUrls.local[0] + '?mute&god&autostart&seed=412&substeps=336');
    await page.evaluate(() => window.__rift.startDesktop());
    await page.mouse.move(240, 110);
    await page.mouse.down();
    const { rows, errors, resets } = await page.evaluate(record);
    assert.deepEqual(failures, []);
    const states = rows.map(row => row.state);
    const [hits, kills, volleys, score] = states.at(-1);
    const metrics = {};
    for (const key of ['calls', 'triangles', 'particles', 'debris']) {
      metrics[key] = stats(rows.map(r => r[key]));
    }
    const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex').slice(0, 16);
    console.log(JSON.stringify({ dir, frames: rows.length, hits, kills, volleys, score, ...metrics,
      surfaceErrorMm: stats(errors), resets, gameplayHash: hash(states), renderCountsHash: hash(rows) }));
    assert.ok(hits >= 12 && kills >= 4 && volleys > states[0][2], 'Insufficient combat');
    assert.ok(errors.every(Number.isFinite), 'Invalid impact position');
    if (!baseline) assert.ok(errors.every(error => error < 0.001), 'Impact missed the collider surface');
    assert.deepEqual(resets[2], resets[1], 'Renderer or scene growth after warmup');
    return states;
  } finally {
    await page.close();
    await server.close();
  }
}

const dirs = process.argv.slice(2);
assert.ok(dirs.length <= 2, 'Usage: node tests/e2e/combat.mjs [baselineDir] [distDir]');
const browser = await launch();
try {
  const baseline = await measure(browser, dirs[0] || 'dist', !!dirs[1]);
  if (dirs[1]) {
    const next = await measure(browser, dirs[1]);
    next.forEach((state, i) => assert.deepEqual(state, baseline[i], 'Different combat at tick ' + (337 + i)));
  }
} finally {
  await browser.close();
}
