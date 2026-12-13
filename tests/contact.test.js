import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { resolveHullHits, testHull } from '../src/game/contact.js';
import { Enemy } from '../src/game/enemies.js';
import { buildDart } from '../src/game/models.js';
import { PlayerShots, Ship } from '../src/game/player.js';
import { Fx } from '../src/game/fx.js';
import { XRInput } from '../src/input/input.js';

function newTarget(z = -0.5) {
  return {
    alive: true, pos: new Vector3(0, 0, z), radius: 0.024, contacts: [],
    testShot(shot) { return testHull(shot, this); },
    damage(dmg, point) { this.contacts.push(point.clone()); },
  };
}

function across(x = 0, pierce = false) {
  const shots = new PlayerShots(new Group());
  const s = shots.spawn({ x, y: 0, z: 0, vx: 0, vy: 0, vz: -3.4, pierce });
  shots.update(0.25);
  return s;
}

test('a fast bolt ends on the first contacted hull, regardless of spawn order', () => {
  const front = newTarget(), rear = newTarget(-0.65);
  const shot = across();
  resolveHullHits(shot, [rear, front]);
  assert.equal(shot.dead, true);
  assert.equal(rear.contacts.length, 0);
  assert.equal(front.contacts.length, 1);
  assert.ok(Math.abs(shot.z + 0.476) < 1e-8);
  assert.deepEqual(front.contacts[0].toArray(), [shot.x, shot.y, shot.z]);
});

test('the hull contact stays on the surface for edge hits and start-inside shots', () => {
  for (const x of [0, 0.02, 0.03199, 0.0321]) {
    for (const start of [-0.46, -0.5]) {
      const s = across(x), target = newTarget();
      s.pz = start;
      resolveHullHits(s, [target]);
      if (x > 0.032) {
        assert.equal(s.dead, false);
        assert.equal(target.contacts.length, 0);
      } else {
        assert.equal(target.contacts.length, 1);
        assert.ok(Math.abs(target.contacts[0].distanceTo(target.pos) - target.radius) < 1e-8);
      }
    }
  }
});

test('piercing through multiple overlapping targets leaves the trajectory intact and hits each once', () => {
  const s = across(0.014, true), a = newTarget(), b = newTarget(-0.52);
  const z = s.z;
  resolveHullHits(s, [a, b]);
  resolveHullHits(s, [a, b]);
  assert.deepEqual([a.contacts.length, b.contacts.length], [1, 1]);
  assert.equal(s.z, z);
  assert.equal(s.dead, false);
  assert.equal(s.hits.size, 2);
});

test('an impact moves only the visual shell, and damage vents stop with the actor', () => {
  const game = { arena: new Group(), room: { reduceFlashes: true }, enemies: [], onEnemyDamaged() {} };
  game.fx = new Fx(game.arena, game.room);
  const enemy = new Enemy(game, buildDart(), { hp: 8, kind: 'dart' });
  const shell = enemy.model.userData.hull, paint = shell.material;
  enemy.pos.z = -0.5;
  const start = enemy.pos.clone();
  enemy.damage(enemy.hp * 0.7, new Vector3(0, 0, -0.47));
  assert.ok(shell.material.userData.paint.flash <= 0.12);
  assert.ok(enemy.model.position.z < 0);
  enemy.update(0.06);
  assert.equal(enemy.model.position.length(), 0);
  assert.equal(shell.material, paint);
  assert.deepEqual(enemy.pos, start);
  assert.ok(game.fx.live.length);
  enemy.remove();
  assert.equal(game.arena.children.includes(enemy.group), false);
  assert.equal(game.fx.live.length, 2);
});

test('a torn wing stays detached on just one fighter and reuses a bounded debris batch', () => {
  const game = { arena: new Group(), room: { surfaces: [], floorY: -1 }, enemies: [], onEnemyDamaged() {} };
  const fx = game.fx = new Fx(game.arena, game.room);
  const fighter = () => new Enemy(game, buildDart(), { hp: 10, kind: 'dart' });
  const sibling = fighter(), enemy = fighter();
  const { hull, glow, fracture } = enemy.model.userData;
  const intact = sibling.model.userData;
  assert.equal(hull.geometry, intact.hull.geometry);
  enemy.damage(enemy.hp * 0.7, new Vector3(0, 0, 0.03));
  const batch = fx.panels.get(fracture);
  fx.shedWing(enemy);
  assert.equal(batch.pieces.length, 1);
  assert.ok(fracture.center.x < 0);
  assert.equal(hull.geometry.drawRange.count + fracture.wing.attributes.position.count,
    intact.hull.geometry.attributes.position.count);
  assert.ok(glow.geometry.drawRange.count < intact.glow.geometry.attributes.position.count);
  assert.equal(fighter().model.userData.hull.geometry, intact.hull.geometry);
  for (let i = 0; i < 8; i++) fx.shedWing(fighter());
  fx.render();
  assert.equal(batch.mesh.count, 6);
  assert.equal(fx.panels.size, 1);
  const cached = [...batch.pieces];
  fx.update(0.8);
  fx.render();
  assert.equal(batch.mesh.visible, false);
  fx.shedWing(fighter());
  assert.ok(cached.includes(batch.pieces[0]));
  fx.clear();
  assert.equal(batch.pieces.length, 0);
  assert.equal(batch.free.length, 6);
  assert.equal(batch.mesh.count, 0);
});

test('smouldering panels inherit momentum and never reignite after a clear', () => {
  const fx = new Fx(new Group(), { surfaces: [], floorY: -1, reduceFlashes: true });
  fx.chunks(new Vector3(), 6, 0x777777, 0.007, 0, new Vector3(0.6, 0, 0));
  assert.equal(fx.debris.filter(d => d.plate).length, 2);
  fx.update(0.07);
  assert.ok(fx.debris.every(d => d.x > 0));
  assert.ok(fx.live.length);
  fx.clear();
  fx.chunks(new Vector3(), 2, 0xff00ff);
  fx.update(0.3);
  assert.equal(fx.live.length, 0);
  assert.ok(fx.debris.every(d => !d.plate && !d.smolder));
});

test('the hangar switches shells without changing the grip, collision marker or shot origins', () => {
  const arena = new Group();
  const shots = new PlayerShots(arena);
  const ship = new Ship(arena, shots, { spawn() {} }, { play() {} });
  const { group, core, aim } = ship;
  const count = group.children.length;
  assert.equal(ship.craft, 'kestrel');
  const volley = type => {
    ship.selectCraft(type);
    ship.reset();
    ship.held = true;
    ship.update(1 / 90, { trigger: true }, { firing: true });
    assert.equal(ship.model.userData.hull.geometry.userData.bake, type);
    assert.equal(group.children.length, count);
    assert.equal(core.parent, group);
    assert.equal(aim.parent, group);
    assert.ok(ship.trails.every(t => t.mesh.material.uniforms.uColor.value.r === ship.airframe.exhaust[0]));
    const result = shots.live.map(s => [s.x, s.y, s.z, s.vx, s.vy, s.vz, s.radius, s.dmg]);
    shots.clear();
    return result;
  };
  const a = volley('kestrel');
  assert.equal(a.length, 2);
  assert.deepEqual(volley('lancet'), a);
  ship.selectCraft('invalid');
  assert.equal(ship.craft, 'lancet');
  assert.deepEqual(volley('kestrel'), a);
});

test('a shield fracture starts on the incoming side and clears without granting extra protection', () => {
  const s = new Ship(new Group(), {}, { spawn() {} }, {});
  s.group.rotation.y = 0.72;
  s.shield = true;
  s.update(0.016, {}, {});
  const dir = new Vector3(1, 0, -1).normalize();
  s.breakShield(dir);
  const u = s.shieldMat.uniforms;
  assert.equal(s.shield, false);
  const source = u.uSource.value.clone().applyQuaternion(s.shieldMesh.quaternion).applyQuaternion(s.quat);
  assert.ok(source.distanceTo(dir) < 1e-7);
  assert.equal(u.uRipple.value, 1);
  s.update(0.2, {}, {});
  assert.equal(s.shieldMesh.visible, false);
  assert.equal(u.uRipple.value, 0);
});

test('a firing tick cannot interrupt hit feedback on the same controller', () => {
  const xr = new XRInput({});
  const left = [], right = [];
  const link = () => {
    xr.sources.left = { gamepad: { hapticActuators: [{ pulse: v => left.push(v) }] } };
    xr.sources.right = { gamepad: { vibrationActuator: {
      playEffect: (_, options) => right.push(options.strongMagnitude),
    } } };
  };
  link();
  xr.haptic('left', 0.32, 500);
  xr.haptic('both', 0.09, 9);
  xr.haptic('both', 0.9, 500);
  xr.haptic('right', 0.16, 17);
  assert.deepEqual(left, [0.32, 0.9]);
  assert.deepEqual(right, [0.09, 0.9]);
  xr.hands.right.pulseUntil = 0;
  xr.haptic('right', 0.09, 9);
  assert.deepEqual(right, [0.09, 0.9, 0.09]);
  xr.reset();
  link();
  xr.haptic('left', 0.09, 9);
  assert.deepEqual(left, [0.32, 0.9, 0.09]);
});
