import * as THREE from 'three';
import { TAU, easeInOutCubic } from '../../engine/math.js';
import { difficulty } from '../difficulty.js';
import { COLORS } from '../fx.js';
import { testHull } from '../contact.js';
import { ModelBuilder, setFlash } from '../models.js';

// Build a layered, bevelled face in the XY plane. Each moving assembly
// batches its opaque metal and light strips separately.
const ink = 0x11182b;
export class Foundry extends ModelBuilder {
  constructor([light, trim]) {
    super();
    this.light = light;
    this.trim = trim;
  }

  plate(points, z, color, angle = 0, mirrorX = false, glow = false) {
    const profile = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(profile, {
      depth: glow ? 0.002 : 0.036, bevelEnabled: !glow, bevelSize: 0.006,
      bevelThickness: 0.006, bevelSegments: 1,
    });
    this.add(geo, color, { pos: [0, 0, z], rot: [0, 0, angle], mirrorX, glow });
  }

  ring(r, tube, z, color, glow = false, n = 32) {
    this.add(new THREE.TorusGeometry(r, tube, 5, n), color, { pos: [0, 0, z], glow, smooth: true });
  }

  // Recessed emitter housing with independently lit segments.
  socket(r, n = 12) {
    this.add(new THREE.CylinderGeometry(r, r * 0.78, 0.09, n).rotateX(Math.PI / 2), ink);
    this.ring(r, 0.012, 0.04, this.trim, false, n);
    for (let i = 0; i < n; i++) {
      this.add(new THREE.RingGeometry(r * 0.73, r * 0.82, 3, 1, i * TAU / n, 4.6 / n),
        this.light, { glow: true, pos: [0, 0, 0.046] });
    }
  }

  finish() {
    return this.factory({ metalness: 0.53, roughness: 0.32, envIntensity: 1.18, uvDensity: 3.5 });
  }
}

const designs = new WeakMap();
function model(world) {
  if (designs.has(world)) return designs.get(world);
  const layers = world.layers || ['hull'];
  const hull = {};
  for (const name of new Set(layers)) {
    const body = new Foundry(world.tint);
    world.build(body, name);
    hull[name] = body.finish();
  }
  const node = new Foundry(world.tint);
  if (world.buildTarget) world.buildTarget(node);
  else {
    node.socket(0.081, world.teeth);
    node.ring(0.047, 0.009, 0.051, 0xffb52c, true);
    node.add(new THREE.IcosahedronGeometry(0.042, 1), 0xfffbda, { glow: true, pos: [0, 0, 0.05] });
  }
  const art = { hull, target: node.finish() };
  designs.set(world, art);
  return art;
}

class Node {
  constructor(boss, i, hp) {
    this.boss = boss;
    this.index = i;
    this.object = boss.art.target();
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.alive = true;
    this.kind = 'emitter';
    this.contact = false;
    this.score = 18000;
    this.hp = this.maxHp = hp * difficulty().bossHp;
    this.radius = 0.082;
    boss.root.add(this.object);
    this.update(0);
  }

  update(dt) {
    if (!this.alive) return;
    const p = this.object.position;
    this.boss.activePhase.pose(p, this.index, this.boss.time, this.boss);
    const size = this.boss.activePhase.pulse?.(this.boss.time) ?? 1;
    this.object.scale.setScalar(size);
    this.radius = 0.082 * size;
    this.object.rotation.z = this.boss.world.targetRoll?.(this.index, this.boss.time, this.boss)
      ?? this.boss.age * (this.index % 2 ? -1 : 1);
    if (dt > 0) this.vel.addVectors(this.boss.root.position, p).sub(this.pos).divideScalar(dt);
    this.pos.addVectors(this.boss.root.position, p);
    if (this.flash > 0 && (this.flash -= dt) <= 0) setFlash(this.object.userData.hull, 0);
  }

  aimPoint(out) { return out.copy(this.pos); }
  testShot(s) { return testHull(s, this); }

  damage(dmg, point) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg);
    const g = this.boss.game;
    this.flash = 0.055;
    setFlash(this.object.userData.hull, g.room.reduceFlashes ? 0.11 : 0.32);
    g.onEnemyDamaged(this, dmg, point);
    if (!this.hp) {
      this.object.visible = this.alive = false;
      this.boss.world.onBreak?.(this);
      g.onBossPartDestroyed(this);
      if (this.boss.parts.every(p => !p.alive)) this.boss.advance();
    }
  }
}

// Only life cycle, contact and scoring are common. Each world authors its own
// silhouette, target choreography and coroutine for every attack cycle.
export class Sentinel {
  constructor(game) {
    this.game = game;
    this.world = game.world;
    this.art = model(this.world);
    this.root = new THREE.Group();
    this.shells = (this.world.layers || ['hull']).map(name => this.art.hull[name]());
    this.root.add(...this.shells);
    this.root.visible = false;
    game.arena.add(this.root);
    this.station = new THREE.Vector3(0, 0.055, -1.22);
    this.phase = 'dormant';
    this.phaseIndex = 0;
    this.age = this.time = 0;
    this.alive = true;
    this.defeated = false;
    this.parts = [];
    this.owner = { alive: true };
  }

  get barValue() {
    if (this.phase === 'intro') return Math.min(1, this.time / 3);
    if (!this.activePhase) return 0;
    return this.parts.reduce((s, p) => s + p.hp, 0) / this.total;
  }

  appendTargets(out) {
    for (const p of this.parts) if (p.alive) out.push(p);
  }

  testArmor() { return null; }

  _newOwner() {
    this.owner.alive = false;
    this.owner = { alive: true };
  }

  run(name, script) {
    this._newOwner();
    this.phase = name;
    this.time = 0;
    this.game.scheduler.start(script, this.owner);
  }

  begin(index = 0) {
    this.phaseIndex = Math.min(index, this.world.phases.length - 1);
    this.entry = this.game.room.rifts.boss.position.clone();
    this.root.position.copy(this.entry);
    this.root.visible = true;
    this.run('intro', this.arrive());
    this.update(0);
  }

  *arrive() {
    this.game.sfx.play('thrum', this.game.worldPos(this.entry), { vol: 1, rate: 0.88 });
    yield 3;
    this.root.position.copy(this.station);
    this.game.onBossReady();
    this.open();
  }

  open() {
    const phase = this.activePhase = this.world.phases[this.phaseIndex];
    this.time = 0;
    this.parts = phase.hp.map((hp, i) => new Node(this, i, hp));
    this.total = this.parts.reduce((s, p) => s + p.hp, 0);
    for (const p of this.parts) this.game.fx.ring(p.pos, 0.18, COLORS.gold, 0.58);
    this.run(phase.name.toLowerCase(), this.fight());
    this.game.onBossPhase(this.phaseIndex);
  }

  *fight() {
    yield 1.3;
    for (let cycle = 0; ; cycle++) yield* this.activePhase.attack(this, cycle);
  }

  advance() {
    const g = this.game;
    this.activePhase = null;
    for (const p of this.parts) this.root.remove(p.object);
    this.parts = [];
    g.lasers.clear();
    if (this.phaseIndex + 1 < this.world.phases.length) {
      g.bullets.cancelAll(true);
      this.phaseIndex++;
      this.run('break', this.split());
    } else this.run('dying', this.collapse());
  }

  *split() {
    for (let i = 0; i < 7; i++) {
      this.game.fx.inward(this.station, 0.58, COLORS.gold, 7);
      yield 0.19;
    }
    this.open();
  }

  *collapse() {
    const g = this.game;
    g.onBossDying();
    for (let i = 0; i < 7; i++) {
      const p = this.station.clone();
      p.x += 0.32 * Math.cos(i * 2.4) * (1 - i / 7);
      p.y += 0.25 * Math.sin(i * 2.4) * (1 - i / 7);
      g.fx.explode(p, 1.8, { chunkColor: this.world.tint[1], hot: COLORS.gold, cool: COLORS.cyan });
      g.sfx.play('boom', g.worldPos(p), { vol: 0.68, rate: 1.42 - i * 0.1 });
      yield 0.14;
    }
    this.alive = this.root.visible = false;
    g.onBossExploded(this.station.clone());
    this.defeated = true;
  }

  update(dt) {
    if (!this.root.visible) return;
    this.age += dt;
    this.time += dt;
    const deploy = this.phase === 'intro' ? easeInOutCubic(this.time / 3) : 1;
    if (deploy < 1) this.root.position.lerpVectors(this.entry, this.station, deploy);
    const fade = this.phase === 'dying' ? easeInOutCubic(this.time / 0.98) : 0;
    for (let i = 0; i < this.shells.length; i++) {
      const body = this.shells[i];
      body.scale.setScalar((0.12 + deploy * 0.88) * (1 - fade));
      body.rotation.y = (1 - deploy) * Math.PI + 0.09 * Math.sin(this.age);
      this.world.move(body, this.time, this.phaseIndex, this, i);
    }
    for (const p of this.parts) p.update(dt);
  }

  dispose() {
    this.owner.alive = this.alive = false;
    for (const part of this.parts) part.alive = false;
    this.game.arena.remove(this.root);
  }
}
