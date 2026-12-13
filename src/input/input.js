import * as THREE from 'three';
import { clamp } from '../engine/math.js';
import { GRIP_OFFSET } from '../game/game.js';

// Unified per-frame input: { head: {position, quaternion}, hands: { left, right } } in world space.
// Sources: WebXR controllers (Quest Touch), a desktop mouse rig, or an autopilot used by tests.

function makeHand() {
  return {
    grip: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() },
    ray: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() },
    squeeze: 0, trigger: 0, a: false, b: false, stick: false,
    edges: { squeeze: false, trigger: false, a: false, b: false, stick: false },
    prev: { squeeze: false, trigger: false, a: false, b: false, stick: false },
    tracked: false, pulseUntil: 0, pulseStrength: 0,
  };
}

function setEdges(h) {
  const now = { squeeze: h.squeeze > 0.6, trigger: h.trigger > 0.6, a: h.a, b: h.b, stick: h.stick };
  for (const k of Object.keys(now)) {
    h.edges[k] = now[k] && !h.prev[k];
    h.prev[k] = now[k];
  }
}

// A 15 cm step between tracked frames indicates an origin discontinuity.
// This threshold applies to a change in position, never to a player's stature.
const VERTICAL_JUMP = 0.15;

export class XRInput {
  constructor(renderer) {
    this.renderer = renderer;
    this.sources = { left: null, right: null };
    this.head = { position: new THREE.Vector3(0, 1.6, 0), quaternion: new THREE.Quaternion() };
    this.reset();
  }

  reset({ vr = false, floorSpace = null } = {}) {
    this.hands = { left: makeHand(), right: makeHand() };
    this.sources.left = this.sources.right = null;
    this.vr = vr;
    this.floorSpace = floorSpace;
    this.floorY = 0;
    this.measuredFloorY = 0;
    this.lastEyeHeight = null;
    this.requestPlacement();
  }

  requestPlacement() {
    this.placementPending = true;
    this.headValid = false;
  }

  _placeFloor(frame, ref, y) {
    // Both poses must be expressed in the same frame and reference space.
    // A missing room-scale pose must not discard the last calibration.
    const floor = this.floorSpace && frame.getPose(this.floorSpace, ref);
    const measured = floor?.transform.position.y;
    const expected = this.lastEyeHeight == null ? null : y - this.lastEyeHeight;
    if (Number.isFinite(measured)) {
      // Honour an updated calibration even if the head hasn't moved.
      const changed = Math.abs(measured - this.measuredFloorY) > 0.005;
      this.measuredFloorY = measured;
      if (changed || expected == null || Math.abs(measured - expected) < VERTICAL_JUMP) return measured;
    }
    // If both origins jumped together, or only local-floor is available,
    // preserve the last tracked distance above the floor across that jump.
    if (expected != null && Math.abs(this.floorY - expected) >= VERTICAL_JUMP) return expected;
    return this.floorY;
  }

  poll(frame) {
    const session = this.renderer.xr.getSession();
    const ref = this.renderer.xr.getReferenceSpace();
    const out = { head: null, hands: {} };
    if (!session || !frame || !ref) return out;
    const vp = frame.getViewerPose(ref);
    if (vp && !vp.emulatedPosition) {
      const t = vp.transform;
      // A reset can briefly deliver the old pose, or the new origin can
      // settle a few frames late. Require two nearby tracked samples.
      const distanceSq = this.head.position.distanceToSquared(t.position);
      const dy = Math.abs(t.position.y - this.head.position.y);
      if (!this.placementPending && (distanceSq > 0.65 ** 2 || (this.vr && dy >= VERTICAL_JUMP))) this.requestPlacement();
      if (this.placementPending && this.headValid && distanceSq < 0.2 ** 2 && (!this.vr || dy < 0.04)) {
        out.placeRoom = true;
        this.placementPending = false;
        if (this.vr) {
          this.floorY = this._placeFloor(frame, ref, t.position.y);
          out.floorY = this.floorY;
        }
      }
      // Real movement updates the measurement, never the floor. While the
      // origin settles, keep the last height from before the reset.
      if (this.vr && !this.placementPending && t.position.y > this.floorY) {
        this.lastEyeHeight = t.position.y - this.floorY;
      }
      this.head.position.set(t.position.x, t.position.y, t.position.z);
      this.head.quaternion.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
      this.headValid = true;
      out.head = this.head;
    } else this.headValid = false;
    this.sources.left = this.sources.right = null;
    for (const src of session.inputSources) {
      if (!src.gamepad || (src.handedness !== 'left' && src.handedness !== 'right')) continue;
      const h = this.hands[src.handedness];
      this.sources[src.handedness] = src;
      const gp = src.gamepad;
      const gpose = src.gripSpace && frame.getPose(src.gripSpace, ref);
      const rpose = frame.getPose(src.targetRaySpace, ref);
      if (gpose) {
        const t = gpose.transform;
        h.grip.position.set(t.position.x, t.position.y, t.position.z);
        h.grip.quaternion.set(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w);
        h.tracked = true;
      } else h.tracked = false;
      if (rpose) {
        const o = rpose.transform.orientation, p = rpose.transform.position;
        h.ray.quaternion.set(o.x, o.y, o.z, o.w);
        h.ray.position.set(p.x, p.y, p.z);
      } else {
        h.ray.quaternion.copy(h.grip.quaternion);
        h.ray.position.copy(h.grip.position);
      }
      const b = gp.buttons;
      h.trigger = b[0] ? b[0].value : 0;
      h.squeeze = b[1] ? b[1].value : 0;
      h.stick = !!(b[3] && b[3].pressed);
      h.a = !!(b[4] && b[4].pressed);
      h.b = !!(b[5] && b[5].pressed);
      setEdges(h);
      out.hands[src.handedness] = h.tracked ? h : { ...h, grip: null };
    }
    return out;
  }

  haptic(hand, intensity, ms) {
    const now = performance.now();
    const strength = clamp(intensity, 0, 1);
    const list = hand === 'both' ? ['left', 'right'] : hand ? [hand] : [];
    for (const k of list) {
      const src = this.sources[k];
      const gp = src && src.gamepad;
      if (!gp) continue;
      // Touch replaces an active pulse when the next one arrives. Keep the
      // volley ticks from cutting off a stronger hit on the same hand.
      const h = this.hands[k];
      if (strength && h.pulseUntil > now && h.pulseStrength > strength) continue;
      const act = gp.hapticActuators && gp.hapticActuators[0];
      try {
        let result;
        if (act && act.pulse) result = act.pulse(strength, ms);
        else if (gp.vibrationActuator && gp.vibrationActuator.playEffect) {
          result = gp.vibrationActuator.playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength });
        } else continue;
        h.pulseUntil = now + ms;
        h.pulseStrength = strength;
        result?.catch?.(() => {}); // controller disconnected or session interrupted
      } catch { /* haptics unsupported */ }
    }
  }
}

/**
 * Desktop preview rig: the mouse moves the ship on a plane in front of the camera,
 * the wheel changes depth, holding the left button fires, space / right button bombs.
 */
export class DesktopInput {
  constructor(dom, camera, getArena) {
    this.dom = dom;
    this.camera = camera;
    this.getArena = getArena;
    this.hand = makeHand();
    this.ndc = new THREE.Vector2(0, -0.1);
    this.flightPoint = this.ndc.clone();
    this.depth = 0;
    this.holding = false;
    this.trigger = false;
    this.bombKey = false;
    this.stickKey = this.stickLatch = false;
    this.bKey = this.bLatch = false;
    this.head = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
    this.raycaster = new THREE.Raycaster();
    this.pointer = { hand: 'mouse', origin: new THREE.Vector3(), quaternion: new THREE.Quaternion(), select: false, hold: false };
    this.menuDown = false; // left button went down while the menu was open and is still held
    this.menuOpen = null;
    this.enabled = false;
    const point = (e) => {
      const r = dom.getBoundingClientRect();
      this.ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      return r.height;
    };
    const fly = (e, height) => {
      this.flightPoint.copy(this.ndc);
      // Keep the small hitbox visible above the fingertip. A menu tap
      // uses the actual contact point and leaves the flight position alone.
      if (e.pointerType === 'touch') this.flightPoint.y += Math.min(0.21, 112 / height);
    };
    const press = (e) => {
      if (!this.enabled || !e.isPrimary) return;
      const height = point(e);
      if (e.button === 0) {
        // Use the actual press location, even before the next frame or the first touch.
        dom.setPointerCapture(e.pointerId);
        this.raycaster.setFromCamera(this.ndc, camera);
        if (this.menuOpen?.(this.raycaster)) { this.menuClick = true; this.menuDown = true; }
        else {
          fly(e, height);
          this.holding = true;
          this.trigger = true;
          this.triggerLatch = true;
        }
      }
      if (e.button === 2) { this.bombKey = true; this.bombLatch = true; }
    };
    const release = (e) => {
      if (!e.isPrimary) return;
      if (e.button === 0 || e.type === 'pointercancel') this.trigger = this.menuDown = false;
      if (e.button === 2 || e.type === 'pointercancel') this.bombKey = false;
    };
    dom.addEventListener('pointerdown', press);
    dom.addEventListener('pointermove', (e) => {
      if (!this.enabled || !e.isPrimary) return;
      const height = point(e);
      if (!this.menuDown) fly(e, height);
      // With one mouse button already held, the browser reports another
      // button's press/release as pointermove. Allow bombing while firing.
      if (e.pointerType !== 'mouse' || (e.button !== 0 && e.button !== 2)) return;
      if (e.buttons & (e.button === 0 ? 1 : 2)) press(e);
      else release(e);
    });
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    window.addEventListener('blur', () => { if (this.enabled) this.reset(true); });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('wheel', (e) => {
      this.depth = clamp(this.depth + Math.sign(e.deltaY) * 0.03, -0.35, 0.18);
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (!this.enabled || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') { this.bombKey = true; this.bombLatch = true; e.preventDefault(); }
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.onDeflect?.();
      if (e.code === 'Escape' || e.code === 'KeyP') this.onPause?.();
      if (e.code === 'KeyB') this.bKey = this.bLatch = true;
      if (e.code === 'KeyR') this.stickKey = this.stickLatch = true;
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') this.bombKey = false;
      if (e.code === 'KeyR') this.stickKey = false;
      if (e.code === 'KeyB') this.bKey = false;
    });
    this._p = new THREE.Vector3();
    this._n = new THREE.Vector3();
    this._plane = new THREE.Plane();
    this._hit = new THREE.Vector3();
    this._far = new THREE.Vector3();
    this._temp = new THREE.Vector3();
    this._look = new THREE.Matrix4();
  }

  reset(keepDepth = false) {
    this.hand = makeHand();
    this.trigger = this.triggerLatch = this.menuDown = this.menuClick = false;
    this.bombKey = this.bombLatch = false;
    this.stickKey = this.stickLatch = this.bKey = this.bLatch = false;
    this.holding = false;
    if (!keepDepth) this.depth = 0;
  }

  /** nominalHead: where the game believes the player's eyes are (camera is pulled back for the preview). */
  poll(nominalHead) {
    const arena = this.getArena();
    const h = this.hand;
    this.head.position.copy(nominalHead.position);
    this.head.quaternion.copy(nominalHead.quaternion);
    // ray from camera through cursor, intersect plane of constant arena-z
    this.raycaster.setFromCamera(this.flightPoint, this.camera);
    arena.updateWorldMatrix(true, false);
    const n = this._n.set(0, 0, 1).transformDirection(arena.matrixWorld);
    const p = this._p.set(0, 0, this.depth).applyMatrix4(arena.matrixWorld);
    this._plane.setFromNormalAndCoplanarPoint(n, p);
    const hit = this._hit;
    if (!this.raycaster.ray.intersectPlane(this._plane, hit)) hit.copy(p);
    // clamp to a sensible arm's-reach box (arena-local)
    arena.worldToLocal(hit);
    hit.x = clamp(hit.x, -0.5, 0.5);
    hit.y = clamp(hit.y, -0.3, 0.38);
    // nose points along the camera ray, toward a far point
    const far = this.raycaster.ray.at(2.2, this._far);
    arena.localToWorld(hit);
    const m = this._look.lookAt(hit, far, this._temp.set(0, 1, 0));
    h.ray.quaternion.setFromRotationMatrix(m);
    h.grip.quaternion.copy(h.ray.quaternion);
    // grip position = ship position minus the in-hand offset
    h.grip.position.copy(hit).sub(this._temp.copy(GRIP_OFFSET).applyQuaternion(h.ray.quaternion));
    h.squeeze = this.holding ? 1 : 0;
    // latches make sure a press shorter than one frame still registers
    h.trigger = this.trigger || this.triggerLatch ? 1 : 0;
    h.a = this.bombKey || this.bombLatch;
    this.triggerLatch = false;
    this.bombLatch = false;
    // a mouse pointer for the in-game menu
    if (!this.ndc.equals(this.flightPoint)) this.raycaster.setFromCamera(this.ndc, this.camera);
    this.pointer.origin.copy(this.raycaster.ray.origin);
    this.pointer.quaternion.setFromUnitVectors(this._temp.set(0, 0, -1), this.raycaster.ray.direction);
    this.pointer.select = this.menuClick;
    this.pointer.hold = this.menuDown;
    this.menuClick = false;
    h.b = this.bKey;
    h.stick = this.stickKey;
    h.tracked = true;
    setEdges(h);
    // A press and release can both arrive between two slow frames. Queue
    // the edge separately so a second quick tap also works on the next poll.
    h.edges.b ||= this.bLatch;
    h.edges.stick ||= this.stickLatch;
    this.bLatch = this.stickLatch = false;
    return { head: this.head, hands: { right: h }, pointer: this.pointer };
  }

  requestHold() {
    this.holding = true;
  }

  haptic() {}
}

/**
 * Autopilot used by automated play-throughs and attract screenshots: dodges nearby bullets,
 * lines up on targets, flies into the boss's eye, fires and bombs.
 */
export class BotInput {
  constructor(getGame, getArena) {
    this.getGame = getGame;
    this.getArena = getArena;
    this.hand = makeHand();
    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3();
    this.t = 0;
    this.head = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  }

  poll(nominalHead, dt) {
    const g = this.getGame();
    const arena = this.getArena();
    this.t += dt;
    this.head.position.copy(nominalHead.position);
    this.head.quaternion.copy(nominalHead.quaternion);
    const h = this.hand;
    const ship = g.ship;
    // choose a target
    let target = null;
    let best = Infinity;
    for (const t of g.targets) {
      if (!t.alive) continue;
      const pri = t.kind === 'core' ? -10 : t.kind === 'pod' || t.kind === 'emitter' ? -5 : 0;
      const d = t.pos.distanceTo(ship.pos) + pri;
      if (d < best) { best = d; target = t; }
    }
    const want = new THREE.Vector3(Math.sin(this.t * 0.6) * 0.15, Math.sin(this.t * 0.9) * 0.08, 0);
    if (target) {
      if (target.kind === 'core' && g.boss) {
        want.copy(g.boss.eyeTarget).lerp(g.boss.root.position, 0.0);
        want.z = 0;
      } else {
        want.set(clamp(target.pos.x, -0.4, 0.4), clamp(target.pos.y, -0.28, 0.32), 0.02);
      }
    }
    // keep strafing like a person would: aimed fire never finds a stationary target
    want.x += Math.sin(this.t * 1.7) * 0.07;
    want.y += Math.cos(this.t * 1.1) * 0.05;
    for (const p of g.pickups) {
      if (p.pos.distanceTo(ship.pos) < 0.25) { want.copy(p.pos); break; }
    }
    // dodge: repulsion from bullets that are close and approaching
    const rep = new THREE.Vector3();
    let near = 0;
    for (const b of g.bullets.live) {
      const dx = ship.pos.x - b.x, dy = ship.pos.y - b.y, dz = ship.pos.z - b.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > 0.01) continue;
      near++;
      // ship - bullet points toward us. Only evade a closing trajectory.
      const approach = dx * b.vx + dy * b.vy + dz * b.vz;
      if (approach <= 0) continue;
      const w = 0.0006 / (d2 + 0.0004);
      // move perpendicular to the bullet's velocity
      const sp = Math.hypot(b.vx, b.vy, b.vz) || 1;
      const along = (dx * b.vx + dy * b.vy + dz * b.vz) / sp;
      rep.x += (dx - (b.vx / sp) * along) * w;
      rep.y += (dy - (b.vy / sp) * along) * w;
    }
    // lasers: step away from the closest point of any beam that is (or is about to be) live
    for (const l of g.lasers.items) {
      if (l.state === 'fade') continue;
      const ax = l.origin.x, ay = l.origin.y, az = l.origin.z;
      const dx = l.dir.x * l.length, dy = l.dir.y * l.length, dz = l.dir.z * l.length;
      const px = ship.pos.x - ax, py = ship.pos.y - ay, pz = ship.pos.z - az;
      const t = Math.max(0, Math.min(1, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz || 1)));
      const cx = ship.pos.x - (ax + dx * t), cy = ship.pos.y - (ay + dy * t), cz = ship.pos.z - (az + dz * t);
      const d = Math.hypot(cx, cy, cz);
      if (d < 0.09) {
        const w = (0.09 - d) / 0.09 * 0.25 / (d || 1);
        rep.x += cx * w; rep.y += cy * w;
      }
    }
    want.add(rep.clampLength(0, 0.25));
    want.x = clamp(want.x, -0.42, 0.42);
    want.y = clamp(want.y, -0.26, 0.34);
    want.z = clamp(want.z, -0.25, 0.12);
    // critically damped follow (hand-like)
    const k = 18;
    const acc = want.clone().sub(this.pos).multiplyScalar(k * k).addScaledVector(this.vel, -2 * k);
    this.vel.addScaledVector(acc, dt);
    this.pos.addScaledVector(this.vel, dt);

    // aim
    const aimAt = target ? target.pos.clone() : new THREE.Vector3(0, 0, -1.5);
    const world = this.pos.clone();
    arena.localToWorld(world);
    const aimWorld = aimAt.clone();
    arena.localToWorld(aimWorld);
    const m = new THREE.Matrix4().lookAt(world, aimWorld, new THREE.Vector3(0, 1, 0));
    h.ray.quaternion.setFromRotationMatrix(m);
    h.grip.quaternion.copy(h.ray.quaternion);
    h.grip.position.copy(world).sub(GRIP_OFFSET.clone().applyQuaternion(h.ray.quaternion));
    h.squeeze = 1;
    h.trigger = target ? 1 : 0;
    h.a = near > 14 && ship.bombs > 0 && Math.floor(this.t * 2) % 2 === 0;
    h.b = false;
    h.stick = false;
    h.tracked = true;
    setEdges(h);
    return { head: this.head, hands: { right: h } };
  }

  haptic() {}
}
