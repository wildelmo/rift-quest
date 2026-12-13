import * as THREE from 'three';
import { Enemy } from '../enemies.js';
import { ModelBuilder, getGlowMaterial } from '../models.js';
import { sunbeams } from '../sunbeams.js';
import { TAU } from '../../engine/math.js';
import { launch, v, flank, signal, rake, wheel, clear } from './flight.js';

const transmitters = new Map();
const colors = [0xffb937, 0xac86ff, 0xff5680, 0x7fd0ff];

function station(type) {
  if (!transmitters.has(type)) {
    const b = new ModelBuilder();
    const tint = colors[type];
    const n = [6, 12, 4, 3][type];
    b.add(new THREE.CylinderGeometry(0.078, 0.052, 0.09, n).rotateX(Math.PI / 2), 0x263455);
    b.add(new THREE.TorusGeometry(0.067, 0.007, 5, n), 0xa1b5cd, { pos: [0, 0, 0.046] });
    b.add(new THREE.IcosahedronGeometry(0.038, 1), tint, { pos: [0, 0, 0.053], glow: true });
    for (let j = 0; j < n; j++) {
      const a = j * TAU / n;
      const pos = [0.098 * Math.cos(a), 0.098 * Math.sin(a), -0.005];
      b.add(new THREE.BoxGeometry(0.103, 0.03, 0.045), 0x617995, { pos, rot: [0, 0, a] });
      b.add(new THREE.BoxGeometry(0.041, 0.01, 0.005), tint,
        { pos: [pos[0] * 1.25, pos[1] * 1.25, 0.02], rot: [0, 0, a], glow: true });
    }
    transmitters.set(type, b.factory({ metalness: 0.49, roughness: 0.32 }));
  }
  return transmitters.get(type)();
}

// Each station owns its attack task, beams and local meter. Knocking out a
// particular station interrupts even a beam which is still charging.
function relay(g, type, slot, count) {
  const hull = station(type);
  const e = new Enemy(g, hull, { hp: 420 + 48 * count, kind: 'relay', radius: 0.086,
    score: 19500, contact: false, explodeScale: 3.3 });
  e.faceVel = false;
  e.maxLife = Infinity;
  e.cancelRadius = 0.6;
  const a = slot * TAU / count - Math.PI * (count === 4 ? 0.25 : 0);
  const x = 0.425 * Math.cos(a), y = 0.11 + 0.29 * Math.sin(a);
  e.pos.copy(flank(g, Math.sign(x)));
  e.moveTo(v(x, y, -1.02), 1.35);
  const meter = new THREE.RingGeometry(0.083, 0.091, 40, 1, Math.PI / 2);
  const tint = new THREE.Color(colors[type]);
  const data = new Float32Array(meter.attributes.position.count * 3);
  for (let i = 0; i < data.length; i += 3) tint.toArray(data, i);
  meter.setAttribute('color', new THREE.BufferAttribute(data, 3));
  const gauge = new THREE.Mesh(meter, getGlowMaterial());
  gauge.position.z = 0.065;
  e.group.add(gauge);
  e.onRemove = () => meter.dispose();
  e.tick = dt => {
    hull.rotation.z += dt * (type % 2 ? 0.65 : -0.42);
    meter.setDrawRange(0, Math.ceil(40 * e.hp / e.maxHp) * 6);
    if (e.t > 1.35) e.pos.y = y + 0.044 * Math.sin(e.t * 0.86 + a);
  };
  e.run((function* () {
    yield 1.75 + slot * 0.78;
    for (let k = 0; ; k++) {
      const target = g.ship.pos.clone();
      if (type === 2) {
        sunbeams(g, e.pos, k * Math.PI / 2, e, { warn: 1.5 });
        yield 4.85;
        continue;
      }
      signal(g, e.pos);
      yield 0.55;
      for (let i = 0; i < 4; i++) {
        if (type === 0) rake(g, e.pos, target, k * 0.73, 7, 0.92);
        if (type === 1) wheel(g, e.pos, target, 10, 0.12 + i * 0.07, k + i * 0.29, 'violet');
        if (type === 3) rake(g, e.pos, g.ship.pos, k + i * 0.45, 5, 0.52, 'rice', 0.52);
        yield 0.245;
      }
      yield 2.18;
    }
  })());
  return e;
}

function network(name, hint, types) {
  return [name, function* (g) {
    yield* launch(g, name, hint);
    const stations = types.map((type, i) => relay(g, type, i, types.length));
    for (let remaining = types.length; remaining > 0; remaining--) {
      yield () => stations.filter(e => e.alive).length < remaining;
      if (remaining > 1) {
        g.hud.showHint('SIGNAL CUT  ·  ' + (remaining - 1) + ' ONLINE', 2.25);
        g.sfx.play('ui', null, { vol: 0.7 });
      }
    }
    yield clear(g);
  }];
}

export const ghost = {
  name: 'Ghost Signal', song: 'ghost', tint: [0xffb765, 0x79a7c7], objective: true,
  brief: 'Silence every relay in any order. Red controls beams, violet controls rings, gold and blue fire fans.',
  waves: [
    network('DEAD AIR', 'BREAK BOTH RELAYS  ·  GOLD FANS OR VIOLET RINGS', [0, 1]),
    network('BLIND SPOT', 'BREAK THE RED RELAY TO CUT THE BEAMS', [2, 1, 0]),
    network('BLACKOUT', 'FOUR SIGNALS  ·  BLUE TRACKS YOUR SHIP', [0, 3, 2, 1]),
  ],
};
