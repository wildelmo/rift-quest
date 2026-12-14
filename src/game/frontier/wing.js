import { MeshBasicMaterial } from 'three';
import { clamp, easeInOutCubic } from '../../engine/math.js';
import { SHAPE } from '../../engine/billboards.js';
import { chooseCapsule } from '../enemies.js';
import { COLORS } from '../fx.js';
import { v } from './flight.js';
import { deflectKey } from './hunter.js';

const lights = new MeshBasicMaterial({ color: 0x38ffef, toneMapped: false });
const DIVE = 0.46, RETURN = 0.74;
const { sin, PI } = Math;
const paint = new WeakMap();

function repaint(piece) {
  const { hull, glow } = piece.userData;
  if (hull.userData.intact) hull.material = hull.userData.intact;
  if (!paint.has(hull.geometry)) {
    const geo = hull.geometry.clone();
    const c = geo.attributes.color;
    for (let i = 0; i < c.count; i++) {
      const light = Math.max(c.getX(i), c.getY(i), c.getZ(i)) + 0.06;
      c.setXYZ(i, 0.045 * light, 1.24 * light, 1.57 * light);
    }
    paint.set(hull.geometry, geo);
  }
  hull.geometry = paint.get(hull.geometry);
  glow.material = lights;
}

export class Wing {
  constructor(g, hunter) {
    this.game = g;
    this.model = hunter.model;
    this.pos = this.model.position;
    this.origin = hunter.pos.clone();
    this.destination = v();
    this.side = hunter.pos.x > g.ship.pos.x ? 1 : -1;
    this.t = this.age = 0;
    this.mode = 'return';
    hunter.remove();
    // Reparent the actual body and articulated blades. Only the captured
    // instance changes colour, even when a sibling shares its geometry.
    g.arena.add(this.model);
    this.pos.copy(this.origin);
    for (const piece of [this.model, ...this.model.userData.jaws]) repaint(piece);
    g.fx.ring(this.pos, 0.36, COLORS.cyan, 0.52);
    g.bullets.cancelRadius(this.pos.x, this.pos.y, this.pos.z, 0.22);
    g.addScore(5000, this.pos);
    g.combatDrops?.reward(g, this.pos);
    if (hunter.dropCapsule) g.spawnPickup(chooseCapsule(g.ship), this.pos);
    g.sfx.play('upgrade', g.worldPos(this.pos), { vol: 0.82, rate: 0.8 });
    g.haptic(0.54, 72, 'both');
    g.hud.showHint('HIJACKED  ·  AIM + ' + deflectKey(g) + ' TO SEND IT', 3.5);
  }

  launch() {
    if (this.mode !== 'escort') return;
    const g = this.game, ship = g.ship;
    let best = 0.77;
    for (const target of g.targets) {
      if (!target.alive) continue;
      // Once Anvil locks on, the link works both ways. The pilot can
      // already be dodging and still send the wingman back at the core.
      if (target.boss?.mark?.visible) {
        this.target = target;
        break;
      }
      const dot = this.destination.subVectors(target.pos, ship.pos).normalize().dot(ship.forward);
      if (dot > best) {
        best = dot;
        this.target = target;
      }
    }
    if (!this.target) return;
    this.mode = 'dive';
    this.t = 0;
    this.origin.copy(this.pos);
    this.destination.copy(this.target.pos);
    g.fx.ring(this.pos, 0.16, COLORS.cyan, 0.24);
    g.sfx.play('lance', g.worldPos(this.pos), { vol: 0.9, rate: 0.62 });
  }

  strike() {
    const g = this.game, target = this.target;
    this.target = null;
    this.t = 0;
    this.mode = 'return';
    this.origin.copy(this.pos);
    g.bullets.cancelRadius(this.pos.x, this.pos.y, this.pos.z, 0.29);
    g.fx.ring(this.pos, 0.56, COLORS.cyan, 0.46);
    if (!target.alive) return;
    g.sfx.play('armorBreak', g.worldPos(this.pos), { vol: 0.9, rate: 1.2 });
    g.haptic(0.52, 74, 'both');
    const counter = target.boss?.lock;
    const intercept = counter && !counter.fired && !counter.broken;
    if (intercept) {
      counter.broken = target.boss.time;
      target.boss.mark.visible = false;
      g.addScore(7500, this.pos);
      g.hud.showHint('INTERCEPT  +7,500  ·  FIRE AT THE CORE', 1.7);
    }
    target.damage(intercept ? 390 : 190, this.pos);
  }

  update(dt) {
    const g = this.game, ship = g.ship, p = this.pos;
    this.t += dt;
    this.age += dt;
    if (!this.prompted && g.deflector.ready && ship.active && g.targets.some(t => t.alive)) {
      this.prompted = true;
      g.hud.showHint('WINGMAN READY  ·  AIM + ' + deflectKey(g), 2.6);
    }
    const dive = this.mode === 'dive';
    if (dive) {
      // Aim is committed on the tap. If another shot kills the target
      // first, finish clearing its lane without jumping to another enemy.
      if (this.target.alive) this.destination.copy(this.target.pos);
      const u = Math.min(1, this.t / DIVE);
      p.lerpVectors(this.origin, this.destination, u);
      p.x += this.side * 0.085 * sin(PI * u);
      p.y += 0.09 * sin(PI * u);
      g.bullets.cancelRadius(p.x, p.y, p.z, 0.112);
      if (u >= 1) this.strike();
    } else {
      const socket = this.destination.set(
        clamp(ship.pos.x + this.side * 0.138, -0.58, 0.58),
        ship.pos.y + 0.079 + 0.011 * sin(4 * this.age),
        Math.min(ship.pos.z - 0.145, -0.115));
      if (this.mode === 'return') {
        const u = Math.min(1, this.t / RETURN);
        p.lerpVectors(this.origin, socket, easeInOutCubic(u));
        p.x += this.side * 0.14 * sin(PI * u);
        p.y += 0.11 * sin(PI * u);
        if (u >= 1) this.mode = 'escort';
      } else p.lerp(socket, 1 - Math.exp(-12 * dt));
    }
    const fold = dive ? -0.15 : 0.73 + 0.14 * sin(this.age * 4);
    const [left, right] = this.model.userData.jaws;
    left.rotation.z = -fold;
    right.rotation.z = fold;
    this.model.scale.setScalar(0.34 + (dive ? 0.32 * sin(PI * this.t / DIVE) : 0.66 * Math.max(0, 1 - this.age / RETURN)));
    this.model.rotation.z = this.side * (dive ? 2 * PI * this.t / DIVE : 0.12 * sin(this.age * 3));
    if (this.mode !== 'escort') {
      for (const side of [-1, 1]) {
        g.fx.spawn({ x: p.x + 0.017 * side, y: p.y, z: p.z, size: 0.043, size1: 0.003, life: 0.26,
          color: COLORS.cyan, shape: SHAPE.GLOW, alpha: 0.91, additive: 0.78 });
      }
    }
  }

  leave() {
    this.game.arena.remove(this.model);
  }
}
