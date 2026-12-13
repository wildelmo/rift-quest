import * as THREE from 'three';

// One draw call per depth layer. Sprites write premultiplied colour. The additive
// parameter blends from normal alpha compositing (0) to additive light (1).
// Important shapes keep a solid silhouette even over bright passthrough.
export const SHAPE = {
  ORB: 0, // enemy bullet
  GLOW: 1,
  SPARK: 2, // hot streak
  RING: 3,
  SMOKE: 4,
  STAR: 5, // four-point flare
  BOLT: 6, // continuous segments of the deflector arc
  HEX: 7, // score crystal
  STREAK: 8, // tapered player shots
  LANCE: 9,
  SEEKER: 10,
};

const vertexShader = /* glsl */ `
attribute vec3 aPos;
attribute vec4 aColor;
attribute vec4 aParams;  // size, additive, shape, stretch
attribute vec4 aVel;     // velocity xyz, rotation
varying vec2 vP;
varying vec4 vColor;
varying vec3 vShape;
void main() {
  vP = position.xy * 2.0;
  vColor = aColor;
  vShape = vec3(aParams.yz, 0.0);
  vec4 mv = modelViewMatrix * vec4(aPos, 1.0);
  vec2 corner = position.xy;
  float size = aParams.x;
  if (aParams.w > 0.0) {
    // Project the actual endpoints for each eye. Keep the tail in front of the near plane.
    vec3 path = mat3(modelViewMatrix) * aVel.xyz * aParams.w;
    vec3 tail = mv.xyz - path;
    if (tail.z > -0.01 && mv.z < -0.01) {
      tail = mix(mv.xyz, tail, (mv.z + 0.01) / path.z);
    }
    vec2 dir = mv.xy - tail.xy * max(-mv.z, 0.01) / max(-tail.z, 0.01);
    float len = length(dir);
    if (len > 1e-5) {
      vec2 d = dir / len;
      // The across axis must be clockwise from d to keep the quad front-facing.
      vec2 n = vec2(d.y, -d.x);
      corner = d * position.y + n * position.x;
      if (aParams.z == 6.0 || aParams.z >= 8.0) {
        // A shot's two caps sit at different depths, so occlusion and stereo disparity
        // vary along its length. Viewed end-on it naturally becomes a luminous disc.
        if (position.y < 0.0) mv.xyz = tail;
      } else {
        len = min(len, size * 10.0);
        mv.xy += d * len * (position.y - 0.5);
      }
      vShape.z = len / max(size, 0.00001);
    }
  } else if (aVel.w != 0.0) {
    float c = cos(aVel.w), s = sin(aVel.w);
    corner = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y);
  }
  mv.xy += corner * size;
  gl_Position = projectionMatrix * mv;
}
`;

const fragmentShader = /* glsl */ `
varying vec2 vP;
varying vec4 vColor;
varying vec3 vShape;
void main() {
  vec2 p = vP;
  float r2 = dot(p,p);
  int shape = int(vShape.y + 0.5);
  vec3 col = vColor.rgb;
  float a;
  float addv = vShape.x;
  if (shape == 0) {
    // Keep the lit ball centred on the swept hit point, even on a streaming shot.
    p.y += (p.y - 1.0) * vShape.z;
    float r = length(p);
    float aa = clamp(fwidth(r) * 0.55, 0.016, 0.066);
    float glow = max(0.0, (1.0 - r) * 2.5);
    if (r < 0.60 + aa) {
      // Incandescence falls outward from the collision centre. Keep a wide
      // band of the pattern colour and a dark edge against bright rooms.
      float heat = 1.0 - smoothstep(0.07, 0.36, r);
      float rim = 1.0 - smoothstep(0.0, 0.075, abs(r - 0.435));
      vec3 body = mix(col, vec3(1.0, 0.97, 0.87), heat * heat);
      body += col * (0.46 * heat + 0.25 * rim) + 0.12 * rim;
      float halo = smoothstep(0.60 - aa, 0.60 + aa, r);
      vec3 edged = mix(body, vec3(0.075, 0.01, 0.055), smoothstep(0.51 - aa, 0.51 + aa, r));
      col = mix(edged, col, halo);
      a = mix(1.0, glow * glow * 0.72, halo);
      addv = 0.82 * halo;
    } else {
      float tail = min(1.0, vShape.z) * step(p.y, 0.0) * 0.22 * (1.0 + vP.y);
      a = max(glow * glow * 0.72, tail * max(0.0, 1.0 - abs(p.x) * 2.0));
      addv = 0.82;
    }
  } else if (shape == 1) {
    a = exp2(-5.77 * r2) * (1.0 - smoothstep(0.72, 1.0, r2));
  } else if (shape == 2) {
    // Needles with a hotter leading edge.
    float w = 1.0 + 0.68 * p.y;
    float d = p.x * p.x / (w * w) + (p.y - 0.26) * (p.y - 0.26);
    a = exp2(-5.5 * d) * (1.0 - smoothstep(0.64, 1.0, r2));
    col = mix(col, vec3(1.0), exp2(-32.0 * d));
  } else if (shape == 3) {
    float r = sqrt(r2);
    float d = abs(r - 0.82);
    float edge = 1.0 - smoothstep(0.0, 0.072, d);
    float wake = 0.32 * (1.0 - smoothstep(0.0, 0.22, abs(r - 0.73)));
    a = max(edge, wake);
    col = mix(col, vec3(1.0), edge * 0.6);
  } else if (shape == 4) {
    a = (1.0 - smoothstep(0.01, 1.0, r2)) * 0.62;
  } else if (shape == 5) {
    vec2 arms = exp2(-vec2(32.0, 18.0) * abs(p)) * (1.0 - abs(p.yx));
    float core = exp2(-14.0 * r2);
    a = min(1.0, max(arms.x, arms.y) + core) * (1.0 - smoothstep(0.81, 1.0, r2));
    col = mix(col, vec3(1.0), core);
  } else if (shape == 6) {
    // Neighbouring segments of the deflector need full-width, rounded caps.
    float y = max(0.0, abs(p.y) * (1.0 + vShape.z) - vShape.z);
    float d = length(vec2(p.x, y));
    float core = 1.0 - smoothstep(0.08, 0.26, d);
    float sheath = 1.0 - smoothstep(0.26, 0.55, d);
    float energy = 0.83 + 0.17 * p.y;
    a = max(core, 0.76 * sheath + max(0.0, 1.0 - d) * 0.25) * energy;
    col = mix(col, vec3(1.0, 1.09, 1.14), core);
    addv = 0.32 * (1.0 - core);
  } else if (shape >= 8) {
    // Head-relative coordinates in units of half a sprite width. A bright
    // point remains at the exact hit location even when viewed along the shot.
    float y = 1.0 + (p.y - 1.0) * (1.0 + vShape.z);
    float t = 1.0 + min(y, 0.0) / (1.0 + 2.0 * vShape.z);
    float x = abs(p.x);
    float d = x + max(0.57 * y, -y * max(0.0, 1.0 - vShape.z * 2.5));
    float w = 0.06 + 0.25 * t;
    float rails = 0.0;
    if (shape == 9) {
      // A narrow double wake flanks the long, piercing lance.
      rails = (1.0 - smoothstep(0.0, 0.12, abs(x - 0.53 * t))) *
        smoothstep(0.12, 0.32, t) * (1.0 - smoothstep(0.82, 1.0, t));
      w *= 0.78;
    } else if (shape == 10) {
      // A compact diamond at the tip of a seeker.
      w += 0.16 * max(0.0, 1.0 - abs(y) * 0.66);
    }
    // Widen the falloff for distant shots. A thin cool keyline keeps the
    // white streak distinct against light walls in passthrough.
    float aa = min(0.18, fwidth(p.x) * 0.35);
    float core = 1.0 - smoothstep(0.12 * w, 0.61 * w + aa, d);
    float edge = 1.0 - smoothstep(0.58 * w, 1.23 * w + aa, d);
    float ink = 1.0 - smoothstep(w + aa, w + aa + 0.19, d);
    ink *= (1.0 - edge) * (1.0 - rails);
    float bloom = max(0.0, 1.0 - length(vec2(x, max(y, 0.0))));
    float fade = t * (2.0 - t);
    a = min(1.0, edge * 0.88 + 0.28 * bloom * bloom + 0.81 * rails + 0.48 * ink) * fade;
    col = mix(col * (1.0 - 0.86 * ink), vec3(1.12, 1.16, 1.18), core * fade);
    addv = 0.56 * (1.0 - edge - ink);
  } else {
    // Amber faceted crystal with a dark keyline and diamond highlight.
    vec2 q = abs(p);
    float h = max(q.x * 0.866 + q.y * 0.5, q.y);
    float light = step(0.0, p.y - p.x * 0.55);
    col *= 0.62 + 0.38 * light;
    col = mix(col, vec3(1.0, 1.0, 0.92), 1.0 - smoothstep(0.42, 0.64, q.x + q.y));
    col *= 1.0 - 0.78 * smoothstep(0.66, 0.8, h);
    a = 1.0 - smoothstep(0.8, 0.92, h);
  }
  a *= vColor.a;
  gl_FragColor = vec4(col * a, a * (1.0 - addv * 0.85));
}
`;

// An empty update range means "upload the entire buffer" to WebGLAttributes.
// Only flag live data and replace the range if multiple updates precede a draw.
export function uploadPrefix(attr, count) {
  if (!count) return;
  attr.clearUpdateRanges();
  attr.addUpdateRange(0, count);
  attr.needsUpdate = true;
}

// Attributes change together, so one interleaved write replaces many WebGL uploads.
export function instancedQuads(capacity, fields) {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const stride = Object.values(fields).reduce((sum, size) => sum + size, 0);
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * stride), stride);
  data.setUsage(THREE.DynamicDrawUsage);
  let offset = 0;
  for (const [name, size] of Object.entries(fields)) {
    geo.setAttribute(name, new THREE.InterleavedBufferAttribute(data, size, offset));
    offset += size;
  }
  geo.instanceCount = 0;
  return { geo, data };
}

export class Billboards {
  constructor(capacity, { renderOrder = 10, depthTest = true } = {}) {
    this.capacity = capacity;
    this.count = 0;
    const { geo, data } = instancedQuads(capacity, { aPos: 3, aColor: 4, aParams: 4, aVel: 4 });
    this.data = data;
    this.geometry = geo;
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
  }

  begin() {
    this.count = 0;
  }

  /** Append one sprite. Silently drops when full. */
  push(x, y, z, size, r, g, b, a, shape = SHAPE.GLOW, additive = 0, vx = 0, vy = 0, vz = 0, stretch = 0, rot = 0) {
    if (this.count >= this.capacity) return;
    const i = this.count++ * this.data.stride;
    const f = this.data.array;
    f[i] = x; f[i + 1] = y; f[i + 2] = z;
    f[i + 3] = r; f[i + 4] = g; f[i + 5] = b; f[i + 6] = a;
    f[i + 7] = size; f[i + 8] = additive; f[i + 9] = shape; f[i + 10] = stretch;
    f[i + 11] = vx; f[i + 12] = vy; f[i + 13] = vz; f[i + 14] = rot;
  }

  end() {
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    uploadPrefix(this.data, this.count * this.data.stride);
  }
}
