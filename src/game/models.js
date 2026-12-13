import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hullTextures, boxUVs } from './textures.js';

// Procedural, low-poly but sculpted models. Every model merges its parts into two meshes:
// a lit "hull" (flat-shaded metal with vertex colours) and an unlit "glow" layer. That keeps
// each ship at two draw calls while still reading clearly against a real room.

export const PALETTE = {
  playerHull: 0xfff9e9,
  playerTrim: 0xe73715,
  playerDark: 0x0b2735,
  playerGlow: 0x57f7ff,
  enemyHull: 0x3b3f4c,
  enemyDark: 0x16161d,
  enemyTrim: 0xb3263e,
  enemyGlow: 0xff2d7a,
  enemyHot: 0xffa31a,
  bossMetal: 0x788aab,
  bossDark: 0x23203b,
  bossGold: 0xca7441,
  bossPlate: 0x444766,
  bossSeam: 0xff2244,
};

let envMap = null;
export function setEnvironment(map) {
  envMap = map;
}

const hullMaterials = new Map();
/**
 * Textured hull material: vertex colours tint a shared procedural panel texture set
 * (albedo detail, normal, roughness, small emissive lights). Supports a white
 * hit-flash via setFlash().
 */
export function hullMaterial(opts = {}) {
  const key = JSON.stringify(opts);
  if (hullMaterials.has(key)) return hullMaterials.get(key);
  const tex = hullTextures();
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: opts.metalness ?? 0.55,
    roughness: opts.roughness ?? 0.32,
    envMap,
    envMapIntensity: opts.envIntensity ?? 1.1,
  });
  if (tex && opts.textured !== false) {
    m.map = tex.map;
    m.normalMap = tex.normalMap;
    m.normalScale.set(0.58, 0.58);
    m.roughnessMap = tex.roughnessMap;
    m.emissiveMap = tex.emissiveMap;
    m.emissive.set(0xffffff);
    m.emissiveIntensity = 1.4;
    m.roughness = Math.min(m.roughness / 0.32, 1);
  }
  m.userData.paint = opts;
  m.onBeforeCompile = function (shader) {
    shader.uniforms.uFlash = { value: opts.flash ?? 0 };
    shader.fragmentShader = 'uniform float uFlash;\n' + shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      '#include <dithering_fragment>\n  gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.95, 0.9), uFlash);',
    );
  };
  hullMaterials.set(key, m);
  return m;
}

// Ships share immutable materials. Only the mesh that took damage changes paint.
// Both gameplay flash levels use the same shader as the intact hull.
export function setFlash(mesh, amount) {
  const paint = mesh.material.userData.paint;
  if ((paint.flash ?? 0) === amount) return;
  if (amount) {
    mesh.userData.intact ??= mesh.material;
    mesh.material = hullMaterial({ ...paint, flash: amount });
  } else {
    mesh.material = mesh.userData.intact;
  }
}

const glowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
export function getGlowMaterial() {
  return glowMaterial;
}

function colorize(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (color === null) return g; // baked gradients
  const c = new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
  return g;
}

/** Swap the 2nd and 3rd vertex of every triangle (non-indexed geometry). */
function flipWinding(g) {
  for (const name of Object.keys(g.attributes)) {
    const a = g.getAttribute(name);
    const n = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < n; k++) {
        const t = arr[(i + 1) * n + k];
        arr[(i + 1) * n + k] = arr[(i + 2) * n + k];
        arr[(i + 2) * n + k] = t;
      }
    }
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();

/** Accumulates coloured parts, then bakes into hull + glow meshes. */
export class ModelBuilder {
  constructor() {
    this.hull = [];
    this.glow = [];
  }

  add(geo, color, { pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], glow = false, mirrorX = false, polished = false } = {}) {
    const place = (mirror) => {
      const g = colorize(geo, color);
      if (glow) {
        g.deleteAttribute('normal');
      } else {
        g.userData.polished = polished;
        // faceted: recompute per-face normals so armour plates read as crisp facets
        g.deleteAttribute('normal');
        g.computeVertexNormals();
      }
      _p.set(pos[0], pos[1], pos[2]);
      _e.set(rot[0], rot[1], rot[2]);
      _q.setFromEuler(_e);
      _s.set(scale[0], scale[1], scale[2]);
      _m.compose(_p, _q, _s);
      g.applyMatrix4(_m);
      if (mirror) {
        // true reflection across X (handles one-sided shapes like wings), then fix the winding
        g.applyMatrix4(_m.makeScale(-1, 1, 1));
        flipWinding(g);
      }
      (glow ? this.glow : this.hull).push(g);
    };
    place(false);
    if (mirrorX) place(true);
    return this;
  }

  // Bake once per design. Instances get independent visibility, transforms, hit flashes
  // and animation state while sharing the uploaded vertex buffers and material programs.
  factory({ uvDensity = 9, ...paint } = {}) {
    const { hull, glow } = this.geometries(uvDensity);
    const material = hull && hullMaterial(paint);
    return () => {
      const group = new THREE.Group();
      group.userData.hull = hull && new THREE.Mesh(hull, material);
      group.userData.glow = glow && new THREE.Mesh(glow, glowMaterial);
      if (hull) group.add(group.userData.hull);
      if (glow) group.add(group.userData.glow);
      return group;
    };
  }

  build(opts) {
    return this.factory(opts)();
  }

  geometries(uvDensity = 9) {
    return {
      hull: this.hull.length ? mergeGeometries(this.hull.map(g => boxUVs(g, uvDensity)), false) : null,
      glow: this.glow.length ? mergeGeometries(this.glow, false) : null,
    };
  }
}

// Only the finite model variants used in the stage are baked. No Three.js Object3D
// clone here, since group.userData contains live references to animated children.
function reuse(prepare) {
  const variants = new Map();
  return (...args) => {
    const key = args.join(',');
    if (!variants.has(key)) variants.set(key, prepare(...args));
    return variants.get(key)();
  };
}

// ---------- primitives ----------

/** A tapered prism with N sides, from radius r0 at z0 to r1 at z1 (axis along Z). */
function taper(r0, r1, len, sides = 6, open = false) {
  const g = new THREE.CylinderGeometry(r1, r0, len, sides, 1, open);
  g.rotateX(-Math.PI / 2); // +Y -> -Z: top (r1) goes to -Z (forward)
  return g;
}

/** Flat wing: a polygon outline in the XZ plane, extruded thin along Y. */
function wing(points, thickness, bevel = true) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: bevel, bevelThickness: thickness * 0.4, bevelSize: thickness * 0.5, bevelSegments: 1 });
  g.translate(0, 0, -thickness / 2);
  g.rotateX(Math.PI / 2); // shape XY -> XZ
  return g;
}

// Eight-sided hull sections from nose to tail. Each station defines
// [z, half-width, half-height, corner cut, vertical offset].
function loft(sections) {
  const vertices = [], indices = [];
  for (const [z, x, y, c, h = 0] of sections) {
    const i = vertices.length / 3;
    vertices.push(
      -x + c, h - y, z, x - c, h - y, z, x, h - y + c, z, x, h + y - c, z,
      x - c, h + y, z, -x + c, h + y, z, -x, h + y - c, z, -x, h - y + c, z,
    );
    if (!i) continue;
    for (let k = 0; k < 8; k++) {
      const a = i + k, b = i + (k + 1) % 8;
      if (k % 2 === 0 || sections[i / 8 - 1][3]) indices.push(a - 8, b - 8, b);
      if (k % 2 === 0 || c) indices.push(a - 8, b, a);
    }
  }
  for (const i of [0, vertices.length / 3 - 8]) {
    const face = sections[i / 8][3] ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 2, 4, 6];
    for (let k = 1; k < face.length - 1; k++) {
      if (i) indices.push(i, i + face[k], i + face[k + 1]);
      else indices.push(i, i + face[k + 1], i + face[k]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  return g;
}

// A bevelled engine bell, lens or light guide. Each [radius, z, paint] stop
// contributes a band, with optional per-vertex interpolation along the profile.
function lathe(stops, sides, gradient = false) {
  const pos = [], rgb = [];
  const paint = stops.map(([, , color]) => new THREE.Color(color));
  for (let i = 0; i < sides; i++) {
    const a = i * 2 * Math.PI / sides, b = (i + 1) * 2 * Math.PI / sides;
    const x = Math.cos(a), y = Math.sin(a), u = Math.cos(b), v = Math.sin(b);
    for (let j = 1; j < stops.length; j++) {
      const [r, z] = stops[j - 1], [s, w] = stops[j];
      const col = paint[j - 1], end = gradient ? paint[j] : col;
      if (r > 0) {
        pos.push(x * r, y * r, z, u * r, v * r, z, u * s, v * s, w);
        rgb.push(col.r, col.g, col.b, col.r, col.g, col.b, end.r, end.g, end.b);
      }
      if (s > 0) {
        pos.push(x * r, y * r, z, u * s, v * s, w, x * s, y * s, w);
        rgb.push(col.r, col.g, col.b, end.r, end.g, end.b, end.r, end.g, end.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  return g;
}

// LANCET. The white hit marker is drawn over the cockpit in player.js.
// The engine exits coincide with the two contrail origins. Nose along -Z.
export const SHIP_TURBINES = [[-0.021, -0.002, 0.041], [0.021, -0.002, 0.041]];

export const buildPlayerShip = reuse(() => {
  const b = new ModelBuilder();
  const { playerHull: ivory, playerDark: petrol, playerTrim: red, playerGlow: cyan } = PALETTE;
  const carbon = 0x0a111b, steel = 0x829aad;
  const pair = { mirrorX: true };

  // Broad arrowhead keel with an angular, racing-striped ceramic nose.
  b.add(loft([
    [-0.068, 0.001, 0.001, 0.0005, -0.004],
    [-0.029, 0.012, 0.006, 0.004, -0.002],
    [0.007, 0.024, 0.01, 0.006],
    [0.041, 0.012, 0.005, 0.003],
  ]), petrol);
  b.add(loft([
    [-0.068, 0.001, 0.001, 0.0005, -0.003],
    [-0.023, 0.013, 0.005, 0.004, 0.004],
    [0.007, 0.017, 0.005, 0.004, 0.006],
    [0.042, 0.009, 0.004, 0.003, 0.004],
  ]), ivory);
  b.add(loft([
    [-0.068, 0.0007, 0.0005, 0, -0.002],
    [-0.023, 0.004, 0.0005, 0, 0.009],
    [0.011, 0.003, 0.0005, 0, 0.011],
    [0.04, 0.002, 0.0005, 0, 0.0083],
  ]), red, { polished: true });
  b.add(new THREE.BoxGeometry(0.0014, 0.0014, 0.014), cyan, { ...pair, pos: [0.011, 0.0005, -0.034], rot: [0, 0.27, 0], glow: true });

  // Recessed launch rails line up with the two shot origins.
  b.add(loft([[-0.062, 0.0015, 0.0015, 0], [-0.025, 0.0035, 0.004, 0.002, 0.003]]), petrol,
    { ...pair, pos: [0.011, -0.007, 0] });
  b.add(new THREE.BoxGeometry(0.002, 0.002, 0.001), cyan, { ...pair, pos: [0.011, -0.007, -0.062], glow: true });

  // Canopy, gasket, dorsal spine and swept stabiliser.
  b.add(loft([
    [-0.03, 0.003, 0.002, 0.0015, 0.006],
    [-0.006, 0.012, 0.006, 0.004, 0.009],
    [0.013, 0.009, 0.004, 0.002, 0.009],
  ]), carbon);
  b.add(loft([
    [-0.029, 0.002, 0.001, 0.0009, 0.0075],
    [-0.011, 0.009, 0.005, 0.0038, 0.012],
    [0, 0.0095, 0.006, 0.004, 0.013],
    [0.011, 0.0075, 0.003, 0.002, 0.0115],
  ]), 0x063153, { polished: true });
  b.add(loft([[0.009, 0.008, 0.005, 0.003, 0.01], [0.024, 0.007, 0.003, 0.002, 0.009], [0.05, 0.004, 0.002, 0.001, 0.004]]), ivory);
  const rudder = { pos: [0, 0.006, 0], rot: [0, 0, Math.PI / 2] };
  b.add(wing([[0, 0.012], [0.024, 0.046], [0.024, 0.053], [0, 0.045]], 0.0025), ivory, rudder);
  b.add(wing([[0, 0.011], [0.025, 0.045], [0.025, 0.052], [0, 0.02]], 0.0028), red, { ...rudder, polished: true });
  b.add(rbox(0.018, 0.008, 0.012), carbon, { pos: [0, 0, 0.039] });
  b.add(new THREE.BoxGeometry(0.012, 0.0018, 0.001), cyan, { pos: [0, 0, 0.045], glow: true });

  // The wing leading edge sweeps straight into the twin red outriggers.
  b.add(wing([[0.011, -0.025], [0.072, 0.017], [0.072, 0.03], [0.044, 0.029], [0.016, 0.04]], 0.003), ivory, pair);
  for (const [x, width] of [[0.047, 0.004], [0.053, 0.0018]]) {
    const z = -0.025 + (x - 0.011) * 0.69;
    const stripe = wing([[x, z], [x + width, z + width * 0.69], [x + width, 0.029], [x, 0.029]], 0.0006);
    b.add(stripe, red, { ...pair, polished: true, pos: [0, 0.0026, 0] });
  }
  b.add(wing([[0, 0.006], [0.005, 0.023], [0, 0.042], [-0.004, 0.024]], 0.002), red, { ...pair, polished: true, pos: [0.072, 0.001, 0], rot: [0, 0, 1] });
  b.add(new THREE.BoxGeometry(0.0018, 0.0018, 0.008), cyan, { ...pair, pos: [0.072, 0, 0.011], glow: true });
  // Deep inlet ducts and louvres sit proud of the wing roots.
  b.add(loft([
    [-0.022, 0.003, 0.004, 0.002],
    [-0.005, 0.009, 0.008, 0.003],
    [0.022, 0.012, 0.01, 0.006],
  ]), carbon, { ...pair, pos: [0.02, 0, 0] });
  b.add(wing([[0.019, -0.009], [0.034, 0.007], [0.034, 0.025], [0.019, 0.021]], 0.003), steel, { ...pair, pos: [0, 0.006, 0] });
  for (let i = 0; i < 3; i++) {
    b.add(new THREE.BoxGeometry(0.008, 0.001, 0.002), carbon, { ...pair, pos: [0.028, 0.0089, 0.008 + i * 0.004], rot: [0.24, -0.14, 0] });
  }
  const jet = { pos: SHIP_TURBINES[1], ...pair };
  b.add(lathe([
    [0.011, -0.027, petrol], [0.014, -0.021, steel], [0.014, -0.018, carbon],
    [0.013, -0.009, steel], [0.014, -0.007, petrol], [0.013, 0.002, steel],
    [0.011, 0.005, carbon], [0.008, 0.005, steel], [0.007, 0.001],
  ], 16), null, jet);
  b.add(lathe([
    [0.007, 0.001, 0x1355dd], [0.0065, 0.004, cyan], [0.004, 0.005, 0x1696dc],
    [0.003, 0.006, 0xe3ffff], [0, 0.0065, 0xffffff],
  ], 16, true), null, { ...jet, glow: true });
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const strip = new THREE.RingGeometry(0.009, 0.0104, 3, 1, a + 0.09, Math.PI / 3 - 0.18);
    b.add(strip.translate(0, 0, 0.0052), cyan, { ...jet, glow: true });
  }
  return b.factory({ metalness: 0.37, roughness: 0.28, envIntensity: 1.15, uvDensity: 5 });
});

/** Gradius-style "option" drone */
export const buildOption = reuse(() => {
  const b = new ModelBuilder();
  b.add(new THREE.IcosahedronGeometry(0.0085, 0), 0xffb02e, { glow: true });
  b.add(new THREE.TorusGeometry(0.0125, 0.0016, 4, 16), 0x6a3b00, {});
  b.add(new THREE.TorusGeometry(0.0125, 0.0016, 4, 16), 0x6a3b00, { rot: [Math.PI / 2, 0, 0] });
  return b.factory({ metalness: 0.7, roughness: 0.25 });
});

// Hostiles share an armoured iris with a single hot focus. The face that tracks the
// ship is +Z for the spinning turrets and -Z for craft that bank into their path.
const DR = {
  gun: 0x4b4b6a, dark: 0x1b162b, mid: 0x82829a, light: 0xc0b6ac, accent: 0xb52c4a,
  red: 0xff254d, hot: 0xff702e, white: 0xfff0e8,
};

function rbox(w, h, d, r = Math.min(w, h, d) * 0.2) {
  const x = w / 2, y = h / 2, z = d / 2;
  const f = Math.min(r, 0.98 * Math.min(x, y, z));
  // Flat chamfers keep a clean specular edge at 44 triangles per box.
  return loft([[-z, x - f, y - f, 0], [-z + f, x, y, f], [z - f, x, y, f], [z, x - f, y - f, 0]]);
}

function eye(b, z, r, color = DR.red, sides = 10) {
  const socket = { pos: [0, 0, z], scale: [r, r, r], rot: [0, z < 0 ? Math.PI : 0, 0] };
  b.add(lathe([
    [1.6, -0.85, DR.gun], [1.4, 0, DR.light], [1.17, 0.16, DR.dark], [0.88, -0.08],
  ], sides), null, socket);
  b.add(lathe([
    [1, -0.1, color], [0.68, 0.22, color], [0.34, 0.28, DR.white], [0, 0.29, 0xffffff],
  ], sides, true), null, { ...socket, glow: true });
}

function nozzle(b, x, y, z, r, color = DR.hot) {
  const jet = { pos: [x, y, z], scale: [r, r, r] };
  b.add(lathe([[1.3, -1, DR.dark], [1.18, 0.72, DR.mid], [0.86, 0.72]], 8), null, jet);
  b.add(lathe([[0.86, 0.72, color], [0, 0.34, DR.white]], 8, true), null, { ...jet, glow: true });
}

// The three attack patterns read by silhouette as well as colour.
// Darts bank on an X, Hornets carry forward fangs, Wraiths sweep out to the sides.
export const buildDart = reuse((kind = 'dart') => {
  const b = new ModelBuilder();
  const hornet = kind === 'hornet', wraith = kind === 'wraith';
  const hot = hornet ? 0xff9916 : wraith ? 0xd04eff : DR.red;
  const trim = hornet ? 0xe78d20 : wraith ? 0x8645c8 : DR.accent;
  b.add(loft([
    [-0.026, 0.011, 0.009, 0.004],
    [-0.011, 0.015, 0.013, 0.007],
    [0.017, 0.014, 0.012, 0.005],
    [0.028, 0.009, 0.009, 0.004],
  ]), DR.gun);
  b.add(rbox(0.031, 0.027, 0.012, 0.004), trim, { pos: [0, 0, 0.013] });
  b.add(new THREE.BoxGeometry(0.004, 0.003, 0.027), hot, { pos: [0, 0.012, -0.005], glow: true });
  eye(b, -0.028, 0.009, hot);
  nozzle(b, 0, 0, 0.031, 0.007, hot);

  const profile = hornet
    ? [[0.01, -0.012], [0.037, -0.045], [0.032, -0.008], [0.01, 0.02]]
    : wraith
      ? [[0.01, -0.02], [0.052, 0.033], [0.018, 0.018], [0.01, 0.026]]
      : [[0.01, -0.019], [0.05, 0.01], [0.046, 0.026], [0.02, 0.015], [0.01, 0.021]];
  const [x, z] = profile[0], [u, w] = profile[1];
  const angle = wraith ? 0.26 : hornet ? 0.53 : Math.PI / 4;
  for (const a of [angle, -angle]) {
    const mount = { rot: [0, 0, a], mirrorX: true };
    b.add(wing(profile, 0.0025), DR.mid, mount);
    const stripe = [[x, z - 0.002], [u, w - 0.002], [u, w + 0.001], [x, z + 0.001]];
    b.add(wing(stripe, 0.0034, false), hot, { ...mount, glow: true });
    const fork = [[x, z + 0.004], [(x + u) * 0.5, (z + w) * 0.5 + 0.005], [x, 0.015]];
    b.add(wing(fork, 0.006, false), trim, mount);
  }
  return b.factory({ metalness: 0.48, roughness: 0.33, uvDensity: 10, envIntensity: 1.25 });
});

export const buildBloom = reuse(() => {
  const hub = new ModelBuilder();
  hub.add(taper(0.032, 0.029, 0.024), DR.gun);
  hub.add(taper(0.034, 0.032, 0.005), DR.red, { glow: true });
  hub.add(taper(0.028, 0.027, 0.028).rotateZ(Math.PI / 6), DR.dark);
  eye(hub, 0.018, 0.015, DR.red, 12);
  hub.add(taper(0.019, 0.012, 0.008, 8), DR.accent, { pos: [0, 0, -0.017] });
  // Offset hooked petals give the spinning turret a distinct handedness.
  const arms = new ModelBuilder();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const petal = (points, t, color, glow = false) => {
      const blade = wing(points, t, !glow).rotateX(-Math.PI / 2).rotateZ(a);
      arms.add(blade, color, { glow });
    };
    petal([[-0.005, 0.022], [0.008, 0.04], [0.012, 0.077], [0, 0.085], [-0.009, 0.058]], 0.007, DR.mid);
    petal([[-0.008, 0.043], [0.009, 0.063], [0.016, 0.082], [-0.007, 0.071]], 0.009, DR.accent);
    petal([[-0.003, 0.036], [0.012, 0.074], [0.002, 0.076]], 0.017, DR.red, true);
    arms.add(new THREE.OctahedronGeometry(0.006).translate(0.003, 0.083, 0.003).rotateZ(a), DR.hot, { glow: true });
  }
  const paint = { metalness: 0.54, roughness: 0.32, uvDensity: 9, envIntensity: 1.3 };
  const makeHub = hub.factory(paint), makeArms = arms.factory(paint);
  return () => {
    const group = makeHub();
    group.userData.petals = makeArms();
    group.add(group.userData.petals);
    return group;
  };
});

// Instanced in large flocks. Silhouette and the lens do the work at this scale.
export function miteGeometries() {
  const b = new ModelBuilder();
  b.add(taper(0.0055, 0.008, 0.022, 6, true), DR.gun);
  b.add(lathe([[0, -0.014, DR.white], [0.008, -0.011, DR.red]], 6, true), null, { glow: true });
  b.add(lathe([[0.0055, 0.011, DR.red], [0, 0.013, DR.hot]], 6, true), null, { glow: true });
  for (const a of [-0.72, 0.72]) {
    const fin = wing([[0.004, -0.007], [0.022, 0.006], [0.02, 0.012], [0.004, 0.008]], 0.0022, false);
    b.add(fin, DR.mid, { rot: [0, 0, a], mirrorX: true });
  }
  return b.geometries(12);
}

/** Twin-boom frigate. A bright spindle marks the beam origin between the outriggers. */
export const buildLancer = reuse(() => {
  const b = new ModelBuilder();
  const pair = { mirrorX: true };
  b.add(loft([
    [-0.09, 0.005, 0.005, 0.003], [-0.067, 0.008, 0.009, 0.004],
    [0.043, 0.012, 0.011, 0.006], [0.074, 0.008, 0.009, 0.004],
  ]), DR.mid, { ...pair, pos: [0.022, 0, 0] });
  b.add(rbox(0.022, 0.007, 0.08), DR.gun, { ...pair, pos: [0.022, 0.012, 0.018] });
  b.add(new THREE.BoxGeometry(0.003, 0.005, 0.115), DR.red, { ...pair, pos: [0.0315, 0, -0.01], glow: true });
  for (const z of [-0.048, -0.035, 0.038]) {
    b.add(new THREE.BoxGeometry(0.021, 0.023, 0.005), DR.dark, { ...pair, pos: [0.022, 0, z] });
  }
  b.add(wing([[0.026, 0.008], [0.061, 0.068], [0.028, 0.056]], 0.003), DR.accent, pair);
  b.add(loft([[-0.041, 0.009, 0.008, 0.004], [0.024, 0.017, 0.017, 0.009], [0.064, 0.012, 0.011, 0.004]]), DR.gun);
  b.add(new THREE.BoxGeometry(0.056, 0.008, 0.05), DR.dark, { pos: [0, -0.004, -0.009] });
  b.add(new THREE.BoxGeometry(0.004, 0.003, 0.05), DR.red, { pos: [0, 0.016, 0.026], glow: true });
  for (const sx of [-1, 1]) nozzle(b, 0.022 * sx, 0, 0.077, 0.008);

  // Projecting coil cage. The hot tip is visible when sighting straight down the beam.
  b.add(lathe([[0, -0.094, DR.white], [0.009, -0.07, DR.red], [0.005, -0.04, DR.hot]], 8, true), null, { glow: true });
  for (const z of [-0.052, -0.071, -0.084]) {
    b.add(new THREE.TorusGeometry(0.0115, 0.0018, 4, 8), DR.light, { pos: [0, 0, z] });
  }
  return b.factory({ metalness: 0.51, roughness: 0.32, uvDensity: 8, envIntensity: 1.3 });
});

/** A carrier with a stepped bridge, recessed flight deck and forward mandibles. */
export const buildCarrier = reuse(() => {
  const b = new ModelBuilder();
  const pair = { mirrorX: true };
  b.add(loft([
    [-0.104, 0.052, 0.022, 0.013],
    [0.04, 0.068, 0.034, 0.014],
    [0.12, 0.054, 0.028, 0.012],
  ]), DR.gun);
  b.add(loft([[-0.096, 0.026, 0.011, 0.008, 0.023], [0.052, 0.047, 0.019, 0.011, 0.034], [0.11, 0.03, 0.014, 0.007, 0.033]]), DR.dark);
  b.add(rbox(0.052, 0.018, 0.098), DR.mid, { pos: [0, 0.05, 0.038] });
  b.add(rbox(0.039, 0.032, 0.046), DR.gun, { pos: [0, 0.069, 0.064] });
  b.add(new THREE.BoxGeometry(0.033, 0.005, 0.003), DR.red, { pos: [0, 0.076, 0.041], glow: true });
  b.add(new THREE.CylinderGeometry(0.0008, 0.002, 0.048, 5), DR.light, { ...pair, pos: [0.013, 0.1, 0.072] });

  // Emissive deck and closing jaws. Avoid a solid red wall at the sides.
  b.add(rbox(0.088, 0.038, 0.023, 0.008), DR.dark, { pos: [0, 0, -0.106] });
  b.add(new THREE.BoxGeometry(0.07, 0.018, 0.002), DR.red, { pos: [0, 0, -0.118], glow: true });
  b.add(new THREE.BoxGeometry(0.064, 0.006, 0.002), DR.white, { pos: [0, 0, -0.119], glow: true });
  for (let i = 0; i < 4; i++) b.add(new THREE.BoxGeometry(0.004, 0.022, 0.006), DR.gun, { pos: [-0.027 + i * 0.018, 0, -0.119] });
  b.add(loft([
    [-0.135, 0.012, 0.014, 0.006, -0.009],
    [-0.06, 0.021, 0.035, 0.014],
    [0.073, 0.024, 0.028, 0.01],
    [0.115, 0.015, 0.019, 0.008],
  ]), DR.mid, { ...pair, pos: [0.071, 0, 0] });
  b.add(new THREE.BoxGeometry(0.002, 0.009, 0.11), DR.red, { ...pair, pos: [0.094, 0, 0], glow: true });
  b.add(new THREE.BoxGeometry(0.016, 0.006, 0.002), DR.red, { ...pair, pos: [0.071, -0.01, -0.135], glow: true });
  for (let i = 0; i < 6; i++) {
    const panel = new THREE.BoxGeometry(0.044, 0.01, 0.017);
    b.add(panel, i < 2 ? DR.accent : DR.gun, { ...pair, pos: [0.071, 0.034 - i * 0.0014, -0.056 + i * 0.025], rot: [-0.29, 0, 0] });
  }
  b.add(new THREE.CylinderGeometry(0.012, 0.016, 0.015, 8), DR.dark, { ...pair, pos: [0.038, 0.034, -0.036] });
  b.add(rbox(0.02, 0.011, 0.022), DR.gun, { ...pair, pos: [0.038, 0.044, -0.04] });
  b.add(taper(0.003, 0.0024, 0.035), DR.light, { ...pair, pos: [0.038, 0.044, -0.064] });
  for (const x of [-0.04, 0.04, -0.014, 0.014]) nozzle(b, x, 0, 0.126, 0.011);
  return b.factory({ metalness: 0.51, roughness: 0.32, uvDensity: 6, envIntensity: 1.3 });
});

/** Each lit prong of the pivot mine counts one incoming beam. */
export const buildMine = reuse((prongs = 3) => {
  const b = new ModelBuilder();
  b.add(taper(0.015, 0.011, 0.016, 8), DR.gun);
  b.add(taper(0.017, 0.016, 0.005, 8), DR.accent);
  eye(b, 0.011, 0.009, DR.red, 8);
  for (let i = 0; i < prongs; i++) {
    const a = (i / prongs) * Math.PI * 2;
    const arm = wing([[-0.004, 0.01], [0.005, 0.01], [0.01, 0.026], [-0.002, 0.031]], 0.004).rotateX(-Math.PI / 2);
    b.add(arm.rotateZ(a), DR.light);
    b.add(new THREE.OctahedronGeometry(0.006).translate(0, 0.031, 0).rotateZ(a), DR.red, { glow: true });
  }
  return b.factory({ metalness: 0.51, roughness: 0.32, uvDensity: 11, envIntensity: 1.3 });
});

/** Power capsule (Gradius style): a glowing gem in a cage. */
export const buildCapsule = reuse((color) => {
  const b = new ModelBuilder();
  b.add(new THREE.OctahedronGeometry(0.014, 0), color, { glow: true, scale: [1, 1.3, 1] });
  b.add(new THREE.TorusGeometry(0.02, 0.0018, 4, 20), 0xffffff, { glow: false });
  return b.factory({ metalness: 0.9, roughness: 0.2 });
});

/** Debris chunk geometry for instancing */
export function debrisGeometry() {
  const g = new THREE.TetrahedronGeometry(1, 0);
  g.scale(1, 0.6, 1.4);
  return g;
}

// ---------- the boss: THE GYRE ----------
// Built as separate parts so phases can animate, break and expose them independently.

export const gyreCore = reuse(() => {
  const b = new ModelBuilder();
  b.add(new THREE.IcosahedronGeometry(0.12, 2), 0xe6fdff, { glow: true });
  return b.factory();
});

/** Radial star-burst texture for blinding light sources. */
let flareTex = null;
export function flareTexture() {
  if (flareTex) return flareTex;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(220,255,255,0.95)');
  g.addColorStop(0.3, 'rgba(90,220,255,0.35)');
  g.addColorStop(1, 'rgba(40,120,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + (i % 2) * 0.13;
    const len = i % 3 === 0 ? 126 : 80;
    ctx.save();
    ctx.translate(128, 128);
    ctx.rotate(a);
    const lg = ctx.createLinearGradient(0, 0, len, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0.9)');
    lg.addColorStop(1, 'rgba(120,230,255,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, 3);
    ctx.fill();
    ctx.restore();
  }
  flareTex = new THREE.CanvasTexture(c);
  flareTex.colorSpace = THREE.SRGBColorSpace;
  return flareTex;
}

/**
 * Hexagonal armour plates covering a sphere (the dual of a geodesic icosphere: hexagons plus
 * twelve pentagons). Each plate is a raised tile with a glowing red seam around it and a
 * bevelled shoulder. Plates within `apertureHalfAngle` of +Z become the cap.
 */
export function hexPlates(radius, { detail = 2, apertureHalfAngle = 0, thickness = 0.012, plateColor = PALETTE.bossPlate, seamColor = PALETTE.bossSeam } = {}) {
  let ico = new THREE.IcosahedronGeometry(1, detail);
  ico.deleteAttribute('normal');
  ico.deleteAttribute('uv');
  ico = mergeVertices(ico, 1e-4);
  const pos = ico.getAttribute('position');
  const index = ico.index.array;
  const verts = [];
  for (let i = 0; i < pos.count; i++) verts.push(new THREE.Vector3().fromBufferAttribute(pos, i));
  const centroids = [];
  const around = verts.map(() => []);
  for (let f = 0; f < index.length / 3; f++) {
    const [a, b, c] = [index[f * 3], index[f * 3 + 1], index[f * 3 + 2]];
    centroids.push(new THREE.Vector3().add(verts[a]).add(verts[b]).add(verts[c]).normalize());
    around[a].push(f); around[b].push(f); around[c].push(f);
  }
  const shell = new ModelBuilder();
  const cap = new ModelBuilder();
  const cosA = Math.cos(apertureHalfAngle);
  const tmp = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const plates = [];
  verts.forEach((v, vi) => {
    // sort surrounding face centroids around the vertex normal
    t1.set(0, 1, 0);
    if (Math.abs(v.y) > 0.9) t1.set(1, 0, 0);
    t1.crossVectors(v, t1).normalize();
    t2.crossVectors(v, t1);
    const ring = around[vi].map((f) => centroids[f]).sort((p, q) => Math.atan2(p.dot(t2), p.dot(t1)) - Math.atan2(q.dot(t2), q.dot(t1)));
    plates.push({ v, ring });
  });
  const tri = (arr, a, b, c) => arr.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  // One plate per cell. Stitch neighbouring bevels with illuminated strips
  // at their shared edge. All the strips over the eye leave with the cap.
  for (const { v, ring } of plates) {
    const target = apertureHalfAngle > 0 && v.z > cosA ? cap : shell;
    const n = ring.length;
    const at = (p, inset, r) => tmp.copy(v).lerp(p, inset).normalize().multiplyScalar(r).clone();
    const raised = n === 5 || target === cap;
    const shoulder = radius + thickness * (raised ? 1.5 : 1);
    const center = v.clone().multiplyScalar(shoulder);
    const edge = ring.map(p => at(p, 1, radius));
    const base = ring.map(p => at(p, 0.91, radius));
    const top = ring.map(p => at(p, 0.79, shoulder));
    const hull = [], plateTop = [], glow = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      tri(hull, base[i], base[j], top[j]); tri(hull, base[i], top[j], top[i]);
      tri(plateTop, top[i], top[j], center);
      tri(glow, edge[i], edge[j], base[j]); tri(glow, edge[i], base[j], base[i]);
    }
    const mk = (arr) => {
      const g = new THREE.BufferGeometry();
      return g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    };
    target.add(mk(hull), raised ? PALETTE.bossGold : PALETTE.bossMetal);
    target.add(mk(plateTop), raised ? PALETTE.bossDark : plateColor);
    target.add(mk(glow), target === cap ? 0xff7437 : seamColor, { glow: true });
  }
  return { shell, cap };
}

/** The cap fully uncovers the core. A solid sphere under the tiles would hide it. */
export const gyreShell = reuse((radius = 0.2, apertureHalfAngle = 0.42) => {
  const { shell, cap } = hexPlates(radius, { detail: 2, apertureHalfAngle, thickness: 0.011 });
  // Seat the round iris just inside the irregular hex opening. Its dark bevel
  // stops light leaking around the rim when the core pulses.
  const collar = radius * 0.924;
  const r = collar * Math.sin(apertureHalfAngle), z = collar * Math.cos(apertureHalfAngle);
  shell.add(lathe([
    [r * 1.55, z * 0.85, PALETTE.bossDark], [r * 1.16, z, PALETTE.bossMetal],
    [r, z, PALETTE.bossDark], [r * 0.8, z * 0.87],
  ], 16), null);
  shell.add(new THREE.TorusGeometry(r, 0.007, 4, 24), 0x7af6ff, { pos: [0, 0, z] });
  eye(cap, radius + 0.028, 0.024, 0xff1350, 12);
  const paint = { metalness: 0.6, roughness: 0.3, envIntensity: 1.4, uvDensity: 4 };
  const makeShell = shell.factory(paint), makeCap = cap.factory(paint);
  return () => ({ shell: makeShell(), cap: makeCap() });
});

/** Clockwork ring segments, junction plates and running lights. */
export const gyreRing = reuse((radius, tube, segments, color, glowColor, spikes = 0) => {
  const b = new ModelBuilder();
  const segArc = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i++) {
    const a = i * segArc;
    const seg = new THREE.TorusGeometry(radius, tube, 6, 3, segArc * 0.91);
    seg.rotateZ(a + segArc * 0.045);
    b.add(seg, i % 2 ? color : PALETTE.bossDark);
    const plate = new THREE.BoxGeometry(tube * 2.3, tube * 0.8, tube * 2.1);
    b.add(plate.translate(radius, 0, 0).rotateZ(a), PALETTE.bossGold);
    const joint = new THREE.BoxGeometry(tube * 0.7, tube, tube * 2.25);
    b.add(joint.translate(radius, 0, 0).rotateZ(a), glowColor, { glow: true });
    // A narrow illuminated arc rides the front facet of each armoured segment.
    const arc = new THREE.RingGeometry(radius - tube * 0.26, radius, 3, 1, a + segArc * 0.15, segArc * 0.56);
    b.add(arc.translate(0, 0, tube * 0.88), glowColor, { glow: true });
  }
  for (let i = 0; i < spikes; i++) {
    const a = (i / spikes) * Math.PI * 2 + 0.3;
    const sp = taper(tube * 0.98, 0, tube * 5, 4);
    sp.rotateX(Math.PI / 2);
    sp.translate(0, radius + tube * 2.8, 0);
    b.add(sp.rotateZ(a), PALETTE.bossGold);
  }
  return b.factory({ metalness: 0.64, roughness: 0.3, uvDensity: 4 });
});

/** Tri-lobed amber weak points on the tilted outer ring. */
export const gyrePod = reuse(() => {
  const b = new ModelBuilder();
  const C = PALETTE;
  b.add(taper(0.046, 0.052, 0.04, 8), C.bossDark);
  b.add(taper(0.052, 0.056, 0.009, 8), C.bossGold, { pos: [0, 0, -0.018] });
  eye(b, 0.029, 0.032, C.enemyHot, 12);
  for (const a of [0, 2 * Math.PI / 3, 4 * Math.PI / 3]) {
    b.add(taper(0.008, 0.011, 0.046, 6).translate(0.04, 0, 0.031).rotateZ(a), C.bossMetal);
    b.add(taper(0.005, 0.005, 0.004, 6).translate(0.04, 0, 0.054).rotateZ(a), C.enemyHot, { glow: true });
  }
  return b.factory({ metalness: 0.58, roughness: 0.3 });
});

/** Prism emitter. The exposed crystal runs white hot along the firing axis. */
export const gyreEmitter = reuse(() => {
  const b = new ModelBuilder();
  const C = PALETTE;
  b.add(lathe([[0, -0.065, DR.hot], [0.037, 0, C.enemyGlow], [0, 0.07, DR.white]], 6, true), null, { glow: true });
  b.add(new THREE.TorusGeometry(0.05, 0.007, 4, 10), C.bossGold);
  b.add(new THREE.TorusGeometry(0.05, 0.007, 4, 10), C.bossMetal, { rot: [0, Math.PI / 2, 0] });
  b.add(new THREE.BoxGeometry(0.03, 0.03, 0.09), C.bossDark, { pos: [0, 0, -0.06] });
  return b.factory({ metalness: 0.58, roughness: 0.3 });
});

/** Crown fins: big vertical blades above and below the boss for silhouette. */
export const gyreFins = reuse(() => {
  const b = new ModelBuilder();
  const C = PALETTE;
  for (const s of [1, -1]) {
    const fin = wing([[0, 0.0], [0.06, 0.05], [0.02, 0.42], [-0.02, 0.42], [-0.06, 0.05]], 0.012);
    fin.rotateX(-Math.PI / 2); // XZ -> XY with points going +Y
    b.add(fin, C.bossMetal, { pos: [0, 0.16 * s, -0.08], rot: [0, 0, s > 0 ? 0 : Math.PI] });
    b.add(new THREE.BoxGeometry(0.008, 0.3, 0.024), C.enemyGlow, { pos: [0, 0.34 * s, -0.08], glow: true });
  }
  for (const s of [1, -1]) {
    const fin = wing([[0, 0.0], [0.05, 0.04], [0.015, 0.3], [-0.015, 0.3], [-0.05, 0.04]], 0.01);
    fin.rotateX(-Math.PI / 2);
    b.add(fin, C.bossDark, { pos: [0.15 * s, 0, -0.1], rot: [0, 0, -s * Math.PI / 2] });
  }
  // rear thrusters
  b.add(taper(0.12, 0.08, 0.2, 8), C.bossDark, { pos: [0, 0, -0.26] });
  b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 12).rotateX(Math.PI / 2), C.enemyHot, { pos: [0, 0, -0.365], glow: true });
  return b.factory({ metalness: 0.56, roughness: 0.32, uvDensity: 4 });
});
