import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { Scheduler } from '../src/engine/coroutines.js';
import { BULLET, EnemyBullets, Lasers } from '../src/game/bullets.js';
import { Deflector } from '../src/game/deflector.js';
import { Helix } from '../src/game/helix.js';
import { PlayerShots } from '../src/game/player.js';

function encounter(startPhase = 0) {
  const arena = new Group();
  const events = [];
  const game = {
    arena, scheduler: new Scheduler(), ship: { pos: new Vector3(0, 0, 0.01) },
    bullets: new EnemyBullets(arena), lasers: new Lasers(arena),
    room: { rifts: { boss: { position: new Vector3(0, 0.25, -2), normal: new Vector3(0, 0, 1) } } },
    worldPos: p => p, haptic() {}, sfx: { play() {} },
    fx: { ring() {}, flash() {}, explode() {}, inward() {} },
    onEnemyDamaged() {},
    onBossReady: () => events.push('ready'),
    onBossPhase: i => events.push('phase-' + i),
    onBossPartDestroyed: p => events.push(p.kind),
    onBossDying() { this.bullets.cancelAll(false); events.push('dying'); },
    onBossExploded: () => events.push('exploded'),
  };
  const boss = new Helix(game);
  boss.begin(startPhase);
  return {
    game, boss, events,
    targets() {
      const out = [];
      boss.appendTargets(out);
      return out;
    },
    tick(seconds) {
      for (let i = 0; i < Math.round(seconds * 60); i++) {
        game.scheduler.update(1 / 60);
        boss.update(1 / 60);
        game.lasers.update(1 / 60, { active: false }, {});
      }
    },
  };
}

function through(p) {
  return { px: p.x, py: p.y, pz: p.z + 0.2, x: p.x, y: p.y, z: p.z - 0.2, radius: 0.008 };
}

test('Helix unfolds before exposing two moving, independently damageable suns', () => {
  const { game, boss, targets, tick } = encounter();
  assert.equal(boss.phase, 'intro');
  assert.equal(targets().length, 0);
  tick(4);
  assert.equal(boss.phase, 'orbit');
  assert.equal(boss.phaseIndex, 0);
  assert.equal(boss.barValue, 1);
  const [a, b] = targets();
  const p = a.pos.clone();
  tick(0.5);
  assert.ok(a.pos.distanceTo(p) > 0.02);
  assert.ok(a.vel.length() > 0);
  assert.equal(a.testShot(through(a.pos)), 'hit');
  assert.equal(b.testShot(through(a.pos)), null);
  assert.equal(boss.testArmor(through(boss.root.position)), 'armor');
  assert.equal(boss.testArmor(through(a.pos)), null);
  a.damage(a.hp, a.pos);
  assert.equal(boss.barValue, 0.5);
  assert.deepEqual(targets(), [b]);
  tick(5);
  // The first volley still fires if the other wing is gone.
  assert.ok(game.bullets.live.some(shot => shot.vz > 0));
  b.damage(b.hp, b.pos);
  assert.equal(boss.phase, 'break');
  assert.equal(boss.phaseIndex, 1);
  assert.equal(targets().length, 0);
  assert.equal(game.bullets.count, 0);
  tick(1.6);
  assert.equal(boss.phase, 'nova');
  assert.equal(targets().length, 1);
  assert.equal(boss.barValue, 1);
});

test('nova checkpoint, cross telegraph and final collapse can complete without a parry', () => {
  const { game, boss, targets, tick, events } = encounter(1);
  tick(5.4);
  assert.equal(boss.phase, 'nova');
  assert.deepEqual(events, ['ready', 'phase-1']);
  const [star] = targets();
  assert.equal(star.kind, 'emitter');
  const [a, b] = game.lasers.items;
  assert.equal(a.state, 'warn');
  assert.equal(b.state, 'warn');
  assert.ok(Math.abs(a.dir.dot(b.dir)) < 1e-6);
  const lock = a.origin.clone().addScaledVector(a.dir, a.length / 2);
  assert.ok(lock.distanceTo(game.ship.pos) < 1e-6);
  game.ship.pos.x += 0.16;
  tick(1.05);
  assert.equal(a.state, 'fire');
  assert.ok(a.origin.clone().addScaledVector(a.dir, a.length / 2).distanceTo(lock) < 1e-6);
  star.damage(star.hp, star.pos);
  star.damage(10, star.pos);
  assert.equal(boss.phase, 'dying');
  assert.equal(game.lasers.items.length, 0);
  assert.equal(targets().length, 0);
  tick(6);
  assert.deepEqual(events, ['ready', 'phase-1', 'emitter', 'dying', 'exploded']);
  assert.equal(game.bullets.count, 0);
  assert.equal(boss.defeated, true);
  assert.equal(boss.root.visible, false);
});

test('interrupting a Helix encounter cancels queued attacks, even during a charge', () => {
  const { game, boss, tick } = encounter();
  tick(5.25);
  boss._newOwner();
  tick(8);
  assert.equal(game.bullets.count, 0);
  assert.equal(game.scheduler.tasks.length, 0);
  boss.dispose();
  assert.equal(boss.root.parent, null);
});

test('a pulse catches the spiral’s closing shot and leads the moving star', () => {
  const { game, boss, tick, targets } = encounter(1);
  game.state = 'playing';
  game.ship.active = true;
  game.headLocal = game.bullets.headPos;
  game.hasMod = () => false;
  game.fx.spawn = () => {};
  game.shots = new PlayerShots(game.arena);
  const deflector = new Deflector(game);
  const dt = 1 / 60;
  const ship = { ...game.ship.pos, active: true, radius: 0.0095, grazeRadius: 0.03 };
  for (let i = 0; i < 15 * 60; i++) {
    tick(dt);
    game.targets = targets();
    const red = game.bullets.live.find(b => b.radius === BULLET.huge[1]);
    if (red && deflector.ready && game.ship.pos.distanceTo(red) < 0.15) deflector.activate();
    game.bullets.update(dt, ship, { deflector, onGraze() {} });
    deflector.update(dt);
    game.shots.update(dt, game.fx);
    for (const shot of game.shots.live) {
      if (boss.star.testShot(shot)) {
        assert.equal(shot.kind, 'return');
        assert.equal(deflector.reflected, 1);
        return;
      }
      assert.equal(boss.testArmor(shot), null);
    }
  }
  assert.fail('The spiral did not return a shot to the star');
});

test('Helix shares hull buffers across runs and stays under its rendering budget', () => {
  const { boss, tick, targets } = encounter();
  const other = encounter();
  tick(4);
  const [left, right] = boss.wings;
  const hull = left.userData.hull.geometry;
  assert.equal(hull, right.userData.hull.geometry);
  assert.equal(hull, other.boss.wings[0].userData.hull.geometry);
  function budget() {
    let draws = 0, triangles = 0;
    boss.root.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      draws++;
      triangles += (mesh.geometry.index || mesh.geometry.attributes.position).count / 3;
    });
    assert.ok(draws > 0 && draws <= 10);
    assert.ok(triangles > 0 && triangles <= 4000);
  }
  budget();
  const [a, b] = targets();
  a.damage(a.hp, a.pos);
  tick(0.1);
  assert.equal(left.userData.glow.visible, false);
  assert.equal(right.userData.glow.visible, true);
  b.damage(b.hp, b.pos);
  tick(1.6);
  budget();
  boss.dispose();
  assert.deepEqual(targets(), []);
});
