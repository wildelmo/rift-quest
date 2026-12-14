import { BoxGeometry, CylinderGeometry, Mesh, MeshBasicMaterial } from 'three';
import { Enemy } from '../enemies.js';
import { COLORS } from '../fx.js';
import { sunbeams } from '../sunbeams.js';
import { Hunter } from './hunter.js';
import { Foundry } from './sentinel.js';
import { launch, flank, gate, v, mouth, clear, signal, live, rake, wheel } from './flight.js';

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
      // Keep the green confirmation in front of the opaque vent.
      const face = p.pos.clone();
      face.z += p.radius;
      g.fx.ring(face, 0.306 - i * 0.027, COLORS.green, warn / 2);
      g.fx.inward(face, 0.16, COLORS.green, 5);
    }
    yield warn / 3;
  }
  for (const p of marked) if (p.alive) {
    const hit = p.pos.clone();
    p.damage(p.boss || p.kind === 'reactor' ? Math.min(295, p.maxHp * 0.38) : p.hp, hit);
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

function* pursuit(g) {
  yield* launch(g, 'hunt', 'DODGE THE MARK  ·  FIRE INTO OPEN JAWS');
  const scout = new Hunter(g, 1);
  scout.dropCapsule = true;
  yield clear(g);
  // The second hunter springs from the exposed flank when its partner
  // rushes or is staggered. A quick break brings the next threat forward.
  const lead = new Hunter(g, -1);
  yield () => !lead.alive || lead.action === 'rush' || lead.action === 'stunned';
  new Hunter(g, g.ship.pos.x < 0 ? 1 : -1);
  yield clear(g);
  g.hud.showHint('PACK INBOUND  ·  WATCH BOTH FLANKS', 2);
  for (const side of [1, -1, 1]) {
    const hunter = new Hunter(g, side);
    hunter.dropCapsule = side < 0;
    yield 1.41;
  }
  yield clear(g);
}

let makeCell, makeCarrier, makeReactor;
const doorDesigns = new Map();
const meter = new BoxGeometry(0.27, 0.011, 0.006).translate(0.135, 0, 0);
const amber = new MeshBasicMaterial({ color: 0xffc547, toneMapped: false });

function showIntegrity(enemy, height) {
  const bar = new Mesh(meter, amber);
  bar.position.set(-0.135, height, 0.092);
  enemy.group.add(bar);
  enemy.tick = () => { bar.scale.x = Math.max(0, enemy.hp / enemy.maxHp); };
}
function cellModel() {
  if (!makeCell) {
    const b = new Foundry(tint);
    b.add(new CylinderGeometry(0.043, 0.043, 0.119, 8), 0xffdc38, { glow: true });
    for (const y of [-0.064, 0.064]) {
      b.add(new CylinderGeometry(0.051, 0.051, 0.023, 8), iron, { pos: [0, y, 0] });
      b.add(new CylinderGeometry(0.039, 0.039, 0.012, 8), copper, { pos: [0, y * 1.24, 0] });
    }
    for (let i = 0; i < 4; i++) {
      block(b, [0.043 * sin(i * PI / 2), 0, 0.043 * cos(i * PI / 2)], [0.012, 0.118, 0.012], steel);
    }
    block(b, [0, 0, 0.049], [0.015, 0.073, 0.003], 0xfff9c8, false, true);
    makeCell = b.finish();
  }
  return makeCell();
}

class FuelCell extends Enemy {
  constructor(g, host, side) {
    super(g, cellModel(), { kind: 'fuel', hp: 21, radius: 0.057, score: 620, contact: false, explodeScale: 1.4 });
    this.pos.copy(flank(g, side));
    this.faceVel = false;
    this.cancelRadius = 0.39;
    this.host = host;
    this.moveTo(v(0.49 * side, 0.34, -0.85), 0.77);
    this.run(this.cross(side));
  }

  *cross(side) {
    yield 0.8;
    const waypoint = v();
    // Follow the carrier for a short, readable detonation window.
    this.mover = dt => {
      waypoint.copy(this.host.pos);
      waypoint.x += side * 0.17;
      waypoint.y -= 0.14;
      waypoint.z += 0.175;
      this.pos.lerp(waypoint, 1 - Math.exp(-3.6 * dt));
    };
    yield 2.48;
    this.moveTo(flank(this.game, -side), 1.05, undefined, () => this.remove());
  }

  tick() {
    this.model.rotation.y = this.t * 1.6;
    this.model.rotation.z = sin(this.t * 2) * 0.18;
    const close = this.host.alive && this.host.pos.distanceTo(this.pos) < this.cancelRadius;
    if (close && (!this.primed || this.t >= this.nextPulse)) {
      if (!this.primed) this.game.sfx.play('ui', this.game.worldPos(this.pos));
      this.nextPulse = this.t + 0.56;
      const face = this.pos.clone();
      face.z += 0.07;
      this.game.fx.ring(face, 0.25, COLORS.green, 0.56);
    }
    this.primed = close;
    this.model.scale.setScalar(close ? 1.24 + 0.085 * sin(17 * this.t) : 1);
  }

  kill() {
    if (!this.alive) return;
    const g = this.game;
    super.kill();
    g.fx.ring(this.pos, this.cancelRadius * 2, COLORS.amber, 0.51);
    let hits = 0;
    for (const target of g.enemies) {
      if (!target.alive || target.pos.distanceTo(this.pos) > this.cancelRadius) continue;
      if (target === this.host) target.damage(296, this.pos);
      else if (target.kind === 'hunter') target.damage(target.hp * 3, this.pos);
      else continue;
      hits++;
    }
    if (hits) {
      g.sfx.play('boom', g.worldPos(this.pos), { vol: 0.9, rate: 0.75 });
      g.hud.showHint('FUEL DETONATION  ×' + hits, 1.33);
      g.addScore(2400 * hits, this.pos);
    }
  }
}

function carrierModel() {
  if (!makeCarrier) {
    const b = new Foundry(tint);
    vent(b);
    // A low, wide armored tender. Cargo hooks hang over the exposed cells.
    b.plate([[0, 0.112], [0.26, 0.061], [0.34, -0.028], [0.26, -0.093],
      [0.122, -0.053], [0, -0.114]], -0.104, iron, 0, true);
    b.plate([[0.061, 0.113], [0.284, 0.047], [0.217, -0.012], [0.085, 0.021]], -0.053, copper, 0, true);
    b.plate([[0.24, 0.04], [0.331, -0.012], [0.26, -0.157], [0.223, -0.141],
      [0.277, -0.062]], -0.031, steel, 0, true);
    block(b, [0.184, -0.036, -0.027], [0.175, 0.059, 0.049], black, true);
    for (let i = 0; i < 5; i++) {
      block(b, [0.117 + i * 0.029, -0.036, 0.001], [0.016, 0.033, 0.005], b.light, true, true, -0.23);
    }
    block(b, [0.11, 0.09, -0.083], [0.064, 0.089, 0.11], steel, true);
    block(b, [0.11, 0.116, -0.022], [0.051, 0.01, 0.007], b.trim, true, true);
    makeCarrier = b.finish();
  }
  return makeCarrier();
}

function* flashpoint(g) {
  yield* launch(g, 'fuel', 'SHOOT GOLD CELLS NEAR THE CARRIER');
  const ship = new Enemy(g, carrierModel(),
    { kind: 'carrier', hp: 1650, radius: 0.112, score: 13000, contact: false, explodeScale: 3.5 });
  showIntegrity(ship, 0.174);
  ship.maxLife = Infinity;
  ship.faceVel = false;
  ship.dropCapsule = true;
  ship.pos.copy(mouth(g, 'front'));
  ship.moveTo(v(0, 0.15, -1.12), 1.21);
  ship.run((function* () {
    yield 1.24;
    ship.mover = () => {
      const t = ship.t - 1.24;
      ship.pos.set(0.31 * sin(t * 0.81), 0.15 + 0.113 * sin(t * 1.68), -1.12 + 0.076 * sin(t));
      ship.model.rotation.z = -0.135 * cos(t * 0.81);
    };
    for (let i = 0; ; i++) {
      const side = i % 2 ? 1 : -1;
      new FuelCell(g, ship, side);
      signal(g, ship.pos, 0.62);
      yield 0.62;
      const focus = g.ship.pos.clone();
      for (let j = 0; j < 4; j++) {
        wheel(g, ship.pos, focus, 12, 0.14 + j * 0.061, j * side * 0.25, 'amber');
        yield 0.23;
      }
      yield 0.94;
      if (!g.enemies.some(e => e.alive && e.kind === 'hunter')) {
        new Hunter(g, side, ship.pos.clone());
      }
      yield 1.46;
    }
  })());
  yield () => !ship.alive;
  // No more fab launches. Unused fuel burns out with its parent.
  for (const e of g.enemies) if (e.alive && e.host === ship) e.remove();
  yield clear(g);
}

// Two independently destructible doors. The left battery controls the dot
// curtains, the right one launches hunters. Killing either stops that threat.
function doorModel(side) {
  if (!doorDesigns.has(side)) {
    const b = new Foundry(tint);
    b.plate([[-0.213, 0.327], [0.086, 0.327], [0.192, 0.24], [0.192, -0.24],
      [0.1, -0.321], [-0.213, -0.321]], -0.148, iron);
    block(b, [-0.192, 0, -0.068], [0.037, 0.61, 0.09], steel);
    block(b, [-0.161, 0, -0.047], [0.011, 0.57, 0.013], b.light, false, true);
    block(b, [0, 0, -0.074], [0.231, 0.247, 0.082], black);
    for (const s of [-1, 1]) {
      block(b, [0, s * 0.191, -0.062], [0.303, 0.149, 0.085], copper);
      block(b, [0, s * 0.191, -0.012], [0.283, 0.123, 0.016], black);
      block(b, [0, s * 0.268, -0.061], [0.296, 0.021, 0.122], steel);
      if (side < 0) {
        // Match the gold, evenly spaced rounds coming out of the battery.
        for (let i = -2; i <= 2; i++) {
          const x = i * 0.054;
          block(b, [x, s * 0.191, 0], [0.047, 0.112, 0.015], iron);
          for (const y of [0.165, 0.217]) {
            b.add(new CylinderGeometry(0.018, 0.021, 0.011, 8), 0xffc135,
              { pos: [x, s * y, 0.012], rot: [PI / 2, 0, 0], glow: true });
          }
        }
      } else {
        // The hangar has the hunter's swept brow and two projecting jaws.
        block(b, [0.051, s * 0.182, 0.009], [0.111, 0.031, 0.011], 0xff4725, true, true, s * 0.39);
        b.plate([[0.073, s * 0.212], [0.158, s * 0.258], [0.179, s * 0.156],
          [0.099, s * 0.076], [0.126, s * 0.158]], 0.007, steel, 0, true);
        block(b, [0.122, s * 0.14, 0.052], [0.022, 0.088, 0.01], 0xff4725, true, true, -s * 0.5);
      }
    }
    vent(b);
    doorDesigns.set(side, b.finish());
  }
  const model = doorDesigns.get(side)();
  model.scale.x = side;
  return model;
}

function door(g, side) {
  const e = new Enemy(g, doorModel(side), {
    kind: side < 0 ? 'curtain' : 'hangar', hp: 435, radius: 0.104, score: 3500, explodeScale: 2.6, contact: false,
  });
  let guard;
  e.onRemove = () => {
    if (e.hp > 0) return;
    if (side < 0) g.bullets.cancelSource(e.group.id);
    else if (guard?.alive) guard.kill();
    g.hud.showHint(side < 0 ? 'CURTAIN OFFLINE' : 'HANGAR OFFLINE', 1.6);
  };
  e.faceVel = false;
  e.maxLife = Infinity;
  e.pos.copy(flank(g, side));
  e.moveTo(v(side * 0.218, 0.08, -1.06), 1.12);
  e.run((function* () {
    yield 1.36;
    for (let i = 0; ; i++) {
      if (side < 0) {
        for (let j = 0; j < 5; j++) {
          gate(g, i % 2 ? PI / 2 : 0, 0.18 - j * 0.09, 0.24 - j * 0.105, 'amber', 0.39, e.group.id);
          yield 0.52;
        }
        yield 2.55;
      } else {
        if (!guard?.alive) {
          guard = new Hunter(g, g.ship.pos.x > 0 ? -1 : 1, e.pos.clone());
        }
        yield 4.2;
      }
    }
  })());
  return e;
}

function coreModel() {
  if (!makeReactor) {
    const b = new Foundry(tint);
    // A suspended crucible with a hot vertical seam and two cooling vanes.
    block(b, [0, 0, -0.108], [0.183, 0.68, 0.126], black);
    block(b, [0, 0, -0.023], [0.127, 0.466, 0.072], 0xff5018, false, true);
    block(b, [0, 0, 0.022], [0.05, 0.269, 0.019], 0xffec8c, false, true);
    for (const s of [-1, 1]) {
      block(b, [0, s * 0.264, 0], [0.311, 0.097, 0.129], steel);
      block(b, [0, s * 0.214, 0.059], [0.249, 0.042, 0.048], copper);
      for (let i = 0; i < 5; i++) {
        block(b, [0.158 + 0.011 * i, s * (0.061 + 0.031 * i), -0.066],
          [0.154, 0.018, 0.092], i % 2 ? iron : steel, true, false, 0.26 * s);
      }
    }
    block(b, [0.094, 0, 0], [0.052, 0.401, 0.09], copper, true);
    block(b, [0.095, 0, 0.051], [0.017, 0.368, 0.01], b.trim, true, true);
    makeReactor = b.finish();
  }
  return makeReactor();
}

function* breach(g) {
  yield* launch(g, 'breach', 'LEFT CUTS THE ROWS  ·  RIGHT STOPS HUNTERS');
  const doors = [door(g, -1), door(g, 1)];
  yield 2.72;
  g.hud.showHint('LINE UP A VENT  ·  SIDESTEP ON GREEN', 2.4);
  let strikes = 0;
  while (doors.some(e => e.alive)) {
    yield 0.74;
    if (!doors.some(e => e.alive)) break;
    yield* stamp(g, doors, strikes++ % 2 === 0, null, 1.52);
  }
  g.hud.showHint('REACTOR EXPOSED  ·  LURE THE STRIKE', 3.3);
  const core = new Enemy(g, coreModel(), {
    kind: 'reactor', hp: 1320, radius: 0.136, score: 15000, explodeScale: 4, contact: false,
  });
  showIntegrity(core, 0.363);
  core.faceVel = false;
  core.maxLife = Infinity;
  core.pos.copy(mouth(g, 'front'));
  core.moveTo(v(0, 0.06, -1.05), 1.05);
  core.run((function* () {
    yield 1.09;
    core.mover = () => {
      const t = core.t - 1.09;
      core.pos.set(0.235 * sin(t), 0.06 + 0.116 * sin(t * 2), -1.05);
    };
    for (let i = 0; ; i++) {
      const vertical = i % 2 === 0;
      const focus = g.ship.pos.clone();
      for (let j = -2; j <= 2; j++) {
        rake(g, core.pos, focus, (vertical ? 0 : PI / 2) + j * 0.25, 9, 1.09, 'red', 0.37);
        yield 0.22;
      }
      yield 0.75;
      yield* stamp(g, [core], vertical, core, 1.39);
      yield 0.34;
    }
  })());
  yield () => !core.alive;
  g.bullets.cancelAll(true);
  for (const e of g.enemies) if (e.alive && e.kind === 'hunter') e.kill();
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
  name: 'Ember Forge', song: 'forge', boss: 'ANVIL', tint, objective: true,
  brief: 'Break a hunter’s rush, detonate fuel beside a carrier and tear open the factory before Anvil arrives.',
  waves: [['HOT PURSUIT', pursuit], ['FLASHPOINT', flashpoint], ['BREACH', breach]],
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
