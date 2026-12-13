import { colors as C, consoleFrame, display, icon, label, plate } from './instruments.js';
import { MODS } from './mods.js';

// Match the glyph on a choice to its smaller counterpart on the pause and
// results displays. Use short labels only where all five slots have to fit.
const styles = {
  lance: [C.cyan, 'LANCE'], guard: [C.amber, 'GUARD'],
  capacitor: [C.mint, 'CAP'], rebound: [C.pink, 'REBOUND'],
  overdrive: [C.amber, 'DRIVE'], salvage: [C.cyan, 'SALVAGE'],
  nova: [C.pink, 'NOVA'], repair: [C.mint, 'REPAIR'],
  pierce: [C.cyan, 'PHASE'], prism: ['#ccaeff', 'PRISM'],
};
export const cardInset = { x: 33, y: 12 };

export function drawLoadout(ctx, mods, x, y, w, h) {
  const slot = w / mods.length;
  const size = Math.min(h * 0.38, slot * 0.27);
  const fit = slot * 0.86;
  mods.forEach((key, i) => {
    const [color, short] = styles[key];
    const name = MODS[key].label;
    const left = x + i * slot;
    if (i) {
      ctx.fillStyle = C.edge;
      ctx.fillRect(left - 1, y + h * 0.18, 2, h * 0.64);
    }
    icon(ctx, key, left + slot / 2, y + h * 0.29, h * 0.44, color);
    label(ctx, name.length * size * 0.65 > fit ? short : name,
      left + slot / 2, y + h * 0.78, size, C.light,
      { align: 'center', fit, spacing: 0.02 });
  });
}

function drawInsignia(ctx, x, y, key, tint, hover) {
  // Broken orbital rings, with four pairs of short registration marks.
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 14, 0, 0, 132);
  glow.addColorStop(0, tint + (hover ? '64' : '42'));
  glow.addColorStop(0.72, tint + '10');
  glow.addColorStop(1, tint + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(-132, -132, 264, 264);
  ctx.strokeStyle = tint;
  ctx.lineWidth = 4;
  for (let i = 0; i < 4; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.arc(0, 0, 91, 0.1, Math.PI / 2 - 0.1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(89, 0);
    ctx.lineTo(106, 0);
    ctx.moveTo(107, 10);
    ctx.lineTo(114, 11);
    ctx.stroke();
  }
  ctx.restore();
  icon(ctx, key, x, y, 120, tint);
}

function drawDetail(ctx, text, x, y, width) {
  // Split longer descriptions on a word boundary near the midpoint. Leave
  // the canvas fit guard in place for fallback fonts and unusually long words.
  const opts = { fit: width, spacing: 0.01 };
  if (text.length < 35 || !text.includes(' ')) {
    label(ctx, text, x, y, 50, C.light, opts);
    return;
  }
  const mid = text.length / 2;
  const a = text.lastIndexOf(' ', mid);
  const b = text.indexOf(' ', mid);
  const split = b < 0 || (a > 0 && mid - a < b - mid) ? a : b;
  label(ctx, text.slice(0, split), x, y - 27, 48, C.light, opts);
  label(ctx, text.slice(split + 1), x, y + 27, 48, C.light, opts);
}

export function drawUpgradeChoices(menu, top, row) {
  const { ctx, w, h } = menu.panel;
  const g = menu.game;
  const prompt = !g.hud.desktopCamera ? 'Aim at a card and pull the trigger' :
    g.options.touch ? 'Tap a card to equip it' : 'Click a card to equip it';
  consoleFrame(ctx, w, h, C.amber);
  icon(ctx, 'upgrade', 97, 90, 100, C.amber);
  label(ctx, menu.title, 183, 64, 66, C.light,
    { font: display, weight: 900, spacing: 0.02, fit: w - 484 });
  label(ctx, prompt, 183, 132, 43, C.amber, { fit: w - 480 });
  label(ctx, `STAGE ${String(g.stageIndex + 1).padStart(2, '0')}`, w - 57, 65, 34, C.cool,
    { align: 'right', spacing: 0.1 });
  label(ctx, g.waveLabel, w - 57, 124, 48, C.light,
    { align: 'right', fit: 232 });
  menu.items.forEach((item, i) => {
    const left = menu.leftChoice === i;
    const right = menu.rightChoice === i;
    const hover = menu.hover === i || left || right;
    const [tint] = styles[item.key];
    const y = top + row * i;
    const cy = y + row / 2;
    const gradient = ctx.createLinearGradient(0, 0, w, 0);
    gradient.addColorStop(0, tint + (hover ? '48' : '25'));
    gradient.addColorStop(0.25, hover ? '#15394e' : '#0e2638');
    gradient.addColorStop(1, hover ? '#15465d' : '#102132');
    plate(ctx, cardInset.x, y + cardInset.y, w - 2 * cardInset.x, row - 2 * cardInset.y,
      40, gradient, hover ? tint : C.edge, hover ? 7 : 3);
    drawInsignia(ctx, 172, cy, item.key, tint, hover);
    label(ctx, item.label, 318, cy - 55, 57, tint, {
      font: display, weight: 900, spacing: 0.035, fit: w - 455,
    });
    drawDetail(ctx, item.detail, 318, cy + 38, w - 455);
    if (hover) plate(ctx, w - 114, cy - 46, 80, 92, 15, tint);
    if (left || right) {
      label(ctx, left && right ? 'LR' : left ? 'L' : 'R', w - 73, cy, 55, C.ink, { align: 'center', fit: 69 });
    } else icon(ctx, 'next', w - 73, cy, 61, hover ? C.ink : tint);
  });

  const y = top + row * menu.items.length;
  if (g.mods?.length) {
    label(ctx, 'INSTALLED', 59, (y + h) / 2, 38, C.cool, { spacing: 0.07 });
    drawLoadout(ctx, g.mods, 309, y + 6, w - 353, h - y - 24);
  } else {
    label(ctx, 'Keep your upgrades for the rest of this run', w / 2, (y + h) / 2, 44, C.text, { align: 'center' });
  }
}
