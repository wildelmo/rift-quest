import * as THREE from 'three';
import { AIRFRAMES, buildPlayerShip } from './game/models.js';

// The launcher and the game never render together. Borrow the same canvas,
// lighting and GPU resources for an inspection view, then return the canvas
// before a desktop flight or a WebXR session can start.
export function setupHangar(renderer, scene, ship) {
  const id = name => document.getElementById(name);
  const dialog = id('hangar'), stage = id('turntable'), canvas = renderer.domElement;
  const choices = [...dialog.querySelectorAll('button[data-craft]')];
  const models = new Map();
  let studio, camera, model, selected, yaw, pitch, pointer = null;
  let previousClear;
  try { ship.selectCraft(localStorage.getItem('rift.craft')); } catch { /* Optional preference */ }
  id('overlay').dataset.craft = ship.craft;

  function render() {
    if (!dialog.open || !model) return;
    model.rotation.set(pitch, yaw, 0);
    renderer.render(studio, camera);
  }

  function resize() {
    if (!dialog.open || !studio) return;
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    const y = Math.max(0.082, 0.098 * h / w), x = y * w / h;
    Object.assign(camera, { left: -x, right: x, top: y, bottom: -y });
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    render();
  }

  function inspect(type) {
    selected = type;
    if (model) studio.remove(model);
    if (!models.has(type)) models.set(type, buildPlayerShip(type));
    model = models.get(type);
    studio.add(model);
    for (const button of choices) button.setAttribute('aria-pressed', String(button.dataset.craft === type));
    id('equip').textContent = 'Fly ' + AIRFRAMES[type].name;
    stage.setAttribute('aria-label', AIRFRAMES[type].name + '. Drag or use the arrow keys to rotate.');
    render();
  }

  id('hangar-open').addEventListener('click', () => {
    if (!dialog.open) return;
    if (!studio) {
      studio = new THREE.Scene();
      studio.environment = scene.environment;
      studio.environmentIntensity = scene.environmentIntensity;
      for (const light of scene.children) if (light.isLight) studio.add(light.clone());
      camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 2);
      camera.position.z = 0.42;
    }
    previousClear = renderer.autoClear;
    renderer.autoClear = true;
    stage.append(canvas);
    pitch = 0.58;
    yaw = 0.72;
    resize();
    inspect(ship.craft);
  });

  new ResizeObserver(resize).observe(stage);
  dialog.addEventListener('close', () => {
    pointer = null;
    if (canvas.parentNode !== stage) return;
    id('app').append(canvas);
    renderer.autoClear = previousClear;
    if (model) studio.remove(model);
    model = null;
    renderer.setSize(innerWidth, innerHeight);
  });
  for (const button of choices) button.onclick = () => inspect(button.dataset.craft);
  id('equip').onclick = () => {
    ship.selectCraft(selected);
    id('overlay').dataset.craft = ship.craft;
    try { localStorage.setItem('rift.craft', ship.craft); } catch { /* Keep for this session */ }
    dialog.close();
  };

  function rotate(dx, dy) {
    yaw += dx;
    pitch = THREE.MathUtils.clamp(pitch + dy, -Math.PI / 2, Math.PI / 2);
    render();
  }
  stage.onpointerdown = e => {
    if (!e.isPrimary) return;
    stage.setPointerCapture(e.pointerId);
    pointer = e;
  };
  stage.onpointermove = e => {
    if (e.pointerId !== pointer?.pointerId) return;
    rotate((e.clientX - pointer.clientX) * 0.014, (e.clientY - pointer.clientY) * 0.014);
    pointer = e;
  };
  stage.onlostpointercapture = () => { pointer = null; };
  stage.onkeydown = e => {
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!move) return;
    e.preventDefault();
    rotate(move[0] * 0.24, move[1] * 0.24);
  };
}
