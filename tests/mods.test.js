import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { resolveHullHits, testHull } from '../src/game/contact.js';
import { Game } from '../src/game/game.js';
import { Ship, PlayerShots, SHIP } from '../src/game/player.js';
import { GuardWing, choicesFor, MODS } from '../src/game/mods.js';
import { EnemyBullets } from '../src/game/bullets.js';
import { MAX_BOMBS, spawnFormation, CombatDrops, BOOST_SECONDS } from '../src/game/enemies.js';
import { Scheduler } from '../src/engine/coroutines.js';

const noop = () => {};
function rig() {
  const arena = new THREE.Group();
  const fx = { ring: noop, spawn: noop, sparks: noop, flash: noop };
  const sounds = [];
  const sfx = { play: key => sounds.push(key), stopAllLoops: noop };
  const shots = new PlayerShots(arena);
  const ship = new Ship(arena, shots, fx, sfx);
  ship.held = true;
  return Object.assign(Object.create(Game.prototype), {
    arena, ship, shots, fx, sfx, sounds, state: 'playing', heldHand: 'right',
    haptic: noop, addScore: noop, time: 0, input: {}, options: {}, mods: [],
    menu: { hide: noop }, hud: { showHint: noop, hidePanel: noop }, music: { arrange: noop },
    deflector: { graze: noop, active: false }, room: { flashView: noop },
    grazes: 0, stats: { bombsUsed: 0 }, bullets: new EnemyBullets(arena), lasers: { items: [] },
  });
}

test('five upgrade stops offer ten distinct cards and never draft before a boss', () => {
  const all = [];
  for (const [stage, last] of [[0, 3], [1, 2]]) {
    for (let i = 0; i < last; i++) {
      const options = choicesFor(stage, i);
      assert.equal(options.length, 2);
      all.push(...options);
    }
    assert.deepEqual(choicesFor(stage, last), []);
  }
  assert.equal(new Set(all.map(m => m.key)).size, 10);
  assert.deepEqual(all, Object.values(MODS));
});

test('only an offered card can be selected, and repair and retries cannot duplicate a pick', () => {
  const g = rig();
  const lives = g.ship.lives;
  g.stageIndex = 1;
  g.offerUpgrade(0);
  g.chooseUpgrade(MODS.lance, 'right');
  assert.equal(g.state, 'upgrade');
  g.chooseUpgrade(MODS.repair, 'right');
  g.chooseUpgrade(MODS.repair, 'right');
  g.offerUpgrade(0);
  assert.equal(g.state, 'playing');
  assert.deepEqual(g.mods, ['repair']);
  assert.equal(g.ship.lives, lives + 1);
  assert.ok(g.ship.shield);
});

test('lance fires every sixth volley and a fresh ship starts its own counter', () => {
  const { ship, shots, sounds } = rig();
  for (let i = 0; i < 5; i++) ship._volley({ lance: true });
  assert.equal(shots.live.length, 10);
  assert.ok(shots.live.every(s => !s.pierce));
  ship._volley({ lance: true });
  const lances = shots.live.filter(s => s.pierce);
  assert.equal(lances.length, 1);
  assert.ok(lances[0].hits instanceof Set);
  assert.equal(sounds.filter(k => k === 'lance').length, 1);
  ship.reset();
  assert.equal(ship.volleys, 0);
});

test('phase rounds pierce independently and prism makes a narrow two-sided fan', () => {
  const { ship, shots } = rig();
  ship._volley({ pierce: true });
  const [a, b] = shots.live;
  a.hits.add(ship);
  assert.ok(!b.hits.has(ship));
  shots.clear();
  ship._volley({ prism: true });
  assert.equal(shots.live.length, 4);
  assert.ok(shots.live.every(s => !s.pierce && !s.hits));
  const [left, right] = shots.live.slice(2);
  assert.ok(Math.abs(left.vx) > 0 && left.vx === -right.vx);
  assert.equal(left.vz, right.vz);
});

test('overdrive increases continuous fire by 25 percent', () => {
  const { ship } = rig();
  for (const overdrive of [false, true]) {
    ship.reset();
    ship.held = true;
    // End one tick short of the next boundary to avoid rounding a volley up.
    for (let i = 0; i < 119; i++) ship.update(1/120, { trigger: true }, { firing: true, overdrive });
    assert.equal(ship.volleys, overdrive ? 15 : 12);
  }
});

test('guard wing only consumes approaching orbs and yields to an active deflector', () => {
  const g = rig(), guard = new GuardWing(g);
  const { free, live } = g.bullets;
  live.push({ x: 0, y: 0, z: 0.02, vx: 0, vy: 0, vz: 1 });
  live.push({ x: 0, y: 0, z: -0.05, vx: 0, vy: 0, vz: 1 });
  live.push({ x: 0, y: 0, z: -0.06, vx: 0, vy: 0, vz: 1 });
  g.deflector.active = true;
  guard.update(0.1);
  assert.equal(live.length, 3);
  g.deflector.active = false;
  guard.update(0.1);
  assert.equal(free.at(-1).z, -0.05);
  guard.update(3.99);
  assert.equal(live.length, 2);
  guard.update(0.02);
  assert.equal(live.length, 1);
  assert.equal(live[0].z, 0.02);
});

test('salvage is capped and nova only fires on successful bomb use', () => {
  const g = rig();
  g.mods = ['salvage', 'nova'];
  g.ship.bombs = MAX_BOMBS - 1;
  for (let i = 0; i < 11; i++) g.onGraze();
  assert.equal(g.ship.bombs, MAX_BOMBS - 1);
  for (let i = 0; i < 13; i++) g.onGraze();
  assert.equal(g.ship.bombs, MAX_BOMBS);
  assert.ok(g.useBomb());
  assert.equal(g.useBomb(), false);
  assert.equal(g.ship.bombs, MAX_BOMBS - 1);
  assert.equal(g.shots.live.length, 6);
  assert.ok(g.shots.live.every(s => s.kind === 'missile'));
  assert.equal(new Set(g.shots.live.map(s => Math.round(Math.atan2(s.vy, s.vx) * 10))).size, 6);
});

test('a wave timeout cancels delayed formation members, attack scripts and beams', () => {
  const g = rig();
  g.scheduler = new Scheduler();
  g.enemies = [];
  g.pendingSpawns = 0;
  g.swarm = { clear: noop };
  let cleared = false;
  g.lasers.clear = () => { cleared = true; };
  const path = () => [new THREE.Vector3(0, 1, -1), new THREE.Vector3(1, 1, -1)];
  spawnFormation(g, 3, path, 2, { spacing: 1 });
  assert.equal(g.pendingSpawns, 2);
  assert.equal(g.enemies.length, 1);
  g._clearHostiles();
  g.scheduler.update(5);
  assert.equal(g.pendingSpawns, 0);
  assert.equal(g.scheduler.tasks.length, 0);
  assert.ok(cleared);
  assert.ok(!g.enemies.some(e => e.alive));
});

test('every augment retains twin guns and options at full cadence without stacking secondary volleys', () => {
  for (const weapon of ['classic', 'rail', 'swarm']) {
    const { ship, shots } = rig();
    ship.level = 4;
    ship.optionCount = 3;
    ship.equip(weapon);
    for (let i = 0; i < 59; i++) ship.update(1 / 60, { trigger: true }, { firing: true });
    const missiles = shots.live.filter(s => s.kind === 'missile');
    const straight = shots.live.filter(s => s.kind === 'bolt' && !s.pierce && s.vx === 0 && s.vy === 0);
    assert.equal(straight.length, 12 * 5);
    assert.equal(ship.volleys, 12);
    if (weapon === 'rail') {
      assert.equal(shots.live.filter(s => s.pierce).length, 3);
      assert.equal(missiles.length, 0);
    } else if (weapon === 'swarm') {
      assert.equal(missiles.length, 9);
      assert.equal(new Set(missiles.map(s => s.vx)).size, 3);
    } else {
      assert.equal(shots.live.length, 12 * 9 + 6);
      assert.equal(missiles.length, 6);
    }
    ship.kill();
    assert.equal(ship.weapon, weapon);
    assert.equal(ship.level, 3);
    ship.respawn();
    assert.equal(ship.weapon, weapon);
    ship.reset();
    assert.equal(ship.weapon, 'classic');
  }
});

test('quick taps cannot bypass Rail cooldown and campaign upgrades still apply', () => {
  const { ship, shots } = rig();
  ship.equip('rail');
  for (let i = 0; i < 118; i++) {
    ship.update(1 / 60, { trigger: i % 2 === 0 }, { firing: true, lance: true, prism: true });
  }
  const rail = shots.live.filter(s => s.pierce && s.dmg !== 4.5);
  assert.equal(rail.length, 6);
  assert.equal(shots.live.length, ship.volleys * 4 + Math.floor(ship.volleys / 6) + rail.length);
  assert.ok(shots.live.every(s => Number.isFinite(s.vx + s.vz + s.vy)));
});


test('Swarm hits a close target down the sight before seekers turn, even with another target off-axis', () => {
  for (const distance of [0.17, 0.65, 1.25]) {
    const g = rig(), { ship, shots } = g;
    ship.equip('swarm');
    ship.quat.setFromEuler(new THREE.Euler(0.2, 0.36, -0.45));
    const direct = { alive: true, radius: 0.018, testShot(s) { return testHull(s, this); },
      pos: new THREE.Vector3(0, 0, -distance).applyQuaternion(ship.quat), damage(d) { this.hits += d; }, hits: 0 };
    g.targets = [direct, { ...direct, pos: direct.pos.clone().addScalar(0.13) }];
    ship.update(1 / 90, { trigger: true }, { firing: true, aimAssist: g.aimAssist.bind(g) });
    for (let i = 0; i < Math.ceil(distance * 90 / SHIP.boltSpeed); i++) {
      shots.update(1 / 90, g.fx, g.findMissileTarget.bind(g));
      for (const s of shots.live) if (s.kind === 'bolt') resolveHullHits(s, g.targets);
    }
    assert.equal(direct.hits, 2);
  }
});

test('combat rewards alternate new equipment and a matching boost at every power level', () => {
  for (const equipped of ['swarm', 'rail', 'classic']) {
    const deck = new CombatDrops();
    const first = deck.nextType(equipped);
    assert.notEqual(first, equipped);
    assert.equal(deck.nextType(first), first + '+');
    assert.notEqual(deck.nextType(first), first);
    assert.equal(deck.nextType(first), 'drone+');
    const choices = new Set(Array.from({ length: 8 }, () => deck.nextType(equipped)));
    assert.equal(choices.size, 4);
    assert.ok(!choices.has(equipped));
  }
});

test('each boost adds shots or empowers drones, expires and leaves the twin guns intact', () => {
  for (const weapon of ['rail', 'swarm', 'classic']) {
    const g = rig(), { ship, shots } = g;
    g.hud.popup = noop;
    ship.equip(weapon);
    ship.level = 4;
    const collect = type => g.onPickup({ type, pos: new THREE.Vector3() });
    collect(weapon + '+');
    collect('drone+');
    assert.equal(ship.optionCount, 1);
    const check = boosted => {
      shots.clear();
      ship.augmentTimer = 0;
      ship._volley({});
      const [left, right] = shots.live;
      assert.equal(left.vx, 0);
      assert.equal(right.vx, 0);
      assert.equal(shots.live.at(-1).dmg, boosted ? 1.35 : 0.75);
      const counts = { swarm: [3, 5], rail: [1, 3], classic: [6, 8] };
      assert.equal(shots.live.length - 3, counts[weapon][+boosted]);
    };
    check(true);
    ship.update(BOOST_SECONDS + 0.01, { trigger: false }, { firing: true });
    check(false);
    collect(weapon + '+');
    ship.equip(weapon === 'rail' ? 'swarm' : 'rail');
    assert.equal(ship.weaponBoost, 0);
  }
});
