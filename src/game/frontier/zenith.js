import { TAU } from '../../engine/math.js';
import { sunbeams } from '../sunbeams.js';
import { launch, flight, v, centre, clear, signal, rake, wheel, live, gate, bloom, raider } from './flight.js';

const { cos, sin, PI } = Math;
function rise(t, s) {
  return v(0.68 * s * (1 - 2 * t), 0.1 - 0.29 * cos(3 * PI * t), -0.98 + 0.31 * sin(TAU * t));
}

function* returnFlight(g) {
  yield* launch(g, 'return', 'SLIP THROUGH THE GATE  ·  WAIT FOR THE ECHO');
  for (let i = 0; i < 5; i++) {
    const s = i % 2 ? 1 : -1;
    flight(g, s, rise, 6, 7.5);
    for (let j = -2; j <= 2; j++) {
      gate(g, i * PI / 4, j * 0.081, s * j * 0.12, 'amber');
      yield 0.49;
    }
    const mark = g.ship.pos.clone();
    for (const side of [s, -s]) {
      const p = centre().setX(0.34 * side);
      signal(g, p, 0.47);
      yield 0.47;
      rake(g, p, mark, side * i, 11, 1.05, 'violet');
      yield 0.85;
    }
    yield 2.6;
  }
  yield clear(g);
}

function* convergence(g) {
  yield* launch(g, 'last-cross', 'SILENCE THE BLOOMS  ·  WATCH THE TWO MARKS');
  for (const s of [1, -1, 1, -1]) {
    bloom(g, -s, { hp: 130, drop: true });
    raider(g, s, 6);
    yield 2.63;
    for (let j = 0; j < 2; j++) {
      sunbeams(g, centre(), s * PI * 0.25 + j * PI / 2, null);
      yield 1.11;
    }
    yield 1.52;
    flight(g, s, rise, 4, 6);
    yield 3.68;
  }
  yield clear(g);
}

function* threshold(g) {
  yield* launch(g, 'threshold', 'CROSS THE SPIRAL BEFORE THE NEXT WAVE ARRIVES');
  for (let i = 0; i < 5; i++) {
    const side = i % 2 ? 1 : -1;
    for (const s of [side, -side]) {
      const path = Array.from({ length: 18 }, (_, j) => rise(j / 17, s));
      g.swarm.stream(path, 23, 5.8, { interval: 0.063, spread: 0.033, aimedShots: 4 });
    }
    yield 1.8;
    const focus = g.ship.pos.clone();
    for (let j = 0; j < 13; j++) {
      wheel(g, centre(), focus, 8, 0.35 - j * 0.023, j * side * 0.33, 'violet', side * 0.59);
      yield 0.17;
    }
    yield 1.4;
    sunbeams(g, centre(), i * 0.52, null, { cross: true, warn: 1.45 });
    yield 2.47;
  }
  yield clear(g);
}

function spire(p, i, t) {
  p.set((i - 1.5) * 0.234, 0.17 * cos(1.27 * t + i * 1.65), 0.2);
}
function seal(p, i, t) {
  const a = t * 1.04 + i * TAU / 3;
  p.set(-0.292 * sin(a), 0.25 * cos(a), 0.18);
}

// The heart swells on alternating half notes of the 170 BPM final cue.
// Its visible rim and its collider use the same scale.
const beat = 60 / 170;
const pulse = t => 0.79 + 0.55 * (0.5 + 0.5 * cos(TAU * t / (4 * beat))) ** 2;

export const zenith = {
  name: 'Last Light', song: 'zenith', boss: 'ZENITH', teeth: 10, tint: [0xffdc89, 0x6bbcff],
  brief: 'Return at sunrise. Dismantle the spires, unseal the ring and strike the heart as it swells.',
  waves: [['SIGNAL RETURN', returnFlight], ['LAST CROSSING', convergence], ['THE THRESHOLD', threshold]],
  layers: ['hull', 'seal', 'spire', 'spire', 'spire', 'spire'],
  build(b, name) {
    if (name === 'spire') {
      b.plate([[-0.097, -0.17], [-0.06, 0.22], [0, 0.428], [0.075, 0.23], [0.09, -0.18], [0, -0.31]], -0.024, 0x435578);
      b.plate([[0, -0.27], [0.03, 0.16], [0, 0.416], [0.066, 0.204], [0.07, -0.157]], 0.023, 0xebba6e, 0, true);
      b.plate([[-0.014, 0.08], [0, 0.337], [0.014, 0.08]], 0.073, b.light, 0, false, true);
      b.socket(0.088, 8);
    } else if (name === 'seal') {
      b.ring(0.281, 0.025, -0.04, 0xb48258, false, 36);
      b.ring(0.306, 0.005, -0.03, b.trim, true);
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12;
        b.plate([[-0.04, 0.237], [-0.061, 0.321], [0, 0.398], [0.064, 0.33], [0.04, 0.24]], -0.03, 0x89afcf, a);
        b.plate([[0, 0.251], [0, 0.376], [0.038, 0.319]], 0.025, i % 2 ? b.trim : b.light, a, false, true);
      }
    } else {
      b.socket(0.15, 12);
      for (let i = 0; i < 6; i++) {
        const a = (i - 2.5) * 0.226;
        b.plate([[0.083, -0.029], [0.4, 0.105], [0.681 - 0.04 * i, 0.088], [0.36, 0.004]], -0.19 + 0.019 * i, i % 2 ? 0x47628c : 0x84674b, a, true);
        b.plate([[0.26, 0.041], [0.44, 0.066], [0.6 - 0.03 * i, 0.088]], -0.135 + 0.019 * i, b.light, a, true, true);
      }
    }
  },
  move(body, t, phase, boss, i) {
    if (!i) {
      body.rotation.z = 0.083 * sin(t * 1.2);
      if (phase === 2) body.scale.multiplyScalar(0.8 + 0.19 * pulse(t));
    } else if (i === 1) {
      body.visible = phase < 2;
      body.rotation.z = t * 1.04;
    } else {
      body.visible = phase === 0 && (!boss.activePhase || boss.parts[i - 2].alive);
      spire(body.position, i - 2, t);
      body.position.z -= 0.11;
    }
  },
  phases: [
    {
      name: 'Spires', hint: 'DISMANTLE THE FOUR SPIRES', hp: [355, 355, 355, 355],
      pose: spire,
      *attack(b, k) {
        const g = b.game;
        for (const p of live(b)) {
          if (!p.alive) continue;
          signal(g, p.pos, 0.41);
          yield 0.41;
          for (let i = 0; i < 3 && p.alive; i++) {
            rake(g, p.pos, g.ship.pos, k + p.index * 0.68 + i * 0.25, 7, 0.82, 'rice');
            yield 0.2;
          }
        }
        for (let j = -2; j <= 2; j++) {
          gate(g, k * PI / 4, 0.072 * j, j * 0.11);
          yield 0.42;
        }
        yield 1.3;
      },
    },
    {
      name: 'Seals', hint: 'BREAK THE THREE SEALS  ·  WATCH THE CROSS', hp: [465, 465, 465],
      pose: seal,
      *attack(b, k) {
        const g = b.game;
        sunbeams(g, b.station, k * 0.63, b.owner, { cross: true, warn: 1.33 });
        yield 2.04;
        const aim = g.ship.pos.clone();
        for (let i = 0; i < 10; i++) {
          for (const p of live(b)) {
            wheel(g, p.pos, aim, 5, 0.31 - 0.022 * i, i * 0.24 + p.index, 'violet', k % 2 ? -0.69 : 0.69);
          }
          yield 0.24;
        }
        yield 1.18;
      },
    },
    {
      name: 'Pulse', hint: 'STRIKE THE HEART AS IT SWELLS', hp: [1790], pulse,
      pose(p, i, t) { p.set(0.24 * sin(t * 1.15), 0.13 * sin(t * 2.3), 0.195); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        const focus = g.ship.pos.clone();
        for (let n = 0; n < 8; n++) {
          wheel(g, p, focus, 13, 0.14 + 0.085 * (n % 4), n * 0.19, n < 4 ? 'amber' : 'violet');
          if (n === 0 || n === 4) rake(g, p, focus, (k + n / 8) * PI, 9, 0.94, 'red');
          yield beat;
        }
        for (let j = 0; j < 2; j++) {
          sunbeams(g, p, k * 0.52 + j * PI / 2, b.owner, { warn: 1.35 });
          yield beat * 3;
        }
        yield beat * 3;
        const echo = g.ship.pos.clone();
        for (let j = 0; j < 4; j++) {
          rake(g, p, echo, j * PI / 4, 11, 1.09, 'rice');
          yield beat;
        }
        yield beat * 3;
      },
    },
  ],
};
