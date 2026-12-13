import * as THREE from 'three';
import { clamp } from '../engine/math.js';
import { observatory } from './observatory.js';

// The real room: arena placement, detected walls/tables, rifts torn into the walls,
// a holographic deck under the action, and a dimmer for the boss's arrival.

const riftVert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const riftFrag = /* glsl */ `
uniform float uTime;
uniform float uOpen;
uniform float uPulse;
uniform vec3 uColor;
uniform vec3 uColor2;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float theta = atan(p.y, p.x);
  float pixel = max(fwidth(r), 0.004);
  // Integer angular harmonics keep the two ends of the polar map joined.
  float turn = theta * 3.0 + uTime * 0.8;
  float eddy = sin(turn) + 0.48 * sin(11.0 * theta - uTime + sin(7.0 * theta));
  float rip = abs(fract(theta * 1.1140846 + eddy * 0.052) - 0.5); // seven fissures
  float edge = 0.628 + eddy * 0.036 + 0.012 * sin(theta * 34.0 + uTime * 2.0)
             + uPulse * 0.036 - rip * 0.06;
  float d = r - edge;
  float depth = clamp(r / edge, 0.0, 1.0);
  float voidMask = 1.0 - smoothstep(-pixel, pixel, d);

  // The spiral tightens towards the throat. A second band turns against
  // the flow, with the quietest values at the centre where enemies appear.
  float swirl = turn * 2.0 - depth * 16.0 + eddy;
  float bands = 0.5 + 0.5 * sin(swirl);
  float wake = 0.5 + 0.5 * sin(theta * 3.0 + depth * 36.0 - uTime * 1.6);
  vec3 fog = mix(uColor2 * 0.44, uColor * 0.6, bands);
  vec3 color = vec3(0.013, 0.004, 0.041) + fog * depth * depth * (0.42 + 0.52 * wake + 0.28 * bands);

  float split = abs(rip + sin(d * 35.0 + eddy * 10.0) * 0.021);
  float crack = (1.0 - smoothstep(0.002, 0.014 + pixel, split)) * (1.0 - smoothstep(0.0, 0.26, d));
  float rim = 1.0 - smoothstep(0.006, 0.029 + pixel, abs(d));
  float halo = 1.0 / (1.0 + 330.0 * d * d);
  float outer = max(crack, halo);
  color = mix(uColor * (0.7 + 0.27 * outer), color, voidMask);
  color += (uColor * 0.7 + vec3(0.12)) * halo;
  color += vec3(0.57, 0.48, 0.39) * (rim + crack * 0.34 * (1.0 - voidMask));

  float alpha = mix(outer, 0.98, voidMask) * smoothstep(0.0, 0.24, uOpen);
  alpha *= 1.0 - smoothstep(0.86, 1.0, r);
  gl_FragColor = vec4(color * alpha, alpha);
}
`;

export class Rift {
  constructor(parent, radius, color = [1, 0.2, 0.6], color2 = [0.3, 0.6, 1]) {
    this.radius = radius;
    this.mat = new THREE.ShaderMaterial({
      vertexShader: riftVert, fragmentShader: riftFrag, transparent: true, depthWrite: false,
      uniforms: {
        uTime: { value: Math.random() * 10 }, uOpen: { value: 0 }, uPulse: { value: 0 },
        uColor: { value: new THREE.Color(...color) }, uColor2: { value: new THREE.Color(...color2) },
      },
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), this.mat);
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    parent.add(this.mesh);
    this.position = this.mesh.position;
    this.normal = new THREE.Vector3(0, 0, 1);
    this.target = 0;
    this.open = 0;
    this.pulse = 0;
    this.onWall = false;
  }

  place(pos, normal, onWall) {
    this.mesh.position.copy(pos);
    this.normal.copy(normal).normalize();
    // orient in arena-local space: the plane's +Z faces into the room
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.normal);
    this.onWall = onWall;
  }

  /** Point just in front of the rift mouth where enemies emerge. */
  mouth(out, depth = 0.06) {
    return out.copy(this.mesh.position).addScaledVector(this.normal, depth);
  }

  setOpen(v) {
    this.target = v;
  }

  kick() {
    this.pulse = 1;
  }

  update(dt) {
    this.open += (this.target - this.open) * (1 - Math.exp(-(this.target > this.open ? 3.2 : 4.5) * dt));
    if (Math.abs(this.open - this.target) < 0.002) this.open = this.target;
    this.pulse *= Math.exp(-6 * dt);
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uOpen.value = this.open;
    this.mat.uniforms.uPulse.value = this.pulse;
    // Shrink the actual quad too, so closing a large rift costs fewer pixels.
    this.mesh.scale.setScalar(this.open);
    this.mesh.visible = this.open > 0.003;
  }
}

// Directions (arena-local) where rifts are torn open, and their fallback distances.
export const RIFT_SLOTS = {
  front: { dir: [0, 0.22, -1], dist: 2.8, radius: 0.32 },
  frontL: { dir: [-0.7, 0.18, -1], dist: 2.6, radius: 0.26 },
  frontR: { dir: [0.7, 0.18, -1], dist: 2.6, radius: 0.26 },
  left: { dir: [-1, 0.12, -0.15], dist: 2.0, radius: 0.26 },
  right: { dir: [1, 0.12, -0.15], dist: 2.0, radius: 0.26 },
  ceiling: { dir: [0, 1, -0.45], dist: 1.5, radius: 0.28 },
  boss: { dir: [0, 0.06, -1], dist: 3.1, radius: 0.95 },
};

function pointInPolygon2D(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export class Room {
  constructor(scene) {
    this.scene = scene;
    this.arena = new THREE.Group();
    this.arena.name = 'arena';
    scene.add(this.arena);
    this.floorY = -1.1;
    this.surfaces = []; // horizontal (tables etc.), arena-local
    this.walls = []; // { point, normal, matrixInv, poly } in arena local
    this.planeSource = [];
    this.virtualRoom = null;
    this.eyeHeight = 1.5;
    this.planesVersion = 0;
    this.rifts = {};
    for (const [name, s] of Object.entries(RIFT_SLOTS)) {
      const boss = name === 'boss';
      this.rifts[name] = new Rift(this.arena, s.radius * 1.6, boss ? [1, 0.12, 0.35] : [1, 0.2, 0.62], boss ? [1, 0.45, 0.1] : [0.3, 0.6, 1]);
    }
    this.riftList = Object.values(this.rifts);
    this.solar = false;
    this._buildDeck();
    this._buildDimmer();
    this.dim = 0;
    this.dimTarget = 0;
    this.flash = 0;
    this.reduceFlashes = false;
    this.headLocal = new THREE.Vector3(0, 0.28, 0.4);
  }

  /** Accent real or simulated walls without changing tracked geometry. */
  setSolar(active, tint) {
    if (this.solar === active && this.tint === tint) return;
    this.tint = tint;
    const main = tint && new THREE.Color(tint[0]);
    const secondary = tint && new THREE.Color(tint[1]);
    this.solar = active;
    for (const [name, rift] of Object.entries(this.rifts)) {
      const boss = name === 'boss';
      const { uColor, uColor2 } = rift.mat.uniforms;
      if (tint) {
        uColor.value.copy(boss ? secondary : main);
        uColor2.value.copy(boss ? main : secondary);
        continue;
      }
      uColor.value.fromArray(active ? [1, 0.49, 0.07] : boss ? [1, 0.12, 0.35] : [1, 0.2, 0.62]);
      uColor2.value.fromArray(active ? [0.49, 0.18, 1] : boss ? [1, 0.45, 0.1] : [0.3, 0.6, 1]);
    }
    if (tint) {
      this.deck.material.uniforms.uTint.value.copy(main);
      this.dropLine.material.color.copy(main);
      return;
    }
    this.deck.material.uniforms.uTint.value.fromArray(active ? [1, 0.56, 0.17] : [0.15, 0.78, 1]);
    this.dropLine.material.color.setHex(active ? 0xffc455 : 0x66e6ff);
  }

  /** Place the arena: origin at the comfortable hand position in front of the player. */
  placeFromHead(headPos, headQuat) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(headQuat);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, -1);
    fwd.normalize();
    const yaw = Math.atan2(-fwd.x, -fwd.z);
    const origin = headPos.clone().addScaledVector(fwd, 0.4);
    origin.y = headPos.y - 0.27;
    this.arena.position.copy(origin);
    this.arena.rotation.set(0, yaw, 0);
    if (this.virtualRoom) {
      // local-floor defines Y=0, but its horizontal origin need not be under
      // the user. Move the scenery, never the tracked eyes or controllers.
      // If tracking places the eyes near the floor or in the ceiling, keep
      // the last usable seated/standing height until the next placement.
      if (headPos.y >= 0.4 && headPos.y <= 2.3) this.eyeHeight = headPos.y;
      this.virtualRoom.position.set(headPos.x, headPos.y - this.eyeHeight, headPos.z);
      this.virtualRoom.quaternion.copy(this.arena.quaternion);
      this.virtualRoom.updateMatrixWorld(true);
    }
    this._rebuildLocalPlanes();
    this.layoutRifts();
  }

  /** Tracked planes are in XR space. Simulated planes are local to the observatory. */
  setPlanes(planes, virtualRoom = null) {
    this.planeSource = planes;
    this.virtualRoom = virtualRoom;
    this.planesVersion++;
    this._rebuildLocalPlanes();
  }

  _rebuildLocalPlanes() {
    this.arena.updateMatrixWorld(true);
    const inv = this.arena.matrixWorld.clone().invert();
    // Always transform the original planes so repeated resets cannot accumulate drift.
    if (this.virtualRoom) inv.multiply(this.virtualRoom.matrixWorld);
    this.floorY = (this.virtualRoom?.position.y ?? 0) - this.arena.position.y;
    this.walls = [];
    this.surfaces = [];
    const p = new THREE.Vector3();
    for (const pl of this.planeSource) {
      // plane local: polygon in XZ, normal +Y
      const local = inv.clone().multiply(pl.matrix);
      const normal = new THREE.Vector3(0, 1, 0).transformDirection(local);
      const center = new THREE.Vector3().setFromMatrixPosition(local);
      const poly = pl.poly; // [[x,z], ...] in plane space
      const isCeiling = pl.label === 'ceiling' || normal.y < -0.7;
      if (pl.orientation === 'vertical' || Math.abs(normal.y) < 0.4 || isCeiling) {
        // make the normal face the arena origin
        if (normal.dot(center) > 0) normal.negate();
        this.walls.push({ center, normal, toPlane: local.clone().invert(), poly, label: pl.label });
      } else if (normal.y > 0.7) {
        const y = center.y;
        if (pl.label === 'floor') { this.floorY = y; continue; }
        if (y < this.floorY + 0.25) continue; // effectively the floor
        const toPlane = local.clone().invert();
        this.surfaces.push({
          y, label: pl.label,
          contains: (x, z) => {
            p.set(x, y, z).applyMatrix4(toPlane);
            return pointInPolygon2D(p.x, p.z, poly);
          },
        });
      }
    }
  }

  /** Raycast from the arena origin; returns {point, normal} on a real wall, or null. */
  raycastWalls(dir, maxDist) {
    let best = null;
    const o = new THREE.Vector3(0, 0, 0);
    const pt = new THREE.Vector3();
    const lp = new THREE.Vector3();
    for (const w of this.walls) {
      const denom = dir.dot(w.normal);
      if (denom > -0.15) continue;
      const t = w.center.clone().sub(o).dot(w.normal) / denom;
      if (t < 0.6 || t > maxDist) continue;
      pt.copy(o).addScaledVector(dir, t);
      lp.copy(pt).applyMatrix4(w.toPlane);
      if (!pointInPolygon2D(lp.x, lp.z, w.poly)) continue;
      if (!best || t < best.t) best = { t, point: pt.clone(), normal: w.normal.clone() };
    }
    return best;
  }

  layoutRifts() {
    for (const [name, s] of Object.entries(RIFT_SLOTS)) {
      const dir = new THREE.Vector3(...s.dir).normalize();
      const rift = this.rifts[name];
      const hit = this.raycastWalls(dir, s.dist + 1.6);
      if (hit) {
        rift.place(hit.point.addScaledVector(hit.normal, 0.01), hit.normal, true);
      } else {
        const pos = dir.clone().multiplyScalar(s.dist);
        // ceiling: also try to stay under the real ceiling height
        if (name === 'ceiling') pos.y = Math.min(pos.y, this.floorY + 2.3 - 0.05);
        const normal = pos.clone().negate().normalize();
        rift.place(pos, normal, false);
      }
      // Keep the boss rift from ending up absurdly close or far.
      if (name === 'boss') {
        const d = rift.position.length();
        if (d < 1.9) rift.place(rift.position.clone().setLength(1.9), rift.normal, rift.onWall);
      }
    }
    this.onLayout && this.onLayout();
  }

  _buildDeck() {
    // A faint holographic disc below the action zone: gives a depth reference and catches the
    // ship's drop-line, without hiding the real room.
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uShip: { value: new THREE.Vector2(0, 0) }, uTint: { value: new THREE.Vector3(0.15, 0.78, 1) } },
      vertexShader: riftVert,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform float uAlpha; uniform vec2 uShip; uniform vec3 uTint;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float pixel = max(fwidth(r), 0.001);
          float radius = 1.0 - smoothstep(0.96 - pixel, 1.0, r);
          vec2 grid = abs(fract(p * 7.0 + 0.5) - 0.5);
          float lines = 1.0 - smoothstep(0.0, max(0.033, 7.0 * pixel), min(grid.x, grid.y));
          lines *= min(1.0, 0.006 / pixel);
          float rim = 1.0 - smoothstep(0.002, 0.006 + pixel, abs(r - 0.96));
          float inner = 1.0 - smoothstep(0.0, 0.004 + pixel, abs(r - 0.6));
          float ticks = 1.0 - smoothstep(0.009, 0.021 + pixel, abs(r - 0.91));
          float axis = min(abs(p.x), abs(p.y));
          ticks *= 1.0 - smoothstep(0.0, 0.08 + pixel * 10.0, abs(fract(axis * 10.0 + 0.5) - 0.5));
          float sweep = 1.0 - smoothstep(0.0, 0.26, abs(fract(r - uTime * 0.22) - 0.5));
          float d = length(p - uShip);
          float spot = 1.0 - smoothstep(0.01, 0.072, d);
          spot += 1.0 - smoothstep(0.002, 0.008 + pixel, abs(d - 0.085));
          float base = radius * (0.018 + lines * 0.086 + inner * 0.11 + sweep * 0.031);
          float a = (base + rim * 0.27 + ticks * 0.28 + spot * 0.48) * uAlpha;
          vec3 col = mix(uTint, vec3(0.84, 1.0, 1.0), spot);
          gl_FragColor = vec4(col * a, a * 0.84);
        }`,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.deck = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), mat);
    this.deck.rotation.x = -Math.PI / 2;
    this.deck.position.set(0, -0.32, -0.12);
    this.deck.renderOrder = 1;
    this.arena.add(this.deck);
    this.deckAlpha = 0;
    // vertical drop-line from ship to deck
    const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -1, 0)]);
    this.dropLine = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0x66e6ff, transparent: true, opacity: 0.35, depthWrite: false }));
    this.dropLine.renderOrder = 1;
    this.arena.add(this.dropLine);
  }

  _buildDimmer() {
    // Solid per-eye tint only. Camera-centred boxes cover both eyes, 12 triangles each.
    const mat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false });
    this.dimmer = new THREE.Mesh(new THREE.BoxGeometry(14, 14, 14), mat);
    this.dimmer.renderOrder = -10;
    this.dimmer.visible = false;
    this.arena.add(this.dimmer);
    const fmat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false, depthTest: false });
    this.flasher = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), fmat);
    this.flasher.renderOrder = 100;
    this.flasher.visible = false;
    this.arena.add(this.flasher);
  }

  /** Brief full-view flash (for the boss kill, bombs). */
  flashView(amount, color = 0xffffff) {
    if (this.reduceFlashes) return;
    this.flash = Math.max(this.flash, amount);
    this.flasher.material.color.set(color);
  }

  update(dt, shipLocal, showDeck) {
    for (const r of this.riftList) r.update(dt);
    this.deckAlpha += ((showDeck ? 1 : 0) - this.deckAlpha) * (1 - Math.exp(-3 * dt));
    const u = this.deck.material.uniforms;
    if (!this.reduceFlashes) u.uTime.value += dt;
    u.uAlpha.value = this.deckAlpha;
    this.deck.visible = this.deckAlpha > 0.01;
    if (shipLocal) {
      u.uShip.value.set((shipLocal.x - this.deck.position.x) / 0.65, -(shipLocal.z - this.deck.position.z) / 0.65);
      const h = shipLocal.y - this.deck.position.y;
      this.dropLine.visible = showDeck && h > 0.02;
      this.dropLine.position.copy(shipLocal);
      this.dropLine.scale.set(1, Math.max(h, 0.001), 1);
      this.dropLine.material.opacity = 0.3 * this.deckAlpha;
    } else this.dropLine.visible = false;

    this.dim += (this.dimTarget - this.dim) * (1 - Math.exp(-1.5 * dt));
    this.dimmer.material.opacity = this.dim;
    this.dimmer.visible = this.dim > 0.005;
    this.dimmer.position.copy(this.headLocal);

    this.flash = this.reduceFlashes ? 0 : this.flash * Math.exp(-5 * dt);
    this.flasher.material.opacity = clamp(this.flash, 0, 1) * 0.85;
    this.flasher.visible = this.flash > 0.01;
    this.flasher.position.copy(this.headLocal);
  }
}

/** A stand-in room for desktop preview / VR fallback, plus matching surface data. */
export function buildFakeRoom(scene) {
  const W = 4.4, D = 5.2, H = 2.6;
  const cz = -1.2; // room centre z (player stands near z=0 facing -Z)
  const group = observatory(W, D, H, cz);
  scene.add(group);

  // Observatory-local planes. Plane local: normal +Y, polygon in XZ.
  const planes = [];
  const mk = (pos, rotX, rotY, w, h, orientation, label) => {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
    planes.push({ matrix: m, poly: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], orientation, label });
  };
  mk([0, H / 2, cz - D / 2], Math.PI / 2, 0, W, H, 'vertical', 'wall');
  mk([-W / 2, H / 2, cz], Math.PI / 2, Math.PI / 2, D, H, 'vertical', 'wall');
  mk([W / 2, H / 2, cz], Math.PI / 2, -Math.PI / 2, D, H, 'vertical', 'wall');
  mk([0, H, cz], Math.PI, 0, W, D, 'horizontal', 'ceiling');
  mk([0.9, 0.48, -1.0], 0, 0, 1.0, 0.55, 'horizontal', 'table');
  return { group, planes, setSolar: group.setSolar };
}
