import { BoxGeometry, DodecahedronGeometry, TorusGeometry } from 'three';
import { launch, v, gate, rake, centre } from './flight.js';
import { Enemy, showPickupThroughHull } from '../enemies.js';
import { ModelBuilder } from '../models.js';
import { bulletSpeed } from '../bullets.js';
import { COLORS } from '../fx.js';
import { sunbeams } from '../sunbeams.js';

const { sin, cos, PI } = Math;
const VERTICAL = PI / 2;
let buildRock, buildPod;

function debris(g, s, y, size) {
  if (!buildRock) {
    const b = new ModelBuilder();
    b.add(new DodecahedronGeometry(0.083, 1), 0x856455, { scale: [1, 0.8, 1.22] });
    // Irregular rocky outcrops with exposed veins of hot ore.
    for (let i = 0; i < 18; i++) {
      const r = 0.02 + 0.017 * (1 + sin(i * 2));
      const pos = [0.062 * cos(i * 2.4), 0.046 * sin(i * 2.4), 0.057 * cos(i)];
      b.add(new DodecahedronGeometry(r), i % 2 ? 0x473c41 : 0xba8970, { pos, rot: [i, 0, i] });
      if (i % 3 === 1) b.add(new BoxGeometry(r * 2.2, 0.006, 0.009), 0xff6325, { pos, rot: [0, i, i], glow: true });
    }
    buildRock = b.factory({ metalness: 0.15, roughness: 0.96 });
  }
  const rock = new Enemy(g, buildRock(), { hp: 34 * size, radius: size * 0.078, kind: 'rock', score: 900 });
  rock.model.scale.setScalar(size);
  rock.faceVel = false;
  rock.cancelRadius = 0.19;
  rock.pos.set(s * 0.53, y, -1.38);
  // Pass wide of the marked gap. Peel out to the sides before the headset.
  rock.followPath([rock.pos.clone(), v(s * 0.38, y, -0.71), v(s * 0.29, y, -0.12),
    v(s * 0.71, y + 0.11, 0.15)], 3.85, { done: () => rock.remove() });
  rock.tick = () => { rock.model.rotation.set(rock.t, s * rock.t * 0.81, y + rock.t * 0.38); };
}

function lifeboat() {
  if (!buildPod) {
    const b = new ModelBuilder();
    b.add(new BoxGeometry(0.053, 0.064, 0.084), 0xe1edf3);
    b.add(new BoxGeometry(0.049, 0.052, 0.018), 0x0b2131, { pos: [0, 0, 0.041] });
    b.add(new BoxGeometry(0.014, 0.046, 0.072), 0xff922d, { pos: [0.033, 0, 0], mirrorX: true });
    for (const a of [0, VERTICAL]) {
      b.add(new BoxGeometry(0.012, 0.04, 0.003), 0x47ff98, { pos: [0, 0, 0.052], rot: [0, 0, a], glow: true });
    }
    for (let i = 0; i < 4; i++) {
      b.add(new TorusGeometry(0.059, 0.003, 4, 12, 1.24), 0x58ffae,
        { glow: true, rot: [0, 0, i * VERTICAL + 0.16] });
    }
    buildPod = b.factory();
  }
  return buildPod();
}

// Travel in the opening at exactly the gate speed on every difficulty.
// A short catch window at the hand plane allows a late lateral correction.
class Rescue {
  constructor(g, route, angle, gap, offset, speed) {
    this.game = g;
    this.group = lifeboat();
    if (g.options?.xr) showPickupThroughHull(this.group);
    this.pos = this.group.position.set(cos(angle) * gap - sin(angle) * offset,
      sin(angle) * gap + cos(angle) * offset, -1.34);
    this.speed = speed * bulletSpeed();
    this.t = 0;
    this.alive = true;
    this.route = route;
    g.arena.add(this.group);
    g.pickups.push(this);
    g.sfx.play('drop', g.worldPos(this.pos), { vol: 0.72, rate: 0.79 });
  }

  update(dt) {
    const g = this.game, ship = g.ship;
    this.t += dt;
    const z = -1.34 + this.t * this.speed;
    this.pos.z = Math.min(z, -0.028);
    this.group.rotation.z = 0.11 * sin(this.t * 4);
    this.group.userData.glow.scale.setScalar(1 + 0.064 * sin(this.t * 9));
    const d = Math.hypot(ship.pos.x - this.pos.x, ship.pos.y - this.pos.y);
    if (this.route.closed) {
      this.alive = false;
      g.arena.remove(this.group);
      return;
    }
    if (ship.active && d < 0.073 && this.pos.z >= Math.min(-0.028, ship.pos.z - 0.1)) {
      const count = ++this.route.saved;
      const shield = count % 3 === 0 && !ship.shield;
      if (shield) ship.shield = true;
      g.stats.rescued++;
      g.addScore(count % 3 === 0 ? 12000 : 4000);
      g.fx.ring(this.pos, 0.15, COLORS.green, 0.44);
      g.bullets.cancelRadius(this.pos.x, this.pos.y, this.pos.z, 0.19);
      g.hud.popup(shield ? 'RESCUE + SHIELD' : count % 3 === 0 ? 'RESCUE +12,000' : 'RESCUE +4,000', this.pos.clone(), '#71ffb7', '#127b62');
      g.sfx.play(shield ? 'shield' : 'powerup', null, { vol: 0.77, rate: 0.91 + count % 3 * 0.11 });
      g.haptic(0.43, 76);
    } else if (z < 0.34) return;
    this.alive = false;
    g.arena.remove(this.group);
  }
}

// The extraction clock always runs to completion. Each rescue route
// has a fixed total and the third, sixth, ... rescue can restore a shield.
function transit(name, duration, brief, period, draw) {
  return [name, function* (g) {
    yield* launch(g, name, brief);
    yield 2.5;
    const route = { saved: 0 };
    g.stats.rescued ??= 0;
    const total = Math.floor(duration * 2 / period);
    for (let i = 0; i < duration * 2; i++) {
      const left = duration - Math.floor(i / 2);
      if (!(i % 2)) g.hud.showHint('RESCUED ' + route.saved + '/' + total + '  ·  EXTRACTION ' + left + 's', 1.15);
      if (left === 5 && !(i % 2)) g.sfx.play('ui', null, { vol: 0.65 });
      const round = Math.floor(i / period);
      draw(g, i, i % period, round, round < total ? route : null);
      yield 0.5;
    }
    route.closed = true;
    g.addScore(30000);
    g.hud.showHint('CREW ABOARD  ' + route.saved + ' / ' + total, 3);
  }];
}

export const drift = {
  name: 'Drift Belt', song: 'drift', tint: [0xffd997, 0x69a5f7], timed: true,
  brief: 'Catch green rescue pods in the gaps. Every third rescue can restore a shield. Survive until extraction.',
  waves: [
    transit('LIFE SIGNALS', 32, 'CATCH THE GREEN PODS IN THE GAPS', 8, (g, i, j, k, route) => {
      const s = k % 2 ? -1 : 1;
      const gap = 0.21 * sin(i * 0.35), offset = s * (0.24 - j * 0.12);
      if (j < 5) gate(g, 0, gap, offset, 'amber');
      if (j === 2 && route) new Rescue(g, route, 0, gap, offset, 0.47);
      if (j === 5) debris(g, s, 0.16 * s, 0.87);
    }),
    transit('SHEAR ZONE', 38, 'SAVE THREE FOR A SHIELD  ·  DODGE THE LINE', 12, (g, i, j, k, route) => {
      const s = k % 2 ? 1 : -1;
      const gap = 0.16 * cos(i * 0.25), offset = s * (0.3 - j * 0.12);
      if (j < 6) gate(g, VERTICAL, gap, offset, 'violet');
      if (j === 2 && route) new Rescue(g, route, VERTICAL, gap, offset, 0.47);
      if (j === 6) sunbeams(g, centre(), s * 0.38, null, { warn: 1.6 });
      if (j === 9) debris(g, -s, -0.09, 1.18);
      if (j === 10) rake(g, centre(), g.ship.pos, VERTICAL, 9, 1.05);
    }),
    transit('ESCAPE VECTOR', 44, 'FOLLOW THE TURN  ·  BREAK THE ROCKS', 10, (g, i, j, k, route) => {
      const angle = k * PI / 4, gap = sin(i * 0.28) * 0.17, offset = j * 0.095 - 0.24;
      if (j < 6) gate(g, angle, gap, offset, k % 2 ? 'amber' : 'medium', 0.53);
      if (j === 3 && route) new Rescue(g, route, angle, gap, offset, 0.53);
      if (j === 0 || j === 5) debris(g, j ? -1 : 1, 0.17 * sin(k + j), j ? 1.04 : 0.71);
      if (j === 7) rake(g, centre(), g.ship.pos, angle + VERTICAL);
    }),
  ],
};
