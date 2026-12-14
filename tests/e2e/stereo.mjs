// Count all Three.js draws for both eyes, including the virtual arena.
// IWER emulates the XR API, not the headset GPU. Do not report device FPS here.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { installQuest, launch } from './harness.mjs';

const stage = Number(process.env.RIFT_STAGE || (process.env.RIFT_SOLAR === '1' ? 2 : 1));
const scenes = {
  1: [
    { name: 'Spiral Garden', wave: 1, steps: 480, phase: 'dormant' },
    { name: 'The Gyre', wave: 4, steps: 960, phase: 'crown' },
  ],
  2: [
    { name: 'Eclipse Tide', wave: 1, steps: 960, phase: 'dormant' },
    { name: 'The Helix', wave: 3, steps: 900, phase: 'orbit' },
  ],
  3: [
    { name: 'Weavers', wave: 0, steps: 318, phase: 'dormant' },
    { name: 'Prism', wave: 3, steps: 715, phase: 'spines' },
  ],
  4: [
    { name: 'Hot Pursuit', wave: 0, steps: 316, phase: 'dormant' },
    { name: 'Wingman', wave: 0, steps: 397, phase: 'dormant', hijack: true },
    { name: 'Flashpoint', wave: 1, steps: 325, phase: 'dormant' },
    { name: 'Breach', wave: 2, steps: 325, phase: 'dormant' },
    { name: 'Anvil', wave: 3, steps: 735, phase: 'press' },
    { name: 'Meltdown', wave: 3, phaseIndex: 1, steps: 664, phase: 'meltdown' },
  ],
  5: [
    { name: 'Life Signals', wave: 0, steps: 448, phase: 'transit' },
    { name: 'Escape Vector', wave: 2, steps: 456, phase: 'transit' },
  ],
  12: [
    { name: 'Signal Return', wave: 0, steps: 480, phase: 'dormant' },
    { name: 'Zenith', wave: 3, steps: 900, phase: 'spires' },
  ],
}[stage];
assert.ok(scenes, 'No stereo test scenes for stage ' + stage);

// Don't let an arbitrary number of browser callbacks on the title screen
// advance the seeded simulation before a session is ready.
function init() {
  let seed = 412;
  Math.random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  Object.defineProperty(window, '__rift', {
    configurable: true,
    set(value) {
      Object.defineProperty(window, '__rift', { value });
      const { game } = value;
      window.tick = game.update.bind(game);
      // The session can expose controllers before the first tracked room
      // placement. Wait for that placement before computing the grip pose.
      game.update = () => { window.roomReady = true; };
    },
  });
}

async function sample({ wave, steps, phaseIndex = 0, hijack = false }) {
  const { game, room, renderer } = window.__rift;
  const right = window.quest.controllers.right;
  const grip = room.arena.localToWorld(game.ship.pos.clone());
  right.position.set(grip.x, grip.y, grip.z);
  right.updateButtonValue('squeeze', 1);
  right.updateButtonValue('trigger', 1);
  const rows = [];
  const info = renderer.info;
  info.autoReset = false;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('No stereo frame')), 120000);
    let started = false;
    game.update = (_, input) => {
      if (!input.hands.right?.grip || input.hands.right.trigger < 0.6) return;
      if (started) {
        // The previous frame has finished all render passes.
        rows.push({
          calls: info.render.calls, triangles: info.render.triangles,
          eyes: renderer.xr.getCamera().cameras.filter(c => c.viewport.z > 0 && c.viewport.w > 0).length,
          phase: game.boss?.phase ?? 'transit',
          enemies: game.enemies.length, bullets: game.bullets.count, shots: game.shots.live.length,
          ship: game.ship.pos.toArray().map(v => Math.round(v * 1000)),
        });
        if (rows.length === 48) {
          clearTimeout(timeout);
          game.update = () => {};
          resolve(rows);
          return;
        }
      } else {
        game.heldHand = 'right';
        game.options.phase = phaseIndex;
        game.startGame(wave);
        game.ship.invuln = 0;
        for (let i = 0; i < steps - 1; i++) {
          if (hijack && !game.boss.wing && game.enemies.some(e => e.canHijack)) game.deflector.activate();
          window.tick(1 / 60, input);
        }
        if (hijack && game.boss.wing?.mode !== 'escort') {
          clearTimeout(timeout);
          game.update = () => {};
          reject(Error('Wingman missed the capture'));
          return;
        }
        started = true;
      }
      info.reset();
      window.tick(1 / 60, input);
    };
  });
}

const browser = await launch();
const baseline = new Map();
try {
  for (const dir of process.argv.length > 2 ? process.argv.slice(2) : ['dist']) {
    const server = await preview({
      configFile: false, build: { outDir: resolve(dir) },
      preview: { host: '127.0.0.1', port: 4786, strictPort: true },
    });
    try {
      for (const mode of ['ar', 'vr']) for (const scene of scenes) {
        const errors = [];
        const page = await browser.newPage({ viewport: { width: 660, height: 400 } });
        page.setDefaultTimeout(60000);
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        await installQuest(page, init);
        await page.goto(server.resolvedUrls.local[0] + '?god&mute&seed=412' + (stage === 1 ? '' : '&stage=' + stage));
        await page.click('#btn-' + mode);
        await page.waitForFunction(() => window.roomReady && window.__rift.renderer.xr.isPresenting &&
          window.__rift.renderer.xr.getSession()?.inputSources.length === 2);
        const rows = await page.evaluate(sample, scene);
        await page.close();
        assert.deepEqual(errors, []);
        const state = rows.map(({ calls, triangles, eyes, ...rest }) => {
          assert.equal(eyes, 2);
          assert.ok(calls > 0 && triangles > 0 && rest.bullets > 0 && rest.shots > 0);
          assert.equal(rest.phase, scene.phase);
          return rest;
        });
        const key = mode + ' / ' + scene.name;
        if (baseline.has(key)) assert.deepEqual(state, baseline.get(key), 'Unmatched scene ' + key);
        else baseline.set(key, state);
        const mean = key => +(rows.reduce((sum, r) => sum + r[key], 0) / rows.length).toFixed(2);
        console.log(JSON.stringify({ dir, mode, scene: scene.name, frames: rows.length, calls: mean('calls'), triangles: mean('triangles') }));
      }
    } finally {
      await server.close();
    }
  }
} finally {
  await browser.close();
}
