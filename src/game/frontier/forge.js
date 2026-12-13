import { spawnLancer, spawnHornet } from '../enemies.js';
import { sunbeams } from '../sunbeams.js';
import { launch, flight, flank, centre, v, clear, signal, live, rake, wheel } from './flight.js';

const { sin, PI } = Math;
function dive(t, side) {
  return v((1 - 2 * t) * side * 0.61, 0.5 - 0.59 * sin(PI * t), -0.96 + 0.38 * sin(PI * t));
}

function* hammer(g) {
  yield* launch(g, 'hammer', 'BAIT THE HORIZONTAL LINE  ·  MOVE UP OR DOWN');
  for (let i = 0; i < 5; i++) {
    const s = i % 2 ? 1 : -1;
    sunbeams(g, centre(), 0, null);
    yield 1.95;
    flight(g, s, dive, 6);
    yield 2.5;
    if (i > 1) sunbeams(g, centre(), PI / 2, null);
    yield 2.1;
  }
  yield clear(g);
}

function* foundry(g) {
  yield* launch(g, 'foundry', 'BREAK THE LANCERS BEFORE THE SWEEP');
  for (const side of [-1, 1, -1, 1]) {
    spawnLancer(g, flank(g, side), v(0.36 * side, 0.31, -1.1),
      { hp: 86, sweeps: 2, vertical: side > 0, drop: true });
    yield 1.6;
    for (let j = 0; j < 3; j++) {
      spawnHornet(g, flank(g, -side), [v(-0.67 * side, 0.35, -0.94), v(-0.32 * side, 0.14 - j * 0.1, -0.72)]);
      yield 0.68;
    }
    yield 4.3;
  }
  yield clear(g);
}

function* furnaces(g) {
  yield* launch(g, 'furnaces', 'DODGE THE STRIKE  ·  EXPECT AN AFTERSHOCK');
  for (let i = 0; i < 5; i++) {
    const side = i % 2 ? -1 : 1;
    const p = v(side * 0.38, 0.18, -1.05);
    flight(g, -side, dive, 4);
    yield 1.3;
    sunbeams(g, p, i * PI / 2, null, { warn: 1.32 });
    yield 1.95;
    const focus = g.ship.pos.clone();
    for (let j = 0; j < 4; j++) {
      wheel(g, p, focus, 13, 0.09 + j * 0.085, 0.17 * j, 'amber');
      yield 0.21;
    }
    yield 2.2;
  }
  yield clear(g);
}

export const forge = {
  name: 'Ember Forge', song: 'forge', boss: 'ANVIL', tint: [0xff7b35, 0xf3c484], teeth: 8,
  brief: 'Draw a strike, slip off its mark, then dodge the aftershock above a fractured lava world.',
  waves: [['HAMMER FALL', hammer], ['THE FOUNDRY', foundry], ['TWIN FURNACES', furnaces]],
  build(b) {
    b.socket(0.19, 8);
    b.plate([[0, 0.12], [0.31, 0.19], [0.59, 0.13], [0.54, -0.09], [0, -0.16]], -0.11, 0x663830, 0, true);
    b.plate([[0.18, 0.36], [0.43, 0.38], [0.56, 0.22], [0.45, -0.31], [0.26, -0.31]], -0.05, 0x392b34, 0, true);
    for (let i = 0; i < 6; i++) {
      const y = i * 0.095 - 0.24;
      b.plate([[0.235, y], [0.5, y], [0.53, y + 0.066], [0.22, y + 0.066]], 0.013, i % 2 ? 0xad633a : 0x798293, 0, true);
      b.plate([[0.28, y], [0.45, y], [0.45, y + 0.014], [0.28, y + 0.014]], 0.062, b.light, 0, true, true);
    }
    b.plate([[0, -0.08], [0.19, -0.05], [0.12, -0.37], [0, -0.42]], -0.067, 0x8c4537, 0, true);
  },
  move(body, t) { body.position.y = 0.043 * sin(t * 3); },
  phases: [
    {
      name: 'Press', hint: 'SHOOT THE TWO MOVING PISTONS', hp: [580, 580],
      pose(p, i, t) { p.set(i ? 0.35 : -0.35, (i ? 1 : -1) * 0.22 * sin(t * 1.37), 0.18); },
      *attack(b, k) {
        const g = b.game;
        for (const part of live(b)) {
          if (!part.alive) continue;
          const a = (part.index + k) * PI / 2;
          sunbeams(g, part.pos, a, b.owner, { warn: 1.23 });
          yield 1.8;
          const aim = g.ship.pos.clone();
          for (let j = -1; j <= 1 && part.alive; j++) {
            rake(g, part.pos, aim, a + j * 0.22, 11, 1.04, 'red');
            yield 0.22;
          }
          yield 0.83;
        }
      },
    },
    {
      name: 'Quake', hint: 'SIDESTEP THE MARK  ·  DODGE TWO SHOCKS', hp: [1240],
      pose(p, i, t) { p.set(0.16 * sin(t), 0.14 * sin(3 * t), 0.17); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        for (const side of [1, -1]) {
          sunbeams(g, p, side * PI * 0.25, b.owner, { warn: 1.15, cross: k % 3 === 2 });
          yield 1.68;
          const mark = g.ship.pos.clone();
          signal(g, p, 0.38);
          yield 0.38;
          for (let i = 0; i < 5; i++) {
            wheel(g, p, mark, 14, 0.06 + i * 0.076, side * i * 0.12, i < 2 ? 'red' : 'amber');
            yield 0.15;
          }
          yield 0.58;
          rake(g, p, g.ship.pos, k * PI / 2, 13, 1.16, 'rice');
          yield 0.95;
        }
      },
    },
  ],
};
