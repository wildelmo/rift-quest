import { TAU } from '../../engine/math.js';
import { launch, flight, v, centre, clear, signal, live, rake, wheel, bloom } from './flight.js';

const { sin, cos, PI } = Math;
function spiral(t, s) {
  const a = t * 2 * TAU;
  return v(s * (0.64 - t * 0.51) * cos(a), 0.1 + (0.34 - t * 0.24) * sin(a), -1.2 + 0.54 * t);
}

// Reverse the angular component only. Forward travel never reverses into
// the back of the play area. Mark the change with a low chime.
function reverse(g) {
  for (const shot of g.bullets.live) if (shot.turn) shot.turn *= -1;
  g.sfx.play('thrum', g.worldPos(centre()), { rate: 1.3, vol: 0.72 });
}

function* current(g) {
  yield* launch(g, 'current', 'CURVING STREAMS  ·  STAY OUTSIDE THE SPIRAL');
  for (const s of [1, -1, 1, -1, 1]) {
    flight(g, s, spiral, 7, 8.4, { shots: 1 });
    const aim = g.ship.pos.clone();
    yield 1.36;
    for (let i = 0; i < 11; i++) {
      wheel(g, centre(), aim, 7, 0.37, s * i * 0.21, 'violet', s * 0.8, 0.38);
      yield 0.23;
    }
    yield 2.73;
  }
  yield clear(g);
}

function* gravity(g) {
  yield* launch(g, 'reversal', 'THE LOW CHIME REVERSES THE CURVE');
  for (let i = 0; i < 6; i++) {
    const s = i % 2 ? -1 : 1;
    const p = centre().setX(0.32 * s), aim = g.ship.pos.clone();
    signal(g, p);
    yield 0.55;
    for (let j = 0; j < 10; j++) {
      wheel(g, p, aim, 8, 0.11 + j * 0.032, j * 0.19, 'amber', s * 1.21, 0.33);
      yield 0.18;
    }
    reverse(g);
    yield 0.87;
    rake(g, p, g.ship.pos, i, 11, 1.18, 'red');
    yield 2.64;
  }
  yield clear(g);
}

function* descent(g) {
  yield* launch(g, 'descent', 'CUT A PATH BEFORE THE SPIRAL CLOSES');
  for (const side of [-1, 1, -1, 1]) {
    bloom(g, -side, { hp: 86, kind: 'amber', drop: true });
    const arc = Array.from({ length: 37 }, (_, i) => spiral(i / 36, side));
    g.swarm.stream(arc, 38, 7, { interval: 0.063, spread: 0.03, aimedShots: 6 });
    yield 2.83;
    const focus = g.ship.pos.clone();
    for (let i = 0; i < 12; i++) {
      wheel(g, centre(), focus, 8, 0.46 - i * 0.034, 0.12 * i, 'medium', side * 0.64);
      yield 0.21;
    }
    reverse(g);
    yield 3.37;
  }
  yield clear(g);
}

function orbit(i, t) { return t * (i < 2 ? 0.82 : -1.26) + i * PI + (i < 2 ? 0 : 1.57); }

export const eventide = {
  name: 'Eventide', song: 'eventide', boss: 'ORRERY', tint: [0xffa465, 0xab84ff], teeth: 12,
  brief: 'Orbit the dark star. On a low chime the spirals reverse their curl and keep coming toward you.',
  waves: [['TIDAL CURRENT', current], ['GRAVITY WELL', gravity], ['FINAL DESCENT', descent]],
  layers: ['hub', 'outer', 'inner'],
  build(b, name) {
    if (name === 'hub') {
      b.socket(0.122, 10);
      b.ring(0.136, 0.006, 0.05, b.trim, true);
      return;
    }
    const outer = name === 'outer', r = outer ? 0.397 : 0.205;
    b.ring(r, 0.026, -0.071, 0x584356, false, 48);
    b.ring(r + 0.028, 0.006, -0.07, outer ? b.light : b.trim, true, 48);
    for (let i = 0; i < 16; i++) {
      const a = i * TAU / 16;
      const tip = r + (outer ? i % 4 ? 0.081 : 0.154 : 0.064);
      b.plate([[-0.025, r - 0.032], [0, tip], [0.048, r + 0.017], [0.023, r - 0.022]], -0.055, i % 2 ? 0x9f7558 : 0x80728a, a);
      b.plate([[0, r], [0, tip - 0.025], [0.015, r + 0.018]], 0.002, i % 2 ? b.light : b.trim, a, false, true);
    }
  },
  move(body, t, phase, boss, i) {
    const rate = i === 1 ? 0.82 : -1.26;
    body.rotation.z = rate * t * (phase ? -1.4 : 1);
    if (i === 1) body.scale.y *= 0.75;
    if (phase && i) body.rotation.x = 0.28 * sin(t + i * PI);
  },
  phases: [
    {
      name: 'Orbits', hint: 'BREAK THE TWO COUNTER-ROTATING PAIRS', hp: [385, 385, 385, 385],
      pose(p, i, t) {
        const a = orbit(i, t), r = i < 2 ? 0.397 : 0.205;
        p.set(cos(a) * r, sin(a) * r * (i < 2 ? 0.75 : 1), i < 2 ? 0.13 : 0.22);
      },
      *attack(b, k) {
        const g = b.game, aim = g.ship.pos.clone();
        for (let i = 0; i < 8; i++) {
          for (const p of live(b)) {
            const outer = p.index < 2;
            wheel(g, p.pos, aim, 4, 0.2, i * 0.37, outer ? 'amber' : 'violet', outer ? 0.92 : -0.92);
          }
          yield 0.32;
        }
        reverse(g);
        yield 0.8;
        rake(g, b.station, g.ship.pos, k * 0.83, 13);
        yield 1.15;
      },
    },
    {
      name: 'Horizon', hint: 'LISTEN FOR REVERSAL  ·  DODGE THE CENTRE SHOT', hp: [1650],
      pose(p, i, t) { p.set(0.23 * cos(t), 0.163 * sin(t * 1.64), 0.26); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        for (const s of [1, -1]) {
          const aim = g.ship.pos.clone();
          for (let i = 0; i < 12; i++) {
            wheel(g, p, aim, 12, 0.43 - 0.032 * i, k + s * i * 0.19, s > 0 ? 'amber' : 'violet', s * 1.06, 0.39);
            yield 0.166;
          }
          reverse(g);
          yield 0.62;
          rake(g, p, g.ship.pos, s * PI / 4, 5, 0.63, 'large');
          yield 1.43;
        }
      },
    },
  ],
};
