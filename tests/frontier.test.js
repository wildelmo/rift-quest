import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Scene, Vector3, Quaternion } from 'three';
import { CAMPAIGN } from '../src/game/campaign.js';
import { THEMES } from '../src/audio/frontier.js';
import { Scheduler } from '../src/engine/coroutines.js';
import { Room } from '../src/game/room.js';
import { Swarm } from '../src/game/enemies.js';
import { EnemyBullets, Lasers } from '../src/game/bullets.js';

function rig(world) {
  const room = new Room(new Scene());
  room.placeFromHead(new Vector3(0, 1.5, 0), new Quaternion());
  room.setSolar(false, world.tint);
  const g = {
    room, world, arena: room.arena, scheduler: new Scheduler(), ship: { pos: new Vector3() },
    lasers: new Lasers(room.arena), bullets: new EnemyBullets(room.arena), enemies: [], pickups: [], pendingSpawns: 0,
    fx: { ring() {}, spawn() {}, inward() {}, explode() {}, flash() {}, vent() {}, shedWing() {} }, haptic() {},
    onBossReady() {}, onBossPhase() {}, onBossPartDestroyed() {}, onBossDying() {}, onBossExploded() {},
    onEnemyDamaged() {}, onEnemyKilled() {}, _hintOnce() {}, worldPos: p => p, sfx: { play() {}, loop() {} },
    openRifts(names) { for (const key of names) room.rifts[key].setOpen(1); },
    hasHostiles() { return this.pendingSpawns || this.enemies.some(e => e.alive) || this.swarm.active; },
    headLocal: room.headLocal, dt: 1 / 60, stats: {}, time: 0, hud: { showHint() {}, popup() {} }, addScore() {},
  };
  g.swarm = new Swarm(g);
  g.tick = () => {
    g.time += g.dt;
    g.scheduler.update(g.dt);
    for (const e of g.enemies) if (e.alive) e.update(g.dt);
    g.swarm.update(g.dt);
    for (const p of g.pickups) if (p.alive) p.update(g.dt);
    g.boss?.update(g.dt);
    g.bullets.update(g.dt, { x: 0, y: 0, z: 0, active: false }, {});
    g.lasers.update(g.dt, { active: false }, {});
  };
  return g;
}

const frontier = CAMPAIGN.slice(2);
test('every frontier route has its own sky, cues, and complete practice entries', () => {
  assert.equal(new Set(frontier.map(w => w.song)).size, frontier.length);
  for (const w of frontier) {
    assert.ok(existsSync('public/worlds/' + w.song + '.webp'));
    assert.equal(!!THEMES[w.song].boss, !!w.boss);
    assert.equal(w.waves.length, 3);
    assert.equal(!!w.phases.length, !!w.createBoss);
  }
});

for (const world of frontier) {
  test(world.name + ' · wave scripts finish and stay within the pool', () => {
    for (const wave of world.waves) {
      const g = rig(world);
      const task = g.scheduler.start(wave.script(g));
      let peak = 0;
      for (let i = 0; i < 75 * 60 && !task.done; i++) {
        g.tick();
        if (world.objective && i % 30 === 0) g.enemies.find(e => e.alive)?.damage(40);
        peak = Math.max(peak, g.bullets.count);
      }
      assert.ok(task.done, wave.name);
      assert.ok(peak > 0 && peak < 500, wave.name + ' peak ' + peak);
      if (!world.timed) assert.ok(!g.hasHostiles(), wave.name);
      for (const b of g.bullets.live) assert.ok(Number.isFinite(b.x + b.y + b.z));
    }
  });

  for (const [start, phase] of world.phases.entries()) {
    test(world.boss + ' · direct ' + phase.name + ' entry, fire, phase change and cleanup', () => {
      const g = rig(world);
      const size = g.arena.children.length;
      const boss = g.boss = world.createBoss(g);
      boss.begin(start);
      for (let i = start; i < world.phases.length; i++) {
        for (let j = 0; j < 240 && !boss.activePhase; j++) g.tick();
        assert.equal(boss.phase, world.phases[i].name.toLowerCase());
        assert.equal(boss.barValue, 1);
        let peak = 0;
        for (let j = 0; j < 900; j++) {
          g.tick();
          peak = Math.max(peak, g.bullets.count);
          for (const p of boss.parts) assert.ok(p.pos.length() < 1.64 && p.pos.z < -0.65);
        }
        assert.ok(peak > 0 && peak < 500, 'peak ' + peak);
        for (const p of boss.parts) p.damage(p.hp, p.pos);
        assert.equal(boss.barValue, 0);
        assert.equal(g.lasers.items.length, 0);
      }
      for (let i = 0; i < 90; i++) g.tick();
      assert.ok(boss.defeated);
      boss.dispose();
      assert.equal(g.arena.children.length, size);
      assert.equal(g.scheduler.tasks.length, 0);
    });
  }
}

test('the beam relay survives a minute unattended and shooting it first stops all later marks', () => {
  const g = rig(frontier.find(w => w.song === 'ghost'));
  const objective = g.scheduler.start(g.world.waves[2].script(g));
  for (let i = 0; i < 3800; i++) g.tick();
  assert.equal(g.enemies.filter(e => e.alive).length, 4);
  assert.equal(objective.done, false);
  for (let i = 0; i < 400 && !g.lasers.items.length; i++) g.tick();
  assert.equal(g.lasers.items.length, 1);
  const relay = g.lasers.items[0].owner;
  relay.damage(relay.hp);
  for (let i = 0; i < 600; i++) g.tick();
  assert.equal(g.lasers.items.length, 0);
  assert.ok(g.bullets.count > 0);
  for (const e of g.enemies) if (e.alive) e.damage(e.hp);
  g.tick();
  assert.ok(objective.done);
});

test('Glass Tide · cutting one weaver clears only its column, even after bullet pool reuse', () => {
  const g = rig(frontier[0]);
  g.scheduler.start(g.world.waves[0].script(g));
  for (let i = 0; i < 150; i++) g.tick();
  const [left, middle] = g.enemies;
  const before = g.bullets.live.filter(b => b.source === left.group.id);
  const keep = g.bullets.live.filter(b => b.source !== left.group.id);
  assert.ok(before.length && keep.some(b => b.source === middle.group.id));
  left.damage(left.hp);
  assert.deepEqual(g.bullets.live, keep);
  assert.equal(g.bullets.stars.length, before.length);
  const stray = g.bullets.spawn(0, 0, -1, 0, 0, 0.3, 'amber', { force: true });
  assert.ok(before.includes(stray));
  assert.equal(g.bullets.cancelSource(left.group.id), 0);
  for (let i = 0; i < 60; i++) g.tick();
  assert.ok(!g.bullets.live.some(b => b.source === left.group.id));
});

test('Prism · a broken spine stays down and stops weaving', () => {
  const g = rig(frontier[0]);
  const boss = g.boss = g.world.createBoss(g);
  boss.begin();
  for (let i = 0; i < 285; i++) g.tick();
  const spine = boss.parts[1];
  const owned = () => g.bullets.live.some(b => b.source === spine.object.id);
  assert.ok(owned());
  spine.damage(spine.hp);
  assert.ok(!owned() && g.bullets.count > 0);
  for (let i = 0; i < 360; i++) g.tick();
  assert.ok(!owned());
  assert.ok(boss.shells[2].scale.x < 0.6);
});

test('Prism · damaging the charging jaw interrupts its aimed burst', () => {
  for (const interrupt of [false, true]) {
    const g = rig(frontier[0]);
    const boss = g.boss = g.world.createBoss(g);
    let bonus = 0, volley = 0;
    g.addScore = value => { bonus += value; };
    g.sfx.play = key => { if (key === 'enemyShot') volley++; };
    boss.begin(1);
    for (let i = 0; i < 510; i++) {
      g.tick();
      if (interrupt && i === 408) boss.parts[0].damage(60);
    }
    assert.equal(bonus, interrupt ? 1500 : 0);
    assert.equal(volley, interrupt ? 0 : 5);
  }
});

test('Pursuit · hunters track movement, commit to the chime and clear their sights on death', () => {
  for (const interrupt of [false, true]) {
    const g = rig(frontier[1]);
    g.scheduler.start(g.world.waves[0].script(g));
    for (let i = 0; i < 111; i++) g.tick();
    const h = g.enemies[0];
    assert.equal(h.action, 'stalk');
    const before = h.pos.x;
    g.ship.pos.set(-0.29, 0.14, 0.02);
    for (let i = 0; i < 74; i++) g.tick();
    assert.ok(h.pos.x < before - 0.16);
    assert.equal(h.action, 'lock');
    const locked = h.mark.position.clone();
    assert.equal(locked.x, g.ship.pos.x);
    assert.ok(h.mark.visible);
    g.ship.pos.x = 0.36;
    if (interrupt) h.damage(25);
    g.bullets.cancelAll(false);
    for (let i = 0; i < 80; i++) g.tick();
    assert.deepEqual(h.mark.position, locked);
    if (interrupt) {
      assert.equal(h.action, 'stunned');
      assert.equal(g.bullets.count, 0);
    } else {
      assert.equal(h.action, 'recover');
      assert.equal(h.pos.x, locked.x);
      assert.ok(h.pos.z <= -0.37 && g.bullets.count > 0);
    }
    h.damage(500);
    assert.ok(!h.alive && !h.mark.parent && !h.group.parent);
  }
});

test('Flashpoint · firing early clears local shots, timing a blast damages the carrier too', () => {
  for (const early of [true, false]) {
    const g = rig(frontier[1]);
    g.scheduler.start(g.world.waves[1].script(g));
    g.onEnemyKilled = e => {
      if (e.cancelRadius) g.bullets.cancelRadius(e.pos.x, e.pos.y, e.pos.z, e.cancelRadius);
    };
    for (let i = 0; i < (early ? 128 : 213); i++) g.tick();
    const [ship, cell] = g.enemies;
    assert.equal(ship.kind, 'carrier');
    assert.equal(cell.kind, 'fuel');
    assert.equal(cell.primed, !early);
    const { x, y, z } = cell.pos;
    const near = g.bullets.spawn(x, y, z, 0, 0, 0.3, 'amber', { force: true });
    cell.damage(cell.hp);
    assert.ok(!near.alive);
    assert.equal(ship.maxHp - ship.hp, early ? 0 : 296);
    ship.damage(ship.hp);
    for (let i = 0; i < 360; i++) g.tick();
    assert.equal(g.enemies.length, 2);
  }
});

test('Breach · the locked strike destroys the chosen door and stops only its threat', () => {
  for (const side of [-1, 1]) {
    const g = rig(frontier[1]);
    g.ship.pos.x = side * 0.218;
    g.scheduler.start(g.world.waves[2].script(g));
    for (let i = 0; i < 264; i++) g.tick();
    const [left, right, guard] = g.enemies;
    const curtain = () => g.bullets.live.some(b => b.source === left.group.id);
    assert.ok(guard.alive && curtain());
    const beam = g.lasers.items[0];
    assert.ok(Math.abs(beam.origin.x - g.ship.pos.x) < 1e-6);
    g.ship.pos.x *= -1;
    for (let i = 0; i < 86; i++) g.tick();
    assert.equal(beam.state, 'fire');
    assert.equal(left.alive, side > 0);
    assert.equal(right.alive, side < 0);
    assert.equal(guard.alive, right.alive);
    assert.equal(curtain(), left.alive);
    const survivor = left.alive ? left : right;
    survivor.damage(survivor.hp);
    for (let i = 0; i < 56; i++) g.tick();
    assert.ok(g.enemies.some(e => e.alive && e.kind === 'reactor'));
  }
});

test('Anvil · a moving press takes a marked strike and disappears when broken', () => {
  const g = rig(frontier[1]);
  const boss = g.boss = g.world.createBoss(g);
  boss.begin();
  for (let i = 0; i < 250; i++) g.tick();
  const [left, right] = boss.parts;
  g.ship.pos.copy(left.pos);
  for (let i = 0; i < 98; i++) g.tick();
  assert.ok(left.hp < left.maxHp);
  assert.equal(right.hp, right.maxHp);
  left.damage(left.hp);
  g.tick();
  assert.ok(!boss.shells[1].visible && boss.shells[2].visible);
  assert.equal(boss.phase, 'press');
});

test('Drift Belt · extracting empty or saving all 22 crew takes the same time', () => {
  const times = [];
  for (const collect of [true, false]) {
    const g = rig(frontier[2]);
    g.ship.active = true;
    let score = 0;
    g.addScore = value => { score += value; };
    for (const [index, wave] of g.world.waves.entries()) {
      const initial = g.stats.rescued ?? 0;
      g.ship.shield = false;
      const task = g.scheduler.start(wave.script(g));
      for (let i = 0; i < 60 * 56 && !task.done; i++) {
        const pod = g.pickups.find(p => p.alive);
        if (collect && pod) g.ship.pos.set(pod.pos.x, pod.pos.y, 0);
        else g.ship.pos.set(0.4, 0.3, 0);
        g.tick();
        if (g.stats.rescued - initial < 3) assert.equal(g.ship.shield, false);
      }
      assert.ok(task.done);
      assert.equal(g.stats.rescued - initial, collect ? [8, 6, 8][index] : 0);
      assert.equal(g.ship.shield, collect);
      assert.ok(g.pickups.every(p => !p.alive && !p.group.parent));
    }
    times.push(g.time);
    assert.equal(score, 90000 + (collect ? 22 * 4000 + 6 * 8000 : 0));
  }
  assert.equal(times[0], times[1]);
});
