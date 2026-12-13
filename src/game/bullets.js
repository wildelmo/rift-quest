import * as THREE from 'three';
import { difficulty } from './difficulty.js';
import { Billboards, SHAPE, instancedQuads, uploadPrefix } from '../engine/billboards.js';
import { distSqPointSegment, segmentSphere, clamp } from '../engine/math.js';
import { COLORS } from './fx.js';

// Enemy bullets, lasers and the score stars that cancelled bullets turn into.

export const BULLET = {
  // [sprite size (quad width incl. halo), hit radius, colour]. The lit ball is ~56% of the sprite,
  // and the hit radius matches the visible ball so what you see is what hits you.
  // Different patterns use different looks so overlapping streams stay readable.
  small: [0.016, 0.0042, COLORS.red],
  medium: [0.02, 0.0054, COLORS.magenta],
  large: [0.03, 0.0082, COLORS.violet],
  huge: [0.05, 0.0135, COLORS.red],
  rice: [0.014, 0.0038, COLORS.orange],
  amber: [0.016, 0.0044, COLORS.orange],
  red: [0.017, 0.0046, COLORS.red],
  violet: [0.02, 0.0054, COLORS.violet],
};

/** Bullet speed multiplier for the current difficulty. */
export const bulletSpeed = () => difficulty().bulletSpeed;

const MAX_BULLETS = 1400;
const MAX_STARS = 601;

// Broad phase for stereo occlusion. Allow for a 7.5 cm wing, the offset
// from the midpoint to each eye and the radius of the largest projectile.
function crossesHull(head, ship, item) {
  return distSqPointSegment(ship.x, ship.y, ship.z, head.x, head.y, head.z, item.x, item.y, item.z) < 0.13 ** 2;
}

class Bullet {
  constructor() {
    this.alive = false;
  }
}

export class EnemyBullets {
  constructor(parent) {
    this.sprites = new Billboards(MAX_BULLETS + MAX_STARS, { renderOrder: 14 });
    parent.add(this.sprites.mesh);
    this.pool = [];
    for (let i = 0; i < MAX_BULLETS; i++) this.pool.push(new Bullet());
    this.free = this.pool.slice();
    this.live = [];
    this.stars = [];
    this.freeStars = [];
    this.headPos = new THREE.Vector3(0, 0.3, 0.45);
    this.time = 0;
  }

  get count() {
    return this.live.length;
  }

  /** Spawn a bullet. kind is a key of BULLET or a custom [size, radius, color]. */
  spawn(x, y, z, vx, vy, vz, kind = 'small', opts = {}) {
    // difficulty density: evenly thin the stream so every pattern keeps its shape
    if (!opts.force) {
      this.densityBudget = (this.densityBudget || 0) + difficulty().density;
      if (this.densityBudget < 1) return null;
      this.densityBudget -= 1;
    }
    const b = this.free.pop();
    if (!b) return null;
    const k = typeof kind === 'string' ? BULLET[kind] : kind;
    b.alive = true;
    b.source = opts.source ?? null;
    b.x = x; b.y = y; b.z = z;
    const spd = opts.rawSpeed ? 1 : bulletSpeed();
    b.vx = vx * spd; b.vy = vy * spd; b.vz = vz * spd;
    b.size = k[0];
    b.radius = k[1];
    b.color = opts.color || k[2];
    b.stretch = opts.stretch ?? (kind === 'rice' ? 0.06 : 0);
    b.accel = opts.accel || 0;
    b.minSpeed = opts.minSpeed ?? 0.05;
    b.maxSpeed = opts.maxSpeed ?? 3;
    b.turn = opts.turn || 0; // rad/s around turnAxis
    b.turnAxis = opts.turnAxis || null;
    b.aimAt = opts.aimAt ?? -1; // seconds after spawn to re-aim at the ship
    b.aimSpeed = (opts.aimSpeed ?? 0.5) * bulletSpeed();
    b.age = 0;
    b.life = opts.life ?? 14;
    b.grazed = false;
    b.spawnFx = 0.12;
    this.live.push(b);
    return b;
  }

  /** Remove everything and return how many bullets were cancelled. */
  cancelAll(toStars = true) {
    const count = this.live.length;
    for (const b of this.live) {
      if (toStars) this._star(b.x, b.y, b.z);
      b.alive = false;
      this.free.push(b);
    }
    this.live.length = 0;
    return count;
  }

  cancelSource(source) {
    return this._cancel(b => b.source === source, true);
  }

  cancelRadius(x, y, z, r, toStars = true) {
    const r2 = r * r;
    return this._cancel(b => {
      const dx = b.x - x, dy = b.y - y, dz = b.z - z;
      return dx * dx + dy * dy + dz * dz < r2;
    }, toStars);
  }

  _cancel(matches, toStars) {
    let n = 0;
    let w = 0;
    for (const b of this.live) {
      if (matches(b)) {
        if (toStars) this._star(b.x, b.y, b.z);
        b.alive = false;
        this.free.push(b);
        n++;
      } else this.live[w++] = b;
    }
    this.live.length = w;
    return n;
  }

  _star(x, y, z) {
    if (this.stars.length >= MAX_STARS) return;
    const s = this.freeStars.pop() || {};
    s.x = x; s.y = y; s.z = z; s.age = 0;
    s.vx = (Math.random() - 0.5) * 0.3;
    s.vy = (Math.random() - 0.2) * 0.3;
    s.vz = (Math.random() - 0.5) * 0.3;
    this.stars.push(s);
  }

  /**
   * Advance bullets and resolve against the ship.
   * ship carries x, y, z, active, radius, grazeRadius and vulnerable.
   * cb supplies onHit(b), onGraze(b) and optionally deflector, onReaim(b), onStar(s).
   */
  update(dt, ship, cb) {
    this.time += dt;
    const head = this.headPos;
    const live = this.live;
    const guard = cb.deflector?.active ? cb.deflector : null;
    let w = 0;
    let hit = null;
    for (let i = 0; i < live.length; i++) {
      const b = live[i];
      b.age += dt;
      if (b.turn) {
        const ax = b.turnAxis;
        const a = b.turn * dt;
        const c = Math.cos(a), s = Math.sin(a);
        if (!ax) {
          const nx = b.vx * c - b.vy * s;
          b.vy = b.vx * s + b.vy * c;
          b.vx = nx;
        } else {
          const dot = b.vx * ax.x + b.vy * ax.y + b.vz * ax.z;
          const nx = b.vx * c + (ax.y * b.vz - ax.z * b.vy) * s + ax.x * dot * (1 - c);
          const ny = b.vy * c + (ax.z * b.vx - ax.x * b.vz) * s + ax.y * dot * (1 - c);
          const nz = b.vz * c + (ax.x * b.vy - ax.y * b.vx) * s + ax.z * dot * (1 - c);
          b.vx = nx; b.vy = ny; b.vz = nz;
        }
      }
      if (b.accel) {
        const sp = Math.hypot(b.vx, b.vy, b.vz) || 1e-6;
        const ns = clamp(sp + b.accel * dt, b.minSpeed, b.maxSpeed);
        const k = ns / sp;
        b.vx *= k; b.vy *= k; b.vz *= k;
      }
      if (b.aimAt >= 0 && b.age >= b.aimAt) {
        b.aimAt = -1;
        const dx = ship.x - b.x, dy = ship.y - b.y, dz = ship.z - b.z;
        const l = Math.hypot(dx, dy, dz) || 1;
        b.vx = (dx / l) * b.aimSpeed; b.vy = (dy / l) * b.aimSpeed; b.vz = (dz / l) * b.aimSpeed;
        b.spawnFx = 0.1;
        cb.onReaim && cb.onReaim(b);
      }
      const px = b.x, py = b.y, pz = b.z;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.spawnFx > 0) b.spawnFx -= dt;

      // Out of play: well past the player, far behind the boss, or long-lived.
      const hx = b.x - head.x, hy = b.y - head.y, hz = b.z - head.z;
      const headD2 = hx * hx + hy * hy + hz * hz;
      if (b.age > b.life || b.z > head.z + 0.6 || b.z < -7 || Math.abs(b.x) > 4 || b.y < -2.5 || b.y > 3.5 || headD2 < 0.012) {
        b.alive = false;
        this.free.push(b);
        continue;
      }
      // Collision with the ship's tiny core (swept so fast bullets cannot tunnel)
      if (ship.active) {
        const d2 = distSqPointSegment(ship.x, ship.y, ship.z, px, py, pz, b.x, b.y, b.z);
        // Intercept before a hit or graze, only over the part of this step
        // covered by the pulse. Start the return at the shell, not past it.
        if (guard) {
          const r = guard.radius + b.radius;
          if (d2 <= r * r) {
            const t = segmentSphere(px, py, pz, b.x, b.y, b.z, ship.x, ship.y, ship.z, r);
            if (t >= 0 && t * dt <= guard.remaining) {
              b.x = px + (b.x - px) * t;
              b.y = py + (b.y - py) * t;
              b.z = pz + (b.z - pz) * t;
              guard.reflect(b);
              b.alive = false;
              this.free.push(b);
              continue;
            }
          }
        }
        const hr = ship.radius + b.radius;
        if (ship.vulnerable && d2 < hr * hr) {
          b.alive = false;
          this.free.push(b);
          hit = hit || b; // resolved after the loop: the hit handler may clear bullets
          continue;
        }
        const gr = ship.grazeRadius + b.radius;
        if (!b.grazed && d2 < gr * gr) {
          b.grazed = true;
          cb.onGraze(b);
        }
      }
      live[w++] = b;
    }
    live.length = w;
    if (hit) cb.onHit(hit);

    // Score stars drift, then home into the ship
    const st = this.stars;
    if (!st.length) return;
    const drift = Math.exp(-2.5 * dt), chase = Math.exp(-3 * dt);
    let sw = 0;
    for (let i = 0; i < st.length; i++) {
      const s = st[i];
      s.age += dt;
      if (s.age > 0.35 && ship.present) {
        const dx = ship.x - s.x, dy = ship.y - s.y, dz = ship.z - s.z;
        const l = Math.hypot(dx, dy, dz) || 1;
        const pull = 4 + s.age * 10;
        s.vx += (dx / l) * pull * dt; s.vy += (dy / l) * pull * dt; s.vz += (dz / l) * pull * dt;
        s.vx *= chase; s.vy *= chase; s.vz *= chase;
        if (l < 0.035) {
          cb.onStar && cb.onStar(s);
          this.freeStars.push(s);
          continue;
        }
      } else {
        s.vx *= drift; s.vy *= drift; s.vz *= drift;
      }
      if (s.age > 6) { this.freeStars.push(s); continue; }
      s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      st[sw++] = s;
    }
    st.length = sw;
  }

  render(ship, xr = false) {
    const s = this.sprites;
    const head = this.headPos;
    // Only hidden pixels pass GreaterDepth. Both eyes use the same candidates,
    // but each wing silhouette comes from that eye's own depth buffer.
    if (xr && !this.hidden) {
      this.hidden = new Billboards(MAX_BULLETS + MAX_STARS, { renderOrder: 13 });
      this.hidden.material.depthFunc = THREE.GreaterDepth;
      s.mesh.parent.add(this.hidden.mesh);
    }
    const cue = xr && ship.present && this.hidden;
    this.hidden?.begin();
    s.begin();
    const t = this.time;
    // Draw rewards underneath damage sources so a pickup cannot hide a hazard.
    for (const st of this.stars) {
      const tw = 0.89 + 0.11 * Math.sin(st.age * 15 + st.x * 50);
      s.push(st.x, st.y, st.z, 0.016 * tw, 1, 0.74, 0.16, 1, SHAPE.HEX, 0.1, 0, 0, 0, 0, t * 4 + st.x * 20);
      if (cue && crossesHull(head, ship, st)) {
        cue.push(st.x, st.y, st.z, 0.016 * tw, 1, 0.74, 0.16, 0.4, SHAPE.HEX, 0.1, 0, 0, 0, 0, t * 4 + st.x * 20);
      }
    }
    for (const b of this.live) {
      let size = b.size;
      let a = 1;
      if (b.spawnFx > 0) size *= 1 + b.spawnFx * 6;
      // Fade as bullets approach the eyes (comfort) - they are already harmless there.
      const hx = b.x - head.x, hy = b.y - head.y, hz = b.z - head.z;
      const hd2 = hx * hx + hy * hy + hz * hz;
      if (hd2 < 0.09) a = clamp((Math.sqrt(hd2) - 0.11) / 0.19, 0, 1);
      let r = b.color[0], g = b.color[1], bb = b.color[2];
      // Bullets close to the ship flare up so depth is easier to judge.
      const dx = b.x - ship.x, dy = b.y - ship.y, dz = b.z - ship.z;
      const sd2 = dx * dx + dy * dy + dz * dz;
      if (ship.active && sd2 < 0.012) {
        const k = 1 - sd2 / 0.012;
        r += (1 - r) * k * 0.5; g += (1 - g) * k * 0.5; bb += (1 - bb) * k * 0.5;
        size *= 1 + k * 0.25;
      }
      s.push(b.x, b.y, b.z, size, r, g, bb, a, SHAPE.ORB, 0, b.vx, b.vy, b.vz, b.stretch, 0);
      if (cue && crossesHull(head, ship, b)) {
        cue.push(b.x, b.y, b.z, size, r, g, bb, a * 0.54, SHAPE.ORB);
      }
    }
    this.hidden?.end();
    s.end();
  }

  clear() {
    this.cancelAll(false);
    while (this.stars.length) this.freeStars.push(this.stars.pop());
  }
}

// ---------------------------------------------------------------- lasers

// Every beam shares a single draw. Face the ribbon toward each XR eye in view
// space without changing its origin, length or collision direction in the arena.
const beamVert = /* glsl */ `
attribute vec4 aOrigin; // origin xyz, width
attribute vec4 aDir;    // direction xyz, length
attribute vec4 aTint;   // colour, alpha
attribute float aWarn;
varying vec3 vLine;
varying vec4 vTint;
void main() {
  vec3 origin = (modelViewMatrix * vec4(aOrigin.xyz, 1.0)).xyz;
  vec3 axis = mat3(modelViewMatrix) * aDir.xyz;
  vec3 side = cross(axis, origin);
  float along = (position.y + 0.5) * aDir.w;
  vec3 p = origin + axis * along;
  p += side * inversesqrt(max(dot(side, side), 1e-10)) * (position.x * aOrigin.w);
  gl_Position = projectionMatrix * vec4(p, 1.0);
  vLine = vec3(position.x * 2.0, along, aWarn);
  vTint = aTint;
}
`;
const beamFrag = /* glsl */ `
uniform float uTime;
varying vec3 vLine;
varying vec4 vTint;
void main() {
  float x = abs(vLine.x);
  float along = vLine.y;
  vec3 col;
  float a;
  if (vLine.z > 0.0) {
    // Keep a continuous warning rail on bright walls. The amber chevrons
    // travel away from the source and fill in as the charge completes.
    float dash = fract(along * 12.0 + x * 0.13 - uTime * 2.4);
    float charge = smoothstep(0.4, 1.0, vLine.z);
    float gap = smoothstep(0.4 + charge * 0.3, 0.52 + charge * 0.3, dash);
    float line = 1.0 - smoothstep(0.4, 0.95, x);
    col = mix(vec3(0.18, 0.04, 0.07), vec3(1.0, 0.74, 0.29), line);
    a = (0.92 - 0.59 * gap) * (1.0 - smoothstep(0.85, 1.0, x));
  } else {
    float core = 1.0 - smoothstep(0.10, 0.34, x);
    float body = 1.0 - smoothstep(0.62, 0.88, x);
    float energy = 0.93 + 0.07 * sin(along * 36.0 - uTime * 23.0);
    col = mix(vec3(0.18, 0.01, 0.05), vTint.rgb * energy, body);
    col = mix(col, vec3(1.0, 0.96, 0.88), core);
    a = 1.0 - smoothstep(0.86, 1.0, x);
  }
  a *= vTint.a;
  gl_FragColor = vec4(col * a, a * 0.95);
}
`;

function beamQuads(capacity) {
  return instancedQuads(capacity, { aOrigin: 4, aDir: 4, aTint: 4, aWarn: 1 });
}

export class Lasers {
  constructor(parent) {
    this.parent = parent;
    this.items = [];
    this.headPos = new THREE.Vector3();
    this.time = 0;
    this._wp = new THREE.Vector3();
    const { geo, data } = beamQuads(16);
    this.data = data;
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      vertexShader: beamVert, fragmentShader: beamFrag, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true,
      uniforms: { uTime: { value: 0 } },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 13;
    parent.add(this.mesh);
  }

  /**
   * Fire a laser. driver(laser, dt) is called every frame to update laser.origin & laser.dir.
   * opts: warn, fire, width, length, color, onFire
   */
  add(driver, opts = {}) {
    const l = {
      origin: new THREE.Vector3(), dir: new THREE.Vector3(0, 0, 1), driver,
      warn: opts.warn ?? 0.8, fire: opts.fire ?? 1.5, fade: 0.25, width: opts.width ?? 0.03, length: opts.length ?? 4,
      depth: opts.depth ?? 0, // extra hit tolerance along the line of sight: the beam acts as a blade seen edge-on
      color: new THREE.Color(...(opts.color || [1, 0.15, 0.35])), t: 0, state: 'warn', owner: opts.owner || null,
      onFire: opts.onFire || null, grazeTimer: 0, dead: false,
      hum: opts.hum || null, // { sfx, name, vol }: a looping sound owned by this beam
      humHandle: null,
    };
    driver(l, 0);
    this.items.push(l);
    return l;
  }

  update(dt, ship, cb) {
    this.time += dt;
    let w = 0;
    for (const l of this.items) {
      if (l.dead || (l.owner && l.owner.alive === false && l.state !== 'fade')) {
        if (l.state !== 'fade') { l.state = 'fade'; l.t = 0; }
      }
      l.t += dt;
      l.driver(l, dt);
      if (l.state === 'warn' && l.t >= l.warn) {
        l.state = 'fire';
        l.t = 0;
        if (l.hum && l.hum.sfx) l.humHandle = l.hum.sfx.loop(l.hum.name, this._world(l.origin), l.hum.vol ?? 0.5, l.fire + 0.6);
        l.onFire && l.onFire(l);
      } else if (l.state === 'fire' && l.t >= l.fire) {
        l.state = 'fade';
        l.t = 0;
      } else if (l.state === 'fade' && l.t >= l.fade) {
        this._release(l);
        continue;
      }
      if (l.humHandle) {
        if (l.state === 'fire') l.humHandle.setPos(this._world(l.origin));
        else { l.humHandle.stop(); l.humHandle = null; }
      }
      // collision while firing (the fade is harmless)
      if (l.state === 'fire' && ship.active) {
        const ax = l.origin.x, ay = l.origin.y, az = l.origin.z;
        const bx = ax + l.dir.x * l.length, by = ay + l.dir.y * l.length, bz = az + l.dir.z * l.length;
        const d2 = l.depth ? this._bladeDistSq(l, ship, ax, ay, az, bx, by, bz) : distSqPointSegment(ship.x, ship.y, ship.z, ax, ay, az, bx, by, bz);
        const ramp = Math.min(1, l.t / 0.12);
        const hr = l.width * 0.42 * ramp + ship.radius;
        if (ship.vulnerable && d2 < hr * hr && ramp >= 1) cb.onHit(l);
        else {
          const gr = l.width * 0.5 + ship.grazeRadius;
          l.grazeTimer -= dt;
          if (d2 < gr * gr && l.grazeTimer <= 0) {
            l.grazeTimer = 0.12;
            cb.onGraze(l);
          }
        }
      }
      this.items[w++] = l;
    }
    this.items.length = w;
  }

  /**
   * Squared distance from the ship to a beam that is l.depth thick along the line of sight.
   * What covers the ship from the player's eye is what hits it, so a sweeping blade can't be
   * slipped by a hair's breadth of depth the player can't judge.
   */
  _bladeDistSq(l, ship, ax, ay, az, bx, by, bz) {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const len2 = dx * dx + dy * dy + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((ship.x - ax) * dx + (ship.y - ay) * dy + (ship.z - az) * dz) / len2));
    const cx = ax + dx * t, cy = ay + dy * t, cz = az + dz * t;
    const rx = ship.x - cx, ry = ship.y - cy, rz = ship.z - cz;
    const h = this.headPos;
    let vx = cx - h.x, vy = cy - h.y, vz = cz - h.z;
    const vl = Math.hypot(vx, vy, vz) || 1;
    vx /= vl; vy /= vl; vz /= vl;
    const along = rx * vx + ry * vy + rz * vz;
    const perp2 = Math.max(0, rx * rx + ry * ry + rz * rz - along * along);
    const over = Math.max(0, Math.abs(along) - l.depth);
    return perp2 + over * over;
  }

  render() {
    const n = this.items.length;
    // Grow rather than drop a hazard if a pattern exceeds the initial batch.
    if (n > this.data.count) {
      const { geo, data } = beamQuads(n * 2);
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
      this.data = data;
    }
    this.mesh.material.uniforms.uTime.value = this.time;
    this.mesh.geometry.instanceCount = n;
    this.mesh.visible = n > 0;
    const f = this.data.array;
    for (let i = 0; i < n; i++) {
      const l = this.items[i];
      const at = i * this.data.stride;
      let warn = 0, alpha = 1, width = l.width;
      if (l.state === 'warn') {
        warn = Math.max(0.001, Math.min(1, l.t / Math.max(l.warn, 0.001)));
        width = 0.008 + 0.002 * warn;
        alpha = Math.min(1, l.t / 0.09);
      } else if (l.state === 'fire') {
        width *= 0.3 + 0.7 * Math.min(1, l.t / 0.12);
      } else {
        alpha = Math.max(0, 1 - l.t / l.fade);
        width *= alpha;
      }
      l.origin.toArray(f, at); f[at + 3] = width;
      l.dir.toArray(f, at + 4); f[at + 7] = l.length;
      l.color.toArray(f, at + 8); f[at + 11] = alpha;
      f[at + 12] = warn;
    }
    uploadPrefix(this.data, n * this.data.stride);
  }

  _world(p) {
    return this._wp.copy(p).applyMatrix4(this.parent.matrixWorld);
  }

  /** Remove a beam and always silence its hum. */
  _release(l) {
    if (l.humHandle) { l.humHandle.stop(); l.humHandle = null; }
    l.dead = true;
  }

  clear() {
    for (const l of this.items) this._release(l);
    this.items.length = 0;
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
  }

  get firing() {
    return this.items.some((l) => l.state === 'fire');
  }
}
