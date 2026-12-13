import { mulberry32, TAU } from '../engine/math.js';

// A small tile of filtered value noise for the gas clouds and surface texture.
export function turbulence(random) {
  const n = new Float32Array(256 * 256);
  for (let i = 0; i < n.length; ++i) n[i] = random() - 0.5;
  function noise(x, y) {
    const i = Math.floor(x), j = Math.floor(y);
    const x0 = i & 255, x1 = (i + 1) & 255, y0 = (j & 255) << 8, y1 = ((j + 1) & 255) << 8;
    const a = x - i, b = y - j;
    return (n[y0 + x0] * (1 - a) + n[y0 + x1] * a) * (1 - b)
         + (n[y1 + x0] * (1 - a) + n[y1 + x1] * a) * b;
  }
  return (x, y) => noise(x, y) + 0.55 * noise(x * 2.2, y * 2.2) + 0.36 * noise(x * 5.3, y * 5.3)
    + 0.24 * noise(x * 11, y * 11) + 0.15 * noise(x * 23, y * 23);
}

// Keep the brightest point off-axis, outside the front rift and its attack patterns.
export function solarSky(makeCanvas) {
  const random = mulberry32(357);
  const fbm = turbulence(random);
  const field = makeCanvas();
  field.width = 768;
  field.height = 256;
  const ctx = field.getContext('2d');
  const image = ctx.createImageData(field.width, field.height);
  const px = image.data;
  const sx = 466, sy = 129, radius = 24;
  for (let x = 0; x < field.width; x++) {
    const curl = 24 * Math.sin(0.024 * x), offset = 31 * Math.sin(0.016 * x);
    for (let y = 0; y < field.height; y++) {
      const dx = x - sx, dy = y - sy, r = Math.sqrt(dx * dx + dy * dy);
      const filament = fbm(x * 0.045, (y + curl) * 0.12);
      const dust = Math.max(0, filament + 0.29);
      const band = y - 130 + offset;
      const disk = dust / (1 + band * band * 0.0025);
      const rim = Math.max(0, r - radius);
      let rays = 0;
      if (rim < 30) {
        const t = Math.atan2(dy, dx);
        rays = Math.sin(t * 19 + Math.sin(t * 31)) * Math.cos(t * 11);
      }
      const light = 1 / (1 + rim * rim * 0.0013);
      const corona = (0.7 + rays * 0.21 + filament * 0.42) / (1 + rim * rim * 0.037);
      const i = (y * field.width + x) * 4;
      px[i] = 16 + disk * 75 + light * 138 + corona * 148;
      px[i + 1] = 10 + disk * 32 + light * 43 + corona * 93;
      px[i + 2] = 39 + disk * 107 + light * 9 + corona * 14;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  const canvas = makeCanvas();
  canvas.width = field.width * 3;
  canvas.height = field.height * 3;
  const c = canvas.getContext('2d');
  c.scale(3, 3);
  c.drawImage(field, 0, 0);
  c.fillStyle = '#ffe7da';
  for (let i = 0; i < 5300; i++) {
    const size = 0.18 + random() ** 5 * 0.32;
    c.globalAlpha = 0.22 + random() * 0.64;
    c.fillRect(random() * field.width, random() * field.height, size, size);
  }
  c.globalAlpha = 1;
  c.translate(sx, sy);
  // Prominence arcs following the surface of the star.
  for (let i = 0; i < 170; i++) {
    c.save();
    c.rotate(random() * TAU);
    c.lineWidth = 0.19 + random() * 0.29;
    c.strokeStyle = i % 4 ? '#ffd6865e' : '#ffa14a9c';
    c.beginPath();
    c.moveTo(radius - 2, 0);
    const height = 1 + random() ** 4 * 10, span = 1 + random() * 7;
    c.bezierCurveTo(radius + height, -1, radius + height * 0.8, span, radius - 2, span);
    c.stroke();
    c.restore();
  }
  // Resolve the photosphere at the final texture density. Darker granules
  // bunch up near the limb, leaving a thin, hot line against the corona.
  const star = makeCanvas();
  const half = radius * 3;
  star.width = star.height = half * 2;
  const sc = star.getContext('2d'), face = sc.createImageData(star.width, star.height);
  for (let y = -half; y < half; y++) {
    for (let x = -half; x < half; x++) {
      const r = Math.hypot(x + 0.5, y + 0.5) / half;
      if (r > 1) continue;
      const i = ((y + half) * star.width + x + half) * 4;
      const depth = Math.sqrt(1 - r * r);
      const scale = 0.16 / (0.68 + 0.32 * depth);
      const granules = fbm(x * scale, y * scale + Math.sin(x * scale) * 0.5);
      const light = 0.6 * depth + 0.42 * granules + 0.85 * r ** 37 + random() * 0.12;
      face.data[i] = 255;
      face.data[i + 1] = 150 + light * 134;
      face.data[i + 2] = 49 + light * 160;
      face.data[i + 3] = 255;
    }
  }
  sc.putImageData(face, 0, 0);
  c.drawImage(star, -radius, -radius, radius * 2, radius * 2);
  c.rotate(-0.12);
  // Slender orbital arcs through a belt of backlit asteroids.
  for (const r of [93, 97, 142, 178]) {
    c.lineWidth = 0.22;
    c.strokeStyle = '#ffc38f54';
    c.beginPath();
    c.ellipse(0, 0, r, r * 0.115, 0, 0, TAU);
    c.stroke();
  }
  for (let i = 0; i < 160; i++) {
    const t = random() * TAU;
    const x = Math.cos(t) * (105 + random() * 37), y = Math.sin(t) * 15 + random() * 4;
    const size = 0.2 + random() ** 5 * 1.5;
    c.fillStyle = '#170e26';
    c.beginPath();
    c.ellipse(x, y, size * 1.25, size * 0.79, t, 0, TAU);
    c.fill();
    c.strokeStyle = '#df916e';
    c.beginPath();
    c.arc(x, y, size, t + 2.6, t + 3.7);
    c.stroke();
  }
  // A moon crossing the star, backlit along the sunward limb.
  const moon = c.createRadialGradient(-11.3, 10.8, 4.5, -10, 10, 7);
  moon.addColorStop(0, '#100d21');
  moon.addColorStop(0.71, '#261839');
  moon.addColorStop(0.92, '#814453');
  moon.addColorStop(1, '#ffc66d');
  c.fillStyle = moon;
  c.beginPath();
  c.arc(-10, 10, 7, 0, TAU);
  c.fill();
  return canvas;
}
