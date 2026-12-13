import { TAU, easeInOutCubic } from '../../engine/math.js';
import { launch, flight, v, clear, centre, gate, wheel, rake, live, signal } from './flight.js';
const { sin, cos, PI } = Math;

function gull(t, side) {
  return v(side * 0.57 * cos(PI * t), 0.17 + 0.26 * sin(2 * PI * t), -1.05 + side * 0.19 * sin(PI * t));
}

function* reflection(g) {
  yield* launch(g, 'mirror', 'DODGE THE FIRST VOLLEY  ·  WATCH ITS ECHO');
  for (let k = 0; k < 5; k++) {
    for (const s of [-1, 1]) {
      flight(g, s, gull, 5, 7.8, { interval: 2.4, kind: s < 0 ? 'amber' : 'violet' });
      yield 0.83;
    }
    yield 4.36;
  }
  yield clear(g);
}

function* tides(g) {
  yield* launch(g, 'tides', 'BOTH GATES SHARE ONE OPENING');
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 4; j++) {
      const gap = 0.17 * sin(i + j * 0.42);
      for (const s of [-1, 1]) gate(g, i * PI / 2, gap, s * (0.36 - j * 0.102), s < 0 ? 'violet' : 'amber');
      yield 0.53;
    }
    if (i % 2) flight(g, i % 4 === 1 ? 1 : -1, gull, 5, 6.7, { shots: 1 });
    yield 2.12;
  }
  yield clear(g);
}

function* crossing(g) {
  yield* launch(g, 'crossing', 'THE SECOND FAN REMEMBERS YOUR LAST POSITION');
  for (let i = 0; i < 6; i++) {
    const side = i % 2 ? 1 : -1;
    flight(g, -side, gull, 4);
    yield 0.91;
    const pos = g.ship.pos.clone();
    for (const s of [side, -side]) {
      const p = centre().setX(0.43 * s);
      signal(g, p);
      yield 0.55;
      for (let j = -2; j <= 2; j++) {
        rake(g, p, pos, j * s * 0.24, 7, 0.83, s === side ? 'amber' : 'violet');
        yield 0.22;
      }
      yield 0.49;
    }
  }
  yield clear(g);
}

function twin(p, i, t) {
  const a = t * 0.88 + i * PI;
  p.set(0.365 * cos(a), 0.21 * sin(a), 0.17 + 0.058 * sin(a));
}

export const mirror = {
  name: 'Mirror Sea', song: 'mirror', boss: 'GEMINI', layers: ['hull', 'hull'], tint: [0x78e3fe, 0x928bff],
  brief: 'Read the echo of your last position. Follow a shared light between two hulls until Gemini divides.',
  waves: [['REFLECTION', reflection], ['CONVERGENCE', tides], ['FALSE CROSSING', crossing]],
  build(b) {
    b.socket(0.115, 12);
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      b.plate([[0, 0.072], [-0.073, 0.144], [0.025, 0.327], [0.185, 0.194], [0.09, 0.18]], -0.052, 0x37628d, a);
      b.plate([[-0.041, 0.142], [0.02, 0.291], [0.137, 0.212], [0.05, 0.19]], -0.001, 0xc6cae9, a);
      b.plate([[0.022, 0.267], [0.16, 0.206], [0.073, 0.207]], 0.046, b.light, a, false, true);
    }
  },
  move(body, t, phase, boss, i) {
    if (!phase) body.position.set(i ? 0.32 : -0.32, 0.12 * sin(t), 0);
    else {
      twin(body.position, i, t);
      body.position.z -= 0.17;
    }
    body.rotation.z = (i ? 1 : -1) * t * 0.59;
    body.visible = !phase || !boss.activePhase || boss.parts[i].alive;
  },
  phases: [
    {
      name: 'Echo', hint: 'FOLLOW THE GOLD LIGHT BETWEEN HULLS', hp: [1270],
      pose(p, i, t) {
        const side = Math.floor(t / 3.6) % 2 ? 1 : -1;
        const u = easeInOutCubic((t % 3.6 - 2.42) / 1.18);
        p.set(side * 0.32 * (1 - 2 * u), 0.12 * sin(t) + 0.11 * sin(PI * u), 0.19);
      },
      *attack(b, k) {
        const g = b.game, target = g.ship.pos.clone();
        for (const s of [-1, 1]) {
          const p = b.station.clone().add(b.shells[(s + 1) / 2].position);
          signal(g, p, 0.43);
          yield 0.43;
          for (let j = 0; j < 4; j++) {
            rake(g, p, target, s * (j * 0.23 + k), 9, 0.85, s < 0 ? 'amber' : 'violet');
            yield 0.18;
          }
          yield 0.65;
        }
      },
    },
    {
      name: 'Tides', hint: 'BREAK BOTH TWINS  ·  EACH FIRES ITS OWN PATTERN', hp: [760, 760],
      pose: twin,
      *attack(b, k) {
        const g = b.game;
        for (let i = 0; i < 7; i++) {
          for (const p of live(b)) {
            if (p.index) wheel(g, p.pos, g.ship.pos, 9, 0.25, i * 0.32, 'violet', -0.36);
            else rake(g, p.pos, g.ship.pos, i * 0.32, 7, 1.01, 'amber');
          }
          yield 0.41;
        }
        for (const s of [1, -1]) {
          gate(g, k * PI / 2, 0.09 * sin(k), s * 0.14);
          yield 0.58;
        }
        yield 1;
      },
    },
  ],
};
