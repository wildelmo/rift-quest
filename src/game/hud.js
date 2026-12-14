import * as THREE from 'three';
import { TextPanel, LabelCache, FONT } from '../engine/text.js';
import { clamp } from '../engine/math.js';
import { GUIDE_ANGLE } from './boss.js';
import { colors as C, consoleFrame, display, label, plate, icon } from './instruments.js';
import { drawLoadout } from './loadout.js';

const fmt = (n) => Math.floor(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const heading = { font: display, weight: 900 };
const center = { align: 'center' };
const right = { align: 'right' };
const numbers = { font: 'ui-monospace, monospace', spacing: 0 };
const stageName = g => g.options.drill ? 'DEFLECT' : g.world.name.toUpperCase();

function pulseStatus(d) {
  if (d.active) return 'ACTIVE';
  if (d.ready) return 'READY';
  return Math.floor(clamp(d.charge, 0, 1) * 100) + '%';
}

function drawPulse(ctx, d, status, x, y, width, wrist = false) {
  const tint = d.active ? C.light : d.ready ? C.mint : C.amber;
  const fraction = d.active || d.ready ? 1 : clamp(d.charge, 0, 1);
  icon(ctx, 'deflect', x + 31, y + 32, 59, tint);
  if (wrist) {
    label(ctx, status, x + width - 4, y + 29, 41, tint, { ...right, spacing: 0.07 });
  } else {
    label(ctx, d.game.boss?.wing ? 'WINGMAN' : 'DEFLECT', x + 75, y + 14, 31, C.text, { fit: width - 74 });
    label(ctx, status, x + 75, y + 56, 39, tint, { fit: width - 74 });
  }
  const barY = y + (wrist ? 62 : 80);
  ctx.fillStyle = '#2a465c';
  ctx.fillRect(x, barY, width, 11);
  ctx.fillStyle = tint;
  ctx.fillRect(x, barY, width * fraction, 11);
  ctx.fillStyle = C.ink;
  for (let i = 1; i < 10; i++) ctx.fillRect(x + i * width / 10 - 2, barY, 4, 11);
}

export class Hud {
  constructor(game) {
    this.game = game;
    this.root = new THREE.Group();
    game.arena.add(this.root);
    this.labels = new LabelCache(64);
    this.desktopCamera = null;

    // World-locked surfaces in XR. The desktop rig uses the same meshes and
    // pointer targets, arranged for its narrower field of view.
    const surface = (width, height, density, renderOrder) => {
      const p = new TextPanel(width, height, density, { depthTest: false, renderOrder });
      p.opacity = 0;
      this.root.add(p.mesh);
      return p;
    };
    this.strip = surface(0.96, 0.104, 1250, 32);
    this.bossBar = surface(0.78, 0.076, 1250, 32);
    this.banner = surface(0.82, 0.165, 1250, 33);
    this.hint = surface(0.7, 0.068, 1250, 34);
    this.readouts = [this.strip, this.bossBar, this.banner, this.hint].map(panel => ({
      panel, overlayOrder: panel.mesh.renderOrder,
    }));
    this.panel = surface(0.75, 0.50, 1440, 35);
    this.medal = surface(0.75, 0.08, 1250, 35);
    this.reticle = surface(0.22, 0.22, 1000, 31);
    this.guide = surface(1, 1, 320, 9);
    this.guide.material.depthTest = true;
    this._drawReticle();
    this.screenPos = new THREE.Vector3();
    this.stripTimer = 0;
    this.bossShown = 0;
    this.bannerData = null;
    this.panelTarget = 0;
    this.panelKind = null;
    this.hintDur = 0;

    this.wrist = new TextPanel(0.122, 0.08, 2600, { renderOrder: 36 });
    this.wrist.opacity = 0;
    game.scene.add(this.wrist.mesh);
    this.popups = [];
    this.popupPool = [];
    this.layout();

    // A first launch can paint before our local fonts have finished loading.
    document.fonts?.ready.then(() => {
      if (this.panelTarget) this._drawPanel();
      if (game.menu?.visible) game.menu._draw();
      if (game.diffBar?.visible) game.diffBar._draw();
      this.stripState = this.bossBarState = this.wristState = '';
    });
  }

  setDesktopCamera(camera) {
    this.desktopCamera = camera;
    this.layout();
  }

  retilt() {
    this.layout();
  }

  layout() {
    const { menu, diffBar, arena } = this.game;
    const camera = this.desktopCamera;
    // Neither the shield nor the readouts write depth. Give them the same
    // XR render order so Three sorts them back to front as the hand moves.
    for (const { panel, overlayOrder } of this.readouts) {
      panel.material.depthTest = !camera;
      panel.mesh.renderOrder = camera ? overlayOrder : this.game.ship.shieldMesh.renderOrder;
    }
    if (!camera) {
      // Keep the interactive panels roughly 1.1 m from the reference head.
      // Only the wrist readout moves with a controller.
      const eye = arena.localToWorld(new THREE.Vector3(0, 0.27, 0.4));
      const place = (p, x, y, z) => {
        p.setScreenAligned(false);
        p.mesh.scale.setScalar(1);
        p.mesh.position.set(x, y, z);
        p.mesh.lookAt(eye);
        p.mesh.updateMatrixWorld();
      };
      place(this.medal, -0.09, -0.115, -0.72);
      place(this.panel, -0.09, 0.22, -0.72);
      place(this.strip, 0, -0.32, -0.66);
      place(this.hint, 0, -0.18, -0.66);
      place(this.bossBar, 0, 0.65, -0.95);
      place(this.banner, 0, 0.48, -0.92);
      if (diffBar?.position) place(diffBar.panel, -0.09, diffBar.position[1], -0.72);
      if (menu?.panel) {
        if (menu.side) place(menu.panel, 0.58, 0.16, -0.55);
        else place(menu.panel, 0, 0.16, -0.7);
      }
      return;
    }

    // Place a plane parallel to the desktop camera. Units are fractions of the
    // viewport height, with the origin at top centre. No second scene/pass.
    camera.updateMatrixWorld();
    const aspect = this.aspect = camera.aspect;
    const scale = 2 / (this.projectionY = camera.projectionMatrix.elements[5]);
    const dock = (p, x, y, width) => {
      p.setScreenAligned(true);
      const mesh = p.mesh;
      mesh.position.set(x * scale, (0.5 - y) * scale, -1);
      mesh.parent.worldToLocal(camera.localToWorld(mesh.position));
      mesh.parent.getWorldQuaternion(mesh.quaternion).invert().multiply(camera.quaternion);
      mesh.scale.setScalar(width * scale / mesh.geometry.parameters.width);
      mesh.updateMatrixWorld();
    };
    const narrow = aspect < 1;
    const gap = 0.108;
    const leftWidth = narrow ? Math.min(0.52, aspect * 0.92) : Math.min(0.72, aspect * 0.46 - gap);
    const x = narrow ? 0 : -gap - leftWidth / 2;
    const top = narrow ? 0.095 : 0.46 - leftWidth * 0.43;
    const touch = this.game.options.touch;
    const title = this.panelKind === 'title';
    const panelY = title || narrow ? top + leftWidth / 3 : 0.46;
    dock(this.panel, x, panelY, leftWidth);
    dock(this.medal, x, panelY + leftWidth * 0.4 + 0.01, leftWidth);
    dock(this.reticle, 0, 0, 0.181);
    if (diffBar) dock(diffBar.panel, x, top + leftWidth * 0.75 + 0.012, leftWidth);
    if (menu?.panel) {
      // Leave the Exit row clear of the ship's initial grab point on pause.
      if (menu.upgrade) dock(menu.panel, 0, 0.5, Math.min(1.07, aspect * 0.94));
      else if (!menu.side) dock(menu.panel, 0, 0.47, Math.min(menu.withLoadout ? 0.54 : 0.57, aspect * 0.85));
      else if (narrow) {
        // Place options below the idle ship so the entire silhouette stays clickable.
        const width = Math.min(title ? (touch ? 0.31 : 0.265) : 0.36, aspect * 0.88);
        dock(menu.panel, 0, title ? (touch ? 0.852 : 0.823) : 0.723, width);
      } else {
        const width = Math.min(0.57, leftWidth);
        const { height, width: base } = menu.panel.mesh.geometry.parameters;
        dock(menu.panel, leftWidth + gap - width / 2, title ? top + width * height / base / 2 : 0.46, width);
      }
    }
    // Touch action buttons occupy the bottom edge. Keep the status readouts
    // clear of the thumb zones in portrait and short landscape viewports.
    this.paused = this.game.state === 'paused';
    const touchInset = touch && !this.paused ? Math.max(narrow ? 0.09 : 0.12, 46 / window.innerHeight) : 0;
    this.stripY = 1 - touchInset - 0.028 - Math.min(0.066, aspect * 0.06);
    this.hintY = touch ? 0.31 : this.stripY - Math.min(0.117, aspect * 0.11 + 0.02);
    dock(this.strip, 0, this.stripY, Math.min(1.2, aspect * 0.96));
    dock(this.bossBar, 0, 0.065, Math.min(0.79, aspect * 0.94));
    dock(this.banner, 0, 0.19, Math.min(0.69, aspect * 0.9));
    dock(this.hint, 0, this.hintY, Math.min(0.65, aspect * 0.94));
  }

  showPanel(kind, data = {}) {
    this.medalIndex = -1;
    this.medalTime = 0;
    this.panelKind = kind;
    this.panelData = data;
    this.panelTarget = 1;
    this.bannerData = null;
    this.hintDur = 0;
    this.layout();
    this._drawPanel();
  }

  hidePanel() {
    this.panelTarget = 0;
  }

  _drawPanel() {
    this.panel.clear();
    if (this.panelKind === 'title') this._drawTitle();
    else this._drawResults(this.panelKind === 'results');
    this.panel.commit();
  }

  _drawTitle() {
    const { ctx, w, h } = this.panel;
    const { practice, wave = 0 } = this.game.options;
    const best = this.panelData.hiScore;
    const desk = this.desktopCamera;
    const touch = desk && this.game.options.touch;
    consoleFrame(ctx, w, h);
    // Reuse the launcher wordmark paths without another image request.
    const mark = document.getElementById('rift-mark');
    if (mark) {
      ctx.save();
      ctx.translate(52, 46);
      ctx.scale(0.94, 0.94);
      const chrome = ctx.createLinearGradient(0, 0, 0, mark.viewBox.baseVal.height);
      chrome.addColorStop(0, '#ffffff');
      chrome.addColorStop(1, '#b1d7ef');
      ctx.fillStyle = chrome;
      const group = mark.querySelector('g');
      for (const transform of group.transform.baseVal) {
        const { a, b, c, d, e, f } = transform.matrix;
        ctx.transform(a, b, c, d, e, f);
      }
      for (const path of group.querySelectorAll('path')) ctx.fill(new Path2D(path.getAttribute('d')), 'evenodd');
      ctx.restore();
    } else label(ctx, 'RIFT', 52, 100, 134, C.light, heading);
    const stage = `STAGE ${String(this.game.stageIndex + 1).padStart(2, '0')}`;
    const boss = practice && wave >= this.game.waves.length;
    const phases = this.game.world.phases.map(p => p.name.toUpperCase());
    const entry = boss ? phases[this.game.options.phase || 0] : `WAVE ${wave + 1}`;
    const mode = this.game.options.drill ? 'PRACTICE / DRILL' : practice ? `PRACTICE / ${entry}` : stage;
    label(ctx, mode, w - 52, 65, 36, C.amber, { ...right, fit: 459, spacing: 0.1 });
    const target = boss ? this.game.bossName : stageName(this.game);
    label(ctx, target, w - 52, 125, 54, C.light, { ...heading, ...right, fit: 465 });

    plate(ctx, 32, 193, w - 64, 170, 22, '#154259');
    ctx.fillStyle = C.cyan;
    ctx.fillRect(32, 193, 8, 148);
    icon(ctx, 'ship', 120, 275, 100);
    label(ctx, touch ? 'TAP THE SHIP' : desk ? 'CLICK THE SHIP' : 'GRAB THE SHIP', 205, 248, 66, C.light, { ...heading, fit: 808 });
    label(ctx, touch ? 'Drag to fly and fire' : desk ? 'Move the mouse to fly' : 'Hold the grip to fly with either hand', 205, 316, 43, C.cyan, { fit: 800 });

    const controls = touch ? [
      ['DRAG', 'Move and fire'], ['LIFT', 'Stop firing'], ['DEFLECT', 'Reflect shots'],
      ['BOMB', 'Singularity bomb'], ['PAUSE', 'Open menu'],
    ] : desk ? [
      ['HOLD CLICK', 'Fire'], ['WHEEL', 'Adjust depth'], ['SHIFT', 'Tap to deflect'],
      ['SPACE', 'Singularity bomb'], ['ESC', 'Pause or resume'],
    ] : [
      ['TRIGGER', 'Hold to fire'], ['OTHER TRIGGER', 'Tap to deflect'], ['A / X', 'Singularity bomb'],
      ['B / Y', 'Open menu'], ['RELEASE GRIP', 'Pause'],
    ];
    controls.forEach(([key, action], i) => {
      const y = 397 + i * 53;
      label(ctx, key, 54, y, 40, C.text, { fit: 372, spacing: 0.05 });
      label(ctx, action, 460, y, 44, C.light, { fit: 556 });
    });
    ctx.fillStyle = C.edge;
    ctx.fillRect(48, 648, w - 96, 3);
    label(ctx, 'DIFFICULTY', 52, 684, 38, C.cyan, { spacing: 0.12 });
    const info = practice ? 'Score tracking off' : best ? `BEST  ${fmt(best)}` : touch ? 'Tap to select' : desk ? 'Click to select' : 'Point and pull trigger';
    label(ctx, info, w - 52, 684, 38, C.text, right);
  }

  _drawReticle() {
    // Short sight marks around the idle ship identify the desktop grab target.
    const { ctx, w } = this.reticle;
    ctx.save();
    ctx.translate(w / 2, w / 2);
    for (let side = 0; side < 2; side++) {
      ctx.rotate(Math.PI);
      ctx.beginPath();
      ctx.arc(0, 0, 95, -0.58, 0.58);
      ctx.lineWidth = 5;
      ctx.strokeStyle = C.cyan;
      ctx.stroke();
      ctx.fillStyle = C.amber;
      ctx.fillRect(87, -3, 20, 6);
      ctx.fillStyle = C.cyan;
      for (let i = -1; i <= 1; i++) ctx.fillRect(i * 13 - 3, 82, 6, i ? 7 : 14);
    }
    ctx.restore();
    this.reticle.commit();
  }

  _showMedals(dt) {
    const { newMedals, mods } = this.game;
    const p = this.medal;
    const medalCount = newMedals?.length || 0;
    const count = medalCount + (mods?.length ? 1 : 0);
    if (!this.panelTarget || this.panelKind === 'title' || !count) {
      p.opacity = 0;
      return;
    }
    this.medalTime += dt;
    const index = Math.floor(this.medalTime / 3) % count;
    p.opacity = this.panel.material.opacity;
    if (index === this.medalIndex) return;
    this.medalIndex = index;
    const { ctx, w, h } = p;
    p.clear();
    if (index === medalCount) {
      consoleFrame(ctx, w, h);
      drawLoadout(ctx, mods, 18, 7, w - 36, h - 14);
    } else {
      consoleFrame(ctx, w, h, C.amber);
      icon(ctx, 'medal', 62, h / 2, 57, C.amber);
      const rank = medalCount > 1 ? ` ${index + 1}/${medalCount}` : '';
      label(ctx, `MEDAL${rank}`, 112, h / 2, 42, C.amber, { fit: 254 });
      label(ctx, newMedals[index], w - 38, h / 2, 46, C.light, { ...right, fit: 503 });
    }
    p.commit();
  }

  _drawResults(win) {
    const { ctx, w, h } = this.panel;
    const { score, newHigh, rows } = this.panelData;
    const { runBest, options } = this.game;
    const accent = win ? C.amber : C.warn;
    consoleFrame(ctx, w, h, accent);
    icon(ctx, win ? 'medal' : 'alert', 94, 90, 92, accent);
    const stage = options.drill ? 'PRACTICE' : `STAGE ${String(this.game.stageIndex + 1).padStart(2, '0')}`;
    const outcome = options.drill ? 'DRILL COMPLETE' : win ? (this.game.following ? 'STAGE CLEAR' : 'RUN CLEAR') : 'GAME OVER';
    label(ctx, stage + '  /  ' + stageName(this.game), 178, 45, 35, accent, { spacing: 0.1 });
    label(ctx, outcome, 178, 111, 78, C.light, { ...heading, fit: 840 });
    plate(ctx, 34, 171, w - 68, 130, 22, '#122f44');
    label(ctx, fmt(score), 60, 238, 86, C.light, { ...numbers, fit: 495 });
    const result = options.practice ? 'PRACTICE' : newHigh ? 'NEW BEST' : 'BEST';
    label(ctx, result, w - 60, 213, 40, accent, { ...right, spacing: 0.09 });
    const comparison = newHigh ? (runBest ? `+${fmt(score - runBest)}` : 'First record') : fmt(this.game.hiScore);
    label(ctx, options.practice ? 'Score tracking off' : comparison, w - 60, 263, 39, C.text, right);

    const step = win ? 52 : 90;
    rows.forEach(([key, value], i) => {
      const y = (win ? 344 : 380) + i * step;
      label(ctx, key, 60, y, 39, C.text, { fit: 410 });
      label(ctx, value, w - 60, y, 43, C.light, { ...right, fit: 515 });
    });
    ctx.fillStyle = C.edge;
    ctx.fillRect(48, 644, w - 96, 3);
    const prompt = this.desktopCamera ? (options.touch ? 'Tap an option to continue' : 'Click an option to continue') : 'Point at an option and pull the trigger';
    label(ctx, prompt, w / 2, 680, 36, C.cyan, center);
  }

  // Paint once per event. Animate the quad rather than uploading a flashing
  // warning texture every frame. The warning shape stays legible without colour.
  showBanner(title, subtitle = '', style = 'wave', duration = 2.6) {
    this.bannerT = 0;
    this.bannerDur = duration;
    this.bannerData = title || subtitle;
    if (!this.bannerData) return;
    const p = this.banner;
    const { ctx, w, h } = p;
    const solar = this.game.stageIndex === 1;
    const accent = { warning: C.warn, boss: solar ? C.amber : C.pink, clear: C.amber }[style] || C.cyan;
    const mark = { warning: 'alert', boss: solar ? 'nova' : 'drone', clear: 'check' }[style] || 'wave';
    p.clear();
    consoleFrame(ctx, w, h, accent);
    icon(ctx, mark, 84, h / 2, 92, accent);
    label(ctx, title, 166, subtitle ? h * 0.37 : h / 2, 79, C.light, { ...heading, fit: w - 215, spacing: 0.045 });
    if (subtitle) label(ctx, subtitle, 166, h * 0.76, 43, accent, { fit: w - 210 });
    p.commit();
  }

  showHint(text, duration = 3) {
    this.hintT = 0;
    this.hintDur = duration;
    if (this.desktopCamera) {
      const touch = this.game.options.touch;
      text = text.replace('HOLD TRIGGER TO FIRE', touch ? 'DRAG TO FLY AND FIRE' : 'HOLD LEFT CLICK TO FIRE')
        .replace('A / X', touch ? 'BOMB' : 'SPACE');
    }
    const p = this.hint;
    const { ctx, w, h } = p;
    p.clear();
    const [title, detail] = text.split(/\s+—\s+/);
    consoleFrame(ctx, w, h);
    if (detail) {
      // Split longer upgrade hints into two lines to preserve angular size.
      label(ctx, title, w / 2, 24, 35, C.cyan, { ...center, fit: w - 80 });
      label(ctx, detail, w / 2, 61, 35, C.light, { ...center, fit: w - 80 });
    } else {
      label(ctx, text, w / 2, h / 2, 41, C.light, { ...center, fit: w - 76 });
    }
    p.commit();
  }

  popup(text, pos, color = '#ffffff', glow = '#ff3df0', scale = 1) {
    let s = this.popupPool.pop();
    if (!s) {
      s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      s.renderOrder = 31;
    }
    s.material.map = this.labels.get(text, color, glow);
    s.material.opacity = 1;
    s.position.copy(pos);
    s.userData.t = 0;
    s.userData.scale = 0.022 * scale;
    this.root.add(s);
    this.popups.push(s);
  }


  _drawStrip() {
    const g = this.game;
    const ship = g.ship;
    const deflect = pulseStatus(g.deflector);
    const chain = g.chain > 0 ? Math.ceil(clamp(g.chainTimer / 1.4, 0, 1) * 7) : 0;
    const boosted = ship.weaponBoost > 0, drones = ship.droneBoost > 0;
    const st = `${boosted}|${drones}|${Math.floor(g.score)}|${ship.lives}|${ship.bombs}|${ship.level}|${ship.weapon}|${ship.optionCount}|${ship.shield}|${g.chainMult}|${chain}|${g.waveLabel}|${g.options.practice}|${g.stageIndex}|${deflect}|${!!g.boss?.wing}`;
    if (st === this.stripState) return;
    this.stripState = st;
    const p = this.strip;
    const { ctx, w, h } = p;
    p.clear();
    consoleFrame(ctx, w, h);
    const wave = g.waveLabel || stageName(g);
    const prefix = g.options.practice ? 'PRACTICE' : `STAGE ${g.stageIndex + 1}`;
    label(ctx, `${prefix} / ${wave}`, 30, 39, 30, C.cyan, { fit: 250 });
    label(ctx, fmt(g.score), 30, 87, 55, C.light, { ...numbers, fit: 254 });
    const multColor = chain ? C.amber : C.cool;
    label(ctx, `×${g.chainMult}`, 353, 56, 54, multColor, center);
    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = i < chain ? C.amber : '#284454';
      ctx.fillRect(298 + i * 16, 90, 12, 9);
    }
    ctx.fillStyle = C.edge;
    for (const x of [425, 713, 915]) ctx.fillRect(x, 22, 3, h - 44);
    label(ctx, 'SHIPS', 498, 37, 33, C.text, center);
    icon(ctx, 'ship', 470, 83, 49, ship.lives <= 1 ? C.warn : C.cyan);
    label(ctx, String(ship.lives), 527, 86, 53, C.light, { ...center, fit: 58 });
    label(ctx, 'BOMBS', 638, 37, 33, C.text, center);
    icon(ctx, 'bomb', 608, 83, 48, ship.bombs ? C.pink : C.cool);
    label(ctx, String(ship.bombs), 665, 86, 53, C.light, center);
    const power = boosted ? (ship.weapon === 'classic' ? 'SPREAD+' : ship.weapon.toUpperCase() + '+') :
      ship.weapon !== 'classic' ? ship.weapon.toUpperCase() + ' ' + ship.level :
      ['', 'TWIN', 'SPREAD', 'SEEKER', 'MAX'][ship.level];
    label(ctx, power, 738, 41, 36, C.amber, { fit: 158 });
    label(ctx, drones ? `OPT+ ${ship.optionCount}` : `OPT ${ship.optionCount}`, 738, 90, 35, drones ? C.mint : C.light, { fit: 116 });
    if (ship.shield) icon(ctx, 'shield', 874, 88, 43);
    drawPulse(ctx, g.deflector, deflect, 939, 22, 230);
    p.commit();
  }

  _placeGuide() {
    const { boss, ship, state } = this.game;
    const p = this.guide;
    if (state !== 'playing' || ship.dead || !boss?.eye?.visible) {
      p.opacity = 0;
      return;
    }
    // Intersect the moving cone with the player's depth. Aiming at the
    // distant eye on the screen would put the craft on a different ray.
    const origin = boss.root.position;
    const axis = boss.eyeDir;
    const distance = (ship.pos.z - origin.z) / Math.max(0.01, axis.z);
    if (distance < 0.25 || distance > 2.5) {
      p.opacity = 0;
      return;
    }
    p.mesh.position.copy(origin).addScaledVector(axis, distance);
    p.mesh.scale.setScalar(distance * Math.tan(GUIDE_ANGLE) * 2.5);
    p.opacity = 0.86;
    const aligned = boss.inEye(ship.pos);
    if (aligned === this.guideAligned) return;
    this.guideAligned = aligned;
    // Open brackets close into a circle on alignment. The two states are
    // distinguishable by shape even in monochrome.
    p.clear();
    const ctx = p.ctx;
    ctx.save();
    ctx.translate(160, 160);
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      const half = aligned ? Math.PI / 4 : 0.37;
      ctx.arc(0, 0, 128, -half, half);
      ctx.moveTo(140, -8);
      ctx.lineTo(aligned ? 148 : 132, 0);
      ctx.lineTo(140, 8);
      ctx.strokeStyle = '#051225';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = aligned ? '#65ffdd' : '#ffe496';
      ctx.lineWidth = 3.5;
      ctx.stroke();
    }
    ctx.restore();
    p.commit();
  }

  _drawBossBar() {
    const b = this.game.boss;
    const solar = this.game.stageIndex === 1;
    const hp = Math.round(clamp(b.barValue, 0, 1) * 100);
    const st = `${hp}|${b.phase}|${this.game.stageIndex}`;
    if (st === this.bossBarState) return;
    this.bossBarState = st;
    const p = this.bossBar;
    const { ctx, w, h } = p;
    p.clear();
    const accent = solar ? C.amber : C.pink;
    consoleFrame(ctx, w, h, accent);
    const y = h / 2;
    const i = this.game.world.phases.findIndex(p => p.name.toLowerCase() === b.phase);
    const phase = i < 0 ? '' : ['I', 'II', 'III'][i] + '   ' + b.phase.toUpperCase();
    label(ctx, this.game.bossName, 34, y, 40, C.light, { ...heading, fit: 232 });
    label(ctx, phase || (b.phase === 'intro' ? 'INBOUND' : 'SHIFTING'), w - 31, y, 37, accent, { ...right, fit: 220 });
    const x = 293, length = 399;
    const grad = ctx.createLinearGradient(x, 0, x + length, 0);
    grad.addColorStop(0, solar ? '#ff793f' : '#ff4776');
    grad.addColorStop(1, solar ? '#ffed99' : '#ffb898');
    ctx.fillStyle = '#493347';
    ctx.fillRect(x, y - 14, length, 28);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y - 14, length * hp / 100, 28);
    ctx.fillStyle = C.ink;
    for (let i = 1; i < 10; i++) ctx.fillRect(x + length * i / 10, y - 14, 4, 28);
    p.commit();
  }

  _drawWrist() {
    const g = this.game;
    const { lives, bombs } = g.ship;
    const deflect = pulseStatus(g.deflector);
    const st = `${Math.floor(g.score)}|${lives}|${bombs}|${g.chainMult}|${deflect}`;
    if (st === this.wristState) return;
    this.wristState = st;
    const p = this.wrist;
    const { ctx, w, h } = p;
    p.clear();
    consoleFrame(ctx, w, h);
    label(ctx, fmt(g.score), w / 2, 39, 44, C.light, { ...numbers, ...center, fit: w - 40 });
    icon(ctx, 'ship', 45, 87, 38);
    label(ctx, String(lives), 73, 89, 37);
    icon(ctx, 'bomb', 148, 87, 38, C.pink);
    label(ctx, String(bombs), 176, 89, 37);
    label(ctx, `×${g.chainMult}`, w - 29, 89, 37, C.amber, right);
    drawPulse(ctx, g.deflector, deflect, 29, 115, w - 58, true);
    p.commit();
  }

  /** wristPose: {position, quaternion} world-space or null */
  update(dt, { showStrip, wristPose }) {
    const g = this.game;
    const camera = this.desktopCamera;
    if (camera && (camera.aspect !== this.aspect || camera.projectionMatrix.elements[5] !== this.projectionY ||
        this.paused !== (g.state === 'paused'))) {
      this.layout();
    }
    const playing = g.state === 'playing';
    const bossOn = !!(showStrip && g.boss?.root.visible && g.boss.phase !== 'dying');
    this.stripTimer -= dt;
    // A deflection lasts less than half a second. Reflect the press and
    // release immediately, then refresh the cooldown at the normal HUD rate.
    const pulse = g.deflector.active ? 2 : g.deflector.ready ? 1 : 0;
    if (this.stripTimer <= 0 || pulse !== this.pulse || (showStrip && !this.strip.mesh.visible)) {
      this.pulse = pulse;
      this.stripTimer = 0.1;
      if (showStrip) this._drawStrip();
      if (bossOn) this._drawBossBar();
      if (wristPose) this._drawWrist();
    }
    this._showMedals(dt);
    this._placeGuide();
    this.reticle.opacity = camera && g.state === 'title' ? this.panel.material.opacity : 0;
    if (this.reticle.mesh.visible) this.reticle.mesh.position.copy(g.ship.pos);

    // The player can fly through the bottom of the desktop viewport. Fade
    // readouts near the ship rather than hiding its hitbox behind the glass.
    let hintVisibility = 1, stripVisibility = 1;
    if (camera && playing) {
      const pos = this.screenPos.copy(g.ship.pos).applyMatrix4(g.arena.matrixWorld).project(camera);
      const y = 0.5 - pos.y / 2, x = Math.abs(pos.x * camera.aspect / 2);
      if (x < 0.68) stripVisibility = clamp((Math.abs(y - this.stripY) - 0.085) / 0.06, 0.1, 1);
      if (x < 0.4) hintVisibility = clamp((Math.abs(y - this.hintY) - 0.05) / 0.05, 0.1, 1);
    }
    this.strip.opacity = showStrip ? stripVisibility : 0;
    this.bossShown += ((bossOn ? 1 : 0) - this.bossShown) * (1 - Math.exp(-6 * dt));
    this.bossBar.opacity = this.bossShown;

    if (this.bannerData && playing) {
      const t = this.bannerT += dt;
      const remaining = this.bannerDur - t;
      this.banner.opacity = Math.min(1, t / 0.15) * clamp(remaining / 0.4, 0, 1);
      if (remaining <= 0) this.bannerData = null;
    } else this.banner.opacity = 0;

    const current = this.panel.material.opacity;
    if (current !== this.panelTarget) {
      const next = current + (this.panelTarget - current) * (1 - Math.exp(-12 * dt));
      this.panel.opacity = Math.abs(this.panelTarget - next) < 0.01 ? this.panelTarget : next;
    }

    if (this.hintDur > 0 && playing) {
      const t = this.hintT += dt;
      this.hint.opacity = hintVisibility * Math.min(1, t / 0.2) * clamp((this.hintDur - t) / 0.4, 0, 1);
      if (t >= this.hintDur) this.hintDur = 0;
    } else this.hint.opacity = 0;

    // wrist
    if (wristPose) {
      // float just above the back of the off-hand wrist, always turned toward the eyes
      const m = this.wrist.mesh;
      m.position.set(0, 0.045, 0.07).applyQuaternion(wristPose.quaternion).add(wristPose.position);
      m.lookAt(g.headWorld);
      this.wrist.opacity = 1;
    } else this.wrist.opacity = 0;

    // popups
    let w = 0;
    for (const s of this.popups) {
      s.userData.t += dt;
      const t = s.userData.t;
      if (t > 0.9) {
        this.root.remove(s);
        this.popupPool.push(s);
        continue;
      }
      s.position.y += dt * 0.06;
      const sc = s.userData.scale * (t < 0.08 ? 0.6 + 5 * t : 1);
      s.scale.set(sc * 4, sc, 1);
      s.material.opacity = t < 0.6 ? 1 : 1 - (t - 0.6) / 0.3;
      this.popups[w++] = s;
    }
    this.popups.length = w;
  }
}

export { fmt, FONT };
