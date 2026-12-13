import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Quaternion, Scene, Vector3 } from 'three';
import { Scheduler } from '../src/engine/coroutines.js';
import { EnemyBullets, Lasers } from '../src/game/bullets.js';
import { Deflector } from '../src/game/deflector.js';
import { Swarm } from '../src/game/enemies.js';
import { Room } from '../src/game/room.js';
import { spawnCinder, spawnSolarch } from '../src/game/solar-enemies.js';
import { SOLAR_WAVES } from '../src/game/solar.js';

function encounter() {
  const room = new Room(new Scene());
  room.placeFromHead(new Vector3(0, 1.5, 0), new Quaternion());
  const cues = [];
  const g = {
    arena: room.arena, room, scheduler: new Scheduler(), enemies: [], pendingSpawns: 0,
    lasers: new Lasers(room.arena), haptic() {},
    bullets: new EnemyBullets(room.arena), ship: { pos: new Vector3() },
    worldPos: p => p, sfx: { play(key) { cues.push(key); } },
    fx: { ring() {}, spawn() {} }, _hintOnce() {}, onEnemyDamaged() {}, onEnemyKilled() {},
    openRifts(names) { for (const name of names) room.rifts[name].setOpen(1); },
    hasHostiles() { return this.pendingSpawns > 0 || this.enemies.some(e => e.alive) || this.swarm.active; },
  };
  g.swarm = new Swarm(g);
  return {
    g, cues,
    tick(seconds = 1 / 60) {
      for (let i = 0; i < Math.round(seconds * 60); i++) {
        g.scheduler.update(1 / 60);
        for (const e of g.enemies) if (e.alive) e.update(1 / 60);
        g.swarm.update(1 / 60);
        g.bullets.update(1 / 60, { active: false }, {});
        g.lasers.update(1 / 60, { active: false }, {});
      }
    },
  };
}

test('Cinder previews its volley, locks the row on release and rolls before the next shot', () => {
  const { g, cues, tick } = encounter();
  const cinder = spawnCinder(g, new Vector3(0, 0, -2), new Vector3(0, 0, -1));
  tick(1.6);
  assert.ok(cinder.charge > 0.4);
  assert.deepEqual(cues, ['laserCharge']);
  assert.equal(g.bullets.count, 0);
  tick(0.4);
  assert.ok(g.bullets.count >= 5);
  const bolts = g.bullets.live;
  assert.ok(bolts.some(b => b.x > 0 && b.vx < 0));
  assert.ok(bolts.some(b => b.x < 0 && b.vx > 0));
  const t = -bolts[0].z / bolts[0].vz;
  assert.ok(t > 0.9);
  assert.ok(bolts.every(b => Math.abs(b.z + t * b.vz) < 1e-6));
  g.ship.pos.y = 0.12;
  tick(t);
  assert.ok(bolts.every(b => Math.abs(b.y) < 1e-6));
  tick(0.9);
  assert.ok(Math.abs(cinder.model.rotation.z - Math.PI / 2) < 0.01);
  assert.ok(cinder.charge > 0);
  cinder.kill();
  g.bullets.cancelAll(false);
  tick(4);
  assert.equal(g.bullets.count, 0);
  assert.equal(g.scheduler.tasks.length, 0);
});

test('the first golden row can be crossed with a single pulse or a small vertical dodge', () => {
  function volley(y, pulse) {
    const { g, tick } = encounter();
    const returns = [];
    Object.assign(g, {
      state: 'playing', haptic() {}, hasMod: () => false, headLocal: g.room.headLocal,
      targets: g.enemies, shots: { spawn: s => returns.push(s) },
    });
    g.ship.active = true;
    const deflector = new Deflector(g);
    g.scheduler.start(SOLAR_WAVES[0].script(g));
    tick(3);
    const first = g.bullets.live[0];
    const flightLeft = -first.z / first.vz;
    g.ship.pos.y = y;
    tick(flightLeft - 0.21);
    if (pulse) assert.equal(deflector.activate(), true);
    let hits = 0;
    const ship = { x: 0, y, z: 0, active: true, vulnerable: true, radius: 0.0095, grazeRadius: 0.03 };
    const events = { deflector, onHit: () => hits++, onGraze() {} };
    for (let i = 0; i < 25; i++) {
      g.bullets.update(1 / 60, ship, events);
      deflector.update(1 / 60);
    }
    return { hits, returns };
  }
  assert.equal(volley(0, false).hits, 1);
  assert.equal(volley(0.05, false).hits, 0);
  const result = volley(0, true);
  assert.equal(result.hits, 0);
  assert.ok(result.returns.length >= 2);
  assert.ok(result.returns.every(s => s.vz < 0 && s.kind === 'return'));
});

test('Solarch has a local armour gauge and changes attack direction at half health', () => {
  const { g, tick } = encounter();
  const arch = spawnSolarch(g, new Vector3(0, 0, -2));
  const gauge = arch.model.children.find(m => m.geometry?.type === 'RingGeometry').geometry;
  let disposed = 0;
  gauge.addEventListener('dispose', () => disposed++);
  tick(2.2);
  assert.equal(arch.phase, 'dawn');
  assert.ok(g.bullets.live.some(b => b.turn > 0));
  const full = gauge.drawRange.count;
  arch.damage(arch.maxHp * 0.5, arch.pos);
  tick();
  assert.equal(gauge.drawRange.count, full / 2);
  tick(3.3);
  assert.equal(arch.phase, 'eclipse');
  assert.equal(g.lasers.items.length, 2);
  tick(2.4);
  assert.ok(g.bullets.live.some(b => b.turn < 0));
  arch.kill();
  assert.equal(disposed, 1);
  assert.equal(arch.group.parent, null);
  g.bullets.cancelAll(false);
  tick(6);
  assert.equal(g.bullets.count, 0);
});

test('an early Solarch kill skips both escorts and clears without a dead interval', () => {
  const { g, tick } = encounter();
  const task = g.scheduler.start(SOLAR_WAVES[2].script(g));
  tick(8);
  const arch = g.enemies.find(e => e.kind === 'solarch');
  arch.kill();
  tick();
  assert.ok(task.done);
  assert.equal(g.hasHostiles(), false);
  g.bullets.cancelAll(false);
  tick(12);
  assert.ok(!g.enemies.some(e => e.kind === 'cinder'));
  assert.equal(g.bullets.count, 0);
});

test('all Solar Wake waves drain actors and scheduled attacks even without firing or deflecting', () => {
  const { g, tick } = encounter();
  let peak = 0, seconds = 0, mites = 0;
  for (const wave of SOLAR_WAVES) {
    const task = g.scheduler.start(wave.script(g));
    for (let i = 0; !task.done && i < 60 * 60; i++) {
      tick();
      seconds += 1 / 60;
      peak = Math.max(peak, g.bullets.count);
      mites = Math.max(mites, g.swarm.mites.length);
    }
    assert.ok(task.done, wave.name);
    assert.equal(g.hasHostiles(), false);
    g.bullets.cancelAll(false);
    tick(4.5);
    assert.equal(g.scheduler.tasks.length, 0);
    assert.equal(g.bullets.count, 0);
  }
  assert.ok(seconds > 100 && seconds < 130);
  assert.ok(mites > 30 && mites < g.swarm.capacity);
  assert.ok(peak > 50 && peak < 300);
  assert.ok(g.enemies.some(e => e.kind === 'solarch' && e.phase === 'eclipse'));
});

test('solar accents round-trip without replacing tracked geometry or rebuilding the deck', () => {
  const { g: { room } } = encounter();
  const arena = room.arena.matrixWorld.clone();
  const deck = room.deck;
  const colors = () => [deck.material.uniforms.uTint.value.toArray(), ...room.riftList.flatMap(r => [
    r.mat.uniforms.uColor.value.toArray(), r.mat.uniforms.uColor2.value.toArray(),
  ])];
  const original = colors();
  room.setSolar(true);
  assert.notDeepEqual(colors(), original);
  room.setSolar(false);
  assert.deepEqual(colors(), original);
  assert.equal(room.deck, deck);
  assert.deepEqual(room.arena.matrixWorld, arena);
});

test('Eclipse Tide previews one fixed beam on each axis before the cross', () => {
  const { g, tick } = encounter();
  g.scheduler.start(SOLAR_WAVES[1].script(g));
  const seen = new Set();
  for (let i = 0; i < 30 * 60; i++) {
    tick();
    for (const line of g.lasers.items) {
      if (seen.has(line)) continue;
      assert.equal(line.state, 'warn');
      assert.ok(line.warn > 1.4);
      const origin = line.origin.clone();
      const centre = origin.clone().addScaledVector(line.dir, line.length / 2);
      assert.ok(centre.distanceTo(g.ship.pos) < 0.00001);
      g.ship.pos.x += 0.1;
      g.ship.pos.y += 0.1;
      tick(0.2);
      assert.ok(line.origin.equals(origin));
      seen.add(line);
    }
  }
  assert.equal(seen.size, 2);
  const [first, second] = seen;
  assert.ok(first.dir.x > 0.99 && second.dir.y > 0.99);
  assert.equal(g.lasers.items.length, 0);
});

test('destroying the Solarch cancels its committed cross during the warning', () => {
  const { g, tick } = encounter();
  const arch = spawnSolarch(g, new Vector3(0, 0, -2));
  tick(2.2);
  arch.damage(arch.maxHp * 0.5, arch.pos);
  for (let i = 0; i < 300 && !g.lasers.items.length; i++) tick();
  const lines = [...g.lasers.items];
  assert.equal(lines.length, 2);
  assert.ok(Math.abs(lines[0].dir.dot(lines[1].dir)) < 1e-8);
  arch.kill();
  tick();
  assert.ok(lines.every(l => l.state === 'fade'));
  tick(0.4);
  assert.equal(g.lasers.items.length, 0);
});
