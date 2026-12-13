import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SHAPE } from '../src/engine/billboards.js';
import { PlayerShots, SHIP } from '../src/game/player.js';
import { EnemyBullets } from '../src/game/bullets.js';

const bolt = { x: 0, y: 0, z: -0.5, vx: 0, vy: 0, vz: -SHIP.boltSpeed };

test('XR shows dim cues only along the ship sightline and clears them on mode changes', () => {
  const bullets = new EnemyBullets(new THREE.Group());
  bullets.headPos.set(0, 0, 0.4);
  const ship = { x: 0, y: 0, z: 0, present: true, active: true };
  // In front of the ship, behind it and well off to the side.
  for (const [x, z] of [[0, 0.22], [0, -0.5], [1, -0.5]]) {
    bullets.spawn(x, 0, z, 0, 0, 0.3, 'large', { force: true });
  }
  bullets.render(ship, true);
  const cue = bullets.hidden;
  assert.equal(cue.geometry.instanceCount, 1);
  assert.equal(cue.geometry.getAttribute('aPos').getZ(0), -0.5);
  assert.equal(cue.material.depthFunc, THREE.GreaterDepth);
  assert.equal(cue.material.depthWrite, false);
  assert.ok(cue.geometry.getAttribute('aColor').getW(0) < 1);
  assert.ok(cue.mesh.renderOrder < bullets.sprites.mesh.renderOrder);
  assert.equal(bullets.sprites.geometry.instanceCount, 3);
  bullets.render(ship, false);
  assert.equal(cue.mesh.visible, false);
  bullets.render({ ...ship, present: false }, true);
  assert.equal(cue.geometry.instanceCount, 0);
  assert.equal(bullets.count, 3);
});

test('the final visible streak meets the contact point for one frame', () => {
  const shots = new PlayerShots(new THREE.Group());
  const s = shots.spawn(bolt);
  const geometry = shots.sprites.geometry;
  shots.update(1 / 60);
  // A collision replaces the end of the swept segment with the surface point.
  s.dead = true;
  s.x = 0.002;
  s.z = -0.528;
  shots.render();
  const pos = geometry.getAttribute('aPos');
  assert.equal(geometry.instanceCount, 1);
  assert.equal(pos.getX(0), Math.fround(s.x));
  assert.equal(pos.getZ(0), Math.fround(s.z));
  shots.update(1 / 60);
  shots.render();
  assert.equal(geometry.instanceCount, 0);
  assert.equal(shots.sprites.mesh.visible, false);
});

test('pooled shots reset their silhouette and grow a bounded wake from launch', () => {
  const shots = new PlayerShots(new THREE.Group());
  const params = shots.sprites.geometry.getAttribute('aParams');
  const seeker = shots.spawn({ ...bolt, kind: 'missile' });
  shots.render();
  assert.equal(params.getZ(0), SHAPE.SEEKER);
  assert.equal(params.getW(0), 0);
  shots.clear();
  const s = shots.spawn(bolt);
  assert.equal(s, seeker);
  shots.update(1 / 120);
  shots.render();
  assert.equal(params.getZ(0), SHAPE.STREAK);
  assert.equal(params.getW(0), Math.fround(s.age));
  shots.update(1 / 30);
  shots.render();
  assert.equal(params.getW(0), Math.fround(s.length / SHIP.boltSpeed));
  assert.equal(s.vz, bolt.vz);
});
