import { TAU } from '../../engine/math.js';
import { sunbeams } from '../sunbeams.js';
import { launch, flight, v, clear, centre, raider, rake, wheel, live } from './flight.js';

const { sin, cos, PI } = Math;
function gust(t, side) {
  return v(side * (0.72 - 1.44 * t), 0.18 + 0.23 * sin(5 * PI * t), -1 + 0.25 * cos(3 * PI * t));
}

// The second mark is based on where the pilot moved after the first chime.
// No line tracks after its own warning. Both clear before the next chain.
function* fork(g, source, angle, owner = null, count = 2) {
  for (let j = 0; j < count; j++) {
    sunbeams(g, source, angle + j * PI / 2, owner, { warn: 1.34 });
    yield 0.81;
  }
  yield 1.33;
}

function* gusts(g) {
  yield* launch(g, 'gusts', 'KEEP MOVING AFTER THE FIRST CHIME');
  for (let i = 0; i < 5; i++) {
    flight(g, i % 2 ? -1 : 1, gust, 5, 6.1, { shots: 1 });
    yield 2.5;
    yield* fork(g, centre(), i * PI / 2);
    yield 1.35;
  }
  yield clear(g);
}

function* lightning(g) {
  yield* launch(g, 'lightning', 'TRIPLE MARK  ·  LISTEN FOR THREE CHIMES');
  for (const s of [-1, 1, 1, -1, 1]) {
    raider(g, s, 4);
    yield 1.7;
    yield* fork(g, centre(), s * PI / 4, null, 3);
    yield 1.38;
  }
  yield clear(g);
}

function* eye(g) {
  yield* launch(g, 'tempest', 'SLIP PAST THE ROTATING ARMS');
  for (let k = 0; k < 4; k++) {
    const side = k % 2 ? 1 : -1;
    const p = centre(), aim = g.ship.pos.clone();
    flight(g, side, gust, 5);
    for (let j = 0; j < 16; j++) {
      wheel(g, p, aim, 5, 0.36 - 0.017 * j, j * 0.27 * side, 'rice');
      yield 0.19;
    }
    yield 1.68;
    yield* fork(g, p, k * 0.58);
    yield 0.88;
  }
  yield clear(g);
}

export const storm = {
  name: 'Thunderhead', song: 'storm', boss: 'FULCRUM', teeth: 4, tint: [0xc597ff, 0x62c6ff],
  brief: 'Bait a chain of lightning marks across the storm front. Each line locks when its chime sounds.',
  waves: [['WIND SHEAR', gusts], ['FORKED LIGHT', lightning], ['STORM EYE', eye]],
  build(b) {
    b.socket(0.14, 16);
    b.ring(0.228, 0.015, -0.054, 0x58609c);
    for (let i = 0; i < 4; i++) {
      const a = i * TAU / 4;
      const h = i % 2 ? 0.59 : 0.355;
      b.plate([[-0.061, 0.1], [-0.12, h - 0.08], [0.05, h], [0.12, h - 0.14], [0.035, 0.1]], -0.063, 0x4b487f, a);
      b.plate([[-0.081, h - 0.06], [0, h + 0.065], [0.034, h - 0.12], [0, 0.13]], -0.012, 0x8c9eb4, a);
      for (let j = 0; j < 3; j++) {
        const y = h - 0.045 * j;
        b.plate([[-0.13, y - 0.04], [0.01, y], [0.1, y - 0.04], [0, y - 0.024]], 0.044, j % 2 ? b.light : b.trim, a, false, true);
      }
    }
  },
  move(body, t, phase) { body.rotation.z = phase ? 1.16 * t : 0.57 * sin(1.25 * t); },
  phases: [
    {
      name: 'Balance', hint: 'CHASE THE ENDS OF THE SPAR', hp: [710, 710],
      pose(p, i, t) {
        const a = 0.57 * sin(1.25 * t), r = i ? 0.396 : -0.396;
        p.set(r * cos(a), r * sin(a), 0.16);
      },
      *attack(b, k) {
        const g = b.game;
        yield* fork(g, b.station, k * 0.7, b.owner, k % 2 ? 3 : 2);
        for (const part of live(b)) {
          if (!part.alive) continue;
          const focus = g.ship.pos.clone();
          for (let i = -2; i <= 2 && part.alive; i++) {
            rake(g, part.pos, focus, i * 0.31, 7, 0.92, 'violet');
            yield 0.18;
          }
        }
        yield 1.2;
      },
    },
    {
      name: 'Rotor', hint: 'FOLLOW THE ROTOR  ·  DODGE BETWEEN CHIMES', hp: [1260],
      pose(p, i, t) { p.set(0.215 * cos(1.16 * t), 0.215 * sin(1.16 * t), 0.17); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos, aim = g.ship.pos.clone();
        for (let i = 0; i < 21; i++) {
          wheel(g, p, aim, 6, 0.21 + 0.13 * cos(i * 0.5), i * 0.22, 'rice', k % 2 ? 0.41 : -0.41);
          yield 0.154;
        }
        yield 0.85;
        yield* fork(g, p, k * PI / 4, b.owner, 3);
        yield 0.52;
      },
    },
  ],
};
