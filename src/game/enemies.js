import * as THREE from 'three';
import { testHull } from './contact.js';
import { catmullRom, clamp, rand, TAU, easeInOutCubic } from '../engine/math.js';
import { buildDart, buildBloom, buildLancer, buildCarrier, buildCapsule, buildMine, miteGeometries, hullMaterial, getGlowMaterial, PALETTE, setFlash } from './models.js';
import { cone, dirTo, fan, normalize, shell } from './patterns.js';
import { COLORS } from './fx.js';
import { difficulty } from './difficulty.js';
import { SHAPE, uploadPrefix } from '../engine/billboards.js';
const SHAPE_GLOW = SHAPE.GLOW;
import { makeCanvas, drawText } from '../engine/text.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

/** Scripted paths run at this fraction of their authored duration (lower = faster enemies). */
export const pace = () => difficulty().pace;

/** Base enemy: a model in the arena with hp, a collider sphere and scripted behaviour. */
export class Enemy {
  constructor(game, model, { hp = 1, radius = 0.03, score = 100, kind = 'enemy', contact = true, explodeScale = 1 } = {}) {
    this.game = game;
    this.model = model;
    this.group = new THREE.Group();
    this.group.add(model);
    game.arena.add(this.group);
    this.pos = this.group.position;
    this.prev = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    // health scales with difficulty (a single bolt still kills anything that had 1 hp)
    this.hp = Math.max(hp === 1 ? 1 : 0.9, hp * difficulty().enemyHp);
    this.maxHp = this.hp;
    this.radius = radius;
    this.score = score;
    this.kind = kind;
    this.contact = contact;
    this.explodeScale = explodeScale;
    this.alive = true;
    this.t = 0;
    this.flash = 0;
    this.bank = 0;
    this.fighter = ['dart', 'hornet', 'wraith'].includes(kind);
    this.ventAt = Infinity;
    this.faceShip = false;
    this.faceVel = true;
    this.mover = null;
    this.armor = false;
    this.dropCapsule = false;
    this.formation = null;
    this.hull = model.userData.hull;
    this.jink = null; // { amp, freq } erratic wobble layered on top of the scripted path
    this.jinkOff = new THREE.Vector3();
    this.maxLife = 60;
    game.enemies.push(this);
  }

  run(gen) {
    return this.game.scheduler.start(gen, this);
  }

  aimPoint(out) {
    return out.copy(this.pos);
  }

  /** Follow a Catmull-Rom path over duration seconds, then call done(). */
  followPath(points, duration, { ease = (t) => t, done = null, loop = false } = {}) {
    let t = 0;
    this.mover = (dt) => {
      t += dt / duration;
      if (t >= 1) {
        if (loop) t -= 1;
        else {
          t = 1;
          this.mover = null;
          done && done();
        }
      }
      catmullRom(points, ease(t), this.pos);
    };
  }

  moveTo(target, duration, ease = easeInOutCubic, done = null) {
    const from = this.pos.clone();
    const to = target.clone();
    let t = 0;
    this.mover = (dt) => {
      t = Math.min(1, t + dt / duration);
      this.pos.lerpVectors(from, to, ease(t));
      if (t >= 1) {
        this.mover = null;
        done && done();
      }
    };
  }

  update(dt) {
    this.t += dt;
    this.prev.copy(this.pos);
    this.pos.sub(this.jinkOff);
    if (this.mover) this.mover(dt);
    if (this.jink) {
      const j = this.jink, t = this.t * j.freq;
      this.jinkOff.set(
        j.amp * (Math.sin(t + j.p0) + 0.5 * Math.sin(t * 2.3 + j.p1)),
        j.amp * 0.8 * (Math.sin(t * 1.37 + j.p1) + 0.4 * Math.sin(t * 3.1 + j.p0)),
        j.amp * 0.5 * Math.sin(t * 0.71 + j.p2),
      );
    }
    this.pos.add(this.jinkOff);
    if (dt > 0) this.vel.subVectors(this.pos, this.prev).divideScalar(dt);
    const ship = this.game.ship;
    if (this.faceShip) {
      _v.copy(ship.pos);
      this.group.lookAt(_v.applyMatrix4(this.game.arena.matrixWorld));
    } else if (this.faceVel && this.vel.lengthSq() > 1e-4) {
      // models point along -Z; Matrix4.lookAt aims -Z at the target, so look along travel
      _v.copy(this.pos).add(this.vel);
      _m.lookAt(this.pos, _v, _up);
      _q.setFromRotationMatrix(_m);
      this.group.quaternion.slerp(_q, 1 - Math.exp(-10 * dt));
    }
    // Keep the path, collider and attack origin stable. Only the visual shell
    // banks into a turn or recoils. Authored animation stays on the children.
    if (this.fighter) {
      const turn = _v.copy(this.vel).applyQuaternion(_q.copy(this.group.quaternion).invert()).x;
      const lean = clamp(-turn * 0.95, -0.72, 0.72);
      this.bank += (lean - this.bank) * (1 - Math.exp(-8 * dt));
      const roll = this.ventAt < Infinity ? Math.min(0.95, (this.t - this.fracturedAt) * 4) : 0;
      this.model.rotation.z = this.bank + roll;
    }
    if (this.flash > 0) {
      this.flash -= dt;
      this.model.position.multiplyScalar(Math.exp(-25 * dt));
      if (this.flash <= 0) {
        this.model.position.setScalar(0);
        if (this.hull) setFlash(this.hull, 0);
      }
    }
    if (this.t >= this.ventAt) {
      this.ventAt = this.t + 0.12;
      // A failing drive sheds sparks down the path it just travelled.
      const p = _v.set(-this.radius * 0.52, 0, this.radius * 0.62)
        .applyQuaternion(this.model.quaternion).applyQuaternion(this.group.quaternion).add(this.pos);
      this.game.fx.vent(p, this.vel, this.radius);
    }
    this.tick && this.tick(dt);
    if (this.t > this.maxLife) this.remove(); // safety net
  }

  /** Default collision against a shot travelling from (px,py,pz) to (x,y,z). */
  testShot(s) {
    return testHull(s, this);
  }

  damage(dmg, point) {
    if (!this.alive) return;
    this.hp -= dmg;
    if (this.hp > 0) {
      this.flash = 0.055;
      if (this.hull) setFlash(this.hull, this.game.room.reduceFlashes ? 0.11 : 0.32);
      if (point) {
        this.model.position.subVectors(this.pos, point).applyQuaternion(_q.copy(this.group.quaternion).invert())
          .clampLength(0, this.radius).multiplyScalar(Math.min(0.22, 0.006 / this.radius));
      }
      if (this.hp <= this.maxHp * 0.35 && this.ventAt === Infinity) {
        this.ventAt = this.fracturedAt = this.t;
        if (this.fighter) this.game.fx.shedWing(this);
      }
    }
    this.game.onEnemyDamaged(this, dmg, point);
    if (this.hp <= 0) this.kill();
  }

  kill() {
    if (!this.alive) return;
    this.alive = false;
    this.game.onEnemyKilled(this);
    this.remove();
  }

  /** Remove silently (escaped or cleaned up). */
  remove() {
    this.alive = false;
    this.game.arena.remove(this.group);
    this.onRemove && this.onRemove();
  }

  /** Shoot a bullet from this enemy toward the ship. */
  setJink(amp, freq) {
    this.jink = { amp, freq, p0: rand(0, TAU), p1: rand(0, TAU), p2: rand(0, TAU) };
  }

  shootAt(speed = 0.5, kind = 'small', opts = {}) {
    const g = this.game;
    const from = this.muzzle ? this.muzzle(_v2) : this.pos;
    const d = dirTo(from, g.ship.pos);
    g.bullets.spawn(from.x, from.y, from.z, d.x * speed, d.y * speed, d.z * speed, kind, opts);
    g.sfx.play(kind === 'large' ? 'enemyShotBig' : 'enemyShot', g.worldPos(from), { vol: 0.5, minGap: 0.05 });
  }
}

// ------------------------------------------------------------------ dart

export function spawnDart(game, points, duration, opts = {}) {
  const e = new Enemy(game, buildDart(), { hp: opts.hp ?? 4, radius: 0.024, score: 100, kind: 'dart' });
  e.model.scale.setScalar(0.72);
  catmullRom(points, 0, e.pos);
  e.followPath(points, duration * pace(), { done: () => e.remove() });
  e.setJink(opts.jink ?? 0.03, opts.jinkFreq ?? rand(2, 3.2));
  if (opts.shots) {
    e.run((function* () {
      yield (opts.firstShot ?? rand(0.6, 1.2)) * pace();
      for (let i = 0; i < opts.shots; i++) {
        if (e.pos.distanceTo(game.ship.pos) < 0.28) break; // never shoot point-blank
        // a quick 3-round burst
        for (let k = 0; k < (opts.burst ?? 3); k++) {
          e.shootAt(opts.speed ?? 0.5, opts.kind ?? 'amber');
          yield 0.08;
        }
        yield (opts.interval ?? rand(0.7, 1.1)) * pace();
      }
    })());
  }
  return e;
}

/** Spawns a Gradius-style formation that drops a capsule when wiped out. */
export function spawnFormation(game, count, makePath, duration, { spacing = 0.22, ...opts } = {}) {
  const form = { total: count, killed: 0, escaped: 0, members: [] };
  game.pendingSpawns += count;
  for (let i = 0; i < count; i++) {
    game.scheduler.start((function* () {
      yield i * spacing;
      game.pendingSpawns--;
      const e = spawnDart(game, makePath(i), duration, opts);
      e.formation = form;
      form.members.push(e);
    })(), game.swarm);
  }
  return form;
}

// ------------------------------------------------------------------ bloom (spiral turret)

export function spawnBloom(game, from, station, opts = {}) {
  const model = buildBloom();
  const e = new Enemy(game, model, { hp: opts.hp ?? 30, radius: 0.04, score: 1000, kind: 'bloom', explodeScale: 2.2 });
  model.scale.setScalar(0.72);
  e.pos.copy(from);
  e.faceVel = false;
  e.faceShip = true;
  e.dropCapsule = opts.drop ?? false;
  e.cancelRadius = 0.25;
  const petals = model.userData.petals;
  let spin = 1;
  let open = 0;
  e.tick = (dt) => {
    petals.rotation.z += dt * spin;
    const s = 0.8 + 0.35 * open;
    petals.scale.set(s, s, 1);
  };
  e.moveTo(station, opts.travel ?? 2.2);
  e.run((function* () {
    yield opts.travel ?? 2.2;
    const style = opts.style ?? 'spiral';
    const duration = opts.duration ?? 9;
    let t = 0;
    let phase = rand(0, TAU) + (opts.ringPhase || 0);
    let hugeT = 1.2;
    open = 1;
    spin = 3;
    while (t < duration) {
      const aim = dirTo(e.pos, game.ship.pos);
      if (style === 'spiral') {
        // a rotating spiral flower that blooms towards the player: hollow cone around the aim
        const arms = opts.arms ?? 3;
        const dirs = cone(aim, arms, opts.cone ?? 0.5, phase);
        for (const d of dirs) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.38, d.y * 0.38, d.z * 0.38, opts.kind ?? 'small');
        phase += opts.phaseStep ?? 0.33;
        game.sfx.play('enemyShot', game.worldPos(e.pos), { vol: 0.25, minGap: 0.12 });
        // big slow energy balls that drift through the room
        hugeT -= opts.interval ?? 0.13;
        if (opts.huge && hugeT <= 0) {
          hugeT = 2.6;
          for (const d of fan(aim, 3, 0.5, rand(0, Math.PI))) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.2, d.y * 0.2, d.z * 0.2, 'huge');
          game.sfx.play('enemyShotBig', game.worldPos(e.pos), { vol: 0.7 });
        }
        yield opts.interval ?? 0.13;
        t += opts.interval ?? 0.13;
      } else if (style === 'rings') {
        const dirs = cone(aim, 14, 0.62, phase);
        for (const d of dirs) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.32, d.y * 0.32, d.z * 0.32, 'medium');
        phase += 0.22;
        game.sfx.play('enemyShotBig', game.worldPos(e.pos), { vol: 0.5 });
        yield 1.0;
        t += 1.0;
      }
    }
    open = 0;
    spin = 1;
    yield 0.6;
    const exit = e.pos.clone().add(new THREE.Vector3(0, 0.9, -1.8));
    e.moveTo(exit, 2.4, (x) => x * x, () => e.remove());
  })());
  return e;
}

// ------------------------------------------------------------------ lancer (laser frigate)

export function spawnLancer(game, from, station, opts = {}) {
  const e = new Enemy(game, buildLancer(), { hp: opts.hp ?? 36, radius: 0.04, score: 1500, kind: 'lancer', explodeScale: 2.2 });
  e.model.scale.setScalar(0.75);
  e.pos.copy(from);
  e.faceVel = true;
  e.dropCapsule = opts.drop ?? false;
  e.cancelRadius = 0.2;
  e.muzzle = (out) => out.set(0, 0, -0.055).applyQuaternion(e.group.quaternion).add(e.pos);
  e.moveTo(station, opts.travel ?? 2.0);
  e.run((function* () {
    yield (opts.travel ?? 2.0) + 0.2;
    e.faceVel = false;
    for (let k = 0; k < (opts.sweeps ?? 3); k++) {
      // aim at a point that sweeps across the action zone
      const vertical = opts.vertical ?? (k % 2 === 1);
      const sgn = k % 2 ? -1 : 1;
      const a0 = vertical ? { x: game.ship.pos.x, y: 0.32 * sgn, z: 0.05 } : { x: -0.45 * sgn, y: game.ship.pos.y, z: 0.05 };
      const a1 = vertical ? { x: a0.x, y: -0.34 * sgn, z: 0.05 } : { x: 0.45 * sgn, y: a0.y, z: 0.05 };
      let tt = 0;
      const warn = 0.7, fire = 1.3;
      const target = new THREE.Vector3();
      game.sfx.play('laserCharge', game.worldPos(e.pos), { vol: 0.8 });
      game.lasers.add((l, dt) => {
        tt += dt;
        const p = l.state === 'warn' ? 0 : clamp(l.t / fire, 0, 1);
        target.set(a0.x + (a1.x - a0.x) * easeInOutCubic(p), a0.y + (a1.y - a0.y) * easeInOutCubic(p), a0.z);
        e.muzzle(l.origin);
        l.dir.copy(target).sub(l.origin).normalize();
        // turn the hull to face along the beam
        _v.copy(e.pos).add(l.dir);
        _m.lookAt(e.pos, _v, _up);
        e.group.quaternion.setFromRotationMatrix(_m);
      }, {
        warn, fire, width: 0.032, length: 3.2, owner: e, color: [1, 0.2, 0.32],
        hum: { sfx: game.sfx, name: 'laserHum', vol: 0.45 },
        onFire: () => game.haptic(0.3, 60),
      });
      yield warn + fire;
      yield 0.5;
      // a short aimed fan between sweeps
      const d = dirTo(e.muzzle(_v2), game.ship.pos);
      for (const f of fan(d, 5, 0.5)) game.bullets.spawn(_v2.x, _v2.y, _v2.z, f.x * 0.4, f.y * 0.4, f.z * 0.4, 'rice');
      yield 0.9;
    }
    e.faceVel = true;
    const exit = e.pos.clone().add(new THREE.Vector3(Math.sign(e.pos.x || 1) * 1.6, 0.4, -1.2));
    e.moveTo(exit, 2.2, (x) => x * x, () => e.remove());
  })());
  return e;
}

// ------------------------------------------------------------------ carrier (armoured mothership)

export function spawnCarrier(game, from, station, opts = {}) {
  const e = new Enemy(game, buildCarrier(), { hp: opts.hp ?? 150, radius: 0.08, score: 4000, kind: 'carrier', explodeScale: 3.5 });
  e.model.scale.setScalar(0.7);
  e.model.rotation.y = Math.PI; // nose toward the player while it faces the ship
  e.pos.copy(from);
  e.faceVel = false;
  e.faceShip = true;
  e.dropCapsule = true;
  e.cancelRadius = 0.6;
  e.moveTo(station, opts.travel ?? 3.2);
  e.run((function* () {
    yield (opts.travel ?? 3.2);
    let phase = 0;
    for (let k = 0; k < 6; k++) {
      // 1) expanding shell with a gap that follows the ship: dodge through the hole
      const aim = dirTo(e.pos, game.ship.pos);
      const gapDir = normalize({ x: aim.x + rand(-0.15, 0.15), y: aim.y + rand(-0.1, 0.1), z: aim.z });
      for (const d of shell(140, aim, 0.55, gapDir, 0.17, phase)) {
        game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.3, d.y * 0.3, d.z * 0.3, 'medium');
      }
      phase += 0.7;
      game.sfx.play('enemyShotBig', game.worldPos(e.pos), { vol: 0.8 });
      yield 1.3;
      // 2) launch a pair of darts from the bays
      for (const sx of [-1, 1]) {
        const start = e.pos.clone().add(new THREE.Vector3(0.09 * sx, 0, 0.05));
        const pts = [start, start.clone().add(new THREE.Vector3(0.25 * sx, 0.1, 0.25)), new THREE.Vector3(0.15 * sx, rand(-0.1, 0.15), -0.25), new THREE.Vector3(-0.6 * sx, 0.2, 0.6)];
        spawnDart(game, pts, 3.4, { shots: 1, firstShot: 0.8 });
      }
      yield 1.0;
      // 3) aimed triple stream
      for (let i = 0; i < 3; i++) {
        e.shootAt(0.55, 'amber');
        yield 0.12;
      }
      yield 1.0;
    }
    const exit = e.pos.clone().add(new THREE.Vector3(0, 0.5, -2));
    e.moveTo(exit, 3, (x) => x * x, () => e.remove());
  })());
  return e;
}

// ------------------------------------------------------------------ pivot mine

/**
 * Warps in close to the player, arms with a blinking eye, then sweeps 2-4 lasers around its
 * pivot. When the sweep ends it pops into a ring of bullets. Shoot it first to disarm it.
 */
export function spawnMine(game, pos, opts = {}) {
  const beams = Math.max(2, (opts.beams ?? 3) + difficulty().mineBeams);
  const model = buildMine(beams);
  const e = new Enemy(game, model, { hp: opts.hp ?? 30, radius: 0.026, score: 300, kind: 'mine', explodeScale: 1.4, contact: true });
  e.pos.copy(pos);
  e.faceVel = false;
  e.faceShip = true;
  e.cancelRadius = 0.12;
  model.scale.setScalar(0.001);
  game.fx.flash(pos, 0.06, COLORS.red, 0.15);
  game.fx.ring(pos, 0.14, COLORS.red, 0.35);
  game.sfx.play('laserCharge', game.worldPos(pos), { vol: 0.6, rate: 1.4 });
  const spin = (opts.spin ?? rand(1.1, 1.9)) * (Math.random() < 0.5 ? -1 : 1);
  const warn = opts.warn ?? 1.0, fire = opts.fire ?? 4.0;
  const length = opts.length ?? 0.5;
  const depth = opts.depth ?? 0;
  const size = opts.scale ?? 1;
  e.radius *= size;
  const fixedAxis = opts.axis ? opts.axis.clone().normalize() : null; // beam-plane normal, fixed at spawn
  let t = 0;
  e.tick = (dt) => {
    t += dt;
    model.scale.setScalar(Math.min(1, t / 0.3) * size);
    model.rotation.z += dt * spin * (t > warn ? 1 : 0.3);
    const eyeHull = model.userData.glow;
    if (eyeHull) eyeHull.visible = t > warn || Math.floor(t * 10) % 2 === 0; // blinking while arming
  };
  // beams lie in the plane facing the player's head, so every sweep cuts across the play space
  const axis = new THREE.Vector3();
  const base = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const up = new THREE.Vector3();
  for (let i = 0; i < beams; i++) {
    const phase0 = (i / beams) * TAU + rand(0, TAU / beams);
    let ang = phase0;
    game.lasers.add((l, dt) => {
      if (fixedAxis) axis.copy(fixedAxis);
      else axis.copy(game.headLocal).sub(e.pos).normalize();
      up.set(0, 1, 0);
      if (Math.abs(axis.y) > 0.9) up.set(1, 0, 0);
      base.crossVectors(axis, up).normalize();
      tmp.crossVectors(axis, base);
      ang += dt * spin * (l.state === 'warn' ? 0.3 : 1);
      l.origin.copy(e.pos);
      l.dir.copy(base).multiplyScalar(Math.cos(ang)).addScaledVector(tmp, Math.sin(ang)).normalize();
      l.origin.addScaledVector(l.dir, 0.02);
    }, { warn, fire, width: 0.013, length, depth, owner: e, color: [1, 0.25, 0.15], hum: i === 0 ? { sfx: game.sfx, name: 'laserHum', vol: 0.3 } : null });
  }
  e.run((function* () {
    yield warn;
    yield fire + 0.1;
    // pop: ring of bullets in the beam plane, then gone
    const aim = dirTo(e.pos, game.headLocal);
    for (const d of cone(aim, 14, Math.PI / 2, rand(0, TAU))) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.34, d.y * 0.34, d.z * 0.34, 'small');
    game.fx.explode(e.pos, 1.2, { chunkColor: PALETTE.enemyHull });
    game.sfx.play('pop', game.worldPos(e.pos), { vol: 0.8 });
    e.remove();
  })());
  return e;
}

// ------------------------------------------------------------------ hornet (kamikaze)

/** Curls in, flares its eye as a warning, then dashes straight at your ship. */
export function spawnHornet(game, from, approach, opts = {}) {
  const e = new Enemy(game, buildDart('hornet'), { hp: opts.hp ?? 2, radius: 0.02, score: 250, kind: 'hornet', contact: true });
  e.model.scale.setScalar(0.6);
  e.pos.copy(from);
  e.followPath([from, approach[0], approach[1]], (opts.travel ?? 2.2) * pace());
  e.setJink(0.02, 3.5);
  e.run((function* () {
    yield (opts.travel ?? 2.2) * pace();
    e.jink = null;
    e.mover = null;
    e.faceShip = false;
    // telegraph
    const target = game.ship.pos.clone();
    game.lasers.add((l) => { l.origin.copy(e.pos); l.dir.copy(target).sub(e.pos).normalize(); }, { warn: 0.45, fire: 0.001, width: 0.004, length: e.pos.distanceTo(target) + 0.2, owner: e, color: [1, 0.55, 0.1] });
    game.sfx.play('laserCharge', game.worldPos(e.pos), { vol: 0.5, rate: 1.8 });
    yield 0.45;
    const dir = target.sub(e.pos).normalize();
    let speed = 0.6;
    game.sfx.play('enemyShotBig', game.worldPos(e.pos), { vol: 0.7, rate: 1.4 });
    for (let t = 0; t < 2.2; t += game.dt) {
      const dt = game.dt;
      speed = Math.min(1.5, speed + 2.5 * dt);
      // slight homing during the first part of the dash
      if (t < 0.35) dir.lerp(_v.copy(game.ship.pos).sub(e.pos).normalize(), 0.06).normalize();
      e.pos.addScaledVector(dir, speed * dt);
      if (dt > 0 && Math.random() < 0.6) game.fx.spawn({ x: e.pos.x, y: e.pos.y, z: e.pos.z, life: 0.25, size: 0.012, size1: 0.003, color: COLORS.orange, shape: SHAPE_GLOW, additive: 0.8 });
      if (e.pos.z > game.headLocal.z + 0.4) break;
      yield;
    }
    e.remove();
  })());
  return e;
}

// ------------------------------------------------------------------ wraith (erratic fighter)

/** Hops between random points around you with no fixed path, firing fans between hops. */
export function spawnWraith(game, from, opts = {}) {
  const e = new Enemy(game, buildDart('wraith'), { hp: opts.hp ?? 6, radius: 0.026, score: 400, kind: 'wraith' });
  e.model.scale.setScalar(0.8);
  e.pos.copy(from);
  e.setJink(0.015, 4);
  const box = opts.box || { x: [-0.55, 0.55], y: [-0.1, 0.45], z: [-1.0, -0.45] };
  e.run((function* () {
    const hops = opts.hops ?? 6;
    for (let i = 0; i < hops; i++) {
      const to = new THREE.Vector3(rand(...box.x), rand(...box.y), rand(...box.z));
      const dur = rand(0.35, 0.7);
      e.faceVel = true;
      e.moveTo(to, dur, (k) => 1 - Math.pow(1 - k, 3));
      yield dur + rand(0.05, 0.25);
      e.faceVel = false;
      e.faceShip = true;
      const d = dirTo(e.pos, game.ship.pos);
      for (const f of fan(d, opts.fan ?? 5, 0.55, rand(0, Math.PI))) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, f.x * 0.5, f.y * 0.5, f.z * 0.5, 'rice');
      game.sfx.play('enemyShot', game.worldPos(e.pos), { vol: 0.6 });
      yield 0.2;
      e.faceShip = false;
    }
    e.faceVel = true;
    e.moveTo(e.pos.clone().add(new THREE.Vector3(Math.sign(e.pos.x || 1) * 1.5, 0.5, -1.2)), 1.2, (x) => x * x, () => e.remove());
  })());
  return e;
}

// ------------------------------------------------------------------ escort (boss-fight wingman)

/**
 * Joins the boss fight through the boss rift and holds a station on the Gyre's flank for the rest
 * of the fight, drifting and firing until it is shot down. It never leaves on its own.
 *   'warden'  a small bloom turret: short rotating three-arm bursts
 *   'picket'  a fighter: aimed three-round bursts and the odd fan, changing station every few volleys
 * opts.station() reserves and returns a free station, opts.release(p) frees it again,
 * opts.active() says whether to fire right now, opts.onGone() runs when it dies or is removed.
 */
export function spawnEscort(game, from, opts = {}) {
  const warden = opts.style === 'warden';
  const model = warden ? buildBloom() : buildDart();
  const e = new Enemy(game, model, {
    hp: opts.hp ?? (warden ? 16 : 10), radius: warden ? 0.034 : 0.028,
    score: warden ? 800 : 600, kind: 'escort', explodeScale: warden ? 2 : 1.5,
  });
  model.scale.setScalar(warden ? 0.62 : 1.15);
  e.maxLife = Infinity;
  e.pos.copy(from);
  e.dropCapsule = opts.drop ?? false;
  e.cancelRadius = 0.15;
  e.faceVel = false;
  e.faceShip = warden;
  let slot = opts.station();
  const home = slot.clone();
  e.onRemove = () => { opts.release(slot); opts.onGone && opts.onGone(e); };
  const petals = model.userData.petals;
  let spin = 1;
  let tt = rand(0, TAU);
  const target = new THREE.Vector3();
  e.tick = (dt) => {
    if (petals) petals.rotation.z += dt * spin;
    if (!warden) {
      // nose (-Z) toward the ship: it is visibly aiming at you
      _m.lookAt(e.pos, game.ship.pos, _up);
      _q.setFromRotationMatrix(_m);
      e.group.quaternion.slerp(_q, 1 - Math.exp(-8 * dt));
    }
  };
  // fly in from the rift, then hang about the station on a slow drift
  let arrived = false;
  e.mover = (dt) => {
    tt += dt;
    target.set(home.x + Math.sin(tt * 0.7) * 0.05, home.y + Math.sin(tt * 1.1) * 0.035, home.z + Math.sin(tt * 0.45) * 0.03);
    e.pos.lerp(target, 1 - Math.exp(-(arrived ? 2.5 : 1.6) * dt));
  };
  e.run((function* () {
    yield 1.8;
    arrived = true;
    let k = 0;
    while (true) {
      if (game.state !== 'playing' || (opts.active && !opts.active())) { yield 0.4; continue; }
      if (warden) {
        spin = 4;
        let ph = rand(0, TAU);
        game.sfx.play('enemyShot', game.worldPos(e.pos), { vol: 0.45 });
        for (let i = 0; i < 10; i++) {
          const aim = dirTo(e.pos, game.ship.pos);
          for (const d of cone(aim, 3, 0.32, ph)) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, d.x * 0.36, d.y * 0.36, d.z * 0.36, 'small');
          ph += 0.42;
          yield 0.12;
        }
        spin = 1;
        yield rand(2.0, 2.8);
      } else {
        if (k % 3 === 2) {
          const d = dirTo(e.pos, game.ship.pos);
          for (const f of fan(d, 5, 0.6, rand(0, Math.PI))) game.bullets.spawn(e.pos.x, e.pos.y, e.pos.z, f.x * 0.42, f.y * 0.42, f.z * 0.42, 'rice');
          game.sfx.play('enemyShot', game.worldPos(e.pos), { vol: 0.5 });
        } else {
          for (let i = 0; i < 3; i++) {
            e.shootAt(0.5, 'amber');
            yield 0.11;
          }
        }
        yield rand(1.5, 2.1);
        if (k % 3 === 2) {
          // change station
          const old = slot;
          slot = opts.station();
          opts.release(old);
          home.copy(slot);
        }
      }
      k++;
    }
  })());
  return e;
}

// ------------------------------------------------------------------ swarm (instanced mites)

export class Swarm {
  constructor(game, count = 70) {
    this.game = game;
    const { hull, glow } = miteGeometries();
    this.hull = new THREE.InstancedMesh(hull, hullMaterial({ metalness: 0.6, roughness: 0.35 }), count);
    this.glow = new THREE.InstancedMesh(glow, getGlowMaterial(), count);
    for (const m of [this.hull, this.glow]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      game.arena.add(m);
    }
    // Both layers follow the same transforms, so upload them once.
    this.glow.instanceMatrix = this.hull.instanceMatrix;
    this.mites = [];
    this.capacity = count;
    this._s = new THREE.Vector3(1, 1, 1);
  }

  /**
   * Launch a stream of mites along a river path (array of Vector3) that sweeps around the player.
   * Each mite gets its own lateral offset and wobble.
   */
  stream(path, count, duration, { interval = 0.07, spread = 0.12, aimedShots = 0 } = {}) {
    const game = this.game;
    game.pendingSpawns += count;
    game.scheduler.start((function* (sw) {
      for (let i = 0; i < count; i++) {
        game.pendingSpawns--;
        sw._spawn(path, duration, spread, aimedShots > 0 && i % Math.max(1, Math.floor(count / aimedShots)) === 0);
        yield interval;
      }
    })(this), this);
  }

  _spawn(path, duration, spread, shooter) {
    if (this.mites.length >= this.capacity) return;
    const game = this.game;
    const m = {
      alive: true, kind: 'mite', score: 50, radius: 0.016, hp: 1, explodeScale: 0.6, contact: true,
      pos: new THREE.Vector3(), prev: new THREE.Vector3(), quat: new THREE.Quaternion(), t: 0,
      off: new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(spread),
      wob: rand(0, TAU), wobF: rand(2, 4), path, duration: duration * pace(), flash: 0, shooter, shot: false,
      aimPoint: (out) => out.copy(m.pos),
      testShot: (s) => testHull(s, m),
      damage: (dmg, pt) => {
        if (!m.alive) return;
        m.hp -= dmg;
        if (m.hp <= 0) {
          m.alive = false;
          game.onEnemyKilled(m);
        } else game.onEnemyDamaged(m, dmg, pt);
      },
      kill: () => { if (m.alive) { m.alive = false; game.onEnemyKilled(m); } },
    };
    catmullRom(path, 0, m.pos);
    this.mites.push(m);
  }

  get active() {
    return this.mites.length > 0;
  }

  update(dt) {
    const game = this.game;
    let w = 0;
    for (const m of this.mites) {
      if (!m.alive) continue;
      m.t += dt;
      const u = m.t / m.duration;
      if (u >= 1) { m.alive = false; continue; }
      m.prev.copy(m.pos);
      catmullRom(m.path, u, m.pos);
      const wob = Math.sin(m.t * m.wobF + m.wob);
      m.pos.x += m.off.x + wob * 0.025;
      m.pos.y += m.off.y + Math.cos(m.t * m.wobF * 1.3 + m.wob) * 0.02;
      m.pos.z += m.off.z;
      _v.subVectors(m.pos, m.prev);
      if (_v.lengthSq() > 1e-9) {
        _m.lookAt(m.pos, _v2.copy(m.pos).add(_v), _up);
        m.quat.setFromRotationMatrix(_m);
      }
      if (m.shooter && !m.shot && m.t > m.duration * 0.25 && m.pos.z < -0.5) {
        m.shot = true;
        const d = dirTo(m.pos, game.ship.pos);
        game.bullets.spawn(m.pos.x, m.pos.y, m.pos.z, d.x * 0.4, d.y * 0.4, d.z * 0.4, 'small');
      }
      if (m.flash > 0) m.flash -= dt;
      this.mites[w++] = m;
    }
    this.mites.length = w;
  }

  render() {
    const n = this.mites.length;
    for (let i = 0; i < n; i++) {
      const m = this.mites[i];
      _m.compose(m.pos, m.quat, this._s);
      this.hull.setMatrixAt(i, _m);
    }
    this.hull.count = n;
    this.glow.count = n;
    uploadPrefix(this.hull.instanceMatrix, n * 16);
  }

  clear() {
    for (const m of this.mites) m.alive = false;
    this.mites.length = 0;
    this.hull.count = 0;
    this.glow.count = 0;
  }
}

// ------------------------------------------------------------------ pickups

export const WEAPONS = {
  rail: { color: 0xffa138, name: 'RAIL', tag: 'RAIL', css: '#ffbf64', detail: 'piercing precision shots' },
  swarm: { color: 0x9962ff, name: 'SWARM', tag: 'SWARM', css: '#cc9fff', detail: 'seeking volleys' },
  classic: { color: 0x42edec, name: 'CLASSIC', tag: 'CLASSIC', css: '#80fffb', detail: 'spread and seekers' },
};

export const BOOST_SECONDS = 15;
export const BOOSTS = {
  'swarm+': { color: 0xcc86ff, name: 'SWARM+', tag: 'SWARM+', css: '#e5b1ff', detail: 'five seekers per launch' },
  'rail+': { color: 0xffcc54, name: 'RAIL+', tag: 'RAIL+', css: '#ffca55', detail: 'three piercing rails' },
  'classic+': { color: 0x42edec, name: 'SPREAD+', tag: 'SPREAD+', css: '#80fffb', detail: 'six-way fan and seekers' },
  'drone+': { color: 0x5eff8f, name: 'DRONE+', tag: 'DRONE+', css: '#71ff95', detail: 'powered drone fire' },
};

export const CAPSULES = {
  ...WEAPONS, ...BOOSTS,
  P: { color: 0xff5a1f, name: 'WEAPON UP', tag: 'WEAPON', css: '#ff8a4a' },
  O: { color: 0xffb02e, name: 'OPTION DRONE', tag: 'DRONE', css: '#ffc85a' },
  S: { color: 0x2fd6ff, name: 'SHIELD', tag: 'SHIELD', css: '#6ae6ff' },
  B: { color: 0xff3df0, name: 'BOMB +1', tag: 'BOMB', css: '#ff7af5' },
};

/** Capsule label: the word, so you know what you are flying into. */
function letterTexture(type, css) {
  const c = makeCanvas(256, 96);
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(8, 14, 240, 68);
  drawText(ctx, CAPSULES[type].tag, 128, 50, { size: 52, fit: 228, color: '#ffffff', glow: css, italic: false, weight: 900, spacing: 0.08 });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const labels = {};
const xrLabels = {};
// A wing can hide an entire marker in just one eye. Repeat its signal
// only where opaque geometry is closer, leaving the visible faces unchanged.
const hiddenSignal = new THREE.MeshBasicMaterial({
  vertexColors: true, toneMapped: false, transparent: true, opacity: 0.48,
  depthFunc: THREE.GreaterDepth, depthWrite: false,
});

export function showPickupThroughHull(model) {
  const cue = new THREE.Mesh(model.userData.glow.geometry, hiddenSignal);
  cue.renderOrder = 4;
  model.userData.glow.add(cue);
}

export class Pickup {
  constructor(game, type, pos) {
    this.game = game;
    this.type = type;
    const def = CAPSULES[type];
    this.group = new THREE.Group();
    this.model = buildCapsule(def.color);
    this.group.add(this.model);
    labels[type] ??= new THREE.SpriteMaterial({
      map: letterTexture(type, def.css), depthWrite: false, transparent: true, toneMapped: false,
    });
    let material = labels[type];
    if (game.options.xr) {
      showPickupThroughHull(this.model);
      // Keep the tag readable like a HUD callout, below hazards and the hit marker.
      xrLabels[type] ??= new THREE.SpriteMaterial({
        map: material.map, depthTest: false, depthWrite: false, toneMapped: false,
      });
      material = xrLabels[type];
    }
    this.label = new THREE.Sprite(material);
    if (game.options.xr) this.label.renderOrder = 5;
    this.label.scale.set(0.064, 0.024, 1);
    this.label.position.y = 0.036;
    this.group.add(this.label);
    this.group.position.copy(pos);
    this.pos = this.group.position;
    game.arena.add(this.group);
    this.alive = true;
    this.t = 0;
    this.vel = new THREE.Vector3(rand(-0.05, 0.05), 0.12, 0.08);
  }

  update(dt) {
    this.t += dt;
    const ship = this.game.ship;
    // Weapon offers share a pack. They stay in separate lanes, never
    // magnetize and expire together as soon as the pilot takes one.
    if (this.offer) {
      const offer = this.offer;
      this.pos.lerpVectors(offer.start, this.lane, easeInOutCubic(Math.min(1, this.t / 1.2)));
      this.model.rotation.y += dt * 2;
      const aligned = Math.hypot(ship.pos.x - this.lane.x, ship.pos.y - this.lane.y) < 0.059;
      // A parked ship must never silently accept a new kit.
      if (!aligned) this.armed = true;
      this.dwell = ship.active && this.armed && aligned && this.t > 1.1 ? this.dwell + dt : 0;
      this.model.scale.setScalar(1.17 + this.dwell * 2);
      if (!offer.taken && this.dwell >= (offer.combat ? 0.07 : 0.16)) {
        offer.taken = true;
        this.game.onPickup(this);
      }
      if (offer.taken || this.t >= (offer.combat ? 6.5 : 5.2)) {
        this.alive = false;
        this.game.arena.remove(this.group);
      }
      return;
    }
    // drift into the action zone, then hover gently, then home to the ship when near
    const target = _v.set(clamp(this.pos.x, -0.35, 0.35), clamp(this.pos.y, -0.2, 0.25), -0.18);
    const toShip = _v2.subVectors(ship.pos, this.pos);
    const d = toShip.length();
    if (ship.active && d < 0.14) {
      this.vel.addScaledVector(toShip.normalize(), 2.5 * dt);
    } else {
      this.vel.x += (target.x - this.pos.x) * 0.6 * dt;
      this.vel.y += (target.y - this.pos.y) * 0.6 * dt;
      this.vel.z += (target.z - this.pos.z) * 0.6 * dt;
    }
    this.vel.multiplyScalar(Math.exp(-1.6 * dt));
    this.pos.addScaledVector(this.vel, dt);
    this.model.rotation.y += dt * 2.5;
    this.model.rotation.x = Math.sin(this.t * 2) * 0.3;
    if (ship.active && d < 0.045) {
      this.alive = false;
      this.game.onPickup(this);
    }
    if (this.t > 16) {
      this.alive = false;
    }
    if (!this.alive) this.game.arena.remove(this.group);
    // blink before expiring
    this.group.visible = this.t < 13 || Math.floor(this.t * 8) % 2 === 0;
  }
}

function placeOffer(g, offer, type, x, y) {
  const pickup = new Pickup(g, type, offer.start);
  pickup.offer = offer;
  pickup.dwell = 0;
  pickup.lane = new THREE.Vector3(x, y, -0.063);
  pickup.label.scale.multiplyScalar(1.5);
  pickup.label.position.y = 0.051;
  g.pickups.push(pickup);
}

export function offerWeapons(g, start) {
  const offer = { start: start.clone(), taken: false };
  const choices = Object.keys(WEAPONS).filter(key => key !== g.ship.weapon);
  choices.forEach((weapon, i) => placeOffer(g, offer, weapon, i ? 0.194 : -0.194, 0.065));
  g.sfx.play('drop', g.worldPos(start), { vol: 0.75 });
  return offer;
}

// One optional drop at a time. Rotate through the guns the pilot isn't
// using, interleaved with boosts for the active gun and the trailing drones.
const rotation = ['swarm', 'rail', 'classic'];
export class CombatDrops {
  constructor() {
    this.ready = 4;
    this.step = 0;
    this.nextGun = 0;
  }

  nextType(weapon) {
    const turn = this.step++ % 4;
    if (turn === 1) return weapon + '+';
    if (turn === 3) return 'drone+';
    let next;
    do next = rotation[this.nextGun++ % rotation.length]; while (next === weapon);
    return next;
  }

  reward(g, pos) {
    if (g.ship.time < this.ready || !g.ship.active || g.state !== 'playing') return;
    if (g.pickups.some(p => p.alive && p.offer)) return;
    this.ready = g.ship.time + 10;
    const type = this.nextType(g.ship.weapon);
    const offer = { start: pos.clone(), taken: false, combat: true };
    // Land away from the current hand. Ignore depth so the same catch
    // works seated, standing or using a pointer.
    const side = g.ship.pos.x > 0 ? -1 : 1;
    placeOffer(g, offer, type, side * 0.168, clamp(pos.y, -0.096, 0.155));
    g.sfx.play('drop', g.worldPos(pos), { vol: 0.73 });
    g._hintOnce('combat-drops', 'FLY INTO A LABELED DROP TO EQUIP IT', 2.8);
  }
}

/** Choose the capsule type the player most needs. */
export const MAX_BOMBS = 3;

export function chooseCapsule(ship, rng = Math.random) {
  const weights = [
    // once you are maxed out, power capsules pay a score bonus rather than turning into
    // shields and bombs: those stay rare whatever your loadout
    ['P', ship.level < 4 ? (ship.level === 1 ? 5 : 3) : 2.5],
    ['O', ship.optionCount < 3 ? (ship.optionCount === 0 ? 4 : 2.2) : 0],
    ['S', ship.shield ? 0 : 0.6],
    ['B', ship.bombs >= MAX_BOMBS ? 0 : ship.bombs >= 1 ? 0.15 : 0.4],
  ];
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let r = rng() * total;
  for (const [k, w] of weights) {
    if (w > 0 && (r -= w) <= 0) return k;
  }
  return 'P';
}

export { PALETTE, COLORS };
