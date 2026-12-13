import * as THREE from 'three';
import { mulberry32, TAU } from '../engine/math.js';
import { turbulence, solarSky } from './sky-art.js';

// The observation bay is only built in VR or the desktop preview. Two static
// meshes, no lights, per-frame uniforms, game RNG draws or postprocessing.

// Pre-bake diffuse lighting at low resolution, then draw the thin orbital
// features and pinpoints at full resolution. Latitude runs from +60° to -60°.
function sky() {
  const random = mulberry32(1912);
  const fbm = turbulence(random);
  const diffuse = document.createElement('canvas');
  const w = diffuse.width = 768, h = diffuse.height = w / 3;
  const dc = diffuse.getContext('2d');
  const image = dc.createImageData(w, h);
  const pixels = image.data;
  const scale = TAU / w;
  const limb = new Path2D();
  const cities = [];
  const horizon = new Float32Array(w);

  // For each longitude, intersect the sightline with the planet's tangent
  // cone to find the latitude of the horizon. The dawn is 40° off the bow.
  for (let x = 0; x < w; x++) {
    const lon = (x - w / 2) * scale;
    const east = Math.cos(lon + 0.63) * Math.cos(0.79);
    const up = Math.sin(-0.79);
    const latitude = Math.atan2(up, east) + Math.acos(Math.cos(0.94) / Math.hypot(east, up));
    horizon[x] = h / 2 - latitude / scale;
    limb.lineTo(x, horizon[x]);
    const dawnLight = 1 / (1 + (lon + 0.7) ** 2 * 110);
    const arc = 0.13 + 0.3 * Math.sin(2 * lon);
    const u = x * 0.093;
    for (let y = 0; y < h; y++) {
      const lat = (h / 2 - y) * scale;
      const d = latitude - lat;
      let red = 6, green = 10, blue = 26;
      if (d > 0) {
        const depth = Math.sqrt(d);
        const cloud = fbm(u, depth * 52 + 3 * Math.sin(u * 0.85));
        const mist = Math.max(0, cloud + 0.06) / (1 + depth * 6);
        const light = Math.min(1, d * 45) / (1 + d * 8);
        red += 9 * light + 48 * mist;
        green += 56 * light + 92 * mist;
        blue += 96 * light + 127 * mist;
        if (cloud < -0.45 && random() < 0.12) cities.push([x, y]);
      } else if (Math.abs(lat - arc) < 0.6) {
        const n = fbm(x * 0.048, y * 0.077);
        const band = Math.max(0, 1 - Math.abs(lat - arc - n * 0.18) * 2.3);
        const dust = band * band * Math.max(0, n + 0.45);
        red += dust * 37; green += dust * 26; blue += dust * 60;
      }
      const halo = 1 / (1 + 480 * d * d);
      const edge = 1 / (1 + 9100 * d * d);
      const dawn = halo * dawnLight;
      const index = (y * w + x) * 4;
      pixels[index] = red + 5 * halo + 29 * edge + 236 * dawn;
      pixels[index + 1] = green + 43 * halo + 61 * edge + 62 * dawn;
      pixels[index + 2] = blue + 77 * halo + 84 * edge - 53 * dawn;
      pixels[index + 3] = 255;
    }
  }
  dc.putImageData(image, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = w * 3;
  canvas.height = h * 3;
  const ctx = canvas.getContext('2d');
  ctx.scale(3, 3);
  ctx.drawImage(diffuse, 0, 0);
  // A thin ionised atmosphere, with the hottest point just left of centre.
  ctx.strokeStyle = '#7ddaff69';
  ctx.lineWidth = 1.4;
  ctx.stroke(limb);
  ctx.strokeStyle = '#d8f5ffdf';
  ctx.lineWidth = 0.52;
  ctx.stroke(limb);
  const sunX = Math.round(w / 2 - 0.7 / scale);
  ctx.save();
  ctx.translate(sunX, horizon[sunX]);
  ctx.rotate(-0.06);
  ctx.scale(1, 0.23);
  const glint = ctx.createRadialGradient(0, 0, 0, 0, 0, 16);
  glint.addColorStop(0, '#fffde0');
  glint.addColorStop(0.28, '#ffd192a6');
  glint.addColorStop(1, '#ffa05000');
  ctx.fillStyle = glint;
  ctx.fillRect(-16, -16, 32, 32);
  ctx.restore();

  // Settlements in the dark hollows between the cloud bands.
  ctx.fillStyle = '#ffb468';
  for (const [x, y] of cities) {
    const count = 1 + random() * 11;
    for (let i = 0; i < count; ++i) {
      ctx.globalAlpha = 0.25 + random() * 0.55;
      ctx.fillRect(x + random() * 2.7, y + random() * 1.5, 0.29, 0.28);
    }
  }
  ctx.fillStyle = '#d2e2ff';
  for (let i = 0; i < 5700; i++) {
    const x = random() * w, y = random() * h;
    if (y > horizon[Math.floor(x)] - 1) continue;
    const mag = random() ** 5;
    const size = 0.21 + mag * 0.29;
    ctx.globalAlpha = 0.31 + 0.54 * mag;
    ctx.fillRect(x - size / 2, y - size / 2, size, size);
    if (mag > 0.94) {
      ctx.globalAlpha = 0.21;
      ctx.fillRect(x - 1, y - 0.09, 2, 0.18);
      ctx.fillRect(x - 0.09, y - 0.7, 0.18, 1.4);
    }
  }

  // A ringed moon in the opposite window.
  ctx.globalAlpha = 1;
  ctx.translate(w * 0.607, h * 0.444);
  function rings(start) {
    ctx.save();
    ctx.rotate(0.16);
    for (const [size, thickness, tint] of [[16, 0.65, '#9287bc91'], [18, 1.25, '#6675a859'], [20, 0.35, '#aec4e74d']]) {
      ctx.lineWidth = thickness;
      ctx.strokeStyle = tint;
      ctx.beginPath();
      ctx.ellipse(0, 0, size, size * 0.13, 0, start, start + Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }
  rings(Math.PI);
  const moon = ctx.createRadialGradient(3.1, 1.9, 4.9, 0, 0, 10);
  moon.addColorStop(0, '#0d1023');
  moon.addColorStop(0.58, '#171d38');
  moon.addColorStop(0.88, '#596185');
  moon.addColorStop(1, '#b7cce6');
  ctx.fillStyle = moon;
  ctx.beginPath();
  ctx.arc(0, 0, 10, 0, TAU);
  ctx.fill();
  rings(0);

  const map = skyTexture(canvas);
  const geo = new THREE.SphereGeometry(40, 48, 16, Math.PI / 2).scale(-1, 1, 1);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setY(i, (uv.getY(i) - 0.5) * 1.5 + 0.5);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, toneMapped: false }));
  mesh.position.y = 1.5;
  mesh.renderOrder = 1; // reject sky fragments behind the opaque bay
  return mesh;
}

function skyTexture(canvas) {
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// Append all hard surfaces and their baked lighting into the same vertex
// buffer. A face is painted bottom-left, bottom-right, top-right, top-left.
function architecture(w, d, h, cz) {
  const positions = [], colors = [], indices = [];
  const shade = new THREE.Color();
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  function face(vertices, bottom, top = bottom) {
    const offset = positions.length / 3;
    for (let i = 0; i < 4; ++i) {
      point.set(...vertices[i]).applyMatrix4(matrix);
      positions.push(point.x, point.y, point.z);
      shade.setHex(i < 2 ? bottom : top);
      colors.push(shade.r, shade.g, shade.b);
    }
    indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3);
  }
  // A strip swept between two heights/depths in the local wall frame.
  function strip(left, right, y0, y1, z0, z1, lo, hi = lo) {
    face([[left,y0,z0], [right,y0,z0], [right,y1,z1], [left,y1,z1]], lo, hi);
  }

  const black = 0x040910, ink = 0x0b1524, metal = 0x172f48, edge = 0x345168;
  const cold = 0x78daee, warm = 0xffb963;
  const fw = w / 2, fd = d / 2;
  const near = cz + fd, far = cz - fd;
  // Floor and overhead. Deep channels running toward the forward window, frost
  // blue signalling strips, reflected light pooling between the deck plates.
  strip(-fw, fw, 0, 0, near, far, black);
  strip(-fw, fw, h, h, far, near, black);
  for (let i = -3; i < 3; i++) {
    const x = i * w / 6;
    for (let k = 0; k < 7; k++) {
      const z = near - k * d / 7;
      const side = Math.abs(i + 0.5) > 2;
      const a = x + 0.007, b = x + w / 6 - 0.007;
      const y = 0.006;
      const low = z - d / 7 + 0.01, high = z - 0.01;
      if (side) {
        // The sill throws light across the outer row of floor panels.
        const inside = i > 0 ? a : b, outside = i > 0 ? b : a;
        face([[inside, y, low], [inside, y, high], [outside, y, high], [outside, y, low]], ink, 0x255170);
      } else {
        strip(a, b, y, y, high, low, 0x0b1525, 0x142337);
      }
      strip(a, b, h - y, h - y, z - d / 7 + 0.01, z - 0.01, 0x0a101f, 0x142238);
      strip(a, b, y + 0.001, y + 0.001, z - 0.024, z - 0.014, metal);
    }
  }
  for (const side of [-1, 1]) {
    for (const x of [0.76, 1.46]) {
      const c = side * x;
      strip(c - 0.033, c + 0.033, 0.012, 0.012, near, far, black);
      strip(c - 0.022, c + 0.022, 0.013, 0.013, near, far, 0x164b66, metal);
      strip(c - 0.01, c + 0.01, 0.014, 0.014, near, far, 0x23758c, 0x16415e);
      for (let k = 1; k < 7; k++) {
        const z = near - k * d / 7;
        strip(c - 0.018, c + 0.018, 0.017, 0.017, z + 0.04, z - 0.04, edge, metal);
        const t = c + side * 0.057;
        strip(t - 0.009, t + 0.009, 0.011, 0.011, z - 0.06, z - 0.16, x < 1 ? edge : 0x529cbd);
      }
      strip(c - 0.085, c + 0.085, h - 0.024, h - 0.024, far, near, black);
      strip(c - 0.015, c + 0.015, h - 0.026, h - 0.026, far, near, edge, 0x2c8fae);
    }
  }

  // Window sills, overhead housings and angular compression struts. Reuse
  // the same cross section on each wall, with a sealed hatch aft.
  for (let wall = 0; wall < 4; wall++) {
    const span = wall % 2 ? fd : fw;
    matrix.makeRotationY(wall * Math.PI / 2);
    matrix.setPosition([0, -fw, 0, fw][wall], 0, [far, cz, near, cz][wall]);
    const band = (y0, y1, z0, z1, c, c2) => strip(-span, span, y0, y1, z0, z1, c, c2);
    band(0, 0.08, 0.22, 0.22, 0x14314b, black);
    band(0.08, 0.115, 0.22, 0.16, edge, metal);
    band(0.115, 0.14, 0.16, 0.16, 0x239bb6);
    band(0.14, 0.19, 0.16, 0.146, 0x26536b, metal);
    band(0.19, 0.35, 0.146, 0.1, metal, ink);
    band(0.35, 0.39, 0.1, 0.17, black);
    band(0.39, 0.405, 0.17, 0.17, edge);
    band(0.405, 0.45, 0.17, -0.01, metal, edge);
    band(h - 0.16, h - 0.14, 0, 0.12, metal);
    band(h - 0.14, h - 0.128, 0.12, 0.12, 0x437898);
    band(h - 0.128, h - 0.08, 0.12, 0.14, black);
    band(h - 0.08, h, 0.14, 0.23, edge, metal);
    if (wall === 2) {
      band(0, h, 0, 0, metal, ink);
      // Aft pressure lock. Chamfered panes and a continuous illuminated seal.
      strip(-0.74, 0.74, 0.4, 2.34, 0.025, 0.025, black, ink);
      strip(-0.65, 0.65, 2.24, 2.261, 0.081, 0.081, warm);
      for (const s of [-1, 1]) {
        strip(s * 0.012, s * 0.64, 0.4, 2.22, 0.04, 0.04, ink, edge);
        strip(s * 0.65, s * 0.67, 0.42, 2.26, 0.08, 0.08, warm);
        strip(s * 0.05, s * 0.59, 0.56, 1.21, 0.05, 0.05, metal, ink);
        strip(s * 0.05, s * 0.59, 1.31, 1.94, 0.05, 0.05, black, metal);
        strip(s * 0.063, s * 0.577, 1.327, 1.92, 0.06, 0.06, 0x0a1822, 0x1b5771);
        face([[s * 0.44, 1.31, 0.064], [s * 0.59, 1.31, 0.064], [s * 0.59, 1.46, 0.064], [s * 0.44, 1.31, 0.064]], metal);
        for (let k = 0; k < 5; k++) {
          const x = s * (0.1 + k * 0.1);
          face([[x, 1.254, 0.059], [x + s * 0.05, 1.254, 0.059], [x, 1.30, 0.059], [x - s * 0.05, 1.30, 0.059]], 0xa5754b);
        }
      }
    }
    for (const s of [-1, 1]) {
      const x = s * (span - 0.08);
      strip(x - 0.08, x + 0.08, 0, h, 0.06, 0.06, ink, metal);
      strip(x - 0.05, x + 0.05, 0.4, h - 0.1, 0.09, 0.09, 0x152b40, black);
      const rim = x - s * 0.071;
      strip(rim, rim - s * 0.009, 0.54, h - 0.22, 0.075, 0.075, 0x335b73, 0x4f7390);
      strip(x - 0.065, x + 0.065, 0.87, 1.12, 0.113, 0.113, black, metal);
      strip(x - 0.065, x + 0.065, 1.76, 2.03, 0.113, 0.113, metal, black);
      strip(x - 0.012, x + 0.012, 1.20, 1.68, 0.111, 0.111, 0x245a78, 0x3d7895);
      // Sloped gussets at either end of the pane.
      for (const top of [false, true]) {
        const y = top ? h - 0.12 : 0.419, dy = top ? -1 : 1;
        const rail = (offset, width, c, hi) => {
          const a = x - s * offset, b = a - s * width;
          face([[a - s * 0.57, y, 0.108], [b - s * 0.57, y, 0.108],
            [b, y + dy * 0.56, 0.108], [a, y + dy * 0.56, 0.108]], c, hi);
        };
        rail(-0.015, 0.1, metal, black);
        rail(0.085, 0.018, edge, metal);
        rail(0.103, 0.035, black);
        rail(0.138, 0.012, top ? 0x4688a1 : 0xbf7841);
      }
      // Flush amber service markers and a recessed luminaire strip.
      const c = s * span * 0.55;
      strip(c - 0.41, c + 0.41, h - 0.124, h - 0.108, 0.138, 0.14, 0x12314d, 0x477c97);
      strip(c - 0.39, c + 0.39, h - 0.108, h - 0.091, 0.14, 0.14, cold);
      strip(c - 0.41, c + 0.41, h - 0.091, h - 0.079, 0.14, 0.145, 0x477c97, 0x12314d);
      for (let j = 0; j < 4; j++) {
        const t = c + s * j * 0.065;
        strip(t - 0.018, t + 0.018, 0.19, 0.27, 0.16, 0.14, warm, 0xc97439);
      }
      for (let j = 0; j < 9; j++) {
        const t = s * (0.18 + j * 0.065);
        strip(t - 0.016, t + 0.016, 0.18, 0.31, 0.157, 0.119, black, 0x0a1221);
      }
    }
  }

  // The table plane used by the debris simulation doubles as a nav station.
  matrix.makeTranslation(0.9, 0, -1);
  strip(-0.4, 0.4, 0, 0.39, 0.19, 0.14, black, metal);
  strip(-0.4, 0.4, 0, 0.39, -0.19, -0.14, black, metal);
  strip(-0.5, 0.5, 0.39, 0.39, 0.18, -0.18, black);
  strip(-0.5, 0.5, 0.39, 0.48, -0.18, -0.275, ink, edge);
  strip(-0.5, 0.5, 0.39, 0.45, 0.18, 0.275, ink, 0x12394c);
  strip(-0.5, 0.5, 0.45, 0.46, 0.275, 0.275, cold);
  strip(-0.5, 0.5, 0.46, 0.48, 0.275, 0.275, edge);
  strip(-0.5, 0.5, 0.48, 0.48, 0.275, -0.275, ink, metal);
  strip(-0.47, 0.47, 0.482, 0.482, 0.245, -0.245, black, 0x103146);
  for (const s of [-1, 1]) {
    const a = 0.5 * s;
    const b = 0.4 * s;
    face([[b, 0, 0.19], [b, 0, -0.19], [b, 0.39, -0.14], [b, 0.39, 0.14]], black, ink);
    face([[a, 0.39, 0.18], [a, 0.39, -0.18], [a, 0.48, -0.275], [a, 0.48, 0.275]], black, edge);
    face([[a, 0.39, 0.18], [a, 0.45, 0.275], [a, 0.48, 0.275], [a, 0.39, 0.18]], black, edge);
    for (let j = 0; j < 7; j++) {
      const x = s * (0.18 + j * 0.04);
      strip(x - 0.012, x + 0.012, 0.483, 0.483, 0.194, 0.144, j === 1 ? warm : edge);
    }
  }
  for (let j = 0; j < 4; j++) {
    const x = (j - 1.5) * 0.22;
    strip(x - 0.094, x + 0.094, 0.483, 0.483, 0.10, -0.206, 0x10405c, 0x0c202e);
    for (let k = 0; k < 10; k++) {
      const z = 0.07 - k * 0.026;
      strip(x - 0.068, x + Math.sin(k * 42 + j) * 0.05, 0.484, 0.484, z, z - 0.009, k === 0 ? warm : 0x4485a1);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false }));
}

export function observatory(width, depth, height, centerZ) {
  const room = new THREE.Group();
  const bay = architecture(width, depth, height, centerZ);
  const backdrop = sky(), night = backdrop.material.map;
  const colors = bay.geometry.attributes.color;
  let solar = false, sun, original, worker, current, planet;
  // The next panorama is independent of scene state. Generate it during
  // the first boss encounter and transfer the pixels without a CPU readback.
  function cancelBake() {
    worker?.terminate();
    worker = null;
  }
  room.prepareSolar = () => {
    if (worker || sun || typeof OffscreenCanvas === 'undefined' || typeof Worker === 'undefined') return;
    try {
      worker = new Worker(new URL('./solar-worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        if (data) {
          const canvas = document.createElement('canvas');
          canvas.width = data.width;
          canvas.height = data.height;
          const target = canvas.getContext('bitmaprenderer');
          if (target) target.transferFromImageBitmap(data);
          else {
            canvas.getContext('2d').drawImage(data, 0, 0);
            data.close();
          }
          sun = skyTexture(canvas);
        }
        cancelBake();
      };
      worker.onerror = event => { event.preventDefault(); cancelBake(); };
      worker.postMessage(null);
    } catch { cancelBake(); }
  };
  room.setSolar = (active, world) => {
    if (active === solar && current === world) return;
    solar = active;
    current = world;
    cancelBake();
    if (solar) sun ??= skyTexture(solarSky(() => document.createElement('canvas')));
    backdrop.material.map = solar ? sun : night;
    // Keep only one frontier sky resident. A late decode after exit or a
    // stage swap must never replace the sky behind the current encounter.
    planet?.dispose();
    planet = null;
    if (world?.tint) {
      const texture = new THREE.TextureLoader().load(
        import.meta.env.BASE_URL + 'worlds/' + world.song + '.webp',
        map => { if (map === planet) backdrop.material.map = map; else map.dispose(); }
      );
      texture.colorSpace = THREE.SRGBColorSpace;
      planet = texture;
    }
    original ??= colors.array.slice();
    const tint = world?.tint && new THREE.Color(world.tint[0]);
    if (solar || tint) {
      for (let i = 0; i < colors.count; i++) {
        const r = original[3 * i], g = original[3 * i + 1], b = original[3 * i + 2];
        if (solar) colors.setXYZ(i, r + b * 0.84, g * 0.7, b * 0.44 + r * 0.13);
        else colors.setXYZ(i, r * 0.6 + b * tint.r * 0.72, g * 0.4 + b * tint.g * 0.61, b * (0.33 + tint.b * 0.66));
      }
    } else colors.array.set(original);
    colors.needsUpdate = true;
  };
  room.add(bay, backdrop);
  return room;
}
