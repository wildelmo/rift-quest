import * as THREE from 'three';
import { testHull } from './contact.js';
import { sunbeams } from './sunbeams.js';
import { clamp, easeInOutCubic, segmentSphere, TAU } from '../engine/math.js';
import { difficulty } from './difficulty.js';
import { COLORS } from './fx.js';
import { helixModels } from './helix-models.js';
import { setFlash } from './models.js';
import { cone, dirTo, fan } from './patterns.js';

const INTRO = 3.6;
const SUN_HP = 360, STAR_HP = 850;

function intersect(s, p, radius) {
  return segmentSphere(s.px, s.py, s.pz, s.x, s.y, s.z, p.x, p.y, p.z, radius + s.radius);
}

class Sun {
  constructor(boss, object, side) {
    this.boss = boss;
    this.object = object;
    this.side = side; // 0 is the central star, -1 and +1 are the wing suns
    this.kind = side ? 'pod' : 'emitter';
    this.score = side ? 14000 : 36000;
    this.maxHp = this.hp = (side ? SUN_HP : STAR_HP) * difficulty().bossHp;
    this.radius = side ? 0.077 : 0.089;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.alive = true;
    this.contact = false;
    this.vulnerable = false;
    this.flash = 0;
    this.object.visible = false;
    boss.root.add(object);
  }

  aimPoint(out) {
    return out.copy(this.pos);
  }

  testShot(s) {
    return this.vulnerable ? testHull(s, this) : null;
  }

  damage(dmg, point) {
    if (!this.vulnerable || !this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.flash = 0.055;
    setFlash(this.object.userData.hull, this.boss.game.room.reduceFlashes ? 0.11 : 0.32);
    this.boss.game.onEnemyDamaged(this, dmg, point);
    if (!this.hp) {
      this.alive = this.vulnerable = this.object.visible = false;
      this.boss.destroy(this);
    }
  }

  update(time, dt) {
    if (!this.alive || !this.object.visible) return;
    // The target centres stay in front of the moving sails. Preserve a clear line
    // of sight from the full desktop flight box even as the white star crosses.
    const a = time * (this.side ? 1.16 : 0.8);
    const p = this.object.position;
    if (this.side) {
      p.set(this.side * (0.315 + 0.087 * Math.cos(a)), this.side * 0.158 * Math.sin(a), 0.175);
    } else {
      p.set(0.3 * Math.sin(a), 0.125 * Math.sin(2 * a), 0.235);
    }
    this.object.rotation.z = a * (this.side || 0.36);
    // The root has no rotation or scale. Keep velocity in arena space for shot lead.
    if (dt > 0) this.vel.addVectors(this.boss.root.position, p).sub(this.pos).divideScalar(dt);
    else this.vel.setScalar(0);
    this.pos.addVectors(this.boss.root.position, p);
    if (this.flash > 0) {
      this.flash -= dt;
      if (this.flash <= 0) setFlash(this.object.userData.hull, 0);
    }
  }
}

export class Helix {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.visible = false;
    game.arena.add(this.root);
    const art = helixModels();
    this.body = art.hull();
    this.wings = [art.wing(), art.wing()];
    this.wings[0].scale.x = -1;
    this.root.add(this.body, ...this.wings);
    this.suns = [new Sun(this, art.sun(), -1), new Sun(this, art.sun(), 1)];
    this.star = new Sun(this, art.star(), 0);
    this.parts = [...this.suns, this.star];
    this.station = new THREE.Vector3();
    this.entry = new THREE.Vector3();
    this.alive = true;
    this.defeated = false;
    this.phase = 'dormant';
    this.phaseIndex = 0;
    this.time = 0;
    this.age = 0;
    this.owner = { alive: true };
  }

  get barValue() {
    if (this.phase === 'intro') return Math.min(1, this.time / INTRO);
    if (this.phase === 'orbit') return (this.suns[0].hp + this.suns[1].hp) / (2 * this.suns[0].maxHp);
    if (this.phase === 'nova') return this.star.hp / this.star.maxHp;
    return 0;
  }

  appendTargets(out) {
    for (const p of this.parts) if (p.vulnerable) out.push(p);
  }

  testArmor(shot) {
    if (this.phase !== 'orbit' && this.phase !== 'nova') return null;
    const t = intersect(shot, this.root.position, 0.133);
    if (t < 0) return null;
    shot.hitPoint = {
      x: shot.px + t * (shot.x - shot.px),
      y: shot.py + t * (shot.y - shot.py),
      z: shot.pz + t * (shot.z - shot.pz),
    };
    return 'armor';
  }

  _newOwner() {
    this.owner.alive = false;
    this.owner = { alive: true };
    return this.owner;
  }

  _phase(name, script) {
    this.phase = name;
    this.time = 0;
    this.game.scheduler.start(script, this._newOwner());
  }

  begin(startPhase = 0) {
    const rift = this.game.room.rifts.boss;
    this.phaseIndex = startPhase > 0 ? 1 : 0;
    this.entry.copy(rift.position).addScaledVector(rift.normal, -0.3);
    this.station.set(0, 0.055, -clamp(rift.position.length() - 0.45, 1.08, 1.26));
    this.root.position.copy(this.entry);
    this.root.visible = true;
    this._phase('intro', this._arrival());
    this.update(0);
  }

  *_arrival() {
    const g = this.game;
    g.sfx.play('thrum', g.worldPos(this.root.position), { vol: 1, rate: 1.18 });
    yield INTRO;
    this.root.position.copy(this.station);
    g.onBossReady();
    if (this.phaseIndex === 1) {
      for (const p of this.suns) p.alive = false;
      this._openStar();
    } else {
      for (const p of this.suns) {
        p.object.visible = p.vulnerable = true;
        p.update(0, 0);
        g.fx.ring(p.pos, 0.23, COLORS.gold, 0.6);
      }
      this._phase('orbit', this._orbit());
    }
  }

  // Amber fans are deliberately slow enough to intercept. They use a fixed
  // aim snapshot, so a pilot can also slip sideways or between the streams.
  *_orbit() {
    const g = this.game;
    let cycle = 0;
    yield 1.5;
    while (true) {
      for (const p of this.suns) {
        if (!p.alive) continue;
        const focus = g.ship.pos.clone();
        g.fx.ring(p.pos, 0.19, COLORS.amber, 0.52);
        g.sfx.play('laserCharge', g.worldPos(p.pos), { vol: 0.55, rate: 1.6 });
        yield 0.52;
        for (let i = 0; i < 3 && p.alive; i++) {
          const o = p.pos;
          const tilt = p.side * (i - 1) * 0.52 + cycle * 0.62;
          for (const d of fan(dirTo(o, focus), 7, 0.95, tilt)) {
            g.bullets.spawn(o.x, o.y, o.z, d.x * 0.33, d.y * 0.33, d.z * 0.33, 'amber');
          }
          g.sfx.play('enemyShot', g.worldPos(o), { vol: 0.75, rate: 1.15 });
          yield 0.22;
        }
      }
      yield 0.5;
      yield* this._spiral(cycle++, 5);
      yield 1.2;
    }
  }

  // Opposite strands wind around a hollow corridor. The slow shot down its
  // centre arrives last, giving the player a clean opportunity to reflect it.
  *_spiral(cycle, beats) {
    const g = this.game;
    const o = this.root.position;
    const axis = dirTo(o, g.ship.pos);
    g.fx.ring(o, 0.34, COLORS.violet, 0.55);
    g.sfx.play('enemyShotBig', g.worldPos(o), { vol: 0.9 });
    for (let i = 0; i < beats; i++) {
      for (const side of [-1, 1]) {
        const twist = cycle * 0.36 + side * (0.29 + i * 0.23);
        const angle = side > 0 ? 0.12 + 0.022 * i : 0.36 - 0.018 * i;
        for (const d of cone(axis, 6, angle, twist)) {
          g.bullets.spawn(o.x, o.y, o.z, 0.42 * d.x, 0.42 * d.y, 0.42 * d.z, side > 0 ? 'violet' : 'rice');
        }
      }
      yield 0.16;
    }
    g.bullets.spawn(o.x, o.y, o.z, axis.x * 0.31, axis.y * 0.31, axis.z * 0.31, 'huge', { force: true });
    g.sfx.play('enemyShotBig', g.worldPos(o), { vol: 0.75, rate: 0.84 });
  }

  destroy(part) {
    const g = this.game;
    g.onBossPartDestroyed(part);
    if (part === this.star) {
      g.lasers.clear();
      this._phase('dying', this._collapse());
    } else if (this.suns.every(p => !p.alive)) {
      g.bullets.cancelAll(true);
      this.phaseIndex = 1;
      this._phase('break', this._break());
    }
  }

  *_break() {
    const g = this.game;
    for (let i = 0; i < 8; i++) {
      g.fx.inward(this.root.position, 0.56, COLORS.gold, 5);
      yield 0.17;
    }
    this._openStar();
  }

  _openStar() {
    const g = this.game;
    this.star.object.visible = this.star.vulnerable = true;
    this.star.update(0, 0);
    g.fx.flash(this.star.pos, 0.25, COLORS.white, 0.28);
    g.sfx.play('armorBreak', g.worldPos(this.star.pos), { vol: 1 });
    this._phase('nova', this._nova());
    g.onBossPhase(1);
  }

  // Mark the two full diagonals at the ship's current depth, then freeze them.
  // No tracking or sweep after the warning. A small sidestep clears both beams.
  *_nova() {
    const g = this.game;
    let cycle = 0;
    yield 1.6;
    while (true) {
      sunbeams(g, this.star.pos, Math.PI / 4 + cycle * 0.38, this.owner, { cross: true, warn: 1.15 });
      yield 1.8;
      yield* this._spiral(cycle++, this.barValue < 0.4 ? 9 : 7);
      yield 0.52;
      const p = this.star.pos;
      const focus = g.ship.pos.clone();
      g.fx.ring(p, 0.22, COLORS.gold, 0.4);
      yield 0.4;
      for (let i = 0; i < 4; i++) {
        const spread = i % 2 ? 0.16 : 0.32;
        for (const d of cone(dirTo(p, focus), 10, spread, i * TAU / 27)) {
          g.bullets.spawn(p.x, p.y, p.z, 0.36 * d.x, 0.36 * d.y, 0.36 * d.z, 'medium');
        }
        g.sfx.play('enemyShot', g.worldPos(p), { vol: 0.65 });
        yield 0.19;
      }
      yield 1.1;
    }
  }

  *_collapse() {
    const g = this.game;
    g.onBossDying();
    const position = new THREE.Vector3();
    for (let i = 0; i < 6; i++) {
      const span = 0.56 - 0.085 * i;
      for (const side of [-1, 1]) {
        position.copy(this.root.position);
        position.x += side * span;
        g.fx.explode(position, 1.35, { chunkColor: 0x553587, hot: COLORS.gold, cool: COLORS.violet });
      }
      g.sfx.play('boom', g.worldPos(position), { vol: 0.65, rate: 1.5 - i * 0.12 });
      yield 0.15;
    }
    this.root.visible = this.alive = false;
    g.onBossExploded(this.root.position.clone());
    this.defeated = true;
  }

  update(dt) {
    if (!this.root.visible) return;
    this.time += dt;
    this.age += dt;
    const t = this.time;
    const arriving = this.phase === 'intro';
    const deploy = arriving ? easeInOutCubic(clamp(t / INTRO, 0, 1)) : 1;
    if (arriving) this.root.position.lerpVectors(this.entry, this.station, deploy);
    const collapse = this.phase === 'dying' ? clamp(t / 0.9, 0, 1) : 0;
    const unfold = this.phase === 'break' ? easeInOutCubic(clamp(t / 1.36, 0, 1)) : this.phaseIndex;
    const scale = (0.12 + deploy * 0.88) * (1 - 0.96 * collapse);
    this.body.scale.setScalar(scale);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1;
      const wing = this.wings[i];
      wing.userData.glow.visible = this.phase !== 'orbit' || this.suns[i].alive;
      wing.scale.set(side * scale, scale, scale);
      wing.rotation.y = side * ((1 - deploy) * 1.42 + 0.08 * Math.sin(this.age * 1.45));
      wing.rotation.z = side * (0.08 * Math.sin(this.age * 1.7) + 0.38 * unfold + collapse);
    }
    for (const part of this.parts) part.update(t, dt);
  }

  dispose() {
    this.owner.alive = false;
    this.alive = this.root.visible = false;
    for (const part of this.parts) part.vulnerable = false;
    this.game.arena.remove(this.root);
  }
}
