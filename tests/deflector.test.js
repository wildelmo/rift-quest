import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Scheduler } from '../src/engine/coroutines.js';
import { deflectDrill } from '../src/game/drill.js';
import { Deflector } from '../src/game/deflector.js';
import { EnemyBullets, Lasers } from '../src/game/bullets.js';
import { PlayerShots } from '../src/game/player.js';
import { Fx } from '../src/game/fx.js';
import { Gyre } from '../src/game/boss.js';

function setup(...mods) {
  const arena = new THREE.Group();
  const room = { reduceFlashes: false, surfaces: [], floorY: -1 };
  const ship = { active: true, pos: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1) };
  const sounds = [], haptics = [];
  const game = {
    state: 'playing', heldHand: 'right', ship, room, arena, headLocal: new THREE.Vector3(0, 0.3, 0.45),
    targets: [], shots: new PlayerShots(arena), fx: new Fx(arena, room), hasMod: key => mods.includes(key),
    haptic: (...args) => haptics.push(args), sfx: { play: name => sounds.push(name) },
  };
  const deflector = new Deflector(game);
  const bullets = new EnemyBullets(arena);
  const state = { x: 0, y: 0, z: 0, active: true, vulnerable: true, radius: 0.0095, grazeRadius: 0.03 };
  const events = { hits: 0, grazes: 0 };
  const callbacks = { deflector, onHit: () => events.hits++, onGraze: () => events.grazes++ };
  function step(dt) {
    bullets.update(dt, state, callbacks);
    deflector.update(dt);
  }
  function incoming(x = 0) {
    return bullets.spawn(x, 0, -0.15, 0, 0, 5, 'rice', { force: true, rawSpeed: true });
  }
  return { deflector, bullets, state, events, callbacks, game, sounds, haptics, step, incoming };
}

test('parry consumes one charge, freezes during pause and recharges by time or grazing', () => {
  const { game, deflector: d, sounds, haptics } = setup();
  assert.equal(d.ready, true);
  assert.equal(d.charge, 1);
  assert.equal(d.arc, null);
  game.state = 'title';
  assert.equal(d.activate(), false);
  game.state = 'playing';
  game.ship.active = false;
  assert.equal(d.activate(), false);
  game.ship.active = true;
  assert.equal(d.activate(), true);
  assert.equal(d.activate(), false);
  assert.equal(d.charge, 0);
  assert.deepEqual(sounds, ['parry']);
  assert.equal(haptics[0][2], 'left');
  game.state = 'paused';
  d.update(6);
  assert.equal(d.charge, 0);
  assert.equal(d.active, true);
  game.state = 'playing';
  d.update(0.2);
  assert.equal(d.arc.geometry.instanceCount, 24);
  d.update(0.15);
  assert.equal(d.active, false);
  assert.equal(d.arc.mesh.visible, false);
  assert.equal(d.activate(), false);
  d.update(4.6);
  assert.ok(Math.abs(d.charge - 0.9) < 1e-8);
  d.graze();
  assert.equal(d.ready, true);
  d.activate();
  for (let i = 0; i < 330; i++) d.update(1 / 60);
  assert.equal(d.ready, true);
  d.activate();
  d.update(0.1);
  d.reset();
  assert.equal(d.arc.mesh.visible, false);
  assert.equal(d.ready, true);
});

test('a bomb does not consume the pulse and the free controller gets the cue', () => {
  const { game, deflector: d, haptics, sounds, incoming, step } = setup();
  game.heldHand = 'left';
  game.bomb = {};
  assert.equal(d.activate(), false);
  assert.equal(d.ready, true);
  assert.deepEqual(sounds, []);
  game.bomb = null;
  assert.equal(d.activate(), true);
  incoming();
  step(0.05);
  assert.deepEqual(haptics.map(cue => cue[2]), ['right', 'both']);
  assert.equal(d.best, 1);
  game.ship.active = false;
  step(0.01);
  assert.equal(d.active, false);
  assert.equal(d.arc.mesh.visible, false);
  d.reset();
  assert.equal(d.best, 0);
});

test('deflection intercepts a swept crossing at the shell, outside normal hit and graze handling', () => {
  const { game, bullets, deflector: d, events, step, incoming } = setup();
  const shot = incoming();
  incoming(0.12);
  d.activate();
  step(0.05);
  assert.equal(shot.alive, false);
  assert.equal(bullets.count, 1);
  assert.equal(bullets.stars.length, 0);
  assert.equal(bullets.free.length + bullets.count, bullets.pool.length);
  assert.deepEqual(events, { hits: 0, grazes: 0 });
  const [returned] = game.shots.live;
  assert.ok(Math.abs(returned.z + d.radius + shot.radius) < 1e-6);
  assert.ok(returned.vz < 0);
  assert.equal(returned.kind, 'return');
  assert.equal(returned.pierce, false);
});

test('a stationary orb inside the pulse leads a moving enemy and leaves the target intact', () => {
  const { game, bullets, deflector: d, step } = setup();
  const pos = new THREE.Vector3(0, 0, -0.9);
  game.targets.push({ alive: true, pos, vel: new THREE.Vector3(0.35, 0, 0) });
  bullets.spawn(0, 0, -0.05, 0, 0, 0, 'small', { force: true });
  d.activate();
  step(1 / 90);
  const [shot] = game.shots.live;
  assert.ok(shot.vx > 0 && shot.vz < 0);
  assert.equal(shot.dmg, 3);
  assert.equal(pos.x, 0);
});

test('an expiring pulse does not cover the rest of a slow frame, capacitor extends that boundary', () => {
  for (const mods of [[], ['capacitor']]) {
    const { deflector: d, game, step, events, incoming } = setup(...mods);
    d.activate();
    d.update(0.345);
    incoming();
    step(0.05);
    assert.equal(events.hits, mods.length ? 0 : 1);
    assert.equal(game.shots.live.length, mods.length);
    d.update(0.105);
    assert.equal(d.active, false);
  }
});

test('rebound splits across live targets and caps dense returns, effects and sound', () => {
  const { deflector: d, game, bullets, sounds, events, step, incoming } = setup('rebound');
  game.targets.push(
    { alive: false, pos: new THREE.Vector3(0, 0, -0.2) },
    { alive: true, vulnerable: false, pos: new THREE.Vector3(0, 0, -0.25) },
    { alive: true, pos: new THREE.Vector3(0.5, 0, -0.7) },
    { alive: true, pos: new THREE.Vector3(-0.45, 0, -0.7) },
  );
  d.activate();
  for (let i = 0; i < 60; i++) incoming();
  step(0.05);
  assert.equal(bullets.count, 0);
  assert.equal(bullets.free.length, bullets.pool.length);
  assert.equal(events.hits, 0);
  assert.equal(d.reflected, 6);
  assert.equal(game.shots.live.length, 12);
  assert.ok(game.shots.live[0].vx * game.shots.live[1].vx < 0);
  assert.equal(game.fx.live.length, 6);
  assert.deepEqual(sounds, ['parry', 'reflect']);
});

test('the pulse leaves laser damage and subsequent unguarded grazes intact', () => {
  const { deflector: d, game, state, callbacks, step, events, incoming } = setup();
  const lasers = new Lasers(game.arena);
  lasers.add(l => { l.origin.set(0, -0.1, 0); l.dir.set(0, 1, 0); }, { warn: 0, fire: 1 });
  d.activate();
  lasers.update(0.01, state, callbacks);
  lasers.update(0.13, state, callbacks);
  assert.equal(events.hits, 1);
  assert.equal(events.grazes, 1, "the beam ramp still awards a graze");
  assert.equal(d.reflected, 0);
  d.update(0.4);
  incoming(0.025);
  step(0.05);
  assert.equal(events.grazes, 2);
});

test('a reflected shot is stopped by closed Gyre armour', () => {
  const { deflector: d, game, step, incoming } = setup();
  const boss = {
    root: { position: new THREE.Vector3(0, 0, -0.8), visible: true },
    phase: 'heart', capOff: false, parts: [], shellRadius: 0.2,
  };
  incoming();
  d.activate();
  step(0.05);
  const [shot] = game.shots.live;
  let blocked = false;
  for (let i = 0; i < 12; i++) {
    game.shots.update(1 / 60, game.fx);
    if (Gyre.prototype.testArmor.call(boss, shot) === 'armor') { blocked = true; break; }
  }
  assert.equal(blocked, true);
  assert.equal(shot.throughAperture, false);
});

function flyDrill(hz, options, press) {
  const { game, bullets, state, deflector, step } = setup();
  state.vulnerable = false;
  game.ship.time = 0;
  const scheduler = new Scheduler();
  const cues = [], feedback = [];
  let score = 0;
  const noop = () => {};
  Object.assign(game, {
    options, deflector, bullets, closeRifts: noop, openRifts: noop, worldPos: p => p,
    screens: { setMode: noop }, music: { arrange: noop, jingle: noop },
    hud: {
      showHint(text) {
        if (text.startsWith('HOLD STEADY') && press === 'early') deflector.activate();
        if (text.endsWith(' NOW')) {
          cues.push(text);
          if (press === 'cue') deflector.activate();
          if (press === 'late') scheduler.start((function* () {
            yield 0.65;
            deflector.activate();
          })());
        }
      },
      showBanner(title, message) { if (title === 'MISSED') feedback.push(message); },
      showPanel: noop,
    },
    addScore(points) { score += points; },
  });
  scheduler.start(deflectDrill(game));
  for (let i = 0; i < 21 * hz; i++) {
    game.ship.time += 1 / hz;
    scheduler.update(1 / hz);
    step(1 / hz);
    if (game.restReady) break;
  }
  assert.equal(game.restReady, true);
  assert.equal(game.state, 'victory');
  assert.equal(bullets.live.length, 0);
  return { score, cues, feedback };
}

test('all nine drill shots can be returned at screen and headset cadences', () => {
  for (const [hz, options, key] of [[30, { touch: true }, 'DEFLECT'], [60, {}, 'SHIFT'], [72, { xr: true }, 'OTHER TRIGGER'], [90, { xr: true }, 'OTHER TRIGGER']]) {
    const { score, cues } = flyDrill(hz, options, 'cue');
    assert.deepEqual(cues, Array(3).fill('TAP ' + key + ' NOW'));
    assert.equal(score, 9000);
  }
});

test('drill distinguishes early, late and missing input and always finishes', () => {
  for (const [timing, prefix] of [['early', 'TOO EARLY'], ['late', 'TOO LATE'], ['none', 'TAP SHIFT']]) {
    const { score, feedback } = flyDrill(72, {}, timing);
    assert.equal(score, 0);
    assert.equal(feedback.length, 3);
    assert.ok(feedback.every(text => text.startsWith(prefix)));
  }
});
