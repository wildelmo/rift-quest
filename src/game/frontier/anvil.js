import { BoxGeometry, CylinderGeometry } from 'three';
import { clamp, easeInOutCubic } from '../../engine/math.js';
import { COLORS } from '../fx.js';
import { v, signal, wheel, rake } from './flight.js';
import { deflectKey, sight } from './hunter.js';
import { Sentinel } from './sentinel.js';
import { Wing } from './wing.js';

const { sin, cos, PI } = Math;
const WARNING = 1.46;

// The sentinel lives from stage entry through the last collapse. Keep the
// stolen craft here, outside the hostile, pickup and homing target lists.
export class Anvil extends Sentinel {
  constructor(g) {
    super(g);
    this.mark = sight();
    this.root.add(this.mark);
  }

  update(dt) {
    super.update(dt);
    const g = this.game, pulse = g.deflector;
    if (this.phase === 'dying') {
      this.mark.visible = false;
      this.wing?.leave();
      this.wing = null;
      return;
    }
    // Consume each activation once. A held pulse can still deflect every
    // incoming orb normally, but can't both steal and launch the same craft.
    if (pulse?.active && pulse.activatedAt !== this.lastTap && g.ship.active) {
      this.lastTap = pulse.activatedAt;
      if (this.wing) this.wing.launch();
      else {
        const hunter = g.enemies.find(e => e.canHijack);
        if (hunter) this.wing = new Wing(g, hunter);
      }
    }
    this.wing?.update(dt);
  }

  dispose() {
    this.wing?.leave();
    super.dispose();
  }
}

// The visible vent and the collision sphere follow the same pose. The
// chassis stops beyond the hand plane. Only the shards cross the mark.
const rush = v();
function heart(p, index, t, boss) {
  p.set(0.217 * sin(t * 1.1), -0.082 + 0.065 * cos(t * 3.3), 0.21);
  const lock = boss.lock;
  if (!lock) return;
  if (lock.broken) {
    p.lerp(lock.from, 1 - easeInOutCubic((t - lock.broken) / 0.73));
  } else if (!lock.fired) {
    p.copy(lock.from);
  } else {
    const dt = t - lock.fired;
    rush.lerpVectors(lock.from, lock.to, easeInOutCubic(dt / 0.49));
    p.lerp(rush, 1 - easeInOutCubic((dt - 0.75) / 0.82));
  }
}

// Two articulated mandibles unfold from behind the exhaust stacks.
export function mandible(b) {
  b.plate([[-0.045, 0.066], [0.085, 0.11], [0.21, -0.04], [0.174, -0.231],
    [0.012, -0.392], [0.093, -0.17], [0.069, -0.064], [-0.039, -0.035]], 0, 0x30303c);
  b.plate([[0.044, 0.095], [0.21, 0.188], [0.188, 0.048], [0.214, -0.066],
    [0.146, -0.111], [0.114, 0.009]], 0.036, 0x788492);
  b.plate([[0.051, 0.043], [0.139, 0.078], [0.202, -0.072], [0.174, -0.183],
    [0.115, -0.142]], 0.077, 0xbb5429);
  b.plate([[0.13, -0.093], [0.166, -0.184], [0.038, -0.338], [0.095, -0.176]],
    0.103, 0xff451a, 0, false, true);
  b.plate([[0.112, -0.16], [0.129, -0.182], [0.041, -0.333]], 0.106, 0xffea93, 0, false, true);
  for (let i = 0; i < 3; i++) {
    b.add(new BoxGeometry(0.061, 0.013, 0.008), 0x121424,
      { pos: [0.095 + i * 0.019, 0.024 - i * 0.036, 0.124], rot: [0, 0, 0.5] });
  }
  b.add(new CylinderGeometry(0.066, 0.074, 0.11, 12), 0x788492, { pos: [0, 0, 0.057], rot: [PI / 2, 0, 0] });
  b.add(new CylinderGeometry(0.043, 0.049, 0.014, 8), 0x121424, { pos: [0, 0, 0.12], rot: [PI / 2, 0, 0] });
  b.ring(0.034, 0.006, 0.132, 0xff7e31, true, 12);
}

export function moveJaw(body, t, phase, boss, side) {
  body.visible = phase === 1;
  if (!body.visible) return;
  const deploy = boss.phase === 'break' ? easeInOutCubic(t / 1.28) : 1;
  const lock = boss.lock;
  const wide = lock?.broken ? 1 : lock?.fired ? 0 : lock ? easeInOutCubic((t - lock.start) / 0.66) : 0.23;
  body.position.copy(boss.shells[0].position);
  body.position.x += side * (0.11 + 0.113 * deploy);
  body.position.y += 0.07;
  body.position.z += 0.065;
  body.rotation.z = side * (-0.29 + wide * 1.12);
  body.scale.multiplyScalar(deploy);
  body.scale.x *= side;
}

export function moveHead(body, t, boss) {
  heart(body.position, 0, t, boss);
  body.position.y += 0.082;
  body.position.z -= 0.21;
  body.scale.x *= 0.81;
  if (boss.mark.visible) {
    const age = t - boss.lock.start;
    boss.mark.scale.setScalar(1.2 + Math.max(0, WARNING - age));
    boss.mark.rotation.z = 1.5 * age;
  }
}

function* attack(b, cycle) {
  const g = b.game, core = b.parts[0];
  const focus = g.ship.pos.clone();
  for (let i = 0; i < 4; i++) {
    wheel(g, core.pos, focus, 13, 0.18 + 0.06 * i, i * 0.36, 'amber');
    yield 0.26;
  }
  const target = g.ship.pos.clone();
  const from = core.object.position.clone();
  const to = v(clamp(target.x, -0.34, 0.34), clamp(target.y - b.station.y, -0.22, 0.2), 0.459);
  const lock = b.lock = { start: b.time, from, to };
  b.mark.position.copy(target).sub(b.station);
  b.mark.position.z = Math.min(-0.085, target.z - 0.06) - b.station.z;
  b.mark.visible = true;
  signal(g, core.pos, WARNING);
  g.haptic(0.22, 42, 'both');
  if (b.wing && g.deflector.ready) g.hud.showHint('DODGE OR TAP ' + deflectKey(g) + ' TO INTERCEPT', WARNING);
  else g.hud.showHint('LOCKED  ·  LEAVE THE MARK', WARNING);
  yield WARNING;
  // Commands are sampled after the scheduler. Allow a tap on the final
  // frame of the warning and let an in-flight intercept land before firing.
  if (b.wing && g.deflector.active && b.lastTap !== g.deflector.activatedAt) yield;
  if (b.wing?.target === core) yield () => b.wing?.target !== core;
  if (lock.broken) {
    yield 1.16;
  } else {
    lock.fired = b.time;
    g.sfx.play('thrum', g.worldPos(core.pos), { vol: 0.93, rate: 1.42 });
    yield 0.49;
    b.mark.visible = false;
    g.fx.ring(core.pos, 0.43, COLORS.orange, 0.35);
    const axis = cycle % 2 ? PI / 4 : 0;
    for (const angle of [axis, axis + PI / 2]) {
      rake(g, core.pos, target, angle, 13, 1.19, 'red', 0.49);
      yield 0.17;
    }
    yield 0.76;
  }
  b.lock = null;
  yield 0.39;
}

export const meltdown = {
  name: 'Meltdown', hint: 'DODGE THE MARK  ·  SHOOT THE OPEN JAWS', hp: [1580],
  pose: heart, attack,
};
