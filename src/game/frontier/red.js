import { spawnCarrier, spawnLancer, spawnHornet } from '../enemies.js';
import { sunbeams } from '../sunbeams.js';
import { launch, flight, v, mouth, flank, clear, raider, gate, signal, rake, live, wheel } from './flight.js';

const { sin, cos, PI } = Math;
function slash(t, s) {
  return v(s * (0.68 - t * 1.36), 0.15 + s * (0.42 - t * 0.84), -0.89 + 0.32 * sin(t * PI));
}

function* strafing(g) {
  yield* launch(g, 'strafe', 'WATCH THE DIAGONAL  ·  STRAFE ACROSS IT');
  for (let i = 0; i < 5; i++) {
    const s = i % 2 ? 1 : -1;
    flight(g, s, slash, 7, 5.6, { burst: 3 });
    yield 1.55;
    for (let j = -1; j < 2; j++) {
      gate(g, s * 0.62, j * 0.115, j * 0.16, 'red');
      yield 0.62;
    }
    raider(g, -s);
    yield 3.34;
  }
  yield clear(g);
}

function* ambush(g) {
  yield* launch(g, 'ambush', 'STRIKE THE DIVING SHIPS DURING THEIR WINDUP');
  for (const s of [1, -1, 1, -1]) {
    spawnLancer(g, flank(g, -s), v(-s * 0.31, 0.07, -1.02), { sweeps: 2, hp: 95, drop: true });
    yield 2.12;
    for (let j = 0; j < 4; j++) {
      spawnHornet(g, flank(g, s), [v(0.6 * s, 0.25, -1), v(0.35 * s, -0.13 + j * 0.14, -0.68)]);
      yield 0.62;
    }
    yield 4.23;
  }
  yield clear(g);
}

function* blockade(g) {
  yield* launch(g, 'blockade', 'BREAK THE CARRIER  ·  BAIT THE TRAILING MARKS');
  for (const s of [-1, 1]) {
    const p = v(0.28 * s, 0.15, -1.05);
    spawnCarrier(g, mouth(g, 'front'), p, { hp: 430 });
    yield 2.8;
    for (let i = 0; i < 2; i++) {
      flight(g, -s, slash, 4);
      yield 2.55;
      for (let j = 0; j < 3; j++) {
        sunbeams(g, p, s * 0.82, null);
        yield 0.76;
      }
      yield 2.5;
    }
  }
  yield clear(g);
}

function claw(p, i, t) {
  const side = i ? 1 : -1;
  p.set(side * (0.316 + 0.085 * cos(t * 1.47)), 0.03 + side * 0.148 * sin(t * 1.47), 0.193);
}

function tail(p, fraction, t) {
  const reach = sin(t * 1.21 - (1 - fraction) * 1.64);
  p.set(0.355 * fraction * reach, -0.18 + fraction * (0.38 + 0.074 * cos(t * 2.42)), 0.19 * fraction);
}

export const red = {
  name: 'Red Meridian', song: 'red', boss: 'SCORPION', tint: [0xff6645, 0xffc05e], teeth: 8,
  brief: 'Break the blockade over the red planet. Take out both pincers, then follow the stinger.',
  waves: [['STRAFING RUN', strafing], ['DUST AMBUSH', ambush], ['THE BLOCKADE', blockade]],
  layers: ['hull', 'pincer', 'pincer', 'link', 'link', 'link', 'link', 'link', 'link'],
  build(b, name) {
    if (name === 'link') {
      b.plate([[0, -0.074], [-0.058, -0.024], [-0.045, 0.039], [0, 0.077], [0.045, 0.039], [0.058, -0.024]], 0, 0xa54529);
      b.plate([[-0.04, 0.01], [0, -0.021], [0.04, 0.01], [0, -0.041]], 0.045, b.trim, 0, false, true);
    } else if (name === 'pincer') {
      b.socket(0.107, 8);
      b.plate([[0, -0.11], [0.17, -0.12], [0.24, 0.12], [0.095, 0.23], [0.133, 0.05]], -0.07, 0xc15332);
      b.plate([[0.145, -0.09], [0.22, 0.126], [0.109, 0.218], [0.163, 0.091]], -0.026, b.trim);
      b.plate([[-0.056, -0.08], [-0.16, 0.065], [0.03, 0.18], [-0.06, 0.07]], -0.07, 0x9f3e2a);
    } else {
      b.socket(0.148, 8);
      for (let i = 0; i < 4; i++) {
        const a = -i * 0.33;
        b.plate([[0.07, 0], [0.26, 0.05], [0.44, -0.082], [0.25, -0.036], [0.09, -0.11]], -0.15 + i * 0.022, i % 2 ? 0x563338 : 0x844438, a, true);
        b.plate([[0.18, 0], [0.26, 0.026], [0.39, -0.06], [0.26, 0]], -0.098 + i * 0.022, b.light, a, true, true);
      }
    }
  },
  move(body, t, phase, b, i) {
    if (!i) body.position.y = -0.116;
    else if (i <= 2) {
      body.visible = phase === 0 && (!b.activePhase || b.parts[i - 1].alive);
      claw(body.position, i - 1, t);
      body.position.z -= 0.17;
      if (i === 1) body.scale.x *= -1;
    } else {
      tail(body.position, (i - 2) / 7, t);
      body.position.z -= 0.042;
    }
  },
  phases: [
    {
      name: 'Pincers', hint: 'BREAK BOTH CLAWS  ·  MOVE ACROSS THE PINCH', hp: [745, 745],
      pose: claw,
      *attack(b, k) {
        const g = b.game;
        for (let j = 0; j < 5; j++) {
          for (const p of live(b)) rake(g, p.pos, g.ship.pos, (p.index ? 1 : -1) * (0.92 - j * 0.21), 8, 1.04, 'red');
          yield 0.44;
        }
        yield 0.74;
        for (let i = -2; i <= 2; i++) {
          gate(g, k * 0.73, sin(k) * 0.14, 0.12 * i, 'amber');
          yield 0.36;
        }
        yield 0.86;
      },
    },
    {
      name: 'Sting', hint: 'TRACK THE STINGER  ·  KEEP MOVING AFTER EACH MARK', hp: [1520],
      pose(p, i, t) { tail(p, 1, t); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        for (let i = 0; i < 4; i++) {
          sunbeams(g, p, k * 0.66, b.owner, { warn: 1.39 });
          yield 0.71;
        }
        yield 1.32;
        const focus = g.ship.pos.clone();
        signal(g, p);
        yield 0.55;
        for (let i = 0; i < 8; i++) {
          wheel(g, p, focus, 9, 0.39 - i * 0.047, i * 0.27, 'rice', 0.4, 0.49);
          yield 0.2;
        }
        yield 1.19;
      },
    },
  ],
};
