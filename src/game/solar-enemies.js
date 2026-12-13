import * as THREE from 'three';
import { sunbeams } from './sunbeams.js';
import { TAU, clamp, easeInOutCubic } from '../engine/math.js';
import { SHAPE } from '../engine/billboards.js';
import { Enemy, pace } from './enemies.js';
import { ModelBuilder, getGlowMaterial, talon, eye } from './models.js';
import { COLORS } from './fx.js';
import { cone, dirTo } from './patterns.js';

// Solar craft face their target along local +Z. Their gilded blades bracket a
// violet power cell. A contracting ring cues every aimed volley.
const INDIGO = 0x373368, BRASS = 0xd48332, SUN = 0xffc33f, ICE = 0xb39aff;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

let cinderBody, solarBody, corona;
const gilded = { edge: 0xffdc96, shell: BRASS, inner: 0x793d21, vein: SUN };
const lapis = { edge: 0x9290d6, shell: INDIGO, inner: 0x201936, vein: ICE };

export function cinderModel() {
  if (!cinderBody) {
    const b = new ModelBuilder();
    // The hooked ends of two long sickles close around the glowing receiver.
    b.add(new THREE.IcosahedronGeometry(0.029), INDIGO, { scale: [1, 0.82, 1.55] });
    eye(b, 0.039, 0.016, SUN, 8);
    for (const a of [0, PI]) {
      // Local +Y of each fold faces the player after the quarter turn.
      const mount = { rot: [PI / 2, a, 0] };
      talon(b, [[12, 1, -12, 10, 10], [33, 8, -24, 7, 10], [61, 11, -34, -9, 7],
        [87, 5, -35, -18, 5], [104, -7, -25, -24, 0.4]], gilded, mount);
      talon(b, [[13, -5, -15, 6, 7], [30, 1, -39, -12, 11], [60, 0, -46, -29, 8],
        [89, -7, -42, -36, 3], [103, -8, -31, -30, 0.5]], lapis, mount);
      talon(b, [[10, 1, 2, 19, 6], [34, 6, 14, 36, 6], [52, 6, 36, 45, 3],
        [63, 1, 56, 57, 0.5]], gilded, mount);
    }
    cinderBody = b.factory({ bake: 'cinder', uvDensity: 10, metalness: 0.52, roughness: 0.32 });
  }
  return cinderBody();
}

export function solarchModel() {
  if (!solarBody) {
    const body = new ModelBuilder();
    body.add(new THREE.IcosahedronGeometry(0.083, 1), INDIGO);
    body.add(new THREE.TorusGeometry(0.077, 0.011, 5, 16), BRASS, { pos: [0, 0, 0.028] });
    body.add(new THREE.TorusGeometry(0.041, 0.012, 5, 12), INDIGO, { pos: [0, 0, 0.074] });
    body.add(new THREE.TorusGeometry(0.039, 0.003, 4, 12), ICE, { glow: true, pos: [0, 0, 0.086] });
    eye(body, 0.094, 0.029, SUN, 12);
    solarBody = body.factory({ bake: 'solarch', uvDensity: 6 });

    // The alternating lengths leave a distinct six-point silhouette in motion.
    const rays = new ModelBuilder();
    for (let i = 0; i < 12; i++) {
      const mount = { rot: [PI / 2, i * TAU / 12, 0] };
      talon(rays, [[61, 2, -12, 14, 13], [93, 13, -25, 20, 19], [129, 15, -9, 33, 15],
        [163, -3, 25, 26, 0.5]], lapis, mount);
      const profile = i % 2 === 0
        ? [[78, -4, -9, 18, 14], [120, 12, -15, 28, 14], [169, 28, -29, 10, 13],
          [216, 13, -41, -25, 6], [233, -6, -55, -54, 0.5]]
        : [[75, -4, -12, 18, 12], [117, 14, -18, 16, 15], [150, 21, -14, 5, 7],
          [184, 15, -22, -21, 0.5]];
      talon(rays, profile, gilded, mount);
    }
    corona = rays.factory({ bake: 'corona', uvDensity: 6, metalness: 0.54, roughness: 0.31 });
  }
  const body = solarBody();
  const crown = corona();
  // This one small buffer is local to the encounter. Its draw range is the
  // remaining health, so it must never affect another spawn.
  const meter = new THREE.RingGeometry(0.058, 0.066, 48, 1, PI * 0.5);
  const colors = new Float32Array(meter.attributes.position.count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set(COLORS.amber, i);
  meter.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const gauge = new THREE.Mesh(meter, getGlowMaterial());
  gauge.position.z = 0.071;
  body.add(crown, gauge);
  return { body, crown, meter };
}

function* charge(e, duration, size, tilt) {
  const g = e.game;
  e.charge = 0;
  e.charging = duration;
  g.fx.spawn({ x: e.pos.x, y: e.pos.y, z: e.pos.z + e.radius,
    size, size1: size * 0.27, life: duration, alpha: 0.95,
    color: COLORS.amber, color1: COLORS.white, shape: SHAPE.RING });
  // The two inbound streaks sit on the exact axis of the next row, including
  // the Solarch's diagonal shots. Both use the existing effects batch.
  for (const sign of [-1, 1]) {
    const dx = Math.cos(tilt) * sign * size, dy = Math.sin(tilt) * sign * size;
    g.fx.spawn({ x: e.pos.x + dx * 0.8, y: e.pos.y + dy * 0.8, z: e.pos.z + e.radius,
      vx: -dx * 0.65 / duration, vy: -dy * 0.65 / duration, stretch: 0.19,
      size: 0.032, size1: 0.016, life: duration, shape: SHAPE.SPARK, color: COLORS.amber });
  }
  g.sfx.play('laserCharge', g.worldPos(e.pos), { rate: 1.45, vol: 0.36, minGap: 0.26 });
  yield duration;
  e.charging = 0;
  e.charge = 0;
}

// Bolts from the two wing tips cross on the way to a row of equally spaced
// points through the original ship position. All arrive on the same beat:
// step out of the row or deflect the centre. There is no homing after release.
function scissor(e, tilt, count, radius, flight) {
  const g = e.game;
  if (e.pos.distanceToSquared(g.ship.pos) < 0.32 ** 2) return;
  const axis = V(Math.cos(tilt), Math.sin(tilt), 0);
  const start = V(), velocity = V();
  for (let i = -count; i <= count; i++) {
    start.copy(e.pos).addScaledVector(axis, -Math.sign(i) * radius);
    velocity.copy(g.ship.pos).addScaledVector(axis, i * 0.067).sub(start).multiplyScalar(1 / flight);
    g.bullets.spawn(start.x, start.y, start.z, velocity.x, velocity.y, velocity.z,
      i === 0 ? 'large' : 'amber', { force: i === 0, color: COLORS.amber });
  }
  g.fx.ring(e.pos, radius * 2, COLORS.amber, 0.25);
  g.sfx.play('enemyShotBig', g.worldPos(e.pos), { vol: 0.64, minGap: 0.08 });
}

export function spawnCinder(g, from, station, { turn = 1, rounds = 3, delay = 0, drop = false, lead = false } = {}) {
  // The lead craft has enough armour to demonstrate its shot even against a
  // seasoned pilot arriving with option drones from the first stage.
  const e = new Enemy(g, cinderModel(), { kind: 'cinder', hp: lead ? 120 : 60,
    score: lead ? 1800 : 1150, radius: lead ? 0.052 : 0.044, explodeScale: 1.9 });
  e.pos.copy(from);
  e.faceVel = false;
  e.faceShip = true;
  e.dropCapsule = drop;
  e.cancelRadius = lead ? 0.14 : 0.25;
  e.charge = 0;
  e.tick = dt => {
    if (e.charging) e.charge = Math.min(1, e.charge + dt / e.charging);
    e.model.scale.set(1 - 0.28 * e.charge, 1 + 0.32 * e.charge, 1);
    if (lead) e.model.scale.multiplyScalar(1.2);
  };
  e.run((function* () {
    const travel = 1.2 + delay;
    e.moveTo(station, travel);
    yield travel;
    // A quarter orbit and a matching quarter roll between volleys. The
    // silhouette goes from broadside to edge-on, cueing a vertical volley.
    const angle = Math.atan2(station.y - 0.16, station.x);
    for (let i = 0; i < rounds; i++) {
      if (i) {
        const base = (i - 1) * PI * 0.5 * turn;
        const begin = e.pos.clone();
        const duration = 1.45 * pace();
        const startTime = e.t;
        e.mover = () => {
          const t = easeInOutCubic(clamp((e.t - startTime) / duration, 0, 1));
          const roll = base + t * PI * 0.5 * turn;
          e.model.rotation.z = roll;
          e.pos.set(0.51 * Math.cos(angle + roll), 0.16 + 0.31 * Math.sin(angle + roll), station.z);
          e.pos.lerp(begin, 1 - t);
        };
        yield duration;
        e.mover = null;
      }
      const tilt = i * turn * PI * 0.5;
      e.model.rotation.z = tilt;
      yield* charge(e, 0.71, lead ? 0.3 : 0.25, tilt);
      scissor(e, tilt, 4, 0.065, 1.55);
      yield 0.42;
    }
    e.moveTo(from, 1.1, easeInOutCubic, () => e.remove());
  })());
  return e;
}

// A broad wheel of slow violet embers. Gaps alternate between adjacent
// spokes while the brighter amber volley is charging.
function wheel(e, phase, reverse) {
  const g = e.game, p = e.pos;
  const axis = dirTo(p, g.ship.pos);
  for (const [radius, count] of [[0.15, 9], [0.29, 16]]) {
    for (const d of cone(axis, count, radius, phase)) {
      g.bullets.spawn(p.x, p.y, p.z, d.x * 0.52, d.y * 0.52, d.z * 0.52, 'violet',
        { turnAxis: axis, turn: reverse ? -0.56 : 0.56, life: 5 });
    }
  }
  g.sfx.play('enemyShot', g.worldPos(p), { vol: 0.42 });
}

export function spawnSolarch(g, from) {
  const { body, crown, meter } = solarchModel();
  const e = new Enemy(g, body, { kind: 'solarch', hp: 1050, score: 12500, radius: 0.091, explodeScale: 4.2 });
  e.pos.copy(from);
  e.faceVel = false;
  e.faceShip = true;
  e.dropCapsule = true;
  e.cancelRadius = 0.95;
  e.charge = 0;
  e.phase = 'dawn';
  e.onRemove = () => meter.dispose();
  e.tick = dt => {
    if (e.charging) e.charge = Math.min(1, e.charge + dt / e.charging);
    const turn = e.phase === 'eclipse' ? -1 : 1;
    crown.rotation.z += dt * turn * (0.56 + 2.8 * e.charge);
    crown.scale.setScalar(1 - e.charge * 0.21);
    meter.setDrawRange(0, Math.ceil(e.hp / e.maxHp * 48) * 6);
  };
  e.moveTo(V(0, 0.22, -1.2), 2.1);
  e.run((function* () {
    yield 2.1;
    for (let beat = 0; beat < 12; beat++) {
      if (e.phase === 'dawn' && (e.hp <= e.maxHp * 0.54 || beat >= 4)) {
        e.phase = 'eclipse';
        g.fx.ring(e.pos, 0.72, COLORS.violet, 0.92);
        g.sfx.play('armorBreak', g.worldPos(e.pos), { vol: 0.75 });
        g._hintOnce('solarch-turn', 'CROWN REVERSED  —  DODGE THE CROSS', 2.4);
        sunbeams(g, e.pos, 0, e, { cross: true, warn: 1.4 });
        yield 2.2;
      }
      const eclipse = e.phase === 'eclipse';
      wheel(e, beat * 0.45, eclipse);
      yield 0.55;
      const tilt = beat * PI * 0.25;
      yield* charge(e, 0.78, 0.57, tilt);
      scissor(e, tilt, 6, 0.14, 1.8);
      if (eclipse) {
        yield* charge(e, 0.5, 0.45, tilt + PI * 0.5);
        scissor(e, tilt + PI * 0.5, 5, 0.14, 1.8);
      }
      yield 0.3;
      const a = (beat + 1) * 2.4;
      const travel = 1.7 * pace();
      e.moveTo(V(Math.cos(a) * 0.43, 0.17 + Math.sin(a) * 0.23, -1.1 - 0.17 * Math.cos(2 * a)), travel);
      yield travel;
    }
    e.moveTo(from, 1.6, easeInOutCubic, () => e.remove());
  })());
  return e;
}
