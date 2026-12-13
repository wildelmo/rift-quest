import { BoxGeometry, CylinderGeometry } from 'three';
import { Enemy } from '../enemies.js';
import { COLORS } from '../fx.js';
import { sunbeams } from '../sunbeams.js';
import { Foundry } from './sentinel.js';
import { launch, v, mouth, clear, signal, live, rake, wheel } from './flight.js';

const { sin, cos, PI } = Math;
const tint = [0xff7b35, 0xf3c484];
const iron = 0x30303c, copper = 0xbb5429, steel = 0x788492, black = 0x121424;

// The same mark locks both the player's danger line and the machinery it
// overloads. Moving away (or the press recoiling) never retargets the hit.
function* stamp(g, targets, vertical, owner, warn = 1.34) {
  const axis = vertical ? 'x' : 'y';
  const line = g.ship.pos[axis];
  const marked = targets.filter(p => p.alive && Math.abs(p.pos[axis] - line) <= p.radius + 0.042);
  sunbeams(g, v(0, 0.42, -1), vertical ? PI / 2 : 0, owner, { warn });
  for (let i = 0; i < 3; i++) {
    for (const p of marked) if (p.alive) {
      g.fx.ring(p.pos, 0.152 - i * 0.024, COLORS.green, warn / 2);
      g.fx.inward(p.pos, 0.16, COLORS.green, 5);
    }
    yield warn / 3;
  }
  for (const p of marked) if (p.alive) {
    const hit = p.pos.clone();
    p.damage(p.boss ? Math.min(295, p.maxHp * 0.38) : p.hp, hit);
    g.fx.explode(hit, 1.4, { hot: COLORS.gold, cool: COLORS.orange });
    g.sfx.play('armorBreak', g.worldPos(hit), { vol: 0.9, rate: 0.8 });
    g.addScore(2500, hit);
    g.hud.showHint('OVERLOAD  +2,500', 1.25);
  }
  yield 0.64;
}

function block(b, pos, size, color, mirrorX = false, glow = false, tilt = 0) {
  b.add(new BoxGeometry(...size), color, { pos, mirrorX, glow, rot: [0, 0, tilt] });
}

function vent(b) {
  block(b, [0, 0, 0], [0.146, 0.176, 0.057], black);
  block(b, [0.07, 0, 0.033], [0.016, 0.163, 0.025], b.trim, true);
  for (let i = -2; i <= 2; i++) {
    block(b, [0, i * 0.031, 0.033], [0.115, 0.024, 0.008], i ? 0xff942e : 0xfff5a8, false, true);
    block(b, [0, i * 0.031, 0.039], [0.077 - Math.abs(i) * 0.021, 0.017, 0.004], 0xfff3b1, false, true);
  }
}

let makeKiln;
function kiln(g, pos, drop) {
  if (!makeKiln) {
    const b = new Foundry(tint);
    vent(b);
    block(b, [0, 0, -0.05], [0.228, 0.214, 0.094], iron);
    for (const side of [-1, 1]) {
      block(b, [0.106, side * 0.096, -0.004], [0.062, 0.14, 0.104], copper, true, false, 0.39 * side);
      block(b, [0.101, side * 0.129, 0.05], [0.043, 0.016, 0.01], b.light, true, true, 0.39 * side);
      block(b, [0, side * 0.147, -0.076], [0.094, 0.06, 0.075], steel);
    }
    makeKiln = b.finish();
  }
  const e = new Enemy(g, makeKiln(), { kind: 'kiln', hp: 184, radius: 0.087, score: 1850, explodeScale: 2 });
  e.faceVel = false;
  e.pos.copy(mouth(g, 'ceiling'));
  e.model.scale.setScalar(0.76);
  e.moveTo(pos, 1.1);
  e.dropCapsule = drop;
  e.run((function* () {
    yield 1.18;
    for (let i = 0; i < 4; i++) {
      signal(g, e.pos, 0.49);
      yield 0.49;
      const aim = g.ship.pos.clone();
      for (let j = 0; j < 3; j++) {
        rake(g, e.pos, aim, (i % 2) * PI / 2, 5, 0.87, j === 1 ? 'red' : 'amber', 0.37 + j * 0.041);
        yield 0.15;
      }
      yield 1.09;
    }
    e.moveTo(mouth(g, 'ceiling'), 1, undefined, () => e.remove());
  })());
  return e;
}

function* hammer(g) {
  yield* launch(g, 'hammer', 'MATCH THEIR HEIGHT  ·  DODGE WHEN GREEN');
  for (const y of [0.02, 0.22, -0.13]) {
    const line = [-1, 0, 1].map(i => kiln(g, v(i * 0.36, y, -1), !i));
    yield 1.85;
    yield* stamp(g, line, false, null, 1.6);
    if (line.some(e => e.alive)) yield* stamp(g, line, false, null);
    yield 0.76;
  }
  yield clear(g);
}

function* foundry(g) {
  yield* launch(g, 'foundry', 'LINE UP A COLUMN  ·  THEN SIDESTEP');
  for (const side of [1, -1, 1]) {
    const pair = [-1, 1].map(i => kiln(g, v(side * 0.26, 0.06 + i * 0.198, -1.05), i < 0));
    yield 1.65;
    const trap = kiln(g, v(-side * 0.25, 0.07, -0.82), false);
    yield* stamp(g, pair, true, null);
    yield* stamp(g, [...pair, trap], true, null);
    yield 0.82;
  }
  yield clear(g);
}

function* furnaces(g) {
  yield* launch(g, 'furnaces', 'ROW THEN COLUMN  ·  BREAK THE GRID');
  for (let i = 0; i < 3; i++) {
    const grid = [];
    for (const x of [-0.27, 0.27]) {
      for (const y of [-0.12, 0.25]) grid.push(kiln(g, v(x, y, -1.03), x > 0 && y > 0));
      yield 0.72;
    }
    yield 1.01;
    for (const vertical of [false, true]) {
      yield* stamp(g, grid, vertical, null);
      wheel(g, v(0, 0, -1.1), g.ship.pos, 16, 0.24, i, 'amber');
      yield 0.88;
    }
  }
  yield clear(g);
}

// Each hydraulic ram has a long shaft that slides behind a fixed shoulder.
// Slow wind-up, sharp downstroke, dwell at the bottom.
function pressY(i, t) {
  const wind = (1 + sin(i * PI + 1.63 * t)) * 0.5;
  return 0.141 - 0.389 * wind ** 3;
}
function heart(p, t) {
  return p.set(0.217 * sin(t * 1.1), -0.082 + 0.065 * cos(t * 3.3), 0.21);
}

export const forge = {
  name: 'Ember Forge', song: 'forge', boss: 'ANVIL', tint,
  brief: 'Lure the forge strike onto the kilns. Smash both presses and overload the furnace.',
  waves: [['HAMMER FALL', hammer], ['THE FOUNDRY', foundry], ['TWIN FURNACES', furnaces]],
  layers: ['torso', 'press', 'press'],
  build(b, name) {
    if (name === 'press') {
      for (const x of [0.048, 0.095]) {
        b.add(new CylinderGeometry(0.024, 0.024, 0.49, 8), steel, { pos: [x, 0.227, -0.025], mirrorX: true });
      }
      block(b, [0, -0.025, 0], [0.255, 0.24, 0.188], iron);
      block(b, [0, -0.134, 0.02], [0.303, 0.061, 0.225], copper);
      block(b, [0.113, 0, 0.086], [0.051, 0.204, 0.056], steel, true);
      block(b, [0.113, 0, 0.119], [0.019, 0.12, 0.005], b.light, true, true);
      for (let i = -2; i <= 2; i++) {
        block(b, [0.058 * i, -0.136, 0.135], [0.031, 0.061, 0.005], black, false, false, -0.41);
        block(b, [0.058 * i, -0.196, 0.011], [0.046, 0.07, 0.141], steel);
      }
      return;
    }
    // Cantilever, flared exhaust stacks and a recessed furnace behind jaws.
    b.plate([[0, 0.244], [0.324, 0.344], [0.588, 0.255], [0.583, 0.093],
      [0.3, 0.056], [0.198, -0.167], [0, -0.225]], -0.132, iron, 0, true);
    for (let i = 0; i < 3; i++) {
      const x = 0.24 + 0.091 * i, y = 0.39 - 0.048 * i;
      block(b, [x, y, -0.12], [0.072, 0.233, 0.112], steel, true);
      block(b, [x, y + 0.091, -0.111], [0.088, 0.063, 0.143], black, true);
      block(b, [x, y + 0.091, -0.036], [0.06, 0.018, 0.009], b.light, true, true);
    }
    block(b, [0.388, 0.276, 0.097], [0.354, 0.145, 0.174], copper, true);
    block(b, [0.388, 0.26, 0.192], [0.315, 0.081, 0.034], black, true);
    for (let i = 0; i < 6; i++) {
      block(b, [0.261 + i * 0.05, 0.26, 0.213], [0.024, 0.078, 0.008], b.trim, true, false, -0.42);
    }
    block(b, [0, 0.026, 0.002], [0.373, 0.531, 0.233], black);
    b.plate([[0, 0.31], [0.224, 0.246], [0.17, 0.129], [0, 0.079]], 0.118, steel, 0, true);
    b.plate([[0.044, 0.066], [0.159, 0.099], [0.214, -0.123],
      [0.081, -0.319], [0.095, -0.042]], 0.131, copper, 0, true);
    b.plate([[0.017, 0.047], [0.174, 0.116], [0.134, 0.049], [0.035, 0.021]], 0.189, 0xff421d, 0, true, true);
    for (let i = 0; i < 4; i++) {
      block(b, [0, -0.04 - i * 0.052, 0.128], [0.15, 0.027, 0.018], iron);
    }
  },
  buildTarget: vent,
  targetRoll: () => 0,
  move(body, t, phase, boss, i) {
    if (i) {
      body.visible = !phase && boss.parts[i - 1]?.alive !== false;
      body.position.set(i === 1 ? -0.388 : 0.388, pressY(i - 1, t), 0.051);
    } else if (phase) {
      heart(body.position, t);
      body.position.y += 0.082;
      body.position.z = 0;
    } else body.position.y = 0.014 * sin(t * 3.26);
    body.rotation.y = 0;
  },
  phases: [
    {
      name: 'Press', hint: 'MATCH A VENT’S HEIGHT  ·  DODGE ON GREEN', hp: [830, 830],
      pose(p, i, t) { p.set(i ? 0.388 : -0.388, pressY(i, t), 0.172); },
      *attack(b, k) {
        const g = b.game;
        yield* stamp(g, live(b), false, b.owner);
        for (const part of live(b)) {
          if (!part.alive) continue;
          const aim = g.ship.pos.clone();
          signal(g, part.pos, 0.39);
          yield 0.4;
          for (let j = -1; j <= 1 && part.alive; j++) {
            rake(g, part.pos, aim, k * PI / 2 + j * 0.21, 11, 1.05, 'red');
            yield 0.19;
          }
        }
        yield 0.52;
      },
    },
    {
      name: 'Meltdown', hint: 'ALIGN THE FURNACE  ·  SIDESTEP THE STRIKE', hp: [1680],
      pose(p, i, t) { heart(p, t); },
      *attack(b, k) {
        const g = b.game, p = b.parts[0].pos;
        yield* stamp(g, b.parts, true, b.owner, 1.22);
        const mark = g.ship.pos.clone();
        signal(g, p, 0.4);
        yield 0.4;
        for (let i = 0; i < 6; i++) {
          wheel(g, p, mark, 15, 0.078 + i * 0.067, k + i * 0.1, i < 3 ? 'red' : 'amber');
          yield 0.156;
        }
        yield 0.93;
      },
    },
  ],
};
