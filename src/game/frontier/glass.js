import { OctahedronGeometry } from 'three';
import { COLORS } from '../fx.js';
import { Enemy } from '../enemies.js';
import { Foundry } from './sentinel.js';
import { launch, flank, v, clear, gate, rake, signal, live } from './flight.js';

const { sin, cos, PI } = Math;
const ice = 0x91cef5, steel = 0x283d6a, ink = 0x10182d;
const tint = [0x69eaff, 0xb497ff];

// A curtain belongs to its weavers, even after the dots have passed the
// formation. Keep an unguarded gap for pilots who haven't learned to cut yet.
function curtain(g, weavers, angle, gap, offset) {
  const c = cos(angle), s = sin(angle);
  for (const part of weavers) {
    if (!part.alive) continue;
    const opts = { source: part.sourceId };
    for (let i = -3; i <= 3; i++) {
      const x = ((part.index - 1) * 7 + i) * 0.053;
      if (Math.abs(x - gap) < 0.081) continue;
      g.bullets.spawn(c * x - s * offset, s * x + c * offset, -1.19,
        0, 0, 0.43, part.index === 1 ? 'medium' : 'violet', opts);
    }
  }
  g.sfx.play('enemyShotBig', g.worldPos(v(0, 0, -1)), { vol: 0.52, rate: 1.32 });
}

function crystal(b, x, y, z, w, h, color, glow = false, roll = 0, mirrorX = false) {
  b.add(new OctahedronGeometry(1), color, {
    pos: [x, y, z], scale: [w, h, w * 0.79], rot: [0, 0.48, roll], glow, mirrorX,
  });
}

let makeWeaver;
function weaver() {
  if (!makeWeaver) {
    const b = new Foundry(tint);
    crystal(b, 0, 0, 0, 0.048, 0.086, steel);
    crystal(b, 0, -0.008, 0.027, 0.023, 0.049, 0xffb840, true);
    crystal(b, 0, -0.007, 0.041, 0.009, 0.033, 0xfff3be, true);
    for (let i = 0; i < 3; i++) {
      const x = 0.047 + i * 0.021, y = i * 0.032 - 0.028;
      crystal(b, x, y, -0.014, 0.021, 0.083 - i * 0.009, i === 1 ? steel : ice, false, -0.4 - i * 0.21, true);
      crystal(b, x, y, 0, 0.004, 0.054, b.light, true, -0.4 - i * 0.21, true);
    }
    makeWeaver = b.finish();
  }
  return makeWeaver();
}

class Weaver extends Enemy {
  constructor(g, index, small = false) {
    super(g, weaver(), { kind: 'weaver', hp: small ? 11 : 85, radius: small ? 0.035 : 0.068,
      score: small ? 520 : 1700, explodeScale: small ? 0.84 : 1.55 });
    this.faceVel = false;
    this.index = index;
    this.sourceId = this.group.id;
    this.model.scale.setScalar(small ? 0.5 : 1);
    this.tick = () => { this.model.rotation.y = 0.44 * sin(this.t * 5 + index); };
  }

  kill() {
    if (!this.alive) return;
    this.game.bullets.cancelSource(this.sourceId);
    super.kill();
  }
}

function* loom(g, angle, side, rows) {
  const team = [0, 1, 2].map(i => {
    const e = new Weaver(g, i);
    const lane = (i - 1) * 0.37;
    e.pos.copy(flank(g, i === 1 ? side : i - 1));
    e.moveTo(v(cos(angle) * lane, 0.06 + sin(angle) * lane, -1.13), 1.1);
    e.model.rotation.z = angle;
    e.dropCapsule = i === 1 + side;
    return e;
  });
  yield 1.15;
  for (let j = 0; j < rows && team.some(e => e.alive); j++) {
    const y = 0.28 - j * 0.107;
    for (const e of team) {
      if (!e.alive) continue;
      const lane = (e.index - 1) * 0.37;
      e.moveTo(v(cos(angle) * lane - sin(angle) * y, sin(angle) * lane + cos(angle) * y, -1.11), 0.36);
    }
    yield 0.38;
    curtain(g, team, angle, side * (0.19 - j * 0.083), y);
    yield 0.22;
  }
  // Leave a last chance to cut the rows already on their way.
  const exit = g.time + 1.75;
  yield () => g.time >= exit || team.every(e => !e.alive);
  for (const e of team) if (e.alive) e.moveTo(flank(g, side), 0.82, undefined, () => e.remove());
  yield 0.55;
}

function* shutters(g) {
  yield* launch(g, 'slalom', 'BREAK A WEAVER TO CUT ITS COLUMN');
  for (const side of [-1, 1, -1, 1]) yield* loom(g, 0, side, 5);
  yield clear(g);
}

// Kill the mother before she ejects the next pair of gliding offspring.
function brood(g, side) {
  const mother = new Weaver(g, 1);
  mother.pos.copy(flank(g, side));
  mother.moveTo(v(0.38 * side, 0.27, -0.98), 1.22);
  mother.dropCapsule = true;
  mother.run((function* () {
    yield 1.32;
    for (let i = 0; i < 4; i++) {
      for (const dir of [-1, 1]) {
        const child = new Weaver(g, i, true);
        child.pos.copy(mother.pos);
        child.model.rotation.z = -side * 0.87;
        child.followPath([child.pos.clone(), v(side * 0.21, 0.19 + dir * 0.22, -0.7),
          v(-side * 0.32, 0.06 - dir * 0.21, -0.55), flank(g, -side)], 4.2, { done: () => child.remove() });
        child.run((function* () {
          yield 1.54;
          rake(g, child.pos, g.ship.pos, dir * 0.52, 5, 0.85, 'amber', 0.36);
        })());
      }
      yield 1.05;
    }
    mother.moveTo(flank(g, side), 0.8, undefined, () => mother.remove());
  })());
}

function* counterflow(g) {
  yield* launch(g, 'counter', 'STOP THE BROOD BEFORE IT HATCHES');
  for (const side of [1, -1, 1, -1]) {
    brood(g, side);
    for (let i = 0; i < 6; i++) {
      gate(g, PI / 2, side * 0.13, side * (0.33 - i * 0.13), 'violet');
      yield 0.77;
    }
  }
  yield clear(g);
}

function* refraction(g) {
  yield* launch(g, 'refraction', 'CUT A DIAGONAL  ·  WATCH THE BROOD');
  for (const side of [-1, 1, 1, -1]) {
    brood(g, -side);
    yield* loom(g, 0.62 * side, side, 6);
  }
  yield clear(g);
}

// The head, each pair of fins and the exposed crystals sample one travelling
// curve. A spine can be shot off without leaving its gold hit area floating.
function spine(p, i, t, strike) {
  const u = t * (strike ? 1.65 : 1.15) - i * 0.82;
  if (strike) p.set(0.34 * sin(u * 0.68), 0.19 * sin(u), 0.23 - i * 0.077);
  else p.set(0.45 - i * 0.196 + 0.093 * sin(u * 0.64), 0.16 * sin(u), 0.046 * cos(u));
  return p;
}

export const glass = {
  name: 'Glass Tide', song: 'glass', boss: 'PRISM', tint,
  brief: 'Cut lanes through the crystal curtains. Break the spines of the ice serpent.',
  waves: [['ICE SHUTTERS', shutters], ['HATCHERY', counterflow], ['REFRACTION', refraction]],
  layers: ['head', 'rib', 'rib', 'rib', 'rib', 'tail'],
  build(b, name) {
    if (name === 'head') {
      crystal(b, 0, 0, 0, 0.157, 0.164, steel);
      crystal(b, 0, 0.083, 0.036, 0.102, 0.151, ice);
      crystal(b, 0, 0.133, 0.116, 0.018, 0.106, b.light, true);
      for (let i = 0; i < 3; i++) {
        crystal(b, 0.118 + 0.022 * i, 0.11 - i * 0.08, -0.015, 0.042, 0.212 - i * 0.025,
          i % 2 ? b.trim : ice, false, -0.39 - 0.47 * i, true);
      }
      b.plate([[0.014, 0.045], [0.187, 0.123], [0.138, -0.058], [0.059, -0.191], [0.091, -0.015]], 0.084, ice, 0, true);
      b.plate([[0.029, 0.02], [0.151, 0.083], [0.117, 0.004], [0.068, -0.026]], 0.13, ink, 0, true);
      b.plate([[0.048, 0.017], [0.134, 0.063], [0.094, 0.017]], 0.174, b.light, 0, true, true);
    } else {
      crystal(b, 0, 0, 0, 0.206, 0.105, steel);
      crystal(b, 0, 0, 0.01, 0.143, 0.153, ice);
      for (const s of [-1, 1]) {
        crystal(b, -0.068, 0.121 * s, 0, 0.057, 0.193, steel, false, 0.57 * s);
        crystal(b, -0.069, 0.154 * s, 0.025, 0.04, 0.154, b.trim, false, 0.57 * s);
        crystal(b, -0.067, 0.14 * s, 0.063, 0.01, 0.115, b.light, true, 0.57 * s);
      }
      if (name === 'tail') crystal(b, -0.108, 0, 0, 0.074, 0.266, ice, false, 1.55);
    }
  },
  buildTarget(b) {
    crystal(b, 0, 0, 0, 0.091, 0.138, ink);
    crystal(b, 0, 0, 0.036, 0.069, 0.115, 0xffaa24, true);
    crystal(b, 0, 0, 0.071, 0.037, 0.078, 0xfff6cb, true);
    crystal(b, 0.068, 0, 0.056, 0.016, 0.064, 0xffcf69, false, -0.19, true);
  },
  targetRoll(i, t, b) { return b.phaseIndex ? 0 : 0.22 * cos(1.15 * t - (i + 1) * 0.82); },
  move(body, t, phase, boss, i) {
    spine(body.position, i, t, phase);
    body.rotation.z = i ? 0.22 * cos(1.15 * t - i * 0.82) : 0.22 * sin(1.4 * t);
    const broken = i && i <= 3 && boss.parts[i - 1]?.alive === false;
    if (i) body.scale.multiplyScalar(phase ? 0.78 - 0.081 * i : broken ? 0.51 : 1 - 0.045 * i);
  },
  onBreak(p) { p.boss.game.bullets.cancelSource(p.object.id); },
  phases: [
    {
      name: 'Spines', hint: 'BREAK THE SPINES TO CUT THE CURTAIN', hp: [350, 350, 350],
      pose(p, i, t) { spine(p, i + 1, t, false).z += 0.12; },
      *attack(b, k) {
        const g = b.game;
        // The head leads from screen right, so the left spine owns lane zero.
        const team = live(b).map(p => ({ get alive() { return p.alive; },
          index: 2 - p.index, sourceId: p.object.id }));
        for (let i = 0; i < 6; i++) {
          curtain(g, team, sin(k) * 0.46, 0.22 - i * 0.078, 0.27 - i * 0.102);
          yield 0.46;
        }
        const p = b.shells[0].position.clone().add(b.station);
        signal(g, p);
        yield 0.55;
        rake(g, p, g.ship.pos, k * PI / 3, 13, 1.05);
        yield 1.1;
      },
    },
    {
      name: 'Fangs', hint: 'HIT THE JAWS DURING CHARGE TO STOP THE VOLLEY', hp: [1060],
      pose(p, i, t) { spine(p, 0, t, true).z += 0.16; p.y -= 0.069; },
      *attack(b, k) {
        const g = b.game, jaw = b.parts[0];
        const angle = k % 2 ? PI / 2 : 0;
        for (let i = -2; i <= 2; i++) {
          gate(g, angle, i * 0.08, i * 0.122, 'violet');
          yield 0.39;
        }
        const aim = g.ship.pos.clone(), start = jaw.hp;
        signal(g, jaw.pos, 1.2);
        for (let i = 0; i < 6; i++) {
          g.fx.inward(jaw.pos, 0.23, COLORS.amber, 5);
          yield 0.2;
        }
        if (start - jaw.hp >= 52) {
          g.sfx.play('armorBreak', g.worldPos(jaw.pos));
          g.hud.showHint('VOLLEY INTERRUPTED', 1.1);
          g.addScore(1500, jaw.pos);
        } else for (let i = -2; i <= 2; i++) {
          rake(g, jaw.pos, aim, angle + i * 0.32, 9, 0.81, 'amber');
          yield 0.14;
        }
        yield 0.94;
      },
    },
  ],
};
