// Canvas vocabulary shared by the world-space cockpit, wrist and pointer menus.
// Keep strokes and lettering crisp at oblique angles. Only the world popups use a glow.
import { drawText, FONT } from '../engine/text.js';

export const colors = {
  ink: '#061323', light: '#f4fcff', text: '#c5deed', cool: '#92bdcf',
  cyan: '#66efff', amber: '#ffd07a', pink: '#ff84ba', mint: '#76ffcb', warn: '#ff8e91', edge: '#427286',
};

export const display = '"Orbitron", ' + FONT;
export const body = '"Space Grotesk", ' + FONT;

export function label(ctx, text, x, y, size, color = colors.light, options = {}) {
  drawText(ctx, text, x, y, {
    font: body, weight: 700, italic: false, align: 'left', glow: null, outline: null,
    spacing: 0.025, size, color, ...options,
  });
}

// Paired chamfers on the top right and bottom left, a recurring detail on the ship.
export function plate(ctx, x, y, w, h, cut, fill, edge, width = 3) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w - cut, y);
  ctx.lineTo(x + w, y + cut);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + cut, y + h);
  ctx.lineTo(x, y + h - cut);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (edge) {
    ctx.lineWidth = width;
    ctx.strokeStyle = edge;
    ctx.stroke();
  }
}

export function consoleFrame(ctx, w, h, accent = colors.cyan) {
  const glass = ctx.createLinearGradient(0, 0, w * 0.5, h);
  glass.addColorStop(0, 'rgba(17,51,69,.98)');
  glass.addColorStop(0.48, 'rgba(5,19,34,.97)');
  glass.addColorStop(1, 'rgba(5,13,27,.95)');
  const cut = Math.min(36, h * 0.18);
  plate(ctx, 3, 3, w - 6, h - 6, cut, glass, colors.edge);
  ctx.fillStyle = accent;
  ctx.fillRect(2, 2, w * 0.19, 6);
  ctx.fillRect(2, 2, 6, Math.min(52, h * 0.44));
  ctx.fillRect(w * 0.87, h - 7, w * 0.13 - 2, 5);
  for (let i = 0; i < 3; i++) ctx.fillRect(w * 0.19 + i * 15 + 12, 2, 7, 6);
}

// Stroke icons built on a common 24-unit grid. Keeping them as paths avoids
// OS-dependent emoji substitutions, extra fonts and network image requests.
const marks = {
  ship: 'M12 2L22 21L12 16L2 21Z M12 9V12',
  bomb: 'M12 2L21 7V17L12 22L3 17V7Z M12 8V16 M8 12H16',
  shield: 'M12 2L21 5V11Q20 18 12 22Q4 18 3 11V5Z M8 11L11 14L16 9',
  drone: 'M12 2L22 12L12 22L2 12Z M10 12H14',
  check: 'M3 13L9 19L21 5',
  alert: 'M12 3L23 21H1Z M12 9V13 M12 17V17.1',
  tune: 'M3 6H8 M13 6H21 M3 17H14 M19 17H21 M8 3V9H13V3Z M14 14V20H19V14Z',
  pause: 'M6 4H9V20H6Z M15 4H18V20H15Z',
  grip: 'M8 3H16Q21 3 19 10L16 20Q15 22 13 22H11Q9 22 9 20L8 12Q1 8 5 4Z M8 7H12 M10 5V9 M15 7H15.1',
  play: 'M6 3L21 12L6 21Z',
  exit: 'M13 3H4V21H13 M10 12H22 M17 7L22 12L17 17',
  reset: 'M3 3V10H10 M3 10A9 9 0 1 1 5 18',
  sound: 'M2 9H6L12 4V20L6 15H2Z M16 8Q20 12 16 16 M19 5Q26 12 19 19',
  mute: 'M2 9H6L12 4V20L6 15H2Z M16 9L22 15 M16 15L22 9',
  levels: 'M3 20V15H6V20Z M10 20V10H13V20Z M17 20V4H20V20Z',
  next: 'M7 4L15 12L7 20',
  wave: 'M2 12H7L10 4L14 20L17 12H22',
  medal: 'M5 3H19V8Q19 14 12 16Q5 14 5 8Z M5 5H1Q1 11 6 11 M19 5H23Q23 11 18 11 M12 16V21 M7 21H17',
  deflect: 'M2 18Q12 10 22 18 M4 21Q12 15 20 21 M2 4L12 12L20 4 M14 4H20V10',
  upgrade: 'M3 10L12 3L21 10 M3 16L12 9L21 16 M6 20L12 15L18 20',
  lance: 'M3 21L17 7 M4 14L9 9 M10 20L15 15 M17 2V6 M17 8V12 M12 7H16 M18 7H22',
  guard: 'M2 6L12 10L22 6L19 13L12 19L5 13Z M9 4L12 2L15 4L12 6Z M12 10V18',
  capacitor: 'M9 4H4V20H9 M15 4H20V20H15 M14 6L9 12H15L10 18',
  rebound: 'M12 22V15L3 6 M3 12V6H9 M12 15L21 6 M15 6H21V12',
  overdrive: 'M2 15L6 8H10L6 15Z M10 15L14 8H18L14 15Z M21 10L18 15',
  salvage: 'M3 8V14A9 9 0 0 0 21 14V8H16V14A4 4 0 0 1 8 14V8Z M12 2V7 M5 3L6 4 M19 3L18 4',
  nova: 'M12 7L17 12L12 17L7 12Z M12 2V4 M12 20V22 M2 12H4 M20 12H22 M4 4L6 6 M18 18L20 20 M20 4L18 6 M6 18L4 20',
  repair: 'M9 3H15V9H21V15H15V21H9V15H3V9H9Z',
  pierce: 'M4 16L16 4 M8 20L20 8 M5 10Q4 4 10 5 M14 19Q20 20 19 14',
  prism: 'M2 19L12 3L22 19Z M8 19L12 12L16 19 M12 3V7',
};

const paths = new Map();
export function icon(ctx, name, x, y, size, color = colors.cyan) {
  if (!paths.has(name)) paths.set(name, new Path2D(marks[name]));
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.25;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.stroke(paths.get(name));
  ctx.restore();
}
