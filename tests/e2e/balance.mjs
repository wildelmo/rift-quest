// Deterministic pilot trials, with damage enabled and no continues.
// Use for comparison across builds. Human difficulty needs human playtests.
import assert from 'node:assert/strict';
import { launch, serve } from './harness.mjs';

const trials = Number(process.argv[2] ?? 3);
const guard = process.argv.includes('--guard') || process.argv.includes('--auto-bomb');
const solar = process.argv.includes('--solar');
const deflect = process.argv.includes('--deflect');
const bottom = process.argv.includes('--bottom');
assert.ok(Number.isSafeInteger(trials) && trials > 0);
const server = await serve(4785);
const browser = await launch();

async function trial(difficulty, seed) {
  const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
  page.setDefaultTimeout(90000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  try {
    await page.addInitScript(({ difficulty, seed }) => {
      localStorage.setItem('rift.difficulty', difficulty);
      // Reserve a fresh stream for procedural choices outside engine/math.
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
    }, { difficulty, seed });
    await page.goto(server.url + '?bot&mute&substeps=1200&seed=' + seed + (solar ? '&stage=2' : ''));
    await page.waitForFunction(() => !!window.__rift, null, { timeout: 60000 });
    await page.evaluate(async ({ guard, deflect, bottom }) => {
      const { game, startDesktop } = window.__rift;
      game.options.practice = guard;
      game.options.bombAssist = guard;
      window.losses = [];
      window.pulses = 0;
      window.returns = 0;
      if (bottom) {
        const offer = game.offerUpgrade;
        game.options.autoUpgrade = false;
        game.offerUpgrade = function (wave) {
          offer.call(this, wave);
          if (this.state === 'upgrade') this.chooseUpgrade(this.upgradeChoices[1], 'right');
        };
      }
      if (deflect) {
        const tick = game.update;
        game.update = function (...args) {
          const p = this.ship.pos;
          if (this.deflector.ready && this.bullets.live.some(b =>
            (p.x - b.x)**2 + (p.y - b.y)**2 + (p.z - b.z)**2 < 0.011)) {
            if (this.deflector.activate()) window.pulses++;
          }
          const initial = this.deflector.reflected;
          tick.apply(this, args);
          window.returns += Math.max(0, this.deflector.reflected - initial);
        };
      }
      let cause = 'contact';
      for (const [system, name] of [[game.bullets, 'shot'], [game.lasers, 'laser']]) {
        const update = system.update;
        system.update = function (...args) {
          cause = name;
          update.apply(this, args);
          cause = 'contact';
        };
      }
      const hit = game.shipHit;
      game.shipHit = function () {
        const before = this.ship.lives;
        hit.call(this);
        if (this.ship.lives < before) {
          const section = this.boss.phase === 'dormant' ? this.waveLabel : this.boss.phase;
          window.losses.push({ section, cause });
        }
      };
      await startDesktop();
    }, { guard, deflect, bottom });
    await page.waitForFunction(() => {
      const g = window.__rift.game;
      return g.state === 'gameover' || g.state === 'victory' || g.time > 600;
    }, null, { timeout: 240000 });
    const result = await page.evaluate(() => {
      const g = window.__rift.game;
      return {
        state: g.state, mods: g.mods, pulses: window.pulses, intercepted: window.returns, kills: g.stats.kills, losses: window.losses, bombs: g.stats.bombsUsed,
        score: Math.floor(g.score), credits: g.continues, records: g.log.flights,
      };
    });
    assert.deepEqual(errors, []);
    assert.ok(['gameover', 'victory'].includes(result.state), 'Flight did not resolve');
    assert.ok(result.losses.every(loss => loss.section !== 'dying'), 'Lost a ship after destroying the core');
    assert.equal(result.credits, 0);
    assert.equal(result.records, 0);
    return { difficulty, seed, guard, solar, deflect, bottom, ...result };
  } finally {
    await page.close();
  }
}

try {
  for (let seed = 1; seed <= trials; seed++) {
    for (const difficulty of ['easy', 'normal', 'hard']) {
      console.log(JSON.stringify(await trial(difficulty, seed)));
    }
  }
} finally {
  await browser.close();
  server.close();
}
