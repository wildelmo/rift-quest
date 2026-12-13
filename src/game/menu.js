import * as THREE from 'three';
import { TextPanel } from '../engine/text.js';
import { colors as C, consoleFrame, display, label, plate, icon } from './instruments.js';
import { cardInset, drawLoadout, drawUpgradeChoices } from './loadout.js';

// A pointable in-headset menu: laser pointers come out of the controllers whenever the menu is
// open; pull the trigger on a button to choose it. Used for pause, title and end-of-game.

const PPM = 1500;
// Geometry, rendering and pointer hit zones share dimensions in metres.
const STANDARD = { width: 0.48, top: 0.088, row: 0.068, bottom: 0.02 };
const WITH_LOADOUT = { ...STANDARD, top: 0.168 };
const UPGRADE = { width: 0.84, top: 0.122, row: 0.177, bottom: 0.094 };

// Slider row layout, as fractions of the panel width: label on the left, bar on the right.
export const SLIDER_BAR = Object.freeze({ x0: 0.4, x1: 0.77 });
const SLIDER_LABEL_X = 0.065;
const SLIDER_PCT_X = 0.94;

/** Maps a horizontal panel coordinate (uv.x, 0..1) to a slider value, clamped to 0..1. */
export function sliderValueAt(u, bar = SLIDER_BAR) {
  const v = (u - bar.x0) / (bar.x1 - bar.x0);
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Whether a horizontal panel coordinate is on (or just beside) a slider's bar. */
export function onSliderBar(u, bar = SLIDER_BAR) {
  return u >= bar.x0 - 0.04 && u <= bar.x1 + 0.04;
}

function actionIcon(it) {
  if (it.danger) return 'exit';
  if (it.label.startsWith('GRIP')) return 'grip';
  if (it.label.startsWith('SOUND')) return it.label.endsWith('OFF') ? 'mute' : 'sound';
  if (it.label.startsWith('DIFFICULTY')) return 'levels';
  if (it.label.startsWith('RESTART')) return 'reset';
  return 'play';
}

// The desktop rig also has a virtual hand. Only the cursor should interact
// with panels, and a lifted finger should never leave a highlighted action.
function activePointer(game, ptr) {
  if (!game.hud.desktopCamera) return true;
  return ptr.hand === 'mouse' && (!game.options.touch || ptr.select || ptr.hold);
}

export class Menu {
  constructor(game) {
    this.game = game;
    this.items = [];
    this.title = '';
    this.hover = -1;
    this.visible = false;
    this.panel = null;
    this.drags = {}; // hand -> index of the slider that hand is dragging
    this.raycaster = new THREE.Raycaster();
    this.lasers = {};
    for (const hand of ['left', 'right', 'mouse']) {
      const geo = new THREE.CylinderGeometry(0.0012, 0.0012, 1, 6, 1, true);
      geo.translate(0, 0.5, 0);
      geo.rotateX(-Math.PI / 2); // along -Z
      const beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x66eaff, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }));
      beam.renderOrder = 50;
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.006, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, depthWrite: false, depthTest: false }));
      dot.renderOrder = 51;
      beam.visible = dot.visible = false;
      game.scene.add(beam, dot);
      this.lasers[hand] = { beam, dot };
    }
    this._fwd = new THREE.Vector3(0, 0, -1);
  }

  _ensurePanel(rows) {
    const { width, top, row, bottom } = this.layout;
    const height = top + rows * row + bottom;
    if (this.height === height && this.width === width) return;
    this.height = height;
    this.width = width;
    this.panel?.dispose();
    this.panel = new TextPanel(width, height, PPM, { depthTest: false, renderOrder: 45 });
    this.panel.opacity = 0;
    this.game.arena.add(this.panel.mesh);
  }

  /**
   * items: [{ label, action, disabled?, danger? }], sliders with get/set, or
   * a pair of upgrades with { type: 'upgrade', key, label, detail, action }.
   */
  show(title, items, where = 'center') {
    this.title = title;
    this.items = items;
    this.upgrade = items[0]?.type === 'upgrade';
    this.withLoadout = this.game.state === 'paused' && !!this.game.mods?.length;
    this.layout = this.upgrade ? UPGRADE : this.withLoadout ? WITH_LOADOUT : STANDARD;
    this._ensurePanel(items.length);
    this.side = where === 'side';
    this.game.hud.layout();
    this.visible = true;
    this.hover = -1;
    this.leftChoice = this.rightChoice = -1;
    this.drags = {};
    this._draw();
  }

  hide() {
    this.visible = false;
    this.drags = {};
    if (this.panel) this.panel.opacity = 0;
    for (const l of Object.values(this.lasers)) l.beam.visible = l.dot.visible = false;
  }

  _draw() {
    const p = this.panel;
    const { ctx, w, h } = p;
    p.clear();
    const pxRow = this.layout.row * PPM;
    const top = this.layout.top * PPM;
    if (this.upgrade) {
      drawUpgradeChoices(this, top, pxRow);
      p.commit();
      return;
    }
    const paused = this.game.state === 'paused';
    const accent = paused ? C.amber : C.cyan;
    consoleFrame(ctx, w, h, accent);
    const headingY = STANDARD.top * PPM * 0.54;
    let head = this.title;
    if (this.side && this.game.state !== 'title') {
      head = this.game.state === 'victory' && !this.game.stageIndex ? 'WHAT’S NEXT' : 'NEXT RUN';
    }
    icon(ctx, paused ? 'pause' : head === 'OPTIONS' ? 'tune' : 'next', 72, headingY, 60, accent);
    label(ctx, head, 128, headingY, 55, C.light, { font: display, weight: 900, fit: w * 0.74, spacing: 0.045 });
    if (paused && this.game.options.practice) {
      label(ctx, 'PRACTICE', w - 45, headingY, 37, C.amber, { align: 'right', fit: 202 });
    }
    if (this.withLoadout) {
      plate(ctx, 22, 129, w - 44, 109, 16, '#0d2234');
      drawLoadout(ctx, this.game.mods, 32, 131, w - 64, 105);
    }
    this.items.forEach((it, i) => {
      const y = top + i * pxRow;
      const cy = y + pxRow / 2;
      const hover = i === this.hover && !it.disabled;
      const slider = it.type === 'slider';
      const tint = it.danger ? C.warn : C.cyan;
      const primary = !slider && i === 0;
      const fill = hover && !slider ? tint : primary || hover ? '#12475c' : '#102638';
      const edge = hover || primary ? tint : it.danger ? '#965068' : '#305366';
      plate(ctx, 22, y + 5, w - 44, pxRow - 10, 15, fill, edge, hover ? 5 : 3);
      if (slider) {
        this._drawSlider(it, cy, hover);
        return;
      }
      const fg = it.disabled ? C.cool : hover ? C.ink : it.danger ? tint : C.light;
      const symbol = actionIcon(it);
      icon(ctx, symbol, 74, cy, 46, hover ? C.ink : tint);
      // Keep the action and its destination distinct, including at headset scale.
      const [action, value] = it.label.split(/: | \(/);
      const suffix = value?.replace(/\)$/, '');
      label(ctx, action, 124, cy, 45, fg, { fit: suffix ? 300 : 485 });
      if (suffix) label(ctx, suffix, w - 48, cy, 40, hover ? C.ink : C.cyan, { align: 'right', fit: 232 });
      else if (!it.danger && !it.disabled) icon(ctx, 'next', w - 66, cy, 34, hover ? C.ink : tint);
    });
    p.commit();
  }

  _drawSlider(it, cy, hover) {
    const { ctx, w } = this.panel;
    const v = Math.min(1, Math.max(0, it.get()));
    label(ctx, it.label, w * SLIDER_LABEL_X, cy, 41, it.disabled ? C.cool : C.light, { fit: w * 0.29 });
    const x0 = w * SLIDER_BAR.x0, x1 = w * SLIDER_BAR.x1;
    const xv = x0 + (x1 - x0) * v;
    ctx.fillStyle = '#436476';
    ctx.fillRect(x0, cy - 6, x1 - x0, 12);
    ctx.fillStyle = it.disabled ? C.cool : C.cyan;
    ctx.fillRect(x0, cy - 6, xv - x0, 12);
    // A solid thumb with a separate focus ring keeps the endpoints readable.
    ctx.beginPath();
    ctx.arc(xv, cy, 17, 0, Math.PI * 2);
    ctx.fillStyle = C.light;
    ctx.fill();
    if (hover) {
      ctx.beginPath();
      ctx.arc(xv, cy, 25, 0, Math.PI * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = C.cyan;
      ctx.stroke();
    }
    label(ctx, `${Math.round(v * 100)}%`, w * SLIDER_PCT_X, cy, 37, C.light, { align: 'right', fit: 101 });
  }

  /** Moves slider i to the panel coordinate u; ticks every 10% so it can be felt. */
  _setSlider(i, u, hand) {
    const it = this.items[i];
    const v = Math.round(sliderValueAt(u) * 100) / 100;
    const prev = it.get();
    if (v === prev) return false;
    it.set(v);
    if (Math.floor(v * 10 + 1e-6) !== Math.floor(prev * 10 + 1e-6)) {
      this.game.input.haptic(hand, 0.2, 10);
      this.game.sfx.play('ui', null, { vol: 0.3, minGap: 0.07 });
    }
    return true;
  }

  /** World position of the centre of item i (used by automated tests). */
  itemWorldPos(i, out = new THREE.Vector3()) {
    const { top, row } = this.layout;
    out.set(0, this.height / 2 - top - row * (i + 0.5), 0);
    return this.panel.mesh.localToWorld(out);
  }

  /** Which item a world-space panel hit lands on. */
  _itemAt(uv) {
    const { top, row } = this.layout;
    const offset = (1 - uv.y) * this.height - top;
    const index = Math.floor(offset / row);
    if (index < 0 || index >= this.items.length) return -1;
    if (this.upgrade) {
      const local = offset - index * row;
      // A click on the gap between the two cards must not spend the reward.
      if (Math.min(local, row - local) * PPM < cardInset.y) return -1;
      if (Math.min(uv.x, 1 - uv.x) * this.panel.w < cardInset.x) return -1;
    }
    return index;
  }

  /**
   * pointers: [{ hand, origin: Vector3 (world), quaternion (world), select: bool (edge), hold: bool }]
   * Sliders follow a pointer whose trigger is held on them. Returns true when a button was chosen.
   */
  update(dt, pointers) {
    if (!this.visible) return false;
    this.panel.opacity = Math.min(1, (this.panel.material.opacity || 0) + dt * 6);
    let hover = -1, hoveringHand = null, chosen = null, chooser = null, changed = false;
    let left = -1, right = -1;
    const seen = new Set();
    for (const ptr of pointers) {
      if (!activePointer(this.game, ptr)) continue;
      const laser = this.lasers[ptr.hand];
      if (!laser) continue;
      seen.add(ptr.hand);
      const dir = this._fwd.set(0, 0, -1).applyQuaternion(ptr.quaternion);
      this.raycaster.set(ptr.origin, dir);
      const hit = this.raycaster.intersectObject(this.panel.mesh, false)[0];
      if (ptr.hand !== 'mouse') {
        // The shared pointer must also terminate on the difficulty buttons.
        const bar = this.game.diffBar;
        const target = hit || (bar.visible && this.raycaster.intersectObject(bar.panel.mesh, false)[0]);
        laser.beam.visible = true;
        laser.beam.position.copy(ptr.origin);
        laser.beam.quaternion.copy(ptr.quaternion);
        laser.beam.scale.set(1, 1, target ? target.distance : 0.6);
        laser.dot.visible = !!target;
        if (target) laser.dot.position.copy(target.point);
      }
      const pressed = ptr.select || ptr.hold;
      let drag = this.drags[ptr.hand];
      if (drag !== undefined && !pressed) { delete this.drags[ptr.hand]; drag = undefined; }
      if (hit) {
        const idx = this._itemAt(hit.uv);
        if (drag !== undefined) {
          // keep following the trigger even if the ray drifts off the row
          hover = drag;
          changed = this._setSlider(drag, hit.uv.x, ptr.hand) || changed;
        } else if (idx >= 0) {
          hover = idx;
          hoveringHand = ptr.hand;
          if (ptr.hand === 'left') left = idx;
          if (ptr.hand === 'right') right = idx;
          const it = this.items[idx];
          if (it.disabled) { /* nothing */ } else if (it.type === 'slider') {
            // A trigger held from combat must not move a slider on pause.
            if (ptr.select && onSliderBar(hit.uv.x)) {
              this.drags[ptr.hand] = idx;
              changed = this._setSlider(idx, hit.uv.x, ptr.hand) || changed;
            }
          } else if (ptr.select) { chosen = it; chooser = ptr.hand; }
        }
      }
    }
    for (const [hand, l] of Object.entries(this.lasers)) if (!seen.has(hand)) l.beam.visible = l.dot.visible = false;
    for (const hand of Object.keys(this.drags)) if (!seen.has(hand)) delete this.drags[hand];
    // Each hand can point to a different upgrade. Keep both targets visible
    // even when a stationary controller is processed after the moving one.
    if (this.upgrade && (left !== this.leftChoice || right !== this.rightChoice)) {
      if (left >= 0 && left !== this.leftChoice) this.game.input.haptic('left', 0.15, 12);
      if (right >= 0 && right !== this.rightChoice) this.game.input.haptic('right', 0.15, 12);
      this.leftChoice = left;
      this.rightChoice = right;
      changed = true;
    }
    if (changed && hover === this.hover) this._draw();
    if (hover !== this.hover) {
      this.hover = hover;
      this._draw();
      if (hover >= 0) {
        this.game.sfx.play('ui', null, { vol: 0.35, minGap: 0.04 });
        if (hoveringHand && !this.upgrade) this.game.input.haptic(hoveringHand, 0.15, 12);
      }
    }
    if (chosen) {
      this.game.sfx.play('grab', null, { vol: 0.8 });
      this.game.input.haptic(chooser, 0.5, 40);
      chosen.action(chooser);
      return true;
    }
    return false;
  }
}

/**
 * A row of big choice buttons (used for EASY / NORMAL / HARD under the title). Point and pull
 * the trigger to choose; the current choice stays lit.
 */
export class ChoiceBar {
  constructor(game, { width = 0.46, height = 0.075 } = {}) {
    this.game = game;
    this.width = width;
    this.height = height;
    this.choices = [];
    this.current = '';
    this.hover = -1;
    this.visible = false;
    this.panel = new TextPanel(width, height, 1700, { depthTest: false, renderOrder: 45 });
    this.panel.opacity = 0;
    game.arena.add(this.panel.mesh);
    this.raycaster = new THREE.Raycaster();
    this._fwd = new THREE.Vector3();
  }

  /** choices: [{ key, label, sub }], onPick(key) */
  show(choices, current, onPick, pos) {
    this.choices = choices;
    this.current = current;
    this.onPick = onPick;
    this.position = pos;
    this.game.hud.layout();
    this.visible = true;
    this.hover = -1;
    this._draw();
  }

  hide() {
    this.visible = false;
    this.panel.opacity = 0;
  }

  /** World position of choice i (used by automated tests). */
  itemWorldPos(i, out = new THREE.Vector3()) {
    const n = this.choices.length;
    out.set((-0.5 + (i + 0.5) / n) * this.width, 0, 0);
    return this.panel.mesh.localToWorld(out);
  }

  setCurrent(key) {
    this.current = key;
    if (this.visible) this._draw();
  }

  _draw() {
    const p = this.panel;
    const { ctx, w, h } = p;
    p.clear();
    const n = this.choices.length;
    const cell = w / n;
    this.choices.forEach((c, i) => {
      const x = i * cell + 6, bw = cell - 12;
      const selected = c.key === this.current;
      const hover = i === this.hover;
      const fg = selected ? C.ink : C.light;
      plate(ctx, x, 6, bw, h - 12, 22,
        selected ? C.cyan : hover ? '#164057' : '#071a2a',
        hover ? '#ffffff' : selected ? C.cyan : C.edge, hover ? 8 : 4);
      // The check mark distinguishes the saved selection even without colour.
      if (selected) icon(ctx, 'check', x + 40, h * 0.38, 48, C.ink);
      label(ctx, c.label, x + bw / 2 + (selected ? 26 : 0), h * 0.38, 55, fg, {
        align: 'center', fit: bw - (selected ? 104 : 30), spacing: 0.04,
      });
      if (c.sub) label(ctx, c.sub, x + bw / 2, h * 0.75, 35, selected ? '#0b3347' : C.text, {
        align: 'center', fit: bw - 24, spacing: 0,
      });
    });
    p.commit();
  }

  /** pointers: [{ hand, origin, quaternion, select }]. Returns true when a choice was made. */
  update(dt, pointers) {
    if (!this.visible) return false;
    this.panel.opacity = Math.min(1, (this.panel.material.opacity || 0) + dt * 6);
    let hover = -1, hoveringHand = null, picked = -1, picker = null;
    for (const ptr of pointers) {
      if (!activePointer(this.game, ptr)) continue;
      this._fwd.set(0, 0, -1).applyQuaternion(ptr.quaternion);
      this.raycaster.set(ptr.origin, this._fwd);
      const hit = this.raycaster.intersectObject(this.panel.mesh, false)[0];
      if (!hit || !hit.uv) continue;
      const i = Math.min(this.choices.length - 1, Math.floor(hit.uv.x * this.choices.length));
      hover = i;
      hoveringHand = ptr.hand;
      if (ptr.select) { picked = i; picker = ptr.hand; }
    }
    if (hover !== this.hover) {
      this.hover = hover;
      this._draw();
      if (hover >= 0) {
        this.game.sfx.play('ui', null, { vol: 0.35, minGap: 0.04 });
        if (hoveringHand) this.game.input.haptic(hoveringHand, 0.15, 12);
      }
    }
    if (picked >= 0) {
      const c = this.choices[picked];
      this.current = c.key;
      this._draw();
      this.game.sfx.play('grab', null, { vol: 0.8 });
      this.game.input.haptic(picker, 0.5, 40);
      this.onPick && this.onPick(c.key);
      return true;
    }
    return false;
  }
}
