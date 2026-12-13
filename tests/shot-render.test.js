import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { SHAPE } from '../src/engine/billboards.js';
import { PlayerShots, SHIP } from '../src/game/player.js';

const bolt = { x: 0, y: 0, z: -0.5, vx: 0, vy: 0, vz: -SHIP.boltSpeed };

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
