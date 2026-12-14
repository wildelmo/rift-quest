import { BoxGeometry, Mesh, MeshBasicMaterial } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp } from '../../engine/math.js';
import { Enemy } from '../enemies.js';
import { COLORS } from '../fx.js';
import { Foundry } from './sentinel.js';
import { flank, rake, signal, v } from './flight.js';

const { sin, cos } = Math;
const tint = [0xff4725, 0xffbd4e];
let buildChassis, buildClaw;

function chassis() {
  if (!buildChassis) {
    const b = new Foundry(tint);
    // Narrow visor between armoured cheek plates, paired intake slits and
    // backward swept thermal fins. The two cleavers hinge independently.
    b.plate([[-0.075, 0.016], [-0.047, 0.047], [0.047, 0.047], [0.075, 0.016],
      [0.036, -0.057], [-0.036, -0.057]], -0.041, 0x151a26);
    b.plate([[0, 0.029], [0.057, 0.054], [0.075, 0.021], [0, 0.002]], 0, 0x7c8c98, 0, true);
    b.plate([[0, -0.001], [0.053, 0.012], [0.044, -0.004], [0, -0.009]], 0.043, b.light, 0, true, true);
    b.plate([[0.009, -0.019], [0.054, -0.012], [0.033, -0.064], [0.014, -0.047]], 0.003, 0xb34321, 0, true);
    for (const y of [0, 0.023]) {
      b.plate([[0.026, y], [0.11, y + 0.077], [0.092, y + 0.02]], -0.087, 0x475667, 0, true);
      b.add(new BoxGeometry(0.019, 0.006, 0.004), b.trim, { pos: [0.028, y - 0.046, 0.043], glow: true, mirrorX: true });
    }
    buildChassis = b.finish();
    const blade = new Foundry(tint);
    blade.plate([[-0.01, 0.037], [0.033, 0.019], [0.067, -0.063], [0.011, -0.138],
      [0.024, -0.05], [-0.019, -0.014]], -0.012, 0x374453);
    blade.plate([[0.015, 0.026], [0.056, -0.049], [0.037, -0.078], [0.017, -0.036]], 0.028, 0xac522c);
    blade.plate([[0.03, -0.033], [0.041, -0.065], [0.013, -0.124]], 0.074, blade.light, 0, false, true);
    buildClaw = blade.finish();
  }
  const model = buildChassis();
  model.userData.jaws = [-1, 1].map(side => {
    const jaw = buildClaw();
    jaw.position.set(0.059 * side, 0, 0);
    jaw.scale.x = side;
    model.add(jaw);
    return jaw;
  });
  return model;
}

const reticle = mergeGeometries([0, 1, 2, 3].map(i =>
  new BoxGeometry(0.029, 0.0036, 0.002).translate(0.059, 0, 0).rotateZ(i * Math.PI / 2)));
const warning = new MeshBasicMaterial({ color: 0xff7639, toneMapped: false });
export function sight() {
  const mark = new Mesh(reticle, warning);
  mark.visible = false;
  return mark;
}

export function deflectKey(g) {
  return g.options?.xr ? 'OTHER TRIGGER' : g.options?.touch ? 'DEFLECT' : 'SHIFT';
}

// The flank is chosen from the pilot's position. At the chime even a fast
// dodge cannot drag the attack along. The steel hull brakes before the hand
// plane and only the visible shards cross it.
export class Hunter extends Enemy {
  constructor(g, side, start = flank(g, side)) {
    super(g, chassis(), { kind: 'hunter', radius: 0.072, hp: 190, score: 2400, contact: false, explodeScale: 1.65 });
    this.faceVel = false;
    this.pos.copy(start);
    this.mark = sight();
    g.arena.add(this.mark);
    this.onRemove = () => g.arena.remove(this.mark);
    this.run(this.hunt(side));
  }

  get canHijack() {
    return this.alive && (this.action === 'lock' || this.action === 'stunned' || this.action === 'rush');
  }

  damage(amount, point) {
    if (this.action === 'lock') {
      this.charge -= amount;
      if (this.charge <= 0) {
        this.action = 'stunned';
        this.mark.visible = false;
        this.game.sfx.play('armorBreak', this.game.worldPos(this.pos));
        this.game.fx.ring(this.pos, 0.24, COLORS.green, 0.42);
        this.game.addScore(1200, this.pos);
        const steal = !this.game.boss?.wing && this.game.deflector?.ready;
        this.game.hud.showHint(steal ? 'STUNNED  ·  ' + deflectKey(this.game) + ' TO HIJACK' : 'RUSH BROKEN  +1,200', 1);
      }
    }
    const weak = this.action === 'stunned' || this.action === 'recover';
    super.damage(amount * (weak ? 1.7 : this.action === 'lock' ? 1 : 0.45), point);
  }

  tick() {
    const open = this.action === 'lock' || this.action === 'stunned';
    const spread = open ? 1.02 : this.action === 'rush' ? -0.25 : 0.25 + 0.19 * sin(this.t * 5);
    const [left, right] = this.model.userData.jaws;
    left.rotation.z = -spread;
    right.rotation.z = spread;
    this.model.rotation.z = clamp(-this.vel.x * 0.41, -0.58, 0.58);
    if (this.mark.visible) {
      this.mark.scale.setScalar(1 + Math.max(0, this.lockedAt + 0.94 - this.t));
      this.mark.rotation.z = (this.t - this.lockedAt) * 1.5;
    }
  }

  *hunt(side) {
    const g = this.game;
    this.action = 'enter';
    this.moveTo(v(0.46 * side, 0.21, -1.04), 0.8);
    yield 0.83;
    for (let pass = 0; pass < 2; pass++) {
      this.action = 'stalk';
      if (pass) side = g.ship.pos.x > 0 ? -1 : 1;
      const aim = v();
      this.mover = dt => {
        const p = g.ship.pos;
        aim.set(clamp(p.x * 0.76 + 0.31 * side, -0.53, 0.53),
          clamp(p.y + 0.139 * sin(this.t * 2.8), -0.23, 0.4), -0.88 + 0.16 * cos(this.t * 1.56));
        this.pos.lerp(aim, 1 - Math.exp(-3.1 * dt));
      };
      yield 0.51;
      rake(g, this.pos, g.ship.pos, side * 0.3, 5, 0.78, 'amber', 0.37);
      yield 0.81;
      this.mover = null;
      this.action = 'lock';
      this.lockedAt = this.t;
      this.charge = 23;
      const target = g.ship.pos.clone();
      this.mark.position.copy(target);
      this.mark.position.z = Math.min(-0.085, target.z - 0.06);
      this.mark.visible = true;
      signal(g, this.pos, 0.94);
      if (!g.boss?.wing && g.deflector?.ready) {
        g.hud.showHint('LOCKED  ·  TAP ' + deflectKey(g) + ' TO HIJACK', 1.35);
      }
      yield 0.94;
      if (this.action !== 'stunned') {
        this.action = 'rush';
        this.moveTo(v(target.x, target.y, Math.min(-0.37, target.z - 0.35)), 0.43);
        yield 0.45;
        rake(g, this.pos, target, pass ? Math.PI / 2 : 0, 5, 0.95, 'red', 0.43);
        this.action = 'recover';
      }
      this.mark.visible = false;
      yield 0.81;
    }
    this.action = 'exit';
    this.moveTo(flank(g, -side), 0.9, undefined, () => this.remove());
  }
}
