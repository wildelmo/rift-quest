// Run complete flights repeatedly in one renderer and AudioContext. Build first.
// Add SOAK_CAMPAIGN=1 to fly both stages with alternating upgrades.
// SOAK_MINUTES=240 CHROMIUM_PATH=/usr/bin/chromium node tests/e2e/soak.mjs
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { preview } from 'vite';
import { launch, openGame } from './harness.mjs';

const minutes = Number(process.env.SOAK_MINUTES ?? 0);
const rounds = Number(process.env.SOAK_ROUNDS ?? 3);
const steps = Number(process.env.SOAK_STEPS ?? 24);
const campaign = process.env.SOAK_CAMPAIGN === '1';
const practice = process.env.SOAK_PRACTICE === '1';
assert.ok(Number.isFinite(minutes) && minutes >= 0);
assert.ok(Number.isInteger(rounds) && rounds > 0);
assert.ok(Number.isInteger(steps) && steps >= 1 && steps <= 120);
const server = await preview({
  configFile: false, build: { outDir: resolve(process.argv[2] || 'dist') },
  preview: { port: campaign ? 4783 : practice ? 4788 : 4787, host: '127.0.0.1', strictPort: true },
});
const browser = await launch();
try {
  const { page, errors } = await openGame(browser, server.resolvedUrls.local[0],
    'bot&seed=682&substeps=' + steps + (practice ? '' : '&god'), { width: 480, height: 300 });
  const cdp = await page.context().newCDPSession(page);
  const t0 = Date.now();
  let run = 0;
  const samples = [];
  // Observe transitions at the fixed simulation rate. Sampling only once
  // per second can miss a short boss phase on a fast machine.
  await page.evaluate(({ practice, campaign }) => {
    const { game } = window.__rift;
    game.options.practice = practice;
    game.options.bombAssist = practice;
    if (campaign) game.options.autoUpgrade = false;
    const update = game.update;
    window.encounters = new Set();
    game.update = function (dt, input) {
      update.call(this, dt, input);
      if (campaign && this.state === 'upgrade' && this.menu.visible) {
        this._menuSpec()[1][(window.round + this.mods.length) % 2].action('right');
      }
      if (campaign && this.state === 'playing' && this.deflector.ready && this.bullets.count > 8) {
        const p = this.ship.pos;
        if (this.bullets.live.some(b => (p.x-b.x)**2 + (p.y-b.y)**2 + (p.z-b.z)**2 < 0.013)) {
          if (this.deflector.activate()) window.pulses++;
        }
      }
      window.encounters.add(this.waveLabel);
      window.encounters.add(this.boss?.phase);
    };
  }, { practice, campaign });
  while (run < rounds || Date.now() - t0 < minutes * 60000) {
    const started = Date.now();
    await page.evaluate(async run => {
      const { game, startDesktop } = window.__rift;
      window.round = run;
      window.pulses = 0;
      window.encounters.clear();
      await startDesktop();
      if (game.state !== 'playing' || game.waveLabel !== 'WAVE 1') throw Error('Restart failed');
    }, run);
    let maxVoices = 0;
    let continues = 0, bombs = 0, deaths = 0;
    let last = -1;
    let frozen = 0;
    for (;;) {
      await page.waitForTimeout(1000);
      const state = await page.evaluate(() => {
        const { game, renderer } = window.__rift;
        return {
          stage: game.stageIndex, state: game.state, wave: game.waveLabel, phase: game.boss?.phase, ready: game.restReady,
          lost: renderer.getContext().isContextLost(), time: game.time, attemptTime: game.time - game.stats.started,
          pos: game.ship.pos.toArray(), voices: game.sfx.voices,
          deaths: game.stats.deaths, bombs: game.stats.bombsUsed,
        };
      });
      assert.deepEqual(errors, []);
      assert.ok(!state.lost && state.pos.every(Number.isFinite) && state.voices <= 40, JSON.stringify(state));
      frozen = last === state.time ? frozen + 1 : 0;
      // Wall time varies with renderer load. Distinguish a frozen clock from a
      // live simulation in which the pilot has stopped making progress.
      assert.ok(frozen < 15, 'Clock stopped ' + JSON.stringify(state));
      assert.ok(state.attemptTime < 900, 'Encounter did not finish ' + JSON.stringify(state));
      assert.ok(continues < 50, 'Too many retries ' + JSON.stringify(state));
      last = state.time;
      maxVoices = Math.max(maxVoices, state.voices);
      if (!state.ready) continue;
      deaths += state.deaths;
      bombs += state.bombs;
      if (state.state === 'victory') {
        if (!campaign || state.stage === 1) break;
        await page.evaluate(() => {
          const { game } = window.__rift;
          const score = game.score;
          game._menuSpec()[1].find(it => it.label.startsWith('NEXT STAGE')).action('right');
          if (game.stageIndex !== 1 || game.score !== score || game.mods.length !== 3) {
            throw Error('Stage transition lost score or upgrades');
          }
        });
        continue;
      }
      assert.ok(practice && state.state === 'gameover', 'Unexpected end state');
      await page.evaluate(() => {
        const { game } = window.__rift;
        const wave = game.continueFrom, phase = game.bossStartPhase;
        const item = game._menuSpec()[1].find(it => it.label.startsWith('CONTINUE'));
        item.action('right');
        if (game.state !== 'playing' || game.score || game.waveIndex !== wave || game.bossStartPhase !== phase) {
          throw Error('Continue changed the checkpoint or retained the score');
        }
      });
      continues++;
    }
    const seen = await page.evaluate(() => [...window.encounters]);
    for (const label of ['WAVE 1', 'WAVE 2', 'WAVE 3', 'WAVE 4', 'THE GYRE', 'crown', 'lattice', 'heart', 'CLEAR']) {
      assert.ok(seen.includes(label), 'Missing ' + label);
    }
    if (campaign) {
      for (const label of ['THE HELIX', 'orbit', 'nova']) assert.ok(seen.includes(label), 'Missing ' + label);
      assert.equal(await page.evaluate(() => new Set(window.__rift.game.mods).size), 5);
    }
    // Cycle difficulty via the actual results menu action and sample the
    // same point after each teardown, excluding collectible garbage.
    const difficulty = await page.evaluate(() => {
      const { game } = window.__rift;
      const cycle = game._menuSpec()[1].find(item => item.label.startsWith('DIFFICULTY'));
      cycle.action();
      game.toTitle();
      return cycle.label.split(': ')[1];
    });
    assert.equal(difficulty, ['NORMAL', 'HARD', 'EASY'][run % 3]);
    await page.waitForTimeout(600);
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const metrics = await page.evaluate(() => {
      const { game, renderer } = window.__rift;
      return {
        ...renderer.info.memory, programs: renderer.info.programs.length,
        tasks: game.scheduler.tasks.length, loops: game.sfx.loops.size,
        contextState: game.audio.ctx.state, music: game.music.playing && !!game.music.stems[game.music.song],
        pulses: window.pulses,
        records: game.log.flights, children: game.arena.children.length,
      };
    });
    const sample = {
      run: ++run, difficulty, practice, campaign, continues, bombs, deaths, elapsed: Math.round((Date.now() - t0) / 1000),
      seconds: Math.round((Date.now() - started) / 1000), heapBytes: heap.usedSize, maxVoices, ...metrics,
    };
    console.log(JSON.stringify(sample));
    assert.equal(sample.tasks, 0);
    assert.equal(sample.loops, 0);
    assert.equal(sample.records, 0);
    assert.equal(sample.contextState, 'running');
    assert.ok(sample.music);
    samples.push(sample);
    if (run % 3 === 0) await page.evaluate(() => window.__rift.game.onExit());
  }
  assert.deepEqual(errors, []);
  // The first few rounds populate caches for different enemies and rewards.
  const base = samples.find(sample => sample.elapsed >= 900) ?? samples[Math.min(2, samples.length - 1)];
  for (const key of ['textures', 'geometries', 'programs', 'children', 'heapBytes']) {
    assert.ok(samples.at(-1)[key] <= base[key] * 1.2, key + ' grew by more than 20% after warm-up');
  }
  console.log('SOAK OK', run, 'flights');
} finally {
  await browser.close();
  await server.close();
}
