import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Billboards } from '../src/engine/billboards.js';
import { EnemyBullets, Lasers } from '../src/game/bullets.js';
import { Ship, PlayerShots, Trail } from '../src/game/player.js';
import { Fx } from '../src/game/fx.js';

test('reusing a shot cannot bypass the Gyre shell', () => {
  const shots = new PlayerShots(new THREE.Group());
  const bolt = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: -1 };
  const first = shots.spawn(bolt);
  first.throughAperture = true;
  first.dead = true;
  shots.update(1 / 60);
  const next = shots.spawn(bolt);
  assert.equal(next, first);
  assert.equal(next.throughAperture, false);
});

test('sprite batches update only the last live prefix, and idle frames upload nothing', () => {
  const batch = new Billboards(4);
  for (let i = 0; i < 5; i++) batch.push(i, 0, 0, 1, 1, 1, 1, 1);
  batch.end();
  assert.equal(batch.geometry.instanceCount, 4);
  batch.begin();
  batch.push(7, 0, 0, 1, 1, 1, 1, 1);
  batch.end();
  assert.deepEqual(batch.data.updateRanges, [{ start: 0, count: batch.data.stride }]);
  const version = batch.data.version;
  batch.begin();
  batch.end();
  assert.equal(batch.mesh.visible, false);
  assert.equal(batch.data.version, version);
});

test('the beam batch grows without dropping hazards and keeps collision and hum lifetimes', () => {
  const beams = new Lasers(new THREE.Group());
  let starts = 0, stops = 0, hits = 0;
  const hum = { sfx: { loop() {
    starts++;
    return { setPos() {}, stop() { stops++; } };
  } } };
  for (let i = 0; i < 25; i++) {
    beams.add(l => {
      l.origin.set(i * 0.2, 0, -0.5);
      l.dir.set(0, 1, 0);
    }, { warn: 0.1, fire: 1, hum });
  }
  const ship = { x: 0, y: 0.2, z: -0.5, radius: 0.01, grazeRadius: 0.03, active: true, vulnerable: true };
  const cb = { onGraze() {}, onHit() { hits++; } };
  beams.update(0.05, ship, cb);
  beams.render();
  assert.equal(beams.mesh.geometry.instanceCount, 25);
  assert.equal(starts, 0);
  beams.update(0.06, ship, cb);
  assert.equal(starts, 25);
  assert.equal(hits, 0);
  beams.update(0.13, ship, cb);
  assert.equal(hits, 1);
  beams.items[0].dead = true;
  beams.update(0.01, ship, cb);
  assert.equal(stops, 1);
  assert.equal(hits, 1);
  beams.clear();
  assert.equal(stops, starts);
  assert.equal(beams.mesh.visible, false);
});

test('reused player shots have no stale pierce, targeting, impact or swept position', () => {
  const shots = new PlayerShots(new THREE.Group());
  const spec = { x: 1, y: 2, z: 3, vx: 0, vy: 0, vz: -1 };
  const missile = shots.spawn({ ...spec, kind: 'missile', pierce: true });
  missile.target = { alive: true };
  missile.hits.add(missile.target);
  missile.hitPoint = { x: 9 };
  missile.dead = true;
  shots.update(0.1);
  const next = shots.spawn({ ...spec, z: 0.5 });
  assert.equal(missile, next);
  assert.equal(next.kind, 'bolt');
  assert.equal(next.dead, false);
  assert.equal(next.target, null);
  assert.equal(next.hitPoint, null);
  assert.equal(next.hits, null);
  assert.equal(next.pz, 0.5);
  shots.update(0.1);
  assert.equal(next.pz, 0.5);
  assert.equal(next.z, 0.4);
});

test('score stars pay once, including after a pooled star is reused', () => {
  const bullets = new EnemyBullets(new THREE.Group());
  const ship = { x: 0, y: 0, z: -0.4, active: false, present: true };
  let paid = 0;
  for (let round = 1; round <= 2; round++) {
    bullets.spawn(0, 0, -0.4, 0, 0, 0, 'rice', { force: true });
    assert.equal(bullets.cancelAll(), 1);
    const cb = { onStar() { paid++; } };
    bullets.update(0.2, ship, cb);
    assert.equal(paid, round - 1);
    bullets.update(0.2, ship, cb);
    bullets.update(0.2, ship, cb);
    assert.equal(bullets.stars.length, 0);
    assert.equal(paid, round);
  }
});

test('debris stays bounded, reuses cooled pieces and suppresses explosion lighting when requested', () => {
  const room = { surfaces: [], floorY: -1, reduceFlashes: true };
  const fx = new Fx(new THREE.Group(), room);
  const p = new THREE.Vector3();
  fx.chunks(p, fx.maxDebris + 2, 0xccff44);
  fx.lightAt(p, 2);
  fx.update(0.01);
  fx.render();
  assert.equal(fx.debrisMesh.count, fx.maxDebris);
  assert.equal(fx.light.intensity, 0);
  fx.update(5);
  fx.chunks(p, 3, 0xff0000);
  fx.render();
  assert.equal(fx.debrisMesh.count, 3);
  assert.equal(fx.freeDebris.length, fx.maxDebris - 3);
  assert.equal(fx.debris[0].color.getHex(), 0xff0000);
  assert.equal(fx.debris[0].life, 0);
  assert.deepEqual(fx.debrisMesh.instanceMatrix.updateRanges, [{ start: 0, count: 48 }]);
  fx.clear();
  assert.equal(fx.debrisMesh.count, 0);
});

test('trails recycle points and disappear after the last live sample expires', () => {
  const trail = new Trail(new THREE.Group(), { max: 5, length: 0.3 });
  const p = new THREE.Vector3();
  for (let i = 0; i < 12; i++) trail.push(p.set(i * 0.01, i * 0.01, -1), i * 0.01, true);
  trail.render();
  assert.equal(trail.geometry.drawRange.count, 24);
  assert.ok(trail.positions.every(Number.isFinite));
  trail.push(p.set(0.7, 0.1, -1), 0.15, true);
  trail.render();
  assert.equal(trail.mesh.visible, false, 'discard teleports');
  for (let i = 1; i < 5; i++) trail.push(p.set(0.7 + i * 0.001, 0.1, -1), 0.15 + i * 0.01, true);
  trail.render();
  assert.equal(trail.mesh.visible, true, 'show slow arcs');
  trail.push(p, 1, false);
  trail.render();
  assert.equal(trail.mesh.visible, false);
  assert.equal(trail.free.length, 5);
});

test('option spacing survives ring wrap and the ship remains visible during invulnerability', () => {
  const ship = new Ship(new THREE.Group(), {}, { spawn() {} }, {});
  const tmp = new THREE.Vector3();
  ship.invuln = 1.2;
  for (let i = 0; i <= 60; i++) {
    ship.pos.x = i * 0.008;
    ship.update(0.01, {}, {});
    assert.equal(ship.group.visible, true);
  }
  assert.equal(ship.vulnerable, false);
  for (let i = 0; i < 3; i++) {
    const behind = ship.pos.x - ship.optionPos(i, tmp).x;
    assert.ok(Math.abs(behind - (i + 1) * 0.06) <= 0.0051);
  }
  ship.reset();
  assert.equal(ship.optionPos(2, tmp).x, ship.pos.x);
});
