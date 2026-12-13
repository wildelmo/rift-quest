import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { cinderModel, solarchModel } from '../src/game/solar-enemies.js';
import { hullLighting } from '../tools/hull-lighting.js';
import {
  buildPlayerShip, buildDart, buildBloom, buildLancer, buildCarrier, buildMine,
  miteGeometries, gyreShell, gyreCore, gyrePod, gyreEmitter, gyreFins, buildOption, setFlash,
} from '../src/game/models.js';

test('repeat spawns share buffers and materials but animate and flash independently', () => {
  for (const make of [buildDart, buildBloom, buildLancer, buildCarrier, buildMine, gyrePod]) {
    const a = make(), b = make();
    const hull = a.userData.hull, sibling = b.userData.hull;
    const paint = hull.material;
    assert.notEqual(hull, sibling);
    assert.equal(hull.geometry, sibling.geometry);
    assert.equal(a.userData.glow.geometry, b.userData.glow.geometry);
    assert.equal(paint, sibling.material);
    a.userData.glow.visible = false;
    assert.equal(b.userData.glow.visible, true);
    setFlash(hull, 0.85);
    assert.notEqual(hull.material, sibling.material);
    assert.equal(sibling.material, paint);
    setFlash(hull, 0);
    assert.equal(hull.material, paint);
  }
  const a = buildBloom(), b = buildBloom();
  a.userData.petals.rotation.z = 1.4;
  assert.equal(b.userData.petals.rotation.z, 0);
  assert.equal(a.userData.petals.userData.hull.geometry, b.userData.petals.userData.hull.geometry);
});

test('different attack patterns and mine beam counts retain their own silhouettes', () => {
  const variants = [buildDart(), buildDart('hornet'), buildDart('wraith')];
  const positions = variants.map(model => model.userData.hull.geometry.attributes.position.array);
  assert.notDeepEqual(positions[0], positions[1]);
  assert.notDeepEqual(positions[1], positions[2]);
  assert.notDeepEqual(positions[2], positions[0]);
  assert.ok(buildMine(4).userData.glow.geometry.attributes.position.count >
    buildMine(2).userData.glow.geometry.attributes.position.count);
});

test('common ship meshes stay within their draw and triangle limits', () => {
  function triangles(geo) {
    return (geo.index?.count ?? geo.attributes.position.count) / 3;
  }
  for (const [name, model, limit, draws] of [
    ['kestrel', buildPlayerShip(), 2000, 2],
    ['lancet', buildPlayerShip('lancet'), 2000, 2],
    ['dart', buildDart(), 550, 2],
    ['bloom', buildBloom(), 800, 4],
    ['lancer', buildLancer(), 850, 2],
    ['carrier', buildCarrier(), 1200, 2],
    ['mine', buildMine(), 350, 2],
    ['cinder', cinderModel(), 400, 2],
    ['solarch', solarchModel().body, 1600, 5],
  ]) {
    let calls = 0, count = 0;
    model.traverse(obj => {
      if (!obj.isMesh) return;
      count += triangles(obj.geometry);
      calls++;
    });
    assert.equal(calls, draws, name);
    assert.ok(count > 0 && count <= limit, name + ' rendered ' + count + ' triangles');
  }
  const { hull, glow } = miteGeometries();
  assert.ok(triangles(hull) + triangles(glow) <= 90, 'swarm mesh must stay small at high counts');
});

test('baked hull lighting pairs one byte per painted vertex without changing the source model', () => {
  const player = buildPlayerShip().userData.hull.geometry;
  const original = player.attributes.color.array.slice();
  const baked = hullLighting();
  assert.deepEqual(player.attributes.color.array, original);
  for (const craft of [buildPlayerShip(), buildPlayerShip('lancet'), buildDart(), buildDart('hornet'), buildDart('wraith'),
    buildBloom(), buildLancer(), buildCarrier(), cinderModel(), solarchModel().body, buildOption(),
    gyrePod(), gyreEmitter(), gyreFins()]) {
    craft.traverse(obj => {
      // The unlit health gauge is a ring and has normals too.
      if (!obj.material?.isMeshStandardMaterial) return;
      const geo = obj.geometry;
      const name = geo.userData.bake;
      assert.ok(baked[name], 'missing lighting for ' + name);
      const exposure = Buffer.from(baked[name], 'base64');
      assert.equal(exposure.length, geo.attributes.color.count);
      assert.ok(Math.min(...exposure) > 0 && Math.min(...exposure) < 160);
      assert.equal(Math.max(...exposure), 255);
    });
  }
});

test('the Gyre cap hides the core until it detaches, then leaves a clear sightline', () => {
  const { shell, cap } = gyreShell();
  const core = gyreCore();
  const ray = new THREE.Raycaster(new THREE.Vector3(0.003, 0.002, 1), new THREE.Vector3(0, 0, -1));
  const nearest = (...parts) => ray.intersectObjects(parts, true)[0]?.object.parent;
  assert.equal(nearest(shell, cap, core), cap);
  assert.equal(nearest(shell, core), core);
});
