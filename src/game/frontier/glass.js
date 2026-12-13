import { TAU } from '../../engine/math.js';
import { spawnCinder } from '../solar-enemies.js';
import { launch, flight, flank, v, bloom, clear, gate, rake, signal, live } from './flight.js';

const { sin, cos, PI } = Math;
function skate(t, side) {
  return v(side * (0.72 - 1.44 * t), 0.12 + 0.29 * sin(t * TAU * 1.5), -0.92 + 0.21 * cos(TAU * t));
}

function* shutters(g) {
  yield* launch(g, 'slalom', 'SLIP THROUGH THE BREAK IN EACH ROW');
  for (let i = 0; i < 4; i++) {
    const side = i % 2 ? 1 : -1;
    flight(g, side, skate, 5, 7, { shots: 1 });
    for (let j = 0; j < 4; j++) {
      gate(g, 0, side * (0.16 - j * 0.08), 0.22 - j * 0.11, 'violet');
      yield 0.62;
    }
    yield 1.6;
    if (i > 0) spawnCinder(g, flank(g, side), v(0.37 * side, 0.23, -0.84), { rounds: 2 });
    yield 3.8;
  }
  yield clear(g);
}

function* counterflow(g) {
  yield* launch(g, 'counter', 'TWO STREAMS  ·  WATCH FOR THE CROSSING');
  for (const s of [1, -1, 1]) {
    bloom(g, -s, { drop: true });
    flight(g, s, skate);
    yield 2.3;
    flight(g, -s, (t, d) => skate(t, d).setY(0.15 - 0.27 * sin(3 * PI * t)));
    yield 2.5;
    for (let i = 0; i < 5; i++) {
      gate(g, PI / 2, 0.12 * s, s * (0.31 - i * 0.15), 'amber');
      yield 0.78;
    }
    yield 2.4;
  }
  yield clear(g);
}

function* refraction(g) {
  yield* launch(g, 'refraction', 'READ THE TILT  ·  MOVE ACROSS THE FAN');
  for (const side of [-1, 1]) {
    for (const s of [side, -side]) {
      spawnCinder(g, flank(g, s), v(s * 0.39, 0.14, -1), { turn: s, drop: true });
      yield 1.6;
    }
    for (let i = 0; i < 3; i++) {
      flight(g, side, (t, d) => v(0.53 * d * cos(TAU * t), 0.13 + 0.28 * sin(2 * TAU * t), -0.85), 4);
      for (let j = -1; j <= 1; j++) {
        gate(g, side * 0.64, i * 0.11 - 0.11, 0.13 * j);
        yield 0.82;
      }
      yield 1.7;
    }
  }
  yield clear(g);
}

export const glass = {
  name: 'Glass Tide', song: 'glass', boss: 'PRISM', teeth: 6, tint: [0x69eaff, 0xb497ff],
  brief: 'Slip between descending rows over the rings of an ice giant. Break all three facets of Prism.',
  waves: [['ICE SHUTTERS', shutters], ['COUNTERFLOW', counterflow], ['REFRACTION', refraction]],
  build(b) {
    b.socket(0.147, 6);
    for (let i = 0; i < 6; i++) {
      const a = i * TAU / 6;
      const reach = i % 2 ? 0.42 : 0.56;
      b.plate([[-0.04, 0.06], [-0.15, 0.215], [0, reach], [0.13, 0.24], [0.07, 0.12]], -0.045, 0x233765, a);
      b.plate([[-0.133, 0.215], [0, reach - 0.02], [0.014, 0.24], [0, 0.14]], 0, 0x6e9fc2, a);
      b.plate([[0.015, 0.21], [0, reach], [0.081, 0.26]], 0.047, b.light, a, false, true);
      b.plate([[-0.18, 0.27], [-0.07, reach], [-0.21, 0.35]], -0.09, b.trim, a);
    }
  },
  move(body, t, phase) { body.rotation.z = phase ? -0.44 * t : 0.53 * t; },
  phases: [
    {
      name: 'Facets', hint: 'SHATTER THE THREE GOLD FACETS', hp: [360, 360, 360],
      pose(p, i, t) {
        const a = 0.53 * t + i * TAU / 3;
        p.set(-0.34 * sin(a), 0.258 * cos(a), 0.16);
      },
      *attack(b, k) {
        const g = b.game;
        for (const part of live(b)) {
          if (!part.alive) continue;
          const aim = g.ship.pos.clone();
          signal(g, part.pos);
          yield 0.55;
          for (let j = -1; j <= 1 && part.alive; j++) {
            rake(g, part.pos, aim, (part.index + k) * PI / 3 + j * 0.28);
            yield 0.18;
          }
        }
        yield 0.65;
        for (let i = -2; i <= 2; i++) {
          gate(g, k * PI / 3, -i * 0.07, i * 0.115);
          yield 0.39;
        }
        yield 1.45;
      },
    },
    {
      name: 'Lens', hint: 'TRACK THE LENS  ·  SLIP BETWEEN THE TEETH', hp: [1120],
      pose(p, i, t) { p.set(0.32 * sin(t * 1.03), 0.18 * sin(2.06 * t), 0.22); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        for (const a of [0, PI / 2]) {
          const aim = g.ship.pos.clone();
          signal(g, p);
          yield 0.55;
          for (let i = -2; i <= 2; i++) {
            gate(g, a, (k % 2 ? 1 : -1) * i * 0.08, i * 0.125, 'violet');
            if (i % 2 === 0) rake(g, p, aim, a, 7, 0.68, 'rice');
            yield 0.45;
          }
          yield 0.93;
        }
      },
    },
  ],
};
