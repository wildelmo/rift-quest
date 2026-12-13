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
  BOLT: 6, // player shot
  HEX: 7, // score crystal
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
      if (aParams.z == 6.0) {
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
    vec3 ink = vec3(0.14, 0.013, 0.078);
    if (r < 0.59) {
      vec2 q = p * 1.85;
      float z = sqrt(max(0.0, 1.0 - dot(q,q)));
      float lit = max(dot(vec3(q,z), vec3(-0.42, 0.53, 0.73)), 0.0);
      vec2 h = q - vec2(-0.28, 0.35);
      float glint = exp2(-28.0 * dot(h,h));
      vec3 body = col * (0.72 + 0.5 * lit);
      body += vec3(1.0, 0.86, 0.71) * (0.86 * glint + 0.33 * (1.0 - z));
      col = mix(body, ink, smoothstep(0.485, 0.58, r));
      a = 1.0;
      addv = 0.0;
    } else {
      float glow = max(0.0, (1.0 - r) * 2.44);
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
    // One analytic capsule replaces a pair of nested meshes and two halo sprites.
    float y = max(0.0, abs(p.y) * (1.0 + vShape.z) - vShape.z);
    float d = length(vec2(p.x, y));
    float core = 1.0 - smoothstep(0.08, 0.26, d);
    float sheath = 1.0 - smoothstep(0.26, 0.55, d);
    float energy = 0.83 + 0.17 * p.y;
    a = max(core, 0.76 * sheath + max(0.0, 1.0 - d) * 0.25) * energy;
    col = mix(col, vec3(1.0, 1.09, 1.14), core);
    addv = 0.32 * (1.0 - core);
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
