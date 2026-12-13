import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hullTextures, boxUVs } from './textures.js';

// Bake mechanical parts together once. A shared PBR shell carries curved and
// faceted surfaces. A second unlit layer keeps signals clear over a real room.
const exposure = typeof __RIFT_HULL_AO__ === 'undefined' ? {} : __RIFT_HULL_AO__;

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

  add(geo, color, { pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1], glow = false, mirrorX = false, polished = false, smooth = false } = {}) {
    const place = (mirror) => {
      const g = colorize(geo, color);
      if (glow) {
        g.deleteAttribute('normal');
      } else {
        g.userData.polished = polished;
        // Keep authored normals for curved glass and machined rings.
        if (!smooth || !g.hasAttribute('normal')) {
          g.deleteAttribute('normal');
          g.computeVertexNormals();
        }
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
  factory({ uvDensity = 9, bake, ...paint } = {}) {
    const { hull, glow } = this.geometries(uvDensity);
    if (hull && bake) {
      hull.userData.bake = bake;
      const colors = hull.attributes.color;
      const light = exposure[bake] && atob(exposure[bake]);
      if (light?.length === colors.count) {
        for (let i = 0; i < colors.count; i++) {
          const k = light.charCodeAt(i) / 255;
          colors.setXYZ(i, colors.getX(i) * k, colors.getY(i) * k, colors.getZ(i) * k);
        }
      }
    }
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

// LANCET. Nose along -Z, contrails centred on the two turbine throats.
// The hit marker is drawn separately in player.js.
export const AIRFRAMES = {
  kestrel: {
    name: 'Kestrel', exhaust: [1, 0.45, 0.075],
    engines: [[-0.024, -0.001, 0.044], [0.024, -0.001, 0.044]],
  },
  lancet: {
    name: 'Lancet', exhaust: [0.2, 0.95, 1],
    engines: [[-0.021, -0.002, 0.045], [0.021, -0.002, 0.045]],
  },
};

// Construct a skin from successive cross-sections in millimetres. Join the
// sections before computing normals so the highlights flow across the paint.
// A colour supplied on a control point overrides the panel paint, for gradients.
function skin(rows, paints) {
  const points = [], faces = [], rgb = [];
  const n = rows[0].length;
  const tint = new THREE.Color();
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < n; j++) {
      const [x, y, z] = rows[i][j];
      points.push(x / 1000, y / 1000, z / 1000);
      if (i + 1 === rows.length || j + 1 === n) continue;
      const k = i * n + j;
      const paint = typeof paints === 'function' ? paints(i, j) : paints?.[j];
      for (const index of [k, k + n, k + 1, k + 1, k + n, k + n + 1]) {
        faces.push(index);
        tint.set(rows[Math.floor(index / n)][index % n][3] ?? paint);
        rgb.push(tint.r, tint.g, tint.b);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  g.setIndex(faces);
  g.computeVertexNormals();
  const surface = g.toNonIndexed();
  surface.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  return surface;
}

const buildLancet = reuse(() => {
  const b = new ModelBuilder();
  const { playerHull: ivory, playerDark: petrol, playerGlow: cyan } = PALETTE;
  const red = 0xd31424, garnet = 0x7d101c, pearl = 0xc9d8db, carbon = 0x070e18;
  const steel = 0x648094, titanium = 0x394857, copper = 0xbe7442;
  const pair = { mirrorX: true }, curved = { ...pair, smooth: true };
  const enamel = { ...curved, polished: true };
  const light = { ...pair, glow: true };
  const mm = (x, y, z) => [x / 1000, y / 1000, z / 1000];

  // Chine, ceramic shoulders and graphite keel. The vermilion nose dart
  // widens into the cockpit bezel and narrows again along the dorsal spine.
  const body = [
    // z, half-beam, crown, waterline, keel, stripe half-width
    [-69, 0.42, -2, -2.5, -3, 0.23], [-56, 4, 2.5, -1.4, -5.6, 1.65],
    [-31, 10, 8, 0, -8.5, 3.6], [-15, 15, 10.1, 0, -9.6, 4.1],
    [2, 18, 11, 0, -10.1, 4], [15, 15, 13.1, 1, -8, 3.4],
    [29, 10, 11, 1, -7, 2.7], [43, 7.3, 7.9, 0, -5.7, 1.45],
  ];
  b.add(skin(body.map(([z, w, h, y, k, stripe]) => [
    [0, h, z, z < -54 ? garnet : red], [stripe, h - 0.04 * w, z], [w * 0.78, h - 0.22 * w, z],
    [w, y + 0.13 * w, z], [w * 0.99, y - 0.16 * w, z],
    [w * 0.65, k, z], [0, k, z],
  ]), [red, ivory, pearl, carbon, petrol, titanium]), null, curved);
  // The split heat sink tucks into the stern between the turbine housings.
  b.add(skin([
    [[0, 7.9, 43], [1.45, 7.61, 43], [5.7, 6.3, 43], [7.3, 0.95, 43]],
    [[0, 4.3, 43.4], [1.55, 4.2, 43.9], [4.8, 3.7, 43.9], [6.3, 0.82, 43.3]],
    [[0, -3.8, 43.4], [1.55, -3.7, 43.9], [4, -3.15, 43.9], [6.3, -1.1, 43.3]],
    [[0, -5.7, 43], [1.4, -5.7, 43], [4.75, -5.7, 43], [7.23, -1.17, 43]],
  ], (i, j) => [[red, pearl, steel], [petrol, carbon, titanium], [steel, titanium, steel]][i][j]), null, pair);
  for (const y of [-1.5, 1.5]) {
    b.add(new THREE.PlaneGeometry(0.00265, 0.00105), cyan, { ...light, pos: mm(2.87, y, 44) });
  }

  // A narrow metal bow divides the windscreen from the sliding canopy.
  const arch = [
    // z, radius, sill, rise
    [-32, 0.6, 7.1, 1.1], [-25, 4.6, 7.3, 4], [-15, 8.25, 7.4, 8.2],
    [-12, 8.9, 7.5, 9.45], [-11.45, 9, 7.5, 9.66], [-4, 10, 7.8, 11.75],
    [3.5, 10.2, 8.3, 11.4], [9.5, 9.65, 8.5, 9.4], [12, 9.2, 8.5, 7.8],
    [12.85, 9, 8.5, 7.2], [21.5, 6.8, 8.4, 2.95],
  ];
  b.add(skin(arch.map(([z, w, y, h]) =>
    [-1.7, -1.28, -0.88, -0.49, 0, 0.49, 0.88, 1.28, 1.7].map(a =>
      [w * Math.sin(a), y + h * Math.cos(a), z])),
  (i, j) => {
    if (i === 3 || i === 8) return titanium;
    if (i > 8 || !j || j === 7) return carbon;
    return [0x0a3855, 0x071c30, 0x082740][Math.min(j, 7 - j) - 1];
  }), null, { polished: true, smooth: true });

  // Variable camber and dihedral make a shallow gull wing. Control surfaces,
  // twin red identification stripes and the dark edge wrap follow its contour.
  const stations = [
    // span, front, back, lift, thickness
    [13, -26, 37, -2.8, 4], [28, -15, 34, -1.1, 4.5], [39, -6, 26, 2.5, 3.4],
    [48, 0.5, 23, 2.1, 2.8], [52, 3.1, 23.6, 1.95, 2.5],
    [53.3, 3.9, 24, 1.85, 2.4], [55, 4.9, 24.5, 1.63, 2.3],
    [67, 11, 28, -1.3, 1.75], [72, 13, 31, -1.8, 1.5],
  ];
  b.add(skin(stations.map(([x, nose, tail, lift, depth]) => [
    [x, lift - 0.52 * depth, tail - 0.9], [x, lift - 0.15 * depth, tail],
    [x, lift + 0.41 * depth, tail - 3.9], [x, lift + 0.49 * depth, tail - 4.55],
    [x, lift + depth, nose + 4], [x, lift + 0.33 * depth, nose + 0.35],
    [x, lift - 0.07 * depth, nose], [x, lift - depth, nose + 4],
    [x, lift - 0.52 * depth, tail - 0.9],
  ]), (i, j) => {
    if (i === 3 || i === 5) return j === 2 || j === 6 ? garnet : red;
    return [titanium, pearl, petrol, ivory, pearl, steel, petrol, pearl][j];
  }), null, curved);
  // Matched chevrons lie flush on the two wing roots.
  for (const z of [3, 6]) {
    const rise = (3 - z) * 0.08;
    b.add(skin([
      [[45, 5.03 + rise, z + 3.6], [45, 4.89 + rise, z + 5.1]],
      [[41, 5.58 + rise, z], [41, 5.47 + rise, z + 1.6]],
      [[38.5, 5.43 + rise, z + 2.1], [38.5, 5.32 + rise, z + 3.7]],
    ], [petrol]), null, pair);
  }
  // Swept wingtip vanes with an inset blade of light behind the leading edge.
  b.add(skin([
    [-2, 70, -1.9, 0.27], [11, 71.2, -0.65, 2.5], [23, 72.2, 0.8, 3.2],
    [31, 72, 0.15, 2.55], [40, 70.5, -1.7, 0.27],
  ].map(([z, x, y, r]) => [
    [x - r, y, z], [x - 0.2 * r, y + r * 1.55, z], [x + 0.4 * r, y + r * 1.35, z],
    [x + 0.85 * r, y - 0.75 * r, z], [x - 0.25 * r, y - 1.27 * r, z], [x - r, y, z],
  ]), [red, red, garnet, petrol, carbon]), null, enamel);
  b.add(skin([
    [[72.6, -0.7, 8], [72.4, -1.8, 8]], [[74.95, 0.3, 23], [74.85, -1.25, 23]],
    [[74, -0.9, 31], [73.8, -1.9, 31]],
  ], [cyan]), null, light);

  b.add(skin([
    [[67, -1.55, 28.15], [67, -2.3, 28.15]],
    [[57, 0.9, 25.2], [57, 0.18, 25.2]],
  ], [cyan]), null, light);

  // Canted annular intakes, a raised fairing over each turbine and a
  // three-slot heat extractor. Carbide lips on the two underslung rails.
  const duct = [
    // z, centre, width, crown, sill
    [-26, 15, 2, 2, -8], [-23.5, 17, 4.8, 4.2, -8.2],
    [-10, 20, 8.4, 7.6, -9], [5, 21.8, 11.8, 10.8, -11],
    [14, 21.6, 12.5, 11.7, -12.1], [19, 21, 12.6, 11.3, -12],
    [25, 21, 12.5, 10.2, -12.6],
  ];
  b.add(skin(duct.map(([z, x, w, h, y]) => [
    [x - w, y + 2, z], [x - w * 0.74, h - 1.5, z],
    [x - w * 0.35, h - 0.1, z], [x + w * 0.39, h, z],
    [x + w * 0.73, h - 1.35, z], [x + w, h - 6, z],
    [x + w * 0.91, y + 3, z], [x + w * 0.62, y, z], [x - w, y + 2, z],
  ]), (i, j) => {
    if (i === 0) return petrol;
    if (i === 3 && j === 2) return carbon;
    if (i === 1 && j === 2) return steel;
    if (i >= 4) return [carbon, titanium, steel, steel, petrol, carbon, petrol, steel][j];
    return [carbon, titanium, ivory, pearl, steel, carbon, titanium, petrol][j];
  }), null, enamel);
  b.add(skin([
    [[13, 1.6, -26], [13, -7.7, -26]],
    [[16.9, 1.6, -26], [16.9, -7.7, -26]],
  ], [carbon]), null, pair);
  for (let i = 0; i < 3; i++) {
    const y = 11.2 + i * 0.3, z = 6.2 + 2.8 * i;
    b.add(skin([
      [[17.8, y - 0.4, z - 0.7], [17.8, y + 0.45, z + 0.45], [17.8, y - 0.28, z + 0.75]],
      [[25.9, y - 0.4, z - 0.2], [25.9, y + 0.45, z + 0.95], [25.9, y - 0.28, z + 1.25]],
    ].reverse(), [steel, titanium]), null, pair);
  }
  b.add(loft([
    [-0.062, 0.0011, 0.0012, 0], [-0.048, 0.0016, 0.0015, 0],
    [-0.023, 0.0042, 0.0047, 0.002, 0.0032],
  ]), petrol, { ...pair, pos: mm(11, -7, 0) });
  b.add(skin([
    [[5.6, -3, -47], [10.5, -5.4, -47], [12.4, -5.9, -47], [11.6, -8.2, -47], [5.6, -4.7, -47]],
    [[8.9, -0.5, -31], [12.6, -2.1, -31], [14.5, -2.9, -31], [14, -8, -31], [6.2, -7.1, -31]],
    [[12.4, 2.3, -22], [14.3, 1, -22], [15.2, -1.8, -22], [15.7, -8.2, -22], [7.3, -8.8, -22]],
  ], [titanium, steel, carbon, titanium]), null, pair);
  b.add(new THREE.PlaneGeometry(0.0018, 0.0016).rotateY(Math.PI), cyan, { ...light, pos: mm(11, -7, -62.2) });
  b.add(skin([
    [[5.3, 0, -52], [5.3, -0.65, -52]], [[10.1, 0.5, -31], [10.1, -0.75, -31]],
  ], [cyan]), null, light);
  // Fine status strip angled across the duct shoulder.
  b.add(skin([
    [[25.4, 10.58, 3.2], [25.4, 10.82, 4.35]],
    [[19, 9.49, -1.7], [19, 9.74, -0.55]],
  ], [garnet]), null, pair);

  // Swept dorsal fin and carbon trailing edge.
  b.add(skin([
    [7, 9, 31, 42, 2.3], [17, 22, 35, 44, 1.65],
    [28, 39, 44, 47, 0.95], [30, 42, 45.5, 47.5, 0.08],
  ].map(([y, front, line, back, t]) => [
    [0, y, front], [t, y, front + 1.3], [t, y, line], [0.42 * t, y, back], [0, y, back + 0.55],
  ]), (i, j) => i === 2 ? red : [garnet, red, ivory, petrol][j]), null, { ...pair, polished: true });

  // Alternating petals on the exhaust jacket, a dark bore with a blue-hot
  // interior, and a broken ice-blue light guide machined into the lip.
  const jet = { pos: [0.021, -0.002, 0.041], ...pair, polished: true };
  const bell = [
    [0.012, -0.026, titanium], [0.0133, -0.021, petrol], [0.0127, -0.014, steel],
    [0.0133, -0.012, titanium], [0.0123, -0.0045, copper], [0.0122, -0.0025, titanium],
    [0.0111, 0.003, steel], [0.0095, 0.0045, carbon], [0.0079, 0.004, petrol],
    [0.0069, -0.001],
  ];
  const petals = lathe(bell, 16);
  const paint = petals.attributes.color;
  for (let i = 0; i < 16; i++) {
    const offset = 6 * (bell.length - 1) * i;
    for (const j of [1, 3, 5, 6]) {
      const tint = new THREE.Color(bell[j][2]);
      const cut = i % 2 ? 0.36 : 1.3;
      for (let k = 0; k < 6; k++) {
        const strength = cut * (k === 0 || k === 3 || k === 5 ? 0.35 : 1.6);
        paint.setXYZ(offset + 6 * j + k, tint.r * strength, tint.g * strength, tint.b * strength);
      }
    }
  }
  b.add(petals, null, jet);
  b.add(lathe([
    [0.0075, 0, 0x1249b8], [0.0066, 0.003, cyan], [0.0048, 0.0035, 0x0d9cff],
    [0.0036, 0.004, 0xd8ffff], [0, 0.0045, 0xffffff],
  ], 16, true), null, { ...jet, glow: true });
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    b.add(new THREE.RingGeometry(0.0092, 0.01005, 3, 1, a + 0.13, Math.PI / 2 - 0.26).translate(0, 0, 0.00465),
      cyan, { ...jet, glow: true });
  }
  return b.factory({ bake: 'lancet', metalness: 0.46, roughness: 0.28, envIntensity: 1.08, uvDensity: 8.25 });
});

// KESTREL. A forked, low-slung interceptor. All sections are in mm.
// Negative space separates the two forward spars, the outer hooks and the
// canted stabilizers. These gaps remain visible even at controller scale.
const buildKestrel = reuse(() => {
  const b = new ModelBuilder();
  const pair = { mirrorX: true }, lamp = { ...pair, glow: true };
  const black = 0x090f18, carbon = 0x16222f, iron = 0x283643, gun = 0x435566;
  const plate = 0x728592, silver = 0xe2e7dc, ochre = 0xffa321, brass = 0xa6591c;
  const gold = 0xffc04e, ice = 0xa6faff;
  const mm = (x, y, z) => [x / 1000, y / 1000, z / 1000];
  const panel = (rows, paint, mount = pair) => b.add(skin(rows, paint), null, mount);

  // Tapered pressure hull under the glass and a ventral keel.
  panel([
    [-31, 3, 0, -6], [-20, 12, 8, -10], [-5, 17, 12, -13],
    [12, 18, 14, -11], [26, 11, 11, -7], [38, 6, 5, -3], [40, 0.1, 1, 0],
  ].map(([z, w, h, k]) => [
    [0, h, z], [w * 0.56, h - 1, z], [w, h * 0.35, z], [w * 0.91, k * 0.6, z], [w * 0.58, k, z], [0, k - 0.5, z],
  ]), [iron, gun, carbon, iron, gun]);
  // Amber-tinted armored canopy. The steel mullion sits behind the reticle.
  panel([
    [-28, 1, 2, 2], [-19, 6, 6, 5], [-11, 9, 8, 8], [1, 10.5, 9, 11],
    [7, 10, 10, 10], [8, 10, 10, 10], [15, 8, 10, 6], [20, 4, 10, 3],
  ].map(([z, w, y, h]) => [-1.72, -1.32, -0.8, -0.36, 0, 0.36, 0.8, 1.32, 1.72].map(a =>
    [w * Math.sin(a), y + h * Math.cos(a), z])),
  (i, j) => i === 4 ? plate : i === 6 ? iron : [black, 0x482213, 0x894516, 0x1e100b][Math.min(j, 7 - j)],
  { polished: true, smooth: true });

  // Two armored outriggers frame the open prow. The thin, overhanging
  // leading edges leave a stepped reveal along each black lower sill.
  const spar = [
    [-64, 10, 12, -4, -8], [-59, 8, 14, 0, -9], [-46, 7, 17, 3, -10],
    [-42, 7, 18, 4, -10], [-29, 5, 20, 8, -10], [-11, 10, 22, 11, -11],
    [6, 12, 26, 9, -10], [17, 15, 29, 5, -10],
  ];
  panel(spar.map(([z, a, c, h, k]) => {
    const w = c - a;
    return [[a, k + 1, z], [a, h - 1.1, z], [a + w * 0.29, h, z], [c - w * 0.26, h - 1, z],
      [c, h - 4, z], [c, k + 2, z], [a + w * 0.57, k, z], [a, k + 1, z]];
  }), (i, j) => {
    if (i === 2 && j < 5) return j === 1 ? gold : ochre;
    if (i === 0) return [carbon, gun, gun, iron, black, iron, black][j];
    return [carbon, plate, gun, iron, black, gun, carbon][j];
  });
  panel(spar.slice(1, 6).map(([z, a, c, h]) => [[a - 0.1, h - 2.8, z], [a - 0.1, h - 1.55, z]]), [ice], lamp);
  for (let i = 0; i < 3; i++) {
    const z = -37 + i * 3.6, y = 5.44 + i * 1.1;
    panel([[[10, y, z], [10, y + 0.7, z + 2]], [[14, y - 0.44, z + 0.5], [14, y + 0.28, z + 2.5]]], [black]);
  }
  b.add(new THREE.PlaneGeometry(0.0025, 0.0019).rotateY(Math.PI), ice, { ...lamp, pos: mm(11, -6.7, -64.1) });

  // The outer blades sweep forward from a deep, broken trailing edge.
  // Recesses interrupt the plate instead of thin decals over the whole wing.
  const blade = [
    [16, -5, 33, -1, 7], [29, -3, 38, 1, 8], [39, 0, 31, 5, 6.5], [48, -8, 25, 8, 5],
    [54, -18, 17, 10, 4], [56, -22, 14, 10, 3.8], [58, -26, 11, 9.6, 3.6],
    [65, -43, -8, 6, 2.5], [69, -51, -30, 2, 1.6], [70, -56, -54, -1, 0.3],
  ];
  panel(blade.map(([x, n, t, y, h]) => {
    const d = t - n;
    return [[x, y - h * 0.54, t - d * 0.1], [x, y, t], [x, y + h * 0.54, t - d * 0.25],
      [x, y + h * 0.55, t - d * 0.32], [x, y + h, n + d * 0.36], [x, y + h * 0.62, n + d * 0.14],
      [x, y, n], [x, y - h, n + d * 0.37], [x, y - h * 0.54, t - d * 0.1]];
  }), (i, j) => {
    if (i === 4 || i === 7) return j === 2 ? black : j < 5 ? ochre : brass;
    if (i === 5 && j === 3) return silver;
    return [iron, gun, black, iron, gun, plate, carbon, iron][j];
  });
  // Navigation strips and the exposed rib beneath each wing.
  panel(blade.slice(1, 8).map(([x, n, t, y, h]) =>
    [[x, y + 0.2, t + 0.1], [x, y + h * 0.18 + 0.2, t - (t - n) * 0.069]]), (i) => i === 3 ? black : ice, lamp);
  panel([[18, -10, 31, -6, 4], [32, 3, 36, -8, 4], [48, 4, 38, -8, 3],
    [53, -4, 29, -6, 2], [60, -18, 8, 2, 0.8]].map(([x, n, t, y, h]) => [
    [x, y, t], [x, y + h, n + (t - n) * 0.43], [x, y, n], [x, y - h, n + (t - n) * 0.51], [x, y, t],
  ]), [gun, carbon, brass, iron]);
  panel([[[26, -4, 29], [26, -7, 23], [26, -13, 28], [26, -4, 29]],
    [[32, 3, 19], [32, 1, 12], [32, -11, 22], [32, 3, 19]],
    [[50, 11, 11], [50, 10, 8], [50, -5, 12], [50, 11, 11]]], [gun, black, iron]);

  // Offset shoulder nacelles feed a pair of rectangular, louvered drives.
  const trunk = [
    [-19, 20, 2, 0, -7], [-9, 23, 7, 8, -10], [-6, 23.5, 9, 9, -11],
    [6, 24, 13, 13, -12], [13, 24, 14, 14, -12], [25, 24, 13.5, 12, -12], [32, 24, 13, 10, -11],
  ];
  panel(trunk.map(([z, x, w, h, k]) => [
    [x - w, k + 4, z], [x - w, h - 4, z], [x - w * 0.49, h, z], [x + w * 0.32, h - 0.35, z],
    [x + w, h - 6, z], [x + w, k + 3, z], [x + w * 0.61, k, z], [x - w * 0.54, k, z], [x - w, k + 4, z],
  ]), (i, j) => i === 1 ? black : i === 2 && j === 2 ? carbon :
    [carbon, gun, iron, plate, iron, black, gun, carbon][j]);
  for (let i = 0; i < 4; i++) {
    const z = 13 + 3 * i, h = 14.25 - 0.48 * i;
    panel([[[18, h, z], [18, h + 1.25, z + 1.25], [18, h - 0.5, z + 2.45]],
      [[28, h - 0.4, z], [28, h + 0.85, z + 1.25], [28, h - 1, z + 2.45]]].reverse(), [gun, black]);
    b.add(new THREE.PlaneGeometry(0.007, 0.00085).rotateX(-Math.PI/2), 0xff6b14, {...lamp, pos: mm(23, h - 0.38, z + 2)});
  }

  // Recessed inlet grilles under the shoulder. Alternating fins leave
  // the amber radiator visible at oblique angles.
  panel([[[17, 3, -14], [17, -7, -14]], [[27, 5, -10], [27, -9, -10]]], [black]);
  for (let i = 0; i < 4; i++) {
    const x = 19 + i * 2.3, z = -13.8 + i * 0.83;
    panel([[[x, -7, z], [x - 0.3, -7, z - 0.7], [x + 0.4, -7, z]],
      [[x, 4, z], [x - 0.3, 4, z - 0.7], [x + 0.4, 4, z]]], [iron, plate]);
  }
  // Raised armor over the duct. A double-cut serial stripe is part of
  // the mesh, so it stays aligned on the outer face of each nacelle.
  panel([[[25, 7, -8], [30, 4, -7], [30, 0, -7]],
    [[28, 13, 7], [37.5, 7, 8], [37.5, 1, 8]],
    [[28, 14.1, 13], [38.6, 8.5, 13], [38.8, 2, 13]],
    [[28, 13, 25], [37.8, 6.2, 25], [37.7, 0, 25]],
    [[28, 10.9, 30], [36.9, 5.2, 30], [36.8, 1, 30]]],
  (i, j) => i === 1 ? (j ? brass : ochre) : j ? carbon : gun);
  for (const z of [17, 20]) {
    panel([[[38.8, 2, z], [38.8, 2, z + 1.2]],
      [[38.5, 6.8, z + 1.6], [38.4, 6.8, z + 2.8]]], [silver]);
  }
  for (const x of [17, 20, 23, 26, 29, 32]) {
    b.add(new THREE.BoxGeometry(0.0013, 0.0013, 0.0065), iron, { ...pair, pos: mm(x, 9.1, 39.4) });
  }

  // Broad stabilizers flare outwards like a pair of split feathers.
  panel([[5, 27, 4, 35, 3], [12, 30, 11, 37, 2.5], [26, 38, 29, 45, 1.6],
    [29, 40, 33, 46, 1.4], [35, 44, 42, 49, 0.7], [36, 45, 44, 49, 0.15]].map(([y, x, n, t, w]) => [
      [x, y, n], [x + w, y, n + (t - n) * 0.21], [x + w * 0.6, y, t - 2], [x, y, t],
      [x - w * 0.85, y, t - 3], [x - w, y, n + (t - n) * 0.22], [x, y, n],
    ]), (i, j) => i === 2 ? ochre : [plate, iron, black, gun, iron, carbon][j]);
  panel([[[29.9, 12, 37.1], [31, 12, 35.4]], [[37.9, 26, 45.2], [38.7, 26, 43.5]]], [gold], lamp);
  // The eight-sided throat is built in nested steps. Rim bevels catch the key
  // light and the slats obscure different parts of the hot core as it banks.
  const cross = [[-1, 0.38], [-0.68, 1], [0.68, 1], [1, 0.38], [0.88, -0.68], [0.59, -1], [-0.59, -1], [-0.88, -0.68], [-1, 0.38]];
  const throat = rows => rows.map(([z, w, h]) => cross.map(([x, y]) => [24 + x * w, y * h - 1, z]));
  panel(throat([[29, 12.7, 10.8], [33, 13.3, 11.2], [37, 12.7, 10], [38.4, 12.8, 10.2],
    [43, 11.3, 8.9], [44, 10.8, 8.2], [44.1, 9.5, 6.1], [39, 8.4, 5.2]]),
  (i, j) => i === 3 && j % 2 === 1 ? gun : [carbon, gun, brass, iron, plate, black, brass][i]);
  panel(throat([[40, 9.2, 6], [41, 7.8, 4.4], [41.5, 6.7, 3.4], [42, 0, 0]]),
    (i) => [0xff3909, 0xffa51a, 0xfff0bc][i], lamp);
  for (const y of [-2.65, 0.65]) {
    b.add(new THREE.BoxGeometry(0.019, 0.0008, 0.003), carbon, { ...pair, pos: mm(24, y, 43.6) });
  }
  // A cold spine between the hot drives.
  panel([[[0, 10, 27], [6, 10, 27], [10, 3, 27]], [[0, 7, 37], [5, 7, 37], [7, -3, 37]],
    [[0, 0, 49], [3, 0, 48], [4, -4, 45]], [[0, -5, 44], [3, -5, 44], [4, -4, 42]]],
    [gun, carbon]);
  panel([[[0, 7.2, 37], [1.15, 7.2, 37]], [[0, 0.2, 49], [0.75, 0.2, 48.9]]], [ice], lamp);
  return b.factory({ bake: 'kestrel', metalness: 0.55, roughness: 0.31, envIntensity: 1.29, uvDensity: 9 });
});

export function buildPlayerShip(type = 'kestrel') {
  return type === 'lancet' ? buildLancet() : buildKestrel();
}

/** A spinning three-jaw induction cage around an amber plasma cell. */
export const buildOption = reuse(() => {
  const b = new ModelBuilder();
  const { playerHull: ivory, playerDark: petrol } = PALETTE;
  const gold = 0xff9c12, brass = 0xb66721;
  b.add(lathe([
    [0, -0.008, 0xfff9cb], [0.0056, -0.006, 0xffdc58],
    [0.0081, 0, gold], [0.0056, 0.006, 0xffdc58], [0, 0.008, 0xfff9cb],
  ], 12, true), null, { glow: true });
  for (let i = 0; i < 3; i++) {
    const rot = [0, 0, i * 2 * Math.PI / 3];
    b.add(skin([
      [-8.75, 0.8, 1.4], [-6.5, 9.5, 3], [-1.5, 11.75, 3.6],
      [1.5, 11.75, 3.6], [6.5, 9.5, 3], [8.75, 0.8, 1.4],
    ].map(([z, r, w]) => [
      [-w, r - 1, z], [-w * 0.7, r + 0.9, z], [w * 0.7, r + 0.9, z],
      [w, r - 1, z], [0, r - 2.7, z], [-w, r - 1, z],
    ]), (i, j) => i === 2 ? petrol : [brass, ivory, brass, petrol, petrol][j]), null, { rot, smooth: true, polished: true });
    b.add(new THREE.BoxGeometry(0.0032, 0.001, 0.0013).translate(0, 0.0127, 0), gold, { rot, glow: true });
  }
  return b.factory({ bake: 'option', metalness: 0.54, roughness: 0.3, uvDensity: 12 });
});

// Hostiles share an armoured iris with a single hot focus. The face that tracks the
// ship is +Z for the spinning turrets and -Z for craft that bank into their path.
const DR = {
  gun: 0x2c344b, dark: 0x090c1b, mid: 0x63718a, light: 0xc6b599, accent: 0x87362b,
  red: 0xff3521, hot: 0xff8a23, white: 0xffe5bb,
};

function rbox(w, h, d, r = Math.min(w, h, d) * 0.2) {
  const x = w / 2, y = h / 2, z = d / 2;
  const f = Math.min(r, 0.98 * Math.min(x, y, z));
  // Flat chamfers keep a clean specular edge at 44 triangles per box.
  return loft([[-z, x - f, y - f, 0], [-z + f, x, y, f], [z - f, x, y, f], [z, x - f, y - f, 0]]);
}

export function eye(b, z, r, color = DR.red, sides = 10) {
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

// Folded carapace, specified in mm from root to tip. The bevel runs along
// the leading edge, and the recessed vein follows the inside of the hook.
// The same sections can wrap into a rotor or sweep back as a flight surface.
export function talon(b, sections, paint, mount) {
  const { edge, shell, inner, vein } = paint;
  const bands = sections.map(([x, y, nose, tail, h]) => {
    const chord = tail - nose;
    return [
      [x, y, tail], [x, y + h, nose + chord * 0.44],
      [x, y + h * 0.78, nose + chord * 0.21], [x, y + h * 0.18, nose],
      [x, y - h * 0.8, nose + chord * 0.36], [x, y, tail],
    ];
  });
  b.add(skin(bands, [inner, shell, edge, shell, DR.gun]), null, mount);
  // Narrow light follows the ridge, terminating before the bare metal point.
  const channel = sections.slice(0, -1).map(([x, y, a, z, h]) => [
    [x, y + h * 1.04, a + (z - a) * 0.48], [x, y + h * 0.86, a + (z - a) * 0.29],
  ]);
  b.add(skin(channel, [vein]), null, { ...mount, glow: true });
}

// The three fighter profiles are readable in silhouette at a distance.
// Darts have two long swept mantles, hornets dive with forward pincers,
// and wraiths extend a second pair of hooked vanes beneath their wings.
export const buildDart = reuse((kind = 'dart') => {
  const b = new ModelBuilder();
  const hornet = kind === 'hornet', wraith = kind === 'wraith';
  const hot = hornet ? 0xff980e : wraith ? 0xcf6aff : DR.red;
  const trim = hornet ? 0xcb7732 : wraith ? 0x735aa6 : DR.accent;
  const shell = { edge: DR.light, shell: DR.mid, inner: DR.gun, vein: hot };
  const lower = { edge: trim, shell: DR.gun, inner: DR.dark, vein: hot };
  // The keel tapers beneath an armoured brow. Only the narrow vent is hot.
  b.add(loft([
    [-0.029, 0.009, 0.004, 0.002, -0.001], [-0.017, 0.015, 0.011, 0.006],
    [0.006, 0.013, 0.013, 0.006], [0.028, 0.006, 0.006, 0.003, 0.001],
  ]), DR.dark);
  b.add(skin([
    [[0, 2, -36], [3, 1, -35], [8, -1, -31], [10, -3, -28]],
    [[0, 11, -21], [4, 9, -23], [11, 5, -24], [15, -3, -22]],
    [[0, 15, -2], [5, 14, -4], [13, 7, -7], [16, -2, -8]],
    [[0, 12, 11], [3, 11, 12], [10, 6, 10], [13, -2, 8]],
    [[0, 10, 28], [1, 9, 27], [4, 8, 25], [7, 3, 21]],
  ], [trim, DR.mid, DR.gun]), null, { mirrorX: true, smooth: true });
  // Split mandibles around a vertical slit of white heat. An elongated
  // emitter echoes the same shape from behind when the formation turns.
  b.add(lathe([[0.011, 0.001, DR.gun], [0.0085, -0.004, trim], [0.006, -0.004]], 8), null, {
    pos: [0, -0.001, -0.028], scale: [0.86, 1.22, 1],
  });
  b.add(lathe([[0, -0.037, DR.white], [0.003, -0.036, hot], [0.007, -0.029, trim]], 8, true), null,
    { scale: [0.55, 1.4, 1], glow: true });
  b.add(skin([
    [[1, 0, -42], [2, -2, -42], [3, -3, -42], [1, 0, -42]],
    [[4, 8, -34], [9, -2, -35], [4, -12, -32], [3, -3, -34]],
    [[5, 10, -20], [16, -1, -20], [8, -9, -19], [5, 0, -20]],
  ], [DR.mid, DR.gun, trim]), null, { mirrorX: true });
  b.add(lathe([[0.009, 0.021, DR.dark], [0.0075, 0.031, DR.mid], [0.0048, 0.033]], 8), null,
    { scale: [0.72, 1.3, 1] });
  b.add(lathe([[0.005, 0.033, hot], [0, 0.034, DR.white]], 8, true), null,
    { glow: true, scale: [0.72, 1.3, 1] });
  const top = hornet
    ? [[6, 0, -16, 17, 4], [16, 5, -29, 19, 7], [24, 13, -39, 2, 6],
      [27, 17, -50, -28, 4], [23, 12, -59, -49, 2], [18, 1, -62, -61, 0.3]]
    : wraith
      ? [[6, 0, -19, 11, 5], [20, 2, -7, 32, 6], [34, 9, -6, 22, 4],
        [46, 9, -21, 8, 3], [52, 3, -32, -19, 1.6], [55, -12, -38, -37, 0.4]]
      : [[6, 0, -22, 5, 5], [17, 2, -25, 17, 6], [28, 6, -18, 8, 6],
        [40, 6, -4, 15, 4], [49, 4, 18, 26, 2], [54, -2, 47, 48, 0.35]];
  const claw = hornet
    ? [[7, 0, -16, 15, 3], [17, -1, -25, 16, 6], [31, 1, -37, -1, 4],
      [31, 4, -49, -27, 3], [18, 2, -58, -57, 0.3]]
    : wraith
      ? [[6, 0, -16, 12, 5], [22, -2, -13, 9, 6], [36, -5, -12, 19, 5],
        [48, -6, 6, 24, 3], [55, 1, 42, 43, 0.4]]
      : [[7, 0, -20, 12, 4], [20, -3, -22, 5, 5], [32, -5, -14, 9, 3],
        [36, 0, 2, 14, 2], [32, 6, 34, 35, 0.4]];
  talon(b, claw, lower, { mirrorX: true, rot: [0, 0, hornet ? -0.55 : -0.91] });
  // A lighter forward feeler stands free of the main upper mantle.
  talon(b, [[8, 0, -24, -4, 3], [17, 3, -27, -11, 3], [26, 7, -33, -25, 2],
    [32, 5, -45, -44, 0.25]], lower, { mirrorX: true, rot: [0, 0, wraith ? 0.08 : 0.38] });
  // Paired heat sinks give the spine a rhythm as the ship banks.
  for (let i = 0; i < 3; i++) {
    b.add(new THREE.PlaneGeometry(0.0025, 0.0035).rotateX(-Math.PI / 2), hot, {
      mirrorX: true, glow: true, pos: [0.007 - i * 0.0005, 0.0102 - i * 0.0009, 0.009 + i * 0.004],
      rot: [-0.28, 0.54, -0.35],
    });
  }
  // Put the mirrored upper wing last in both buffers. A damaged craft
  // uses a shorter view, leaving siblings and the undamaged model intact.
  talon(b, top, shell, { mirrorX: true, rot: [0, 0, hornet ? 0.36 : wraith ? 0.84 : 0.54] });
  const make = b.factory({ bake: kind, metalness: 0.54, roughness: 0.31, uvDensity: 21 });
  const intact = make().userData;
  const split = (mesh, tail) => {
    const geo = mesh.geometry;
    const offset = geo.attributes.position.count - tail.attributes.position.count;
    const part = new THREE.BufferGeometry();
    for (const [key, attr] of Object.entries(geo.attributes)) part.setAttribute(key, attr);
    part.setDrawRange(0, offset);
    return part;
  };
  const hull = split(intact.hull, b.hull.at(-1)), glow = split(intact.glow, b.glow.at(-1));
  const wing = new THREE.BufferGeometry();
  for (const [key, attr] of Object.entries(intact.hull.geometry.attributes)) {
    const data = attr.array.slice(hull.drawRange.count * attr.itemSize);
    wing.setAttribute(key, new THREE.BufferAttribute(data, attr.itemSize));
  }
  wing.computeBoundingBox();
  const center = wing.boundingBox.getCenter(new THREE.Vector3());
  wing.translate(-center.x, -center.y, -center.z);
  const fracture = { hull, glow, wing, center, material: intact.hull.material };
  return () => {
    const craft = make();
    craft.userData.fracture = fracture;
    return craft;
  };
});

export const buildBloom = reuse(() => {
  const hub = new ModelBuilder();
  hub.add(taper(0.032, 0.029, 0.024), DR.gun);
  hub.add(taper(0.034, 0.032, 0.005), DR.red, { glow: true });
  hub.add(taper(0.028, 0.027, 0.028).rotateZ(Math.PI / 6), DR.dark);
  eye(hub, 0.018, 0.015, DR.red, 12);
  hub.add(taper(0.019, 0.012, 0.008, 8), DR.accent, { pos: [0, 0, -0.017] });
  // Six turbine vanes curl around the rotor. Each wraps over a shorter
  // counter-swept blade on the reverse, leaving gaps between the teeth.
  const arms = new ModelBuilder();
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    // Spin about +Y in the blade plane, then roll it onto XY.
    const mount = { rot: [Math.PI / 2, a, 0] };
    const rise = i % 2 ? -1 : 1;
    talon(arms, [[20, 0, -6, 9, 4], [35, 9 * rise, -11, 14, 8], [53, 22 * rise, -21, 6, 8],
      [76, 27 * rise, -14, 13, 4], [85, 20 * rise, 3, 18, 3], [73, 0, 44, 45, 0.5]],
    { edge: DR.light, shell: DR.mid, inner: DR.accent, vein: DR.red }, mount);
    talon(arms, [[18, -1, -8, 5, 3], [31, -7, -17, 7, 5], [45, -8, -22, -5, 4], [55, -1, -31, -30, 0.4]],
      { edge: DR.accent, shell: DR.gun, inner: DR.dark, vein: DR.hot }, mount);
  }
  const paint = { metalness: 0.54, roughness: 0.32, uvDensity: 15, envIntensity: 1.3 };
  const makeHub = hub.factory({ ...paint, bake: 'hub' }), makeArms = arms.factory({ ...paint, bake: 'arms' });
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
    // A bent spine instead of a straight fin, still cheap in large swarms.
    const fin = skin([
      [[4, 0, 8], [4, 2, -4], [4, 0, -10], [4, -2, -3], [4, 0, 8]],
      [[14, 2, 2], [13, 4, -6], [13, 1, -10], [13, 0, -6], [14, 2, 2]],
      [[20, 0, 19], [20, 0, 18.8], [20, 0, 18.5], [20, -0.1, 19], [20, 0, 19]],
    ], [DR.gun, DR.light, DR.mid, DR.accent]);
    b.add(fin, null, { rot: [0, 0, a], mirrorX: true });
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
  talon(b, [[28, 1, -4, 55, 4], [37, 4, -13, 51, 6], [49, 8, 10, 43, 4],
    [57, 12, 34, 61, 2], [56, 18, 79, 80, 0.3]],
    { edge: DR.light, shell: DR.mid, inner: DR.accent, vein: DR.red }, pair);
  talon(b, [[17, -6, -51, 9, 7], [26, -8, -55, -19, 7], [34, -8, -64, -41, 4],
    [32, 0, -92, -91, 0.25]], { edge: DR.light, shell: DR.gun, inner: DR.dark, vein: DR.hot },
    { ...pair, rot: [0, 0, -0.54] });
  b.add(loft([[-0.041, 0.009, 0.008, 0.004], [0.024, 0.017, 0.017, 0.009], [0.064, 0.012, 0.011, 0.004]]), DR.gun);
  b.add(new THREE.BoxGeometry(0.056, 0.008, 0.05), DR.dark, { pos: [0, -0.004, -0.009] });
  b.add(new THREE.BoxGeometry(0.004, 0.003, 0.05), DR.red, { pos: [0, 0.016, 0.026], glow: true });
  for (const sx of [-1, 1]) nozzle(b, 0.022 * sx, 0, 0.077, 0.008);

  // Projecting coil cage. The hot tip is visible when sighting straight down the beam.
  b.add(lathe([[0, -0.094, DR.white], [0.009, -0.07, DR.red], [0.005, -0.04, DR.hot]], 8, true), null, { glow: true });
  for (const z of [-0.052, -0.071, -0.084]) {
    b.add(new THREE.TorusGeometry(0.0115, 0.0018, 4, 8), DR.light, { pos: [0, 0, z] });
  }
  return b.factory({ bake: 'lancer', metalness: 0.51, roughness: 0.32, uvDensity: 8, envIntensity: 1.3 });
});

/** A carrier with a stepped bridge, recessed flight deck and forward mandibles. */
export const buildCarrier = reuse(() => {
  const b = new ModelBuilder();
  const pair = { mirrorX: true };
  // A rib cage of overlapping shields with a deep shadow under the crest.
  b.add(loft([
    [-0.112, 0.038, 0.019, 0.012], [-0.048, 0.071, 0.034, 0.018],
    [0.04, 0.073, 0.039, 0.022], [0.12, 0.054, 0.028, 0.012],
  ]), DR.dark);
  const spine = [
    [-121, 12, 17], [-99, 34, 31], [-65, 43, 43], [-18, 49, 50],
    [21, 46, 63], [65, 33, 78], [90, 27, 79], [122, 18, 40],
  ];
  b.add(skin(spine.map(([z, w, y]) => [
    [0, y, z], [w * 0.31, y - 3, z], [w * 0.4, y - 9, z],
    [w * 0.86, y * 0.78, z], [w, 20, z], [w * 0.88, -2, z],
  ]), [DR.mid, DR.dark, DR.gun, DR.mid, DR.dark]), null, { ...pair, smooth: true });
  for (let i = 0; i < 5; i++) {
    const [z, w, y] = spine[i + 1];
    b.add(skin([
      [[1, y + 1, z], [9, y + 1, z + 4], [w * 0.7, y * 0.83, z + 13], [w, 14, z + 24]],
      [[1, y + 10, z + 19], [9, y + 9, z + 24], [w * 0.83, y * 0.93, z + 26], [w + 6, 23, z + 37]],
      [[1, y + 4, z + 20], [9, y + 4, z + 25], [w * 0.83, y * 0.77, z + 27], [w + 5, 14, z + 39]],
    ], (side, j) => side ? DR.dark : [DR.light, DR.mid, DR.gun][j]), null, pair);
  }
  // The fork at the bow points forward, the side vanes back over the engines.
  const claw = { edge: DR.light, shell: DR.mid, inner: DR.gun, vein: DR.red };
  talon(b, [[26, -5, -72, 32, 17], [57, 1, -103, 45, 25], [84, 5, -121, 14, 20],
    [91, 3, -131, -41, 14], [80, -6, -149, -104, 8], [62, -16, -157, -156, 1]],
    claw, { ...pair, rot: [0, 0, -0.24] });
  talon(b, [[46, 5, -46, 92, 20], [81, 15, -74, 91, 23], [101, 21, -36, 54, 14],
    [113, 19, 23, 87, 8], [108, 32, 127, 128, 0.6]], claw, pair);
  talon(b, [[32, 5, 5, 89, 17], [57, 8, -28, 81, 12], [72, 10, 27, 99, 7], [87, 4, 105, 106, 0.6]],
    { ...claw, shell: DR.accent }, { ...pair, rot: [0, 0, 0.75] });

  // Vented mandibles hang below the deck, clear of the launch bay.
  for (const tilt of [-0.83, -1.16]) {
    talon(b, [[28, 0, -61, 25, 14], [63, -3, -92, -4, 19], [86, -2, -103, -44, 12],
      [94, 6, -119, -88, 7], [82, 15, -145, -144, 0.6]], claw, { ...pair, rot: [0, 0, tilt] });
  }
  // Emissive deck and closing jaws. Avoid a solid red wall at the sides.
  b.add(rbox(0.088, 0.038, 0.023, 0.008), DR.dark, { pos: [0, 0, -0.106] });
  b.add(new THREE.BoxGeometry(0.07, 0.018, 0.002), DR.red, { pos: [0, 0, -0.118], glow: true });
  b.add(new THREE.BoxGeometry(0.064, 0.006, 0.002), DR.white, { pos: [0, 0, -0.119], glow: true });
  for (let i = 0; i < 4; i++) b.add(new THREE.BoxGeometry(0.004, 0.022, 0.006), DR.gun, { pos: [-0.027 + i * 0.018, 0, -0.119] });
  for (let i = 0; i < 4; i++) {
    const z = -51 + 24 * i;
    b.add(skin([
      [[43, 17, z], [71, 38, z + 8], [98, 17, z + 23]],
      [[45, 25, z + 12], [75, 43, z + 19], [102, 21, z + 35]],
      [[45, 14, z + 13], [74, 35, z + 20], [97, 16, z + 36]],
    ].reverse(), (side, j) => side ? (j ? DR.accent : DR.gun) : DR.dark), null, pair);
  }
  for (const x of [-0.04, 0.04, -0.014, 0.014]) nozzle(b, x, 0, 0.126, 0.011);
  return b.factory({ bake: 'carrier', metalness: 0.51, roughness: 0.32, uvDensity: 6, envIntensity: 1.3 });
});

/** Each lit prong of the pivot mine counts one incoming beam. */
export const buildMine = reuse((prongs = 3) => {
  const b = new ModelBuilder();
  b.add(taper(0.015, 0.011, 0.016, 8), DR.gun);
  b.add(taper(0.017, 0.016, 0.005, 8), DR.accent);
  eye(b, 0.011, 0.009, DR.red, 8);
  for (let i = 0; i < prongs; i++) {
    const a = (i / prongs) * Math.PI * 2;
    talon(b, [[9, 0, -4, 6, 3], [18, 3, -9, 6, 5], [28, 2, -7, 5, 3], [39, 6, 9, 10, 0.4]],
      { edge: DR.light, shell: DR.mid, inner: DR.gun, vein: DR.red }, { rot: [Math.PI / 2, a, 0] });
    b.add(new THREE.OctahedronGeometry(0.004).translate(0.03, 0, 0.005).rotateZ(a), DR.hot, { glow: true });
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
  // One broken armour tile. An exposed bevel catches the studio light
  // while the underside and the sheared-off edge stay dark.
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.94, 0, -0.55, 0.71, 0.1, -0.82, 1.08, 0, 0.49, -0.46, -0.12, 0.87,
    0.15, 0.36, 0.06, -0.28, -0.34, -0.31,
  ], 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute([
    0.35, 0.3, 0.26, 1.5, 1.6, 1.8, 1.3, 1.25, 1.22, 0.22, 0.18, 0.18,
    1.4, 1.5, 1.65, 0.07, 0.05, 0.04,
  ], 3));
  g.setIndex([0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0, 0, 1, 5, 1, 2, 5, 2, 3, 5, 3, 0, 5]);
  g.computeVertexNormals();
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
  return b.factory({ bake: 'pod', metalness: 0.58, roughness: 0.3, uvDensity: 14 });
});

/** Prism emitter. The exposed crystal runs white hot along the firing axis. */
export const gyreEmitter = reuse(() => {
  const b = new ModelBuilder();
  const C = PALETTE;
  b.add(lathe([[0, -0.065, DR.hot], [0.037, 0, C.enemyGlow], [0, 0.07, DR.white]], 6, true), null, { glow: true });
  b.add(new THREE.TorusGeometry(0.05, 0.007, 4, 10), C.bossGold);
  b.add(new THREE.TorusGeometry(0.05, 0.007, 4, 10), C.bossMetal, { rot: [0, Math.PI / 2, 0] });
  b.add(new THREE.BoxGeometry(0.03, 0.03, 0.09), C.bossDark, { pos: [0, 0, -0.06] });
  return b.factory({ bake: 'emitter', metalness: 0.58, roughness: 0.3 });
});

/** Crown fins: big vertical blades above and below the boss for silhouette. */
export const gyreFins = reuse(() => {
  const b = new ModelBuilder();
  const C = PALETTE;
  for (let i = 0; i < 4; i++) {
    const mount = { pos: [0, 0, -0.082], rot: [Math.PI / 2, i * Math.PI / 2, 0] };
    const mantle = { edge: C.bossGold, shell: C.bossMetal, inner: C.bossDark, vein: C.bossSeam };
    if (i % 2) {
      talon(b, [[140, 0, -12, 8, 14], [215, 0, -72, 34, 28], [327, 16, -48, 22, 24],
        [457, 10, -12, 46, 15], [575, -16, -15, -14, 1]], mantle, mount);
    }
    talon(b, [[141, -6, -21, 14, 12], [217, -14, -15, 72, 25], [318, -27, -2, 58, 14],
      [446, 6, -51, -50, 1]], { ...mantle, shell: C.bossPlate }, mount);
  }
  // rear thrusters
  b.add(taper(0.12, 0.08, 0.2, 8), C.bossDark, { pos: [0, 0, -0.26] });
  b.add(new THREE.CylinderGeometry(0.1, 0.1, 0.01, 12).rotateX(Math.PI / 2), C.enemyHot, { pos: [0, 0, -0.365], glow: true });
  return b.factory({ bake: 'fins', metalness: 0.56, roughness: 0.32, uvDensity: 4 });
});
