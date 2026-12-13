import * as THREE from 'three';
import { sunbeams } from './sunbeams.js';
import { TAU, clamp, easeInOutCubic } from '../engine/math.js';
import { SHAPE } from '../engine/billboards.js';
import { Enemy, pace } from './enemies.js';
import { ModelBuilder, getGlowMaterial } from './models.js';
import { COLORS } from './fx.js';
import { cone, dirTo } from './patterns.js';

// Solar craft face their target along local +Z. Their gilded blades bracket a
// violet power cell. A contracting ring cues every aimed volley.
const INDIGO = 0x373368, BRASS = 0xd48332, SUN = 0xffc33f, ICE = 0xb39aff;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

let cinderBody, solarBody, corona;
function cinderModel() {
  if (!cinderBody) {
    const b = new ModelBuilder();
    // The hooked ends of two long sickles close around the glowing receiver.
    b.add(new THREE.OctahedronGeometry(0.033), INDIGO, { scale: [1, 0.82, 1.55] });
    b.add(new THREE.TorusGeometry(0.023, 0.004, 4, 10), BRASS, { pos: [0, 0, 0.026] });
    b.add(new THREE.OctahedronGeometry(0.014), SUN, { glow: true, pos: [0, 0, 0.045] });
    for (const s of [-1, 1]) {
      const blade = (x, y, z, length, width, angle, color, glow = false) => {
        b.add(new THREE.OctahedronGeometry(1), color, {
          pos: [x * s, y * s, z], scale: [length, width, width], rot: [0, 0, angle], glow,
        });
      };
      blade(0.043, 0.014, 0, 0.056, 0.015, 0.36, BRASS);
      blade(0.05, 0.009, 0.011, 0.051, 0.006, 0.36, SUN, true);
      blade(0.059, 0.035, -0.005, 0.046, 0.013, -0.15, INDIGO);
      blade(0.051, 0.042, 0.008, 0.035, 0.004, -0.18, ICE, true);
      blade(0.031, -0.023, 0, 0.039, 0.009, -0.78, BRASS);
      blade(0.031, -0.02, 0.009, 0.03, 0.004, -0.78, ICE, true);
    }
    cinderBody = b.factory();
  }
  return cinderBody();
}

function solarchModel() {
  if (!solarBody) {
    const body = new ModelBuilder();
    body.add(new THREE.IcosahedronGeometry(0.083, 1), INDIGO);
    body.add(new THREE.TorusGeometry(0.077, 0.011, 5, 16), BRASS, { pos: [0, 0, 0.028] });
    body.add(new THREE.TorusGeometry(0.041, 0.012, 5, 12), INDIGO, { pos: [0, 0, 0.074] });
    body.add(new THREE.TorusGeometry(0.039, 0.003, 4, 12), ICE, { glow: true, pos: [0, 0, 0.086] });
    body.add(new THREE.OctahedronGeometry(0.032), SUN, { glow: true, pos: [0, 0, 0.085] });
    body.add(new THREE.OctahedronGeometry(0.022), 0xfff3ce, { glow: true, pos: [0, 0, 0.109] });
    solarBody = body.factory({ uvDensity: 6 });

    // A pinwheel corona rotates independently of the central collider.
    const rays = new ModelBuilder();
    for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12, long = i % 2 === 0;
      const part = (r, z, len, width, turn, paint, glow = false) => {
        rays.add(new THREE.OctahedronGeometry(1), paint, {
          pos: [Math.cos(a) * r, Math.sin(a) * r, z],
          scale: [len, width, width], rot: [0, 0, a + turn], glow,
        });
      };
      part(0.113, 0, 0.052, 0.024, -0.28, INDIGO);
      part(0.098, 0.022, 0.018, 0.009, -0.28, ICE, true);
      part(0.148, 0.009, long ? 0.088 : 0.036, 0.018, 0.4, BRASS);
      part(0.159, 0.026, long ? 0.076 : 0.027, 0.006, 0.4, SUN, true);
    }
    corona = rays.factory({ uvDensity: 6 });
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
