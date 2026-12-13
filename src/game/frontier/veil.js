import { TAU } from '../../engine/math.js';
import { launch, flight, v, clear, bloom, signal, live, wheel, rake } from './flight.js';

const { sin, cos } = Math;
function leaf(t, side) {
  return v(0.52 * side * sin(t * TAU), 0.14 + 0.31 * cos(2 * TAU * t), -0.94 + 0.2 * sin(t * TAU));
}

function* germination(g) {
  yield* launch(g, 'buds', 'BREAK THE BUDS TO STOP THEIR SPIRALS');
  for (const s of [1, -1, 1, -1]) {
    bloom(g, s, { hp: 122, arms: 5, interval: 0.23, phaseStep: 0.16 * s, drop: true });
    yield 2.2;
    flight(g, -s, leaf, 6);
    yield 5.3;
  }
  yield clear(g);
}

function* pollen(g) {
  yield* launch(g, 'pollen', 'THE RINGS CURL  ·  SLIP THROUGH THE CENTRE');
  for (let k = 0; k < 6; k++) {
    const side = k % 2 ? 1 : -1;
    const p = v(side * 0.34, k % 3 * 0.18, -1.13);
    signal(g, p);
    yield 0.55;
    const aim = g.ship.pos.clone();
    for (let j = 0; j < 10; j++) {
      wheel(g, p, aim, 6, 0.14 + 0.017 * j, j * 0.14, 'violet', side * 0.65);
      yield 0.18;
    }
    flight(g, side, leaf, 4, 5.8, { burst: 1 });
    yield 3;
  }
  yield clear(g);
}

function* canopy(g) {
  yield* launch(g, 'canopy', 'CHOOSE A SIDE  ·  CLEAR ONE BLOOM FIRST');
  for (let k = 0; k < 3; k++) {
    for (const side of [-1, 1]) {
      bloom(g, side, { hp: 128, arms: 4, duration: 9, phaseStep: side * 0.17, kind: side > 0 ? 'amber' : 'violet' });
      yield 0.8;
    }
    for (let i = 0; i < 2; i++) {
      const points = Array.from({ length: 25 }, (_, j) => leaf(j / 24, i ? -1 : 1));
      g.swarm.stream(points, 28, 5.2, { interval: 0.069, spread: 0.044, aimedShots: 4 });
      yield 3.6;
    }
    yield 1.55;
  }
  yield clear(g);
}

export const veil = {
  name: 'Verdant Veil', song: 'veil', boss: 'ORCHID', tint: [0x49ffac, 0xf17dae], teeth: 10,
  brief: 'Pilot beneath a green aurora. Each petal you break silences one of Orchid’s spirals.',
  waves: [['GERMINATION', germination], ['POLLEN DRIFT', pollen], ['HIGH CANOPY', canopy]],
  build(b) {
    b.socket(0.13);
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10;
      const r = i % 2 ? 0.39 : 0.51;
      b.plate([[0, 0.07], [-0.082, 0.21], [-0.066, r * 0.78], [0.08, r], [0.12, 0.31], [0.08, 0.18]], -0.06, i % 2 ? 0x283455 : 0x216c61, a);
      b.plate([[-0.05, 0.23], [0.074, r - 0.019], [0.075, 0.32], [0, 0.15]], -0.01, i % 2 ? 0x824159 : 0x53b495, a);
      b.plate([[0, 0.155], [0.022, 0.29], [0.07, r - 0.02], [0.041, 0.32]], 0.04, i % 2 ? b.trim : b.light, a, false, true);
    }
  },
  move(body, t, phase) {
    body.rotation.z = t * (phase ? -0.37 : 0.26);
    body.scale.multiplyScalar(0.86 + 0.14 * sin(t * 2));
  },
  phases: [
    {
      name: 'Petals', hint: 'EACH PETAL POWERS ONE SPIRAL', hp: [270, 270, 270, 270, 270],
      pose(p, i, t) {
        const a = i * TAU / 5 + t * 0.26, r = 0.29 + 0.048 * sin(t * 2);
        p.set(-r * sin(a), r * cos(a), 0.16);
      },
      *attack(b, k) {
        const g = b.game, aim = g.ship.pos.clone();
        for (let i = 0; i < 9; i++) {
          for (const p of live(b)) wheel(g, p.pos, aim, 3, 0.21, p.index + i * 0.21, 'violet', 0.28);
          yield 0.27;
        }
        yield 0.48;
        rake(g, b.station, g.ship.pos, k * 0.82, 11);
        yield 1.04;
      },
    },
    {
      name: 'Bloom', hint: 'WATCH THE PULSE  ·  THE LAST RING CLOSES IN', hp: [1370],
      pose(p, i, t) { p.set(0.19 * cos(t), 0.12 * sin(2 * t), 0.17); },
      *attack(b, k) {
        const p = b.parts[0].pos, g = b.game;
        const aim = g.ship.pos.clone();
        signal(g, p, 0.64);
        yield 0.64;
        for (let i = 0; i < 15; i++) {
          const r = 0.05 + 0.31 * sin(i * Math.PI / 14);
          wheel(g, p, aim, 12, r, i * 0.17, 'medium', i < 7 ? -0.72 : 0.72);
          yield 0.18;
        }
        yield 0.54;
        for (let j = 0; j < 3; j++) {
          rake(g, p, g.ship.pos, k + j * 0.62, 7, 0.75, 'rice');
          yield 0.32;
        }
        yield 1.13;
      },
    },
  ],
};
