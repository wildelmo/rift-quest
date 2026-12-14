import * as THREE from 'three';
import { difficulty } from './difficulty.js';
import { Billboards, SHAPE, uploadPrefix } from '../engine/billboards.js';
import { rand } from '../engine/math.js';
import { buildPlayerShip, buildOption, AIRFRAMES } from './models.js';
import { COLORS } from './fx.js';

// The player's ship. Its pose is the controller pose, one-to-one, every frame - no smoothing.

export const SHIP = {
  hitRadius: 0.0095, // the fuselage core: a bullet visibly crossing the hull is a hit
  grazeRadius: 0.03,
  fireRate: 12,
  boltSpeed: 3.4,
  maxOptions: 3,
  maxLevel: 4,
  optionSpacing: 12, // history samples (5 mm each) between options
};

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _spreadDir = new THREE.Vector3();
const SPREAD = [0.19, -0.19, 0.38, -0.38];
const MAX_POWER = [0.42, 1, 0.81];
const EXHAUST = [0.47, 0.78, 0.95];

const RAIL = [1, 0.56, 0.17];
const SWARM = [0.72, 0.48, 1];
const SIGHT = { classic: [0.35, 0.95, 1], rail: RAIL, swarm: SWARM };

const aimVert = /* glsl */ `
varying vec2 vUv;
void main() {
  // Rotate a single strip around the ship's forward axis to face the current eye.
  vec3 origin = modelViewMatrix[3].xyz;
  vec3 axis = -modelViewMatrix[2].xyz;
  vec3 side = cross(axis, origin);
  side *= inversesqrt(max(dot(side, side), 1e-10));
  vec3 p = origin + axis * position.y + side * position.x;
  vUv = uv;
  gl_Position = projectionMatrix * vec4(p, 1.0);
}
`;
const aimFrag = /* glsl */ `
uniform float uTime;
uniform vec3 uSight;
varying vec2 vUv;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float fade = (1.0 - vUv.y) * (1.0 - vUv.y);
  float dash = 0.38 + 0.62 * step(0.46, fract(vUv.y * 22.0 - uTime * 2.0));
  float a = across * fade * dash;
  gl_FragColor = vec4(uSight * a, a * 0.7);
}
`;

const trailVert = /* glsl */ `
attribute float aAge;
attribute float aSide;
varying float vAge;
varying float vSide;
void main() { vAge = aAge; vSide = aSide; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const trailFrag = /* glsl */ `
uniform vec3 uColor;
varying float vAge;
varying float vSide;
void main() {
  float side = abs(vSide);
  float core = 1.0 - smoothstep(0.0, 0.26, side);
  float rail = 1.0 - smoothstep(0.0, 0.14, abs(side - 0.57));
  float heat = (1.0 - vAge) * (1.0 - vAge);
  float a = heat * (0.42 * (1.0 - side) + 0.28 * rail + 0.56 * core);
  vec3 fade = uColor.r > uColor.b ? vec3(0.8, 0.08, 0.01) : vec3(0.12, 0.36, 1.0);
  vec3 col = mix(fade, uColor, 1.0 - vAge);
  col = mix(col, vec3(1.0), core * heat);
  gl_FragColor = vec4(col * a, a * 0.35);
}
`;

/** Camera-facing ribbon that streams behind a turbine and shows the path your hand took. */
export class Trail {
  constructor(parent, { length = 0.32, width = 0.016, color = [0.3, 0.9, 1], max = 48 } = {}) {
    this.length = length;
    this.width = width;
    this.max = max;
    this.pts = [];
    this.free = Array.from({ length: max }, () => ({ p: new THREE.Vector3(), t: 0 }));
    const n = max * 2;
    this.positions = new Float32Array(n * 3);
    this.ages = new Float32Array(n);
    const sides = new Float32Array(n);
    for (let i = 0; i < max; i++) { sides[i * 2] = -1; sides[i * 2 + 1] = 1; }
    const idx = [];
    for (let i = 0; i < max - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAge', new THREE.BufferAttribute(this.ages, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSide', new THREE.BufferAttribute(sides, 1));
    g.setIndex(idx);
    g.setDrawRange(0, 0);
    this.geometry = g;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      vertexShader: trailVert, fragmentShader: trailFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(...color) } },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
    parent.add(this.mesh);
    this.view = new THREE.Vector3(0, 0.3, 0.45);
    this._t = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._s = new THREE.Vector3();
  }

  push(p, time, emitting) {
    const pts = this.pts;
    while (pts.length && time - pts[0].t > this.length) this.free.push(pts.shift());
    if (emitting) {
      const last = pts[pts.length - 1];
      const distance2 = last ? last.p.distanceToSquared(p) : 0;
      // Avoid drawing across the room on tracking recovery. Let tiny motions
      // accumulate against a fixed sample, so slow arcs also leave a trail.
      if (distance2 > 0.25 * 0.25) this.clear();
      if (!last || distance2 > 0.002 * 0.002) {
        const sample = this.free.pop() || pts.shift();
        sample.p.copy(p);
        sample.t = time;
        pts.push(sample);
      }
    }
    this.time = time;
  }

  render() {
    const pts = this.pts;
    const n = pts.length;
    this.mesh.visible = n >= 2;
    if (n < 2) { this.geometry.setDrawRange(0, 0); return; }
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)].p, b = pts[Math.min(n - 1, i + 1)].p;
      this._t.subVectors(b, a);
      const p = pts[i].p;
      this._d.subVectors(p, this.view);
      this._s.crossVectors(this._t, this._d).normalize();
      const age = Math.min(1, (this.time - pts[i].t) / this.length);
      const w = this.width * (1 - age * 0.7);
      for (let k = 0; k < 2; k++) {
        const j = (i * 2 + k) * 3;
        const sg = k ? 1 : -1;
        this.positions[j] = p.x + this._s.x * w * sg;
        this.positions[j + 1] = p.y + this._s.y * w * sg;
        this.positions[j + 2] = p.z + this._s.z * w * sg;
        this.ages[i * 2 + k] = age;
      }
    }
    uploadPrefix(this.geometry.attributes.position, n * 6);
    uploadPrefix(this.geometry.attributes.aAge, n * 2);
    this.geometry.setDrawRange(0, (n - 1) * 6);
  }

  clear() {
    while (this.pts.length) this.free.push(this.pts.pop());
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
  }
}

// The swept collision segment stays independent of the short, tapered wake.
// Each visible shot costs one quad with per-eye depth along its length.
export class PlayerShots {
  constructor(parent) {
    this.max = 800;
    this.sprites = new Billboards(this.max, { renderOrder: 11 });
    parent.add(this.sprites.mesh);
    this.live = [];
    this.free = [];
  }

  spawn(o) {
    if (this.live.length >= this.max - 2) return null;
    const s = this.free.pop() || {};
    s.x = s.px = o.x; s.y = s.py = o.y; s.z = s.pz = o.z;
    s.vx = o.vx; s.vy = o.vy; s.vz = o.vz;
    s.dmg = o.dmg ?? 1; s.radius = o.radius ?? 0.008;
    s.kind = o.kind || 'bolt';
    s.shape = o.shape ?? (s.kind === 'missile' ? SHAPE.SEEKER : SHAPE.STREAK);
    s.pierce = o.pierce || false;
    s.hits = s.pierce ? new Set() : null;
    s.life = o.life ?? 1.5; s.age = 0;
    s.size = o.size ?? 0.007; s.length = o.length ?? 0.05;
    s.color = o.color || COLORS.cyan;
    s.target = null; s.hitPoint = null; s.entry = -1; s.dead = false;
    s.throughAperture = false;
    this.live.push(s);
    return s;
  }

  _release(s) {
    s.target = s.hits = s.hitPoint = null;
    this.free.push(s);
  }

  update(dt, fx, findTarget) {
    let w = 0;
    for (const s of this.live) {
      s.age += dt;
      if (s.dead || s.age > s.life) { this._release(s); continue; }
      s.px = s.x; s.py = s.y; s.pz = s.z;
      if (s.kind === 'missile') {
        if (!s.target || !s.target.alive || s.hits?.has(s.target)) s.target = findTarget(s);
        const sp = Math.hypot(s.vx, s.vy, s.vz);
        if (s.target && s.age > 0.08) {
          const tp = s.target.aimPoint ? s.target.aimPoint(_v2) : _v2.copy(s.target.pos);
          _v.set(tp.x - s.x, tp.y - s.y, tp.z - s.z).normalize().multiplyScalar(sp);
          const k = 1 - Math.exp(-7 * dt);
          s.vx += (_v.x - s.vx) * k; s.vy += (_v.y - s.vy) * k; s.vz += (_v.z - s.vz) * k;
        }
        const ns = Math.min(sp + 3 * dt, 2.4);
        const l = Math.hypot(s.vx, s.vy, s.vz) || 1;
        s.vx *= ns / l; s.vy *= ns / l; s.vz *= ns / l;
        if (Math.random() < 0.7) fx.spawn({
          x: s.x, y: s.y, z: s.z,
          vx: s.vx * 0.25 + rand(-0.01, 0.01), vy: s.vy * 0.25, vz: s.vz * 0.25 + rand(-0.01, 0.01),
          life: 0.16, size: 0.009, size1: 0.003, color: s.color, color1: EXHAUST,
          shape: SHAPE.GLOW, stretch: 0.12, additive: 0.64, alpha: 0.43,
        });
      }
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      this.live[w++] = s;
    }
    this.live.length = w;
  }

  render() {
    const b = this.sprites;
    b.begin();
    for (const s of this.live) {
      // Grow the wake from launch. Keep the head at the impact point for
      // the final frame until the next update() recycles the shot.
      const speed = Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
      const stretch = speed ? Math.min(s.age, s.length / speed) : 0;
      const c = s.color;
      b.push(s.x, s.y, s.z, s.size * 2.85, c[0], c[1], c[2], 1, s.shape, 0, s.vx, s.vy, s.vz, stretch);
    }
    b.end();
  }

  clear() {
    for (const s of this.live) this._release(s);
    this.live.length = 0;
  }
}

// The white reticle traces the collision radius. Its open centre keeps the
// canopy visible. The outer arc drains during protection, in both eyes.
function hitMarker() {
  const marker = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false,
    uniforms: { uRadius: { value: SHIP.hitRadius }, uProtected: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float uRadius;
      varying vec2 vP;
      void main() {
        vP = position.xy * 2.0;
        vec4 centre = modelViewMatrix[3];
        centre.xy += vP * uRadius;
        gl_Position = projectionMatrix * centre;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vP;
      uniform float uProtected;
      void main() {
        float r = length(vP);
        float aa = clamp(0.52 * fwidth(r), 0.035, 0.24);
        float ring = 1.0 - smoothstep(0.10 - aa, 0.10 + aa, abs(r - 1.0));
        float plate = 1.0 - smoothstep(0.28 - aa, 0.28 + aa, abs(r - 1.0));
        float pin = 1.0 - smoothstep(0.17 - aa, 0.17 + aa, r);
        float ticks = 1.0 - smoothstep(0.15 - aa, 0.15 + aa, min(abs(vP.x), abs(vP.y)));
        float rim = 1.0 - smoothstep(0.12 - aa, 0.12 + aa, abs(r - 1.42));
        vec3 edge = vec3(1.0, 0.29, 0.12);
        if (uProtected > 0.0) {
          float turn = fract(atan(vP.x, vP.y + 0.00001) * 0.159155 + 1.0);
          edge = mix(vec3(0.16, 0.36, 0.52), vec3(0.21, 0.95, 1.0), step(turn, uProtected));
        } else {
          rim *= ticks;
        }
        vec3 col = mix(vec3(0.02, 0.04, 0.08), vec3(1.0), max(pin, ring));
        col = mix(col, edge, rim);
        float alpha = max(max(plate, rim), pin);
        gl_FragColor = vec4(col, alpha);
      }`,
  }));
  marker.frustumCulled = false;
  marker.renderOrder = 30;
  return marker;
}

export class Ship {
  constructor(parent, shots, fx, sfx) {
    this.parent = parent;
    this.shots = shots;
    this.fx = fx;
    this.sfx = sfx;
    this.group = new THREE.Group();
    this.selectCraft('kestrel');
    parent.add(this.group);

    this.core = hitMarker();
    this.group.add(this.core);

    // Shield bubble
    this.shieldMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 1 },
        uRipple: { value: 0 }, uSource: { value: new THREE.Vector3() } },
      vertexShader: /* glsl */ `
        varying vec3 vN;
        varying vec3 vV;
        varying vec2 vUv;
        varying vec3 vShell;
        void main() {
          vShell = normal;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalMatrix * normal;
          vV = -mv.xyz;
          vUv = uv;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uAlpha;
        uniform float uRipple;
        uniform vec3 uSource;
        varying vec3 vShell;
        varying vec3 vN;
        varying vec3 vV;
        varying vec2 vUv;
        void main() {
          // Two offset grids tile a continuous hex lattice around the hull.
          vec2 period = vec2(1.0, 1.73205);
          vec2 p = vUv * vec2(16.0, 8.0);
          vec2 a = mod(p, period) - 0.5 * period;
          vec2 b = mod(p + 0.5 * period, period) - 0.5 * period;
          vec2 q = abs(dot(a,a) < dot(b,b) ? a : b);
          float d = max(q.x, dot(q, vec2(0.5, 0.866025)));
          float aa = max(fwidth(d), 0.012);
          float edge = smoothstep(0.46 - aa, 0.49 + aa, d);
          float cells = edge * (1.0 - smoothstep(0.12, 0.32, aa));
          float fres = 1.0 - abs(dot(normalize(vN), normalize(vV)));
          fres *= fres;
          float sweep = smoothstep(0.72, 1.0, sin(vUv.y * 6.283 - uTime * 2.2));
          float intensity = (fres * 0.86 + cells * (0.16 + 0.24 * sweep)) * uAlpha;
          vec3 col = mix(vec3(0.08, 0.65, 1.0), vec3(0.73, 1.0, 1.0), fres);
          if (uRipple > 0.0) {
            float front = abs(length(vShell - uSource) - 2.1 * (1.0 - uRipple));
            intensity += uRipple * (1.0 - smoothstep(0.02, 0.24, front)) * (0.42 + 0.48 * cells);
          }
          gl_FragColor = vec4(col * intensity, intensity * 0.42);
        }`,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 16), this.shieldMat);
    this.shieldMesh.renderOrder = 16;
    this.shieldMesh.visible = false;
    this.group.add(this.shieldMesh);

    // Aim sight
    const aimGeo = new THREE.PlaneGeometry(0.0032, 1.4);
    aimGeo.translate(0, 0.7, 0);
    this.aimMat = new THREE.ShaderMaterial({
      vertexShader: aimVert, fragmentShader: aimFrag, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uSight: { value: new THREE.Color() } },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.aim = new THREE.Mesh(aimGeo, this.aimMat);
    this.aim.frustumCulled = false;
    this.aim.position.set(0, -0.004, -0.062);
    this.group.add(this.aim);

    this.trails = this.airframe.engines.map(() => new Trail(parent, { color: this.airframe.exhaust }));
    this.options = [];
    this.optionModels = [];
    for (let i = 0; i < SHIP.maxOptions; i++) {
      const m = buildOption();
      m.visible = false;
      parent.add(m);
      this.optionModels.push(m);
    }
    // Options only look back as far as the last drone. Reuse these samples every run.
    this.history = Array.from({ length: SHIP.optionSpacing * SHIP.maxOptions + 1 }, () => new THREE.Vector3());

    this.pos = this.group.position;
    this.quat = this.group.quaternion;
    this.prev = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.reset();
  }

  // Swap only the visible shell. The grip pose, cockpit, sight and collision
  // radius stay on the parent, so both designs fly and score identically.
  selectCraft(type) {
    if (!Object.hasOwn(AIRFRAMES, type) || type === this.craft) return;
    if (this.model) this.group.remove(this.model);
    this.craft = type;
    this.airframe = AIRFRAMES[type];
    this.model = buildPlayerShip(type);
    this.group.add(this.model);
    for (const trail of this.trails || []) {
      trail.clear();
      trail.mesh.material.uniforms.uColor.value.fromArray(this.airframe.exhaust);
    }
  }

  equip(weapon) {
    this.weapon = weapon;
    this.aimMat.uniforms.uSight.value.fromArray(SIGHT[weapon]);
    this.fireTimer = this.missileTimer = this.volleys = 0;
  }

  reset() {
    this.equip('classic');
    this.level = 1;
    this.optionCount = 0;
    this.shield = false;
    this.shieldMat.uniforms.uRipple.value = 0;
    this.shieldMesh.visible = this.core.visible = false;
    this.bombs = difficulty().bombs;
    this.lives = difficulty().lives;
    this.invuln = 0;
    this.protectionSpan = 0;
    this.dead = false;
    this.deadTimer = 0;
    this.held = false;
    this.historyCount = 0;
    this.historyIndex = 0;
    this.time = 0;
    if (this.trails) for (const t of this.trails) t.clear();
  }

  get vulnerable() {
    return !this.dead && this.invuln <= 0;
  }

  get active() {
    return !this.dead && this.held;
  }

  /** Copy a pose into the ship (arena-local). Called every frame while held. */
  setPose(pos, quat) {
    this.pos.copy(pos);
    this.quat.copy(quat);
  }

  breakShield(direction) {
    this.shield = false;
    const u = this.shieldMat.uniforms;
    u.uSource.value.copy(direction).normalize()
      .applyQuaternion(this.quat.clone().multiply(this.shieldMesh.quaternion).invert());
    u.uRipple.value = 1;
    this.shieldMesh.visible = true;
  }

  _recordHistory() {
    const h = this.history;
    const step = 0.005;
    if (!this.historyCount) {
      h[0].copy(this.pos);
      this.historyCount = 1;
      return;
    }
    let last = h[this.historyIndex];
    let d = last.distanceTo(this.pos);
    let guard = 0;
    while (d >= step && guard++ < 80) {
      this.historyIndex = (this.historyIndex + 1) % h.length;
      last = h[this.historyIndex].copy(last).lerp(this.pos, step / d);
      this.historyCount = Math.min(this.historyCount + 1, h.length);
      d = last.distanceTo(this.pos);
    }
  }

  optionPos(i, out) {
    if (!this.historyCount) return out.copy(this.pos);
    const h = this.history;
    const back = Math.min(this.historyCount - 1, (i + 1) * SHIP.optionSpacing);
    return out.copy(h[(this.historyIndex - back + h.length) % h.length]);
  }

  /**
   * dt: game dt. input: { trigger (bool) }. ctx: { firing (bool), aimAssist(origin, dir) -> dir, onWaveFire }
   */
  update(dt, input, ctx) {
    this.time += dt;
    if (dt > 0) {
      this.vel.subVectors(this.pos, this.prev).divideScalar(dt);
      this.prev.copy(this.pos);
    }
    this.forward.set(0, 0, -1).applyQuaternion(this.quat);
    if (this.invuln > 0) this.invuln -= dt;

    if (this.dead) {
      this.deadTimer -= dt;
      this.group.visible = false;
      for (const m of this.optionModels) m.visible = false;
      this._engineFx(dt);
      this._renderTrails(ctx);
      return;
    }
    this.group.visible = true;
    this._recordHistory();

    // ----- hold the trigger to fire a continuous stream
    const firing = ctx.firing && this.held && input.trigger;
    this.firingNow = firing;
    if (firing) {
      this.fireTimer -= dt;
      while (this.fireTimer <= 0) {
        const rate = this.weapon === 'classic' ? SHIP.fireRate : 4;
        this.fireTimer += 1 / (rate * (ctx.overdrive ? 1.25 : 1));
        this._volley(ctx);
      }
      if (this.level >= 3 && this.weapon === 'classic') {
        this.missileTimer -= dt;
        if (this.missileTimer <= 0) {
          this.missileTimer = 0.42;
          this._missiles();
        }
      }
    } else {
      // A tap cannot skip the recovery time of a heavy shot.
      this.fireTimer = this.weapon === 'classic' ? 0 : Math.max(0, this.fireTimer - dt);
    }

    // ----- options follow the ship's path (Gradius multiples)
    for (let i = 0; i < SHIP.maxOptions; i++) {
      const m = this.optionModels[i];
      m.visible = i < this.optionCount;
      if (!m.visible) continue;
      this.optionPos(i, m.position);
      m.rotation.x += dt * 3;
      m.rotation.y += dt * 4.4;
    }

    // ----- visuals
    this.protectionSpan = this.invuln > 0 ? Math.max(this.protectionSpan, this.invuln) : 0;
    this.core.material.uniforms.uProtected.value = this.protectionSpan ? this.invuln / this.protectionSpan : 0;
    this.core.visible = this.held;
    const u = this.shieldMat.uniforms;
    u.uRipple.value = Math.max(0, u.uRipple.value - dt / 0.19);
    this.shieldMesh.visible = this.shield || u.uRipple.value > 0;
    if (this.shieldMesh.visible) {
      if (this.shield) this.shieldMesh.rotation.y += dt * 0.6;
      u.uTime.value = this.time;
      u.uAlpha.value = this.shield ? 0.8 + 0.2 * Math.sin(this.time * 6) : u.uRipple.value * 0.45;
    }
    this.aim.visible = this.held;
    this.aimMat.uniforms.uTime.value = this.time;
    this._engineFx(dt);
    this._renderTrails(ctx);
  }

  _renderTrails(ctx) {
    for (const t of this.trails) {
      if (ctx.headLocal) t.view.copy(ctx.headLocal);
      t.render();
    }
  }

  nosePoint(out) {
    return out.set(0, -0.004, -0.068).applyQuaternion(this.quat).add(this.pos);
  }

  _engineFx(dt) {
    const visible = this.group.visible;
    const speed = this.vel.length();
    _v2.set(0, 0, 1).applyQuaternion(this.quat);
    const len = 0.3 + Math.min(speed, 1.5) * 0.3;
    const { engines, exhaust } = this.airframe;
    for (let i = 0; i < engines.length; i++) {
      const [x, y, z] = engines[i];
      _v.set(x, y, z + 0.002).applyQuaternion(this.quat).add(this.pos);
      this.trails[i].push(_v, this.time, visible);
      if (!visible || dt <= 0) continue;
      this.fx.spawn({ x: _v.x, y: _v.y, z: _v.z, vx: _v2.x * len, vy: _v2.y * len, vz: _v2.z * len, life: 0.064, size: 0.014, size1: 0.003, color: exhaust, color1: exhaust, shape: SHAPE.GLOW, additive: 0.8, alpha: 0.72 });
    }
  }

  _bolt(localX, localY, localZ, dir, dmg, size = 0.0065, color = COLORS.cyan, length = 0.05, pierce = false, shape = SHAPE.STREAK) {
    _v.set(localX, localY, localZ).applyQuaternion(this.quat).add(this.pos);
    const sp = SHIP.boltSpeed;
    this.shots.spawn({ x: _v.x, y: _v.y, z: _v.z, vx: dir.x * sp, vy: dir.y * sp, vz: dir.z * sp, dmg, size, color, length, pierce, shape });
  }

  _volley(ctx) {
    const fwd = this.forward;
    const dir = ctx.aimAssist ? ctx.aimAssist(this.pos, fwd) : fwd;
    const L = this.level;
    // TWIN BLASTER -> SPREAD -> SEEKERS -> MAX: each level is visibly different
    const max = L >= 4;
    const dmg = max ? 1.4 : 1;
    const size = max ? 0.0085 : 0.0065;
    const col = max ? MAX_POWER : COLORS.cyan;
    if (this.weapon === 'classic') {
      this._bolt(0.011, -0.007, -0.058, dir, dmg, size, col, max ? 0.07 : 0.05, ctx.pierce);
      this._bolt(-0.011, -0.007, -0.058, dir, dmg, size, col, max ? 0.07 : 0.05, ctx.pierce);
    } else this._alternate(ctx, dir);
    this.volleys++;
    if (ctx.lance && this.volleys % 6 === 0) {
      this._bolt(0, 0, -0.062, dir, 4.5, 0.0105, COLORS.green, 0.15, true, SHAPE.LANCE);
      this.fx.ring(this.nosePoint(_v), 0.052, COLORS.green, 0.18);
      this.sfx.play('lance', null, { vol: 0.5 });
    }
    if (ctx.prism) {
      const up = _v2.set(0, 1, 0).applyQuaternion(this.quat);
      for (const side of [-1, 1]) {
        const d = _spreadDir.copy(dir).applyAxisAngle(up, side * 0.055);
        this._bolt(-0.018 * side, -0.004, -0.055, d, 0.8, 0.005, COLORS.amber, 0.058);
      }
    }
    if (this.weapon !== 'classic') return;
    if (L >= 2) {
      const up = _v2.set(0, 1, 0).applyQuaternion(this.quat);
      for (let i = 0; i < (max ? 4 : 2); i++) {
        const d = _spreadDir.copy(dir).applyAxisAngle(up, SPREAD[i]);
        this._bolt(0, -0.004, -0.06, d, 0.75, 0.0055, COLORS.blue, 0.04);
      }
    }
    // option drones copy every volley with amber bolts
    for (let i = 0; i < this.optionCount; i++) {
      const p = this.optionPos(i, _v);
      const od = ctx.aimAssist ? ctx.aimAssist(p, fwd) : fwd;
      this.shots.spawn({ x: p.x, y: p.y, z: p.z, vx: od.x * SHIP.boltSpeed, vy: od.y * SHIP.boltSpeed, vz: od.z * SHIP.boltSpeed, dmg: 0.75, size: 0.0058, length: 0.042, color: COLORS.amber });
      this.fx.spawn({ x: p.x, y: p.y, z: p.z, life: 0.034, size: 0.017, size1: 0.004, color: COLORS.white, color1: COLORS.amber, shape: SHAPE.STAR, additive: 0.78, rot: Math.random() * 3 });
    }
    // muzzle flashes at both cannons + a light recoil tick in the hand
    for (const sx of [-1, 1]) {
      _v.set(0.011 * sx, -0.007, -0.062).applyQuaternion(this.quat).add(this.pos);
      this.fx.spawn({
        x: _v.x, y: _v.y, z: _v.z, life: 0.036, size: max ? 0.025 : 0.021, size1: 0.005,
        color: COLORS.white, color1: col, shape: SHAPE.STAR, additive: 0.78, rot: Math.random() * 0.4 - 0.2,
      });
    }
    this.sfx.play('shot', null, { vol: 0.32, minGap: 0.055 });
    if (this.volleys % 2 === 1) ctx.haptic?.(0.09, 9);
  }

  // Both kits replace the regular main guns, option fire and seeker timer.
  // Tiers survive a swap. Losing a ship reduces output without switching guns.
  _alternate(ctx, dir) {
    const rail = this.weapon === 'rail';
    const color = rail ? RAIL : SWARM;
    const power = [0, 0.43, 0.63, 0.84, 1][this.level];
    const nose = this.nosePoint(_v);
    if (rail) {
      this._bolt(0, 0, -0.068, dir, 15 * power, 0.008, color, 0.137, true, SHAPE.LANCE);
    } else {
      // Split into three paths before guidance takes over. Side paths can
      // acquire flanking targets even when the centre path is lined up.
      for (let i = -1; i <= 1; i++) {
        const d = _v2.set(0.91 * i, i ? 0.28 : -0.46, -1.12).applyQuaternion(this.quat);
        this.shots.spawn({ x: nose.x, y: nose.y, z: nose.z, vx: d.x, vy: d.y, vz: d.z,
          kind: 'missile', life: 2.1, dmg: 4.35 * power, size: 0.0062, length: 0.043, color, pierce: ctx.pierce });
      }
    }
    this.fx.ring(nose, rail ? 0.04 : 0.055, color, 0.14);
    for (let i = 0; i < this.optionCount; i++) {
      const p = this.optionPos(i, _v);
      const d = rail ? dir : _v2.set((i % 2 ? 1 : -1) * 0.44, -0.24, -1).applyQuaternion(this.quat);
      const speed = rail ? SHIP.boltSpeed : 1.27;
      this.shots.spawn({ x: p.x, y: p.y, z: p.z, vx: d.x * speed, vy: d.y * speed, vz: d.z * speed,
        kind: rail ? 'bolt' : 'missile', pierce: rail || ctx.pierce, dmg: 1.55 * power,
        size: 0.005, length: rail ? 0.081 : 0.032, color });
    }
    this.sfx.play(rail ? 'lance' : 'shot', null, { vol: rail ? 0.62 : 0.46, rate: rail ? 0.78 : 1.43 });
    ctx.haptic?.(rail ? 0.29 : 0.13, rail ? 28 : 17);
  }

  // Start in six distinct directions before the seekers acquire targets.
  launchNova() {
    for (let i = 0; i < 6; i++) {
      const angle = i * Math.PI / 3;
      _v.set(Math.cos(angle), Math.sin(angle), -0.4).applyQuaternion(this.quat);
      this.shots.spawn({
        x: this.pos.x, y: this.pos.y, z: this.pos.z, vx: _v.x, vy: _v.y, vz: _v.z,
        dmg: 5, kind: 'missile', life: 2.2, radius: 0.009, size: 0.009, length: 0.05, color: COLORS.magenta,
      });
    }
  }

  _missiles() {
    for (const sx of [-1, 1]) {
      _v.set(0.02 * sx, -0.004, 0).applyQuaternion(this.quat).add(this.pos);
      _v2.set(sx * 0.6, 0.3, -1).normalize().applyQuaternion(this.quat).multiplyScalar(0.9);
      this.shots.spawn({ x: _v.x, y: _v.y, z: _v.z, vx: _v2.x, vy: _v2.y, vz: _v2.z, dmg: 2.2, kind: 'missile', life: 2.2, radius: 0.008, size: 0.006, length: 0.028, color: EXHAUST });
    }
  }

  /** Power-ups */
  addLevel() {
    if (this.level < SHIP.maxLevel) { this.level++; return true; }
    return false;
  }

  addOption() {
    if (this.optionCount < SHIP.maxOptions) {
      this.optionCount++;
      return true;
    }
    return false;
  }

  kill() {
    this.dead = true;
    this.deadTimer = 1.6;
    this.level = Math.max(1, this.level - 1);
    this.optionCount = Math.max(0, this.optionCount - 1);
    this.shield = false;
  }

  respawn() {
    this.dead = false;
    this.invuln = 2.6;
    this.protectionSpan = 2.6;
    this.bombs = Math.max(this.bombs, 2);
    this.historyCount = 0;
    this.historyIndex = 0;
  }

  setVisible(v) {
    this.group.visible = v;
    if (!v) for (const m of this.optionModels) m.visible = false;
  }

}
