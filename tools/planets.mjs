// Offline equirectangular paintings for the observation bay. No raymarching
// or noise on the headset. Run node tools/planets.mjs [world] with ffmpeg.
import { execFileSync } from 'node:child_process';
import { mulberry32, TAU } from '../src/engine/math.js';

const worlds = {
  glass: { seed: 46, light: [89, 208, 255], dust: [95, 76, 195], bodies: [
    [-149, 7, 152, 'gas', -0.38, 0.22], [192, -74, 31, 'rock', 0.65],
  ] },
  forge: { seed: 154, light: [255, 128, 64], dust: [184, 58, 33], bodies: [
    [144, -61, 201, 'lava', 0.54], [-194, 37, 47, 'rock', -0.2],
  ] },
  drift: { seed: 101, light: [255, 225, 168], dust: [64, 117, 171], bodies: [
    [-95, -80, 175, 'broken', 0.29],
    ...Array.from({ length: 185 }, (_, i) => {
      const x = (i * 173 % 890) - 445;
      return [x, 64 + x * 0.28 + Math.sin(i * 31) * (18 + i * 0.14), 1.2 + 10 * (i % 17 / 17) ** 4, 'rock', i];
    }),
  ] },
  veil: { seed: 82, light: [66, 238, 167], dust: [41, 155, 137], bodies: [
    [86, 159, 264, 'ocean', -0.33], [-167, -74, 37, 'rock', 0.8],
  ] },
  storm: { seed: 203, light: [178, 123, 254], dust: [84, 76, 194], bodies: [
    [177, -46, 245, 'storm', 0.18], [-199, -60, 63, 'gas', 0.19, 0.17, [164, 190, 253]],
  ] },
  mirror: { seed: 63, light: [59, 178, 255], dust: [31, 93, 179], bodies: [
    [-171, -78, 123, 'crescent', 0.1], [171, -78, 123, 'crescent', -0.1, 0, [127, 245, 237]],
  ] },
  ghost: { seed: 93, light: [173, 197, 216], dust: [60, 95, 118], bodies: [
    [-138, 18, 182, 'city', -0.61], [178, -18, 69, 'rock', 0.8],
  ] },
  red: { seed: 52, light: [255, 116, 76], dust: [132, 71, 106], bodies: [
    [172, 54, 192, 'sand', 0.18], [-101, -62, 41, 'rock', 0.25, 0, [193, 216, 250]],
    [-207, -109, 19, 'rock', 0.9, 0, [180, 211, 255]],
  ] },
  eventide: { seed: 772, light: [255, 176, 95], dust: [144, 79, 102], bodies: [
    [-137, -6, 167, 'singularity', -0.26], [214, 57, 52, 'rock', 0.78],
  ] },
  zenith: { seed: 316, light: [99, 183, 255], dust: [195, 102, 62], bodies: [
    [0, 604, 576, 'dawn', 0.22], [-194, -66, 45, 'rock', -0.11],
  ] },
};

const W = 3072, H = W / 3;
const { sin, cos, floor, abs, exp, sqrt, max, min } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const sat = t => min(1, max(0, t));
const smooth = t => t * t * (3 - 2 * t);
const field = new Float32Array(65536);
function noise(x, y) {
  const i = floor(x), j = floor(y);
  const a = smooth(x - i), b = smooth(y - j);
  const u = i & 255, v = (i + 1) & 255;
  const s = (j & 255) << 8, t = ((j + 1) & 255) << 8;
  return mix(mix(field[s + u], field[s + v], a), mix(field[t + u], field[t + v], a), b);
}
function clouds(x, y, n = 5) {
  let sum = 0, weight = 0.52;
  for (let i = 0; i < n; i++) {
    sum += weight * noise(x, y);
    [x, y] = [1.63 * x - 1.28 * y + 14, 1.28 * x + 1.63 * y];
    weight *= 0.5;
  }
  return sum;
}
function body(rgb, light, dx, dy, r, kind, tilt, rings) {
  const u = (dx * cos(tilt) + dy * sin(tilt)) / r;
  const v = (dy * cos(tilt) - dx * sin(tilt)) / r;
  const d = sqrt(u * u + v * v);
  if (kind === 'singularity') {
    const warp = v + 0.34 * Math.exp(-u * u * 4.8);
    const arc = Math.hypot(u, warp * 4.5);
    const grain = clouds(arc * 50, v * 24);
    const disk = sat((2.17 - arc) * 1.45) * sat((arc - 0.5) * 6) * (0.37 + grain);
    const glow = 0.46 * exp(-abs(d - 0.49) * 9) + exp(-abs(d - 0.49) * 146);
    const lens = sat(1 - abs(d - 0.6) * 7) * noise(d * 160, 2 * v) * (1 - sat(v + 0.21));
    const flare = (glow + disk + 0.79 * lens) * sat(2.28 - d) * sat(1 + u * 0.51);
    for (let c = 0; c < 3; c++) rgb[c] = d < 0.48 ? 2 : rgb[c] + flare * light[c];
    return;
  }
  const side = dx / r;
  if (d < 1.5) {
    const air = 0.19 * exp(-abs(d - 1) * 12) + 0.4 * exp(-abs(d - 1) * r * 0.4);
    if (d <= 1) {
      const z = sqrt(1 - d * d);
      const sun = side * 0.78 - dy / r * 0.6 - z * 0.14;
      const lit = sat(sun + 0.17);
      const a = clouds(4 * u + z, 5 * v);
      const b = clouds(16 * u + 7 * a, 16 * v + 3 * z);
      let shade = 0.18 + a * 0.6 + b * 0.35;
      let heat = 0, white = 0;
      if (kind === 'gas') {
        const swirl = v + 0.065 * a + 0.02 * b + 0.048 * z;
        const jet = clouds(u * 2, swirl * 45);
        shade = 0.4 + 0.28 * sin(swirl * 23) + jet * 0.46;
        white = sat(2 * jet - 0.72) * 0.6;
      }
      if (kind === 'lava') {
        const fault = abs(clouds(u * 5 + a * 4, v * 5 + b * 2) - 0.54);
        heat = (exp(-fault * 165) + 0.46 * exp(-fault * 22)) * sat(b * 2 - 0.26);
        shade = 0.11 + 0.62 * a * b;
      }
      if (kind === 'broken') {
        const crack = abs(u - v * 0.22 + a * 0.44 - b * 0.25 - 0.34);
        if (crack < 0.055 || (crack < 0.29 && v > 0.25 && b < 0.5)) return;
        heat = exp(-crack * 20) * 0.63;
        white = b * 0.67;
      }
      if (kind === 'ocean') {
        const reef = sat((a + 0.17 * b - 0.65) * 18);
        const cloud = sat((clouds(u * 8 - b, v * 14 + a * 4) - 0.5) * 4);
        shade = 0.3 + 0.32 * reef + cloud * 0.42;
        white = 0.88 * cloud;
        const aurora = abs(v + 0.77 + a * 0.14 - sin(u * 11) * 0.028);
        for (let c = 0; c < 3; c++) {
          rgb[c] = 6 + lit * (mix([20, 79, 149][c], light[c], reef) * shade + cloud * 90) +
            exp(-aurora * 32) * [43, 230, 129][c] * (0.27 + b) + light[c] * air;
        }
        return;
      }
      if (kind === 'storm') {
        const h = Math.hypot((u + 0.53) * 0.53, v - 0.23);
        const wind = v + 0.07 * a + 0.05 * sin(36 * h - b * 2) * exp(-4 * h);
        const front = clouds(u * 4 + z, 47 * wind);
        shade = front + 0.25 * sin(wind * 15) + 0.11;
        white = sat(3.4 * front - 1.8);
        const bolt = exp(-240 * abs(u + 0.38 + 0.08 * b - v * 0.13)) * exp(-14 * abs(v - 0.08));
        for (let c = 0; c < 3; c++) {
          rgb[c] = 8 + light[c] * (air + 0.12 * front + sat(sun + 0.4) * shade * 0.68) + 75 * white + 280 * bolt;
        }
        return;
      }
      if (kind === 'crescent') {
        shade = sat(0.98 * (tilt < 0 ? -side : side) - 0.29 * dy / r - 0.82 * z) * (0.48 + a + 0.4 * b);
        for (let c = 0; c < 3; c++) rgb[c] = 3 + 4 * c + light[c] * (shade + 0.66 * air);
        return;
      }
      if (kind === 'city') {
        const road = min(abs(sin(37 * u + a)), abs(cos(52 * v + b)));
        const window = noise(u * 240, v * 240);
        const coast = sat(1 - 12 * abs(b + 0.23 * a - 0.68));
        heat = (sat(1 - road * 5) + coast) * sat(window * 2.5 - 0.75);
        shade = a * 0.55;
      }
      if (kind === 'sand') {
        const ridge = sat(1 - 34 * abs(clouds(u * 7 + 3 * b, v * 7) - 0.41));
        const dune = clouds(u * 3 + z * 0.84, v * 67 + a * 9);
        shade = 0.59 + 0.25 * dune - 0.23 * ridge + a * 0.22;
        white = sat((abs(v) + 0.11 * b - 0.85) * 16) + 0.09 * a;
      }
      if (kind === 'dawn') {
        const cloud = sat(4 * (clouds(u * 20 + b * 3, v * 80 + 2 * z) - 0.52));
        white = cloud * 0.85;
        shade = (0.37 + 0.39 * a + 0.44 * cloud) * exp(-z * 1.7);
        heat = sat(1 - 11 * z) * 0.48;
      }
      if (kind === 'rock') {
        shade *= 0.68;
        white = 0.35 * b;
      }
      for (let c = 0; c < 3; c++) {
        const col = mix(light[c], 242, white);
        rgb[c] = 5 + 6 * c + col * (0.05 * a + lit * shade * 0.85) + heat * [255, 106, 28][c];
      }
    }
    for (let c = 0; c < 3; c++) rgb[c] += air * light[c] * sat(0.55 + side - dy / r);
  }
  if (rings && (v > 0 || d > 1)) {
    const q = Math.hypot(u, v / rings);
    if (q > 1.18 && q < 2.25 && (q < 1.79 || q > 1.86)) {
      const bands = 0.25 + noise(20, q * 150) * 0.48 + sin(23 * q) * 0.16;
      const edge = q > 2.1 || q < 1.36 ? 0.24 : 0.85;
      const shadow = u < -0.66 && v < 0 ? 0.23 : 1;
      for (let c = 0; c < 3; c++) rgb[c] = mix(rgb[c], (light[c] * 0.56 + 83) * shadow, edge * bands);
    }
  }
}
function render(key, { seed, light, dust, bodies }) {
  const rand = mulberry32(seed);
  for (let i = 0; i < field.length; i++) field[i] = rand();
  const image = Buffer.alloc(W * H * 3);
  const columns = Array.from({ length: W }, (_, x) =>
    bodies.filter(([cx, , r]) => abs(x - W / 2 - cx) < 2.3 * r));
  const rgb = [0, 0, 0];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lon = TAU * x / W, dx = x - W / 2, dy = y - H / 2;
    const fx = 4 * sin(lon), fy = dy / 150 + 2 * cos(lon) + sin(lon * 2 + seed);
    const a = clouds(fx, fy);
    const b = clouds(4 * fx + 5 * a, 4 * fy - 3 * a);
    const nebula = sat(0.5 + 0.45 * cos(fy + 2) - 0.7 * a) * (0.08 + b * b * 0.68);
    const star = rand() < 0.005 ? 20 + rand() ** 4 * 207 : rand() * 3;
    for (let c = 0; c < 3; c++) rgb[c] = 3 + 4 * c + nebula * dust[c] + star;
    // Past the horizon, sample the reflected latitude with wave displacement.
    if (key === 'mirror' && dy > 35 && Math.abs(dx) < 730) {
      const depth = dy - 35;
      const y0 = floor(H / 2 + 35 - depth * (0.9 + 0.17 * sin(1.2 * dy + b * 4)));
      const x0 = floor(x + (b - 0.5) * 28 + 2 * sin(dy * 4));
      const strength = sat(1 - depth / 315) * (0.4 + 0.3 * a);
      for (let c = 0; c < 3; c++) rgb[c] += strength * image[(y0 * W + x0) * 3 + c];
    } else for (const [cx, cy, r, kind, tilt, rings, tint] of columns[x]) {
      if (abs(dx - cx) < 2.3 * r && abs(dy - cy) < 2.3 * r)
        body(rgb, tint || light, dx - cx, dy - cy, r, kind, tilt, rings);
    }
    if (key === 'zenith') {
      const sun = Math.hypot(dx - 129, dy - 42);
      const rays = 0.25 * exp(-abs(dy - 42) / 3 - abs(dx - 129) / 211);
      const halo = sat(9 - sun) + 0.72 * exp(-sun / 51) + 0.58 * exp(-sun / 17);
      for (let c = 0; c < 3; c++) rgb[c] += (rays + halo) * [255, 206, 142][c];
    }
    for (let c = 0; c < 3; c++) image[(y * W + x) * 3 + c] = min(255, rgb[c]);
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', W + 'x' + H,
    '-i', 'pipe:0', '-frames:v', '1', '-quality', '93', '-y', 'public/worlds/' + key + '.webp'], { input: image });
}
for (const [key, world] of Object.entries(worlds)) if (!process.argv[2] || process.argv[2] === key) render(key, world);
