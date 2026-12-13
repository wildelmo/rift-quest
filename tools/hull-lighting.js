// Vite-only ambient occlusion bake. Rasterize the actual hull from evenly
// spaced directions, then estimate how much sky each vertex can see.
// A byte per vertex is enough. The headset only tints the shared colours
// once, with no AO passes, shadow maps or extra texture lookups.
import { Vector3 } from 'three';
import { cinderModel, solarchModel } from '../src/game/solar-enemies.js';
import {
  buildPlayerShip, buildOption, buildDart, buildBloom, buildLancer, buildCarrier,
  gyrePod, gyreEmitter, gyreFins,
} from '../src/game/models.js';

const SIZE = 256;
const SAMPLES = 48;

function raster(depth, coords) {
  depth.fill(-Infinity);
  for (let i = 0; i < coords.length; i += 9) {
    const x = coords[i], y = coords[i + 1], z = coords[i + 2];
    const bx = coords[i + 3], by = coords[i + 4], bz = coords[i + 5];
    const cx = coords[i + 6], cy = coords[i + 7], cz = coords[i + 8];
    const dx = bx - x, dy = by - y, ex = cx - x, ey = cy - y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-6) continue;
    const left = Math.ceil(Math.min(x, bx, cx)), right = Math.floor(Math.max(x, bx, cx));
    const top = Math.ceil(Math.min(y, by, cy)), bottom = Math.floor(Math.max(y, by, cy));
    for (let row = top; row <= bottom; row++) {
      for (let col = left; col <= right; col++) {
        const u = ((col - x) * ey - (row - y) * ex) / det;
        const v = (dx * (row - y) - dy * (col - x)) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const index = row * SIZE + col;
        depth[index] = Math.max(depth[index], z + u * (bz - z) + v * (cz - z));
      }
    }
  }
}

export function visibility(geometry) {
  const { position, normal } = geometry.attributes;
  const total = new Float32Array(position.count), shade = new Float32Array(position.count);
  const coords = new Float32Array(position.count * 3), depth = new Float32Array(SIZE * SIZE);
  const view = new Vector3(), right = new Vector3(), up = new Vector3(), p = new Vector3();
  geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere;
  const scale = (SIZE / 2 - 2) / radius;
  for (let sample = 0; sample < SAMPLES; sample++) {
    const y = 1 - (2 * sample + 1) / SAMPLES;
    const a = sample * Math.PI * (3 - Math.sqrt(5));
    const r = Math.sqrt(1 - y * y);
    view.set(r * Math.cos(a), y, r * Math.sin(a));
    right.set(view.z, 0, -view.x).normalize();
    up.crossVectors(view, right);
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).sub(center).multiplyScalar(scale);
      coords[3 * i] = SIZE / 2 + right.dot(p);
      coords[3 * i + 1] = SIZE / 2 + up.dot(p);
      coords[3 * i + 2] = view.dot(p);
    }
    raster(depth, coords);
    for (let i = 0; i < position.count; i++) {
      const weight = view.dot(p.fromBufferAttribute(normal, i));
      if (weight <= 0) continue;
      const x = Math.round(coords[3 * i]), y = Math.round(coords[3 * i + 1]);
      const gap = depth[y * SIZE + x] - coords[3 * i + 2];
      // Depth bias in projected texels avoids the surface shadowing itself.
      if (gap * weight > 0.92) shade[i] += weight;
      total[i] += weight;
    }
  }
  return Uint8Array.from(shade, (n, i) => Math.round(255 * (1 - 0.86 * n / (total[i] || 1))));
}

export function hullLighting() {
  const result = {};
  for (const model of [
    buildPlayerShip(), buildPlayerShip('lancet'), buildOption(), buildDart(), buildDart('hornet'), buildDart('wraith'),
    buildBloom(), buildLancer(), buildCarrier(), gyrePod(), gyreEmitter(), gyreFins(),
    cinderModel(), solarchModel().body,
  ]) {
    model.traverse(obj => {
      const geo = obj.geometry, name = geo?.userData.bake;
      if (name) result[name] = Buffer.from(visibility(geo)).toString('base64');
    });
  }
  return result;
}
