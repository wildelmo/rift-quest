import * as THREE from 'three';
import { Billboards, SHAPE } from '../engine/billboards.js';

// A short off-hand pulse follows the ship. It only interacts with enemy orbs.
// Returned shots take the same collision and armour path as the primary stream.
const RECHARGE = 5.5;
const MAX_RETURNS = 6;
const RETURN_SPEED = 3.6;
const MINT = [0.24, 1, 0.72];
const ICE = [0.28, 0.78, 1];
const up = new THREE.Vector3(0, 1, 0);
const view = new THREE.Vector3(), right = new THREE.Vector3(), vertical = new THREE.Vector3();
const point = new THREE.Vector3(), incoming = new THREE.Vector3(), aim = new THREE.Vector3();

export class Deflector {
  constructor(game) {
    this.game = game;
    this.radius = 0.08;
    this.arc = null;
    this.reset();
  }

  reset() {
    this.remaining = 0;
    this.cooldown = 0;
    this.reflected = 0;
    this.best = 0;
    this.activatedAt = null;
    if (this.arc) this.arc.mesh.visible = false;
  }

  get active() { return this.remaining > 0; }
  get ready() { return !this.active && this.cooldown === 0; }
  get charge() { return 1 - this.cooldown / RECHARGE; }

  activate() {
    const g = this.game;
    if (!this.ready || g.state !== 'playing' || !g.ship.active || g.bomb) return false;
    this.activatedAt = g.ship.time;
    this.duration = g.hasMod('capacitor') ? 0.50 : 0.35;
    this.remaining = this.duration;
    this.cooldown = RECHARGE;
    this.reflected = 0;
    g.haptic(0.32, 36, g.heldHand === 'left' ? 'right' : 'left');
    g.sfx.play('parry', null, { vol: 0.75 });
    return true;
  }

  _recharge(seconds) {
    this.cooldown -= seconds;
    if (this.cooldown < 1e-8) this.cooldown = 0;
  }

  graze() {
    this._recharge(RECHARGE * 0.1);
  }

  // Called after the swept bullet tests so a late catch on the last frame
  // can be checked against the exact time left in the pulse.
  update(dt) {
    const g = this.game;
    if (g.state === 'paused') return;
    if (this.cooldown > 0) this._recharge(dt);
    if (!this.active) return;
    this.remaining -= dt;
    if (this.remaining < 1e-8 || g.state !== 'playing' || !g.ship.active) {
      this.remaining = 0;
      if (this.arc) this.arc.mesh.visible = false;
    } else this._drawArc();
  }

  // Consume the full cluster, but bound the number of new projectiles, cues
  // and particles even when the pulse intersects a dense boss pattern.
  reflect(b) {
    if (!this.active || this.reflected >= MAX_RETURNS) return;
    const g = this.game;
    this.reflected++;
    this.best = Math.max(this.best, this.reflected);
    if (this.reflected === 1) {
      g.sfx.play('reflect', null, { vol: 0.85 });
      g.haptic(0.57, 55, 'both');
    }
    g.fx.spawn({ x: b.x, y: b.y, z: b.z, life: 0.13, size: 0.05, size1: 0.008,
      shape: SHAPE.STAR, color: MINT, rot: this.reflected * 0.65, additive: 0.7 });
    const split = g.hasMod('rebound');
    incoming.set(-b.vx, -b.vy, -b.vz).normalize();
    if (!incoming.lengthSq()) incoming.copy(g.ship.forward);
    const target = this._return(b, split ? 2.25 : 3);
    if (split) this._return(b, 2.25, target);
  }

  _return(b, damage, previous) {
    const g = this.game;
    // Prefer the source direction and nearby threats. A second return can
    // branch to another target rather than overkill the first one.
    let best = null, bestScore = -Infinity;
    for (const target of g.targets) {
      if (!target.alive || target.vulnerable === false) continue;
      if (target.kind === 'core' && !g.boss?.inEye(b)) continue;
      point.subVectors(target.pos, b);
      const distance = point.length();
      if (distance < 0.001 || distance > 3.5) continue;
      const score = point.dot(incoming) / distance - 0.45 * distance - (target === previous ? 4 : 0);
      if (score > bestScore) { bestScore = score; best = target; }
    }
    const twin = previous !== undefined;
    const x = b.x + (twin ? 0.012 : 0);
    if (best) {
      if (best.aimPoint) best.aimPoint(aim);
      else aim.copy(best.pos);
      aim.sub(b);
      aim.x -= x - b.x;
      if (best.vel) aim.addScaledVector(best.vel, Math.min(0.38, aim.length() / RETURN_SPEED));
      aim.normalize();
    } else aim.copy(incoming);
    if (!aim.lengthSq()) aim.copy(incoming);
    g.shots.spawn({
      x, y: b.y, z: b.z,
      vx: aim.x * RETURN_SPEED, vy: aim.y * RETURN_SPEED, vz: aim.z * RETURN_SPEED,
      kind: 'return', dmg: damage, radius: 0.009, size: 0.009, length: 0.068,
      color: twin ? ICE : MINT, life: 1.1,
    });
    return best;
  }

  // Two tapered crescents orbit the actual catch radius. Build only on first
  // use and keep all segments in one draw, with no simulation RNG or particles.
  _drawArc() {
    const g = this.game;
    if (!this.arc) {
      this.arc = new Billboards(24, { renderOrder: 12 });
      g.arena.add(this.arc.mesh);
    }
    const batch = this.arc;
    const pos = g.ship.pos;
    view.subVectors(g.headLocal, pos).normalize();
    if (!view.lengthSq()) view.set(0, 0, 1);
    right.crossVectors(up, view).normalize();
    if (!right.lengthSq()) right.set(1, 0, 0);
    vertical.crossVectors(view, right);
    const t = 1 - this.remaining / this.duration;
    const alpha = Math.min(1, (1 - t) * 5) * (g.room.reduceFlashes ? 0.57 : 0.88);
    const angle = g.room.reduceFlashes ? 0.45 : 0.45 + 2.2 * t;
    batch.begin();
    for (let side = -1; side <= 1; side += 2) {
      let x, y, z;
      for (let i = 0; i <= 11; i++) {
        const a = angle + (i - 11) * 0.245;
        point.copy(pos).addScaledVector(right, side * this.radius * Math.cos(a))
          .addScaledVector(vertical, side * this.radius * Math.sin(a));
        if (i) {
          const width = 0.003 + 0.0011 * i;
          batch.push(point.x, point.y, point.z, width, 0.08, 1, 0.86, alpha * i / 11,
            SHAPE.BOLT, 0, point.x - x, point.y - y, point.z - z, 1);
        }
        x = point.x; y = point.y; z = point.z;
      }
      batch.push(x, y, z, 0.034, 0.6, 1, 0.98, alpha, SHAPE.STAR, 0.5, 0, 0, 0, 0, angle);
    }
    batch.end();
  }
}
