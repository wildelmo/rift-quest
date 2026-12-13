import * as THREE from 'three';
import { TAU } from '../engine/math.js';
import { ModelBuilder } from './models.js';

// Helix is a solar collector. The indigo faces of its vanes stay quiet behind
// the amber suns. A white centre and four long rays single out the final star.
const INK = 0x181532, GLASS = 0x41377e, IRIS = 0x8279bb, GOLD = 0xd88e37;
const HONEY = 0xffbe32, CREAM = 0xfff0a3, UV = 0x9e73ff;
const paint = { metalness: 0.5, roughness: 0.34, envIntensity: 1.15, uvDensity: 3 };

// XY silhouettes face the player (+Z). Narrow bevels light the folded edges.
function sail(points, thickness, bevel = 0) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness, bevelEnabled: bevel > 0, bevelSize: bevel,
    bevelThickness: bevel, bevelSegments: 1,
  });
  return geo.translate(0, 0, -thickness / 2);
}

function wing() {
  const b = new ModelBuilder();
  // A pair of curved rails cross twice on each wing. Ribs join the two strands.
  for (const s of [-1, 1]) {
    const samples = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      const a = t * TAU;
      const x = 0.72 * t, y = 0.24 * t * t;
      const dy = 0.105 * Math.sin(a), dz = 0.054 * Math.cos(a);
      samples.push(new THREE.Vector3(x, y + s * dy, s * dz));
      if (s > 0 && i % 2 === 0) {
        b.add(new THREE.BoxGeometry(0.021, 2 * Math.hypot(dy, dz), 0.024),
          GOLD, { pos: [x, y, 0], rot: [Math.atan2(dz, dy), 0, 0] });
      }
    }
    const rail = new THREE.CatmullRomCurve3(samples);
    b.add(new THREE.TubeGeometry(rail, 22, 0.025, 5), s === 1 ? GOLD : IRIS);
    b.add(new THREE.TubeGeometry(rail, 22, 0.006, 3), s === 1 ? HONEY : UV, { pos: [0, 0, 0.023], glow: true });
  }
  // Tapered flight feathers sweep back in overlapping layers, like solar cells.
  for (let k = 0; k < 6; k++) {
    const t = k / 5;
    const pos = [0.06 + 0.097 * k, 0.18 * t * t, -0.09 - k * 0.017];
    const rot = [0, 0, 0.34 + 0.34 * t];
    const length = 0.4 - 0.19 * t;
    b.add(sail([[-0.052, 0.025], [0.047, 0.048], [0.082, -0.12], [0.06, -length], [-0.028, -0.16]], 0.028, 0.008),
      k % 2 ? INK : GLASS, { pos, rot });
    b.add(sail([[-0.023, -0.04], [0.05, -0.11], [0.06, -length], [-0.02, -0.14]], 0.009),
      GOLD, { pos: [pos[0], pos[1], pos[2] + 0.023], rot });
    b.add(sail([[-0.009, -0.077], [0.031, -0.13], [0.05, -length + 0.046]], 0.006),
      UV, { pos: [pos[0], pos[1], pos[2] + 0.029], rot, glow: true });
  }
  for (let i = 0; i < 3; i++) {
    const x = 0.25 + 0.13 * i, y = 0.025 + i * 0.041;
    b.add(sail([[-0.11, -0.047], [0.024, -0.04], [0.19, 0.29], [-0.04, 0.13]], 0.035, 0.008),
      GLASS, { pos: [x, y, -0.075] });
    b.add(sail([[-0.04, 0.13], [0.19, 0.29], [0.02, 0.11]], 0.012),
      GOLD, { pos: [x, y, -0.047] });
  }
  return b.factory(paint);
}

function hull() {
  const b = new ModelBuilder();
  b.add(new THREE.IcosahedronGeometry(0.162, 1), INK, { scale: [0.88, 1.31, 0.66] });
  const mirrorX = true;
  b.add(sail([[0, 0.13], [0.18, 0.32], [0.131, 0.036], [0.051, -0.13], [0, -0.29]], 0.065, 0.012),
    GLASS, { mirrorX });
  b.add(sail([[0.09, 0.17], [0.18, 0.32], [0.12, 0.025], [0, -0.235]], 0.012),
    GOLD, { pos: [0, 0, 0.05], mirrorX });
  b.add(sail([[0, -0.055], [0.09, -0.042], [0, -0.29], [-0.09, -0.042]], 0.024, 0.006),
    IRIS, { pos: [0, 0, 0.084] });
  b.add(new THREE.CylinderGeometry(0.097, 0.116, 0.05, 10).rotateX(Math.PI / 2), INK, { pos: [0, 0, 0.097] });
  b.add(new THREE.TorusGeometry(0.095, 0.011, 4, 10), GOLD, { pos: [0, 0, 0.12] });
  for (let i = 0; i < 10; i++) {
    const g = new THREE.RingGeometry(0.059, 0.069, 3, 1, i * TAU / 10, 0.46);
    b.add(g, UV, { glow: true, pos: [0, 0, 0.124] });
  }
  return b.factory(paint);
}

function jewel(nova) {
  const b = new ModelBuilder();
  b.add(new THREE.CylinderGeometry(0.075, 0.053, 0.063, 12).rotateX(Math.PI / 2), INK);
  b.add(new THREE.TorusGeometry(0.064, 0.009, 4, 12), GOLD, { pos: [0, 0, 0.032] });
  // Stepped glass, a saturated outer edge and a white-hot centre.
  b.add(new THREE.CircleGeometry(0.054, 16), nova ? UV : 0xff761a, { glow: true, pos: [0, 0, 0.033] });
  b.add(new THREE.CircleGeometry(0.044, 16), nova ? 0xe2daff : HONEY, { glow: true, pos: [0, 0, 0.036] });
  b.add(new THREE.IcosahedronGeometry(0.034, 1), nova ? 0xffffff : CREAM,
    { glow: true, pos: [0, 0, 0.04], scale: [1, 1, 0.6] });
  const rays = nova ? 4 : 8;
  for (let i = 0; i < rays; i++) {
    const ray = sail([[-0.014, 0.073], [0, nova ? 0.138 : 0.095], [0.014, 0.073]], 0.011);
    b.add(ray.rotateZ(i * TAU / rays), nova ? 0xffffff : HONEY, { glow: true, pos: [0, 0, 0.024] });
  }
  return b.factory({ ...paint, uvDensity: 6 });
}

let models;
export function helixModels() {
  // Keep all vertex buffers and materials for later runs. Pose, visibility
  // and flash state belong to each instance.
  return models ??= { hull: hull(), wing: wing(), sun: jewel(false), star: jewel(true) };
}
