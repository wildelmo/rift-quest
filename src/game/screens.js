import * as THREE from 'three';

// Segmented wall glass. Each cell powers up once, followed by a slow scan
// through the panel. The only texture upload is a change of announcement.

const vert = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const frag = /* glsl */ `
uniform sampler2D uText;
uniform float uTime;
uniform float uOn;
uniform float uAspect;
uniform float uPhase;
uniform float uNotice;
uniform vec3 uInk;
varying vec2 vUv;

// Nearest centre out of the two interlaced hexagonal grids.
vec2 cellOffset(vec2 uv) {
  const vec2 stepSize = vec2(1.0, 1.7320508);
  vec2 a = mod(uv + 0.5 * stepSize, stepSize) - 0.5 * stepSize;
  vec2 b = mod(uv, stepSize) - 0.5 * stepSize;
  return dot(a, a) < dot(b, b) ? a : b;
}

void main() {
  vec2 uv = vUv - 0.5;
  vec2 extent = vec2(uAspect, 1.0) * 1.8;
  vec2 p = uv * 2.0 * extent;
  float pixel = length(fwidth(p)) * 0.72;
  vec2 h = cellOffset(p);
  vec2 centre = p - h;
  float radius = length(centre / extent);
  float led = length(fract(p * 18.0) - 0.5);
  // Fade out the individual LEDs as they become subpixel, keeping a
  // constant average intensity at the far end of a room and at grazing angles.
  float resolved = 1.0 - smoothstep(0.12, 0.45, pixel * 18.0);
  float dots = mix(0.62, 1.0 - smoothstep(0.28, 0.48, led), resolved);
  float bias = fract(dot(round(centre * 2.0), vec2(0.371, 0.818)));
  float start = radius * 0.68 + 0.1 * bias;
  float on = smoothstep(start, start + 0.2, uOn);
  float mask = (1.0 - smoothstep(0.72, 0.98, radius)) * on;
  if (mask < 0.001) discard;

  vec2 a = abs(h);
  float d = max(dot(a, vec2(0.5, 0.8660254)), a.x);
  float bevel = 1.0 - smoothstep(0.002, pixel + 0.01, abs(d - 0.464));
  float lens = 1.0 - smoothstep(0.45 - pixel, 0.45 + pixel, d);
  float scan = 1.0 - abs(fract(uv.x - 0.31 * uv.y - uTime * 0.11 + uPhase) - 0.5) * 2.0;
  float pulse = scan * scan * scan * scan;
  float level = (0.026 + bias * 0.08 + pulse * 0.12) * (0.28 + radius);
  vec3 base = vec3(0.011, 0.024, 0.061);
  vec3 color = base + uInk * (level * dots * lens + bevel * (0.18 + 0.19 * bias));
  float alpha = 0.43 + 0.19 * bevel + radius * 0.11;
  if (uPhase > 0.0) {
    // Flank markers converge towards the centre. Keep the callout on the
    // forward wall so it never breaks into chopped letters at the edges.
    float x = uv.x * sign(0.5 - uPhase);
    float chevron = abs(fract((x + 0.36 * abs(uv.y)) * 5.0) - 0.5);
    float chevrons = (1.0 - smoothstep(0.07, 0.09 + pixel, chevron)) * dots;
    color += uInk * chevrons * (level + 0.24 * uNotice) * (1.0 - smoothstep(0.12, 0.25, abs(uv.y)));
  } else if (uNotice > 0.0) {
    float veil = 1.0 - smoothstep(0.14, 0.28, abs(uv.y));
    float text = texture2D(uText, vUv).a * uNotice;
    color = mix(color, base, veil * 0.8 * uNotice);
    color += mix(uInk, vec3(1.0), 0.44) * text * (0.63 + 0.44 * dots);
    alpha += (0.31 * veil + 0.11 * text) * uNotice;
  }
  alpha = min(alpha, 1.0) * mask;
  gl_FragColor = vec4(color * alpha, alpha);
}
`;

const INKS = {
  idle: [0.39, 0.65, 0.96],
  wave: [0.11, 0.81, 1.0],
  warning: [1.0, 0.47, 0.12],
  boss: [0.84, 0.28, 0.72],
  clear: [1.0, 0.78, 0.32],
};

const SOLAR_INKS = {
  ...INKS,
  wave: [1, 0.49, 0.08],
  warning: [1, 0.26, 0.15],
  boss: [0.52, 0.39, 1],
};

const SLOTS = [
  { name: 'front', dir: [0, 0.14, -1], dist: 3.4, w: 3.6, h: 1.9, phase: 0 },
  { name: 'left', dir: [-1, 0.12, -0.45], dist: 2.5, w: 2.6, h: 1.7, phase: 0.37 },
  { name: 'right', dir: [1, 0.12, -0.45], dist: 2.5, w: 2.6, h: 1.7, phase: 0.61 },
];

export class Screens {
  constructor(room) {
    this.room = room;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 384;
    this.canvas.height = 192;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.generateMipmaps = false;
    this.texture.minFilter = THREE.LinearFilter;
    this.panels = [];
    for (const s of SLOTS) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
        uniforms: {
          uText: { value: this.texture }, uTime: { value: 0 }, uOn: { value: 0 }, uAspect: { value: s.w / s.h },
          uPhase: { value: s.phase }, uNotice: { value: 0 }, uInk: { value: new THREE.Vector3(...INKS.idle) },
        },
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
      mesh.renderOrder = -5;
      mesh.visible = false;
      room.arena.add(mesh);
      this.panels.push({ slot: s, mesh, mat });
    }
    this.on = 0;
    this.target = 0;
    this.mode = 'idle';
    this.showText = true; // Desktop has its own camera-aligned HUD.
    this.text = '';
    this.sub = '';
    this.textT = 0;
    this.notice = 0;
    this.t = 0;
    this.layout();
  }

  layout() {
    const room = this.room;
    for (const p of this.panels) {
      const dir = new THREE.Vector3(...p.slot.dir).normalize();
      const hit = room.raycastWalls(dir, p.slot.dist + 2);
      let pos, normal;
      if (hit && Math.abs(hit.normal.y) < 0.5) {
        normal = hit.normal.clone();
        pos = hit.point.clone().addScaledVector(normal, 0.004);
      } else {
        pos = dir.clone().multiplyScalar(p.slot.dist);
        normal = new THREE.Vector3(-dir.x, 0, -dir.z).normalize();
      }
      // keep panels between the floor and a typical ceiling
      const lo = room.floorY + p.slot.h * 0.5 + 0.15, hi = room.floorY + 2.45 - p.slot.h * 0.5;
      pos.y = Math.min(Math.max(pos.y, lo), Math.max(lo, hi));
      p.mesh.position.copy(pos);
      p.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    }
  }

  /** mode: idle | wave | warning | boss | clear */
  setMode(mode) {
    if (this.mode !== mode) this.textT = 0;
    this.mode = mode;
    this.solar = this.room.solar;
    this.tint = this.room.tint;
    const ink = this.solar ? SOLAR_INKS : INKS;
    for (const p of this.panels) {
      const value = p.mat.uniforms.uInk.value;
      if (this.tint && (mode === 'wave' || mode === 'boss')) {
        const c = new THREE.Color(this.tint[mode === 'wave' ? 0 : 1]);
        value.set(c.r, c.g, c.b);
      } else value.fromArray(ink[mode] || ink.idle);
    }
  }

  announce(text, sub = '', seconds = 3) {
    this.textT = seconds;
    if (!this.showText) return;
    if (this.text === text && this.sub === sub) return;
    this.text = text;
    this.sub = sub;
    this.notice = 0;
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 50px sans-serif';
    ctx.fillText(text, W / 2, H * (sub ? 0.44 : 0.5), W * 0.62);
    if (sub) {
      ctx.font = 'bold 21px monospace';
      ctx.fillText(sub, W / 2, H * 0.64, W * 0.58);
    }
    this.texture.needsUpdate = true;
  }

  setOn(v) {
    this.target = v;
    if (!v) this.textT = 0;
  }

  update(dt) {
    if (this.solar !== this.room.solar || this.tint !== this.room.tint) this.setMode(this.mode);
    if (!this.room.reduceFlashes) this.t += dt;
    this.on += (this.target - this.on) * (1 - Math.exp(-(this.target > this.on ? 0.9 : 2.5) * dt));
    if (Math.abs(this.on - this.target) < 0.002) this.on = this.target;
    if (this.textT > 0) this.textT -= dt;
    this.notice = Math.max(0, Math.min(1, this.textT * 3, this.notice + dt * 4, (this.on - 0.66) * 7));
    const visible = this.on > 0.01;
    for (const p of this.panels) {
      p.mesh.visible = visible;
      p.mat.uniforms.uOn.value = this.on;
      p.mat.uniforms.uTime.value = this.t;
      p.mat.uniforms.uNotice.value = this.showText || p.slot.name !== 'front' ? this.notice : 0;
    }
  }
}
