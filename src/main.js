import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { AudioEngine } from './audio/audio.js';
import { Room, buildFakeRoom } from './game/room.js';
import { Game } from './game/game.js';
import { XRInput, DesktopInput, BotInput } from './input/input.js';
import { seedRandom } from './engine/math.js';
import * as models from './game/models.js';
import { CAMPAIGN } from './game/campaign.js';
import { setupLauncher } from './launcher.js';
import { setupHangar } from './hangar.js';
import { configureDisplay, displaySettings, FlightTimings, FrameBudget } from './engine/display.js';

const params = new URLSearchParams(location.search);
const requested = Number(params.get('stage')) - 1;
const stageIndex = Number.isInteger(requested) && CAMPAIGN[requested] ? requested : 0;
const world = CAMPAIGN[stageIndex];
const bossWave = world.waves.length - (world.boss ? 0 : 1);
const options = {
  stageIndex,
  bot: params.has('bot'),
  god: params.has('god'),
  speed: Math.max(0.1, Math.min(8, Number(params.get('speed')) || 1)),
  wave: params.has('boss') && world.boss ? bossWave : Number(params.get('wave') || 1) - 1,
  autostart: params.has('autostart') || params.has('bot'),
  mute: params.has('mute'),
  substeps: Math.max(0, Math.min(1200, Math.trunc(Number(params.get('substeps'))) || 0)),
};
const settings = displaySettings();
const timings = new FlightTimings();
const startWave = Math.max(0, Math.min(bossWave, Math.trunc(options.wave) || 0));
options.wave = startWave;
options.practice = !!stageIndex || params.has('boss') || params.has('wave');
if (params.has('seed')) seedRandom(Number(params.get('seed')));

// ------------------------------------------------------------------ renderer & scene

function createRenderer() {
  try {
    return new THREE.WebGLRenderer({
      antialias: true, alpha: true, powerPreference: 'high-performance',
      preserveDrawingBuffer: params.has('capture'),
    });
  } catch (error) {
    document.getElementById('xr-status').textContent =
      'RIFT requires WebGL 2. Enable hardware acceleration or try another browser.';
    throw error;
  }
}
const renderer = createRenderer();
configureDisplay(renderer, settings, false);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(0.35);
renderer.setClearColor(0x000000, 0);
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
const studio = new RoomEnvironment();
scene.environment = pmrem.fromScene(studio, 0.04).texture;
studio.dispose();
pmrem.dispose();
scene.environmentIntensity = 0.54;

scene.add(new THREE.HemisphereLight(0xc4dfff, 0x5c4034, 0.78));
const key = new THREE.DirectionalLight(0xffebd4, 2.45);
key.position.set(-2.7, 3, 1.4);
scene.add(key);
const rim = new THREE.DirectionalLight(0x71cfff, 2.15);
rim.position.set(1.8, 0.7, -3);
scene.add(rim);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.01, 60);
camera.position.set(0, 1.55, 0.3);
scene.add(camera);

const room = new Room(scene);
room.reduceFlashes = settings.reduce;
const audio = new AudioEngine();

// Where the game believes the player's eyes are when not in XR (the preview camera sits behind).
const nominalHead = { position: new THREE.Vector3(0, 1.5, 0), quaternion: new THREE.Quaternion() };
const xrInput = new XRInput(renderer);
const desktopInput = new DesktopInput(renderer.domElement, camera, () => room.arena);
let game = null;
const botInput = new BotInput(() => game, () => room.arena);
let input = desktopInput;

const inputProxy = {
  haptic: (hand, i, ms) => input.haptic(hand, i, ms),
  requestHold: () => input.requestHold && input.requestHold(),
};
room.placeFromHead(nominalHead.position, nominalHead.quaternion);
game = new Game({ scene, room, audio, input: inputProxy, options });
desktopInput.menuOpen = (ray) => [game.menu, game.diffBar].some(panel =>
  panel.visible && ray.intersectObject(panel.panel.mesh, false).length > 0
);
game.onExit = () => exitGame();
desktopInput.onDeflect = () => game.deflector.activate();
desktopInput.onPause = () => {
  if (game.state === 'playing') {
    desktopInput.reset(true);
    game._release();
  } else if (game.state === 'paused') {
    desktopInput.requestHold();
    game._grab('right');
  }
};

// ------------------------------------------------------------------ audio lifecycle
// A WebXR page keeps running after you leave the headset view, so every way out of the game
// must silence it: the in-game Exit button, the Quest system menu ending the session, or the
// browser tab being hidden.
function silence() {
  audio.stop();
  if (audio.ctx && audio.ctx.state === 'running') audio.ctx.suspend().catch(() => {});
}
async function wakeAudio() {
  if (options.mute) return;
  await audio.start().catch(() => {});
  game.applyAudioSettings();
  audio.music.play(CAMPAIGN[options.stageIndex].song, 'title');
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (mode === 'desktop') desktopInput.reset(true);
    if (!options.bot && game.state === 'playing') game._release();
    audio.ctx?.suspend().catch(() => {});
  } else if (mode !== 'menu' && (mode === 'desktop' || renderer.xr.getSession()?.visibilityState === 'visible')) {
    lastTime = null;
    audio.ctx?.resume().catch(() => {});
  }
});
window.addEventListener('pagehide', (event) => { if (!event.persisted) silence(); });

async function exitGame() {
  const session = renderer.xr.getSession();
  if (session) {
    silence();
    try { await session.end(); } catch { /* already ending */ }
  } else {
    // desktop preview: back to the start screen
    backToMenu();
  }
}

function backToMenu() {
  silence();
  if (mode === 'ar') room.setPlanes([]); // release the ended session's XRSpace references
  mode = 'menu';
  input = desktopInput;
  desktopInput.enabled = false;
  desktopInput.reset();
  game.hud.setDesktopCamera(null);
  syncLauncher();
  ui.overlay.classList.remove('hidden');
  ui.hudHelp.hidden = true;
  ui.touch.hidden = true;
  ui.overlay.querySelector('#actions button:not([hidden])').focus({ preventScroll: true });
  if (fakeRoom) useFakeRoom();
  room.placeFromHead(nominalHead.position, nominalHead.quaternion, 0);
  game.hud.retilt();
  game.toTitle();
  renderer.setAnimationLoop(null);
}

// The stand-in room renders as its own background pass, then depth is cleared, so virtual
// content always draws over it - exactly how passthrough behaves on the headset.
const roomScene = new THREE.Scene();
let fakeRoom = null;
game.onStageChange = index => {
  if (fakeRoom?.group.visible) fakeRoom.setSolar(index === 1, CAMPAIGN[index]);
};
game.prepareNextStage = () => {
  if (fakeRoom?.group.visible) fakeRoom.group.prepareSolar();
};
function useFakeRoom() {
  fakeRoom ??= buildFakeRoom(roomScene);
  fakeRoom.group.visible = true;
  room.setPlanes(fakeRoom.planes, fakeRoom.group);
}

// Keep both sides of the outer ring reachable even on narrow phone displays.
function updateDesktopLens() {
  camera.aspect = window.innerWidth / window.innerHeight;
  const fit = THREE.MathUtils.radToDeg(2 * Math.atan(0.42 / camera.aspect));
  camera.fov = params.has('eyecam') ? 90 : THREE.MathUtils.clamp(fit, 68, 102);
  camera.updateProjectionMatrix();
}

function placeDesktopCamera() {
  updateDesktopLens();
  if (params.has('eyecam')) {
    // approximate what the headset sees: eyes at the nominal head, wide FOV
    camera.position.copy(nominalHead.position);
    camera.lookAt(0, nominalHead.position.y - 0.3, -1.0);
    return;
  }
  // Pull the preview camera back and up so the whole fight is in view.
  camera.position.set(0, nominalHead.position.y + 0.12, nominalHead.position.z + 0.42);
  camera.lookAt(0, nominalHead.position.y - 0.22, -1.0);
}

// ------------------------------------------------------------------ modes

const ui = {
  overlay: document.getElementById('overlay'),
  hudHelp: document.getElementById('desktop-help'),
  touch: document.getElementById('touch-controls'),
  deflect: document.getElementById('touch-deflect'),
  bomb: document.getElementById('touch-bomb'),
};

document.getElementById('touch-pause').onclick = desktopInput.onPause;
ui.deflect.onclick = desktopInput.onDeflect;
ui.bomb.onclick = () => game.useBomb();
let mode = 'menu';
let budget, lastTime;
function beginFrames() {
  lastTime = null;
  budget = new FrameBudget();
  renderer.setAnimationLoop(animate);
}

async function startDesktop() {
  await wakeAudio();
  configureDisplay(renderer, settings, false);
  useFakeRoom();
  room.placeFromHead(nominalHead.position, nominalHead.quaternion, 0);
  placeDesktopCamera();
  ui.overlay.classList.add('hidden');
  camera.updateMatrixWorld();
  options.xr = options.passthrough = false;
  game.screens.showText = false;
  game.hud.setDesktopCamera(camera);
  desktopInput.reset();
  desktopInput.enabled = !options.bot;
  beginFrames();
  mode = 'desktop';
  input = options.bot ? botInput : desktopInput;
  game.toTitle();
  if (options.autostart) {
    desktopInput.holding = true;
    game.heldHand = 'right';
    game.ship.held = true;
    game.startGame(Math.max(0, options.wave));
  }
}

async function startXR(kind) {
  const sessionMode = kind === 'ar' ? 'immersive-ar' : 'immersive-vr';
  // Both requests must begin in the original user gesture, before any awaits.
  const pendingAudio = wakeAudio();
  configureDisplay(renderer, settings, true);
  let session, floorSpace = null;
  try {
    session = await navigator.xr.requestSession(sessionMode, {
      requiredFeatures: ['local-floor'],
      optionalFeatures: kind === 'ar' ? ['plane-detection'] : ['bounded-floor'],
    });
    if (kind === 'vr') {
      // Keep Three, both eyes and controllers in local-floor. Use only the
      // calibrated floor of the room-scale space when it is available.
      floorSpace = await session.requestReferenceSpace('bounded-floor').catch(() => null);
    }
    await pendingAudio;
    beginFrames();
    await renderer.xr.setSession(session);
  } catch (error) {
    await pendingAudio;
    if (session) await session.end().catch(() => {});
    renderer.setAnimationLoop(null);
    silence();
    throw error;
  }
  game.hud.setDesktopCamera(null);
  options.xr = true;
  options.passthrough = kind === 'ar';
  game.screens.showText = true;
  xrInput.reset({ vr: kind === 'vr', floorSpace });
  if (kind === 'vr') {
    useFakeRoom();
  } else {
    // real room: forget the stand-in walls until plane detection reports the real ones
    if (fakeRoom) fakeRoom.group.visible = false;
    room.setPlanes([]);
  }
  input = xrInput;
  mode = kind;
  ui.overlay.classList.add('hidden');
  game.toTitle();
  // Read the new absolute pose on the next tracked frames, never apply the reset delta twice.
  const refSpace = renderer.xr.getReferenceSpace();
  const onReset = () => xrInput.requestPlacement();
  refSpace.addEventListener('reset', onReset);
  floorSpace?.addEventListener('reset', onReset);
  session.addEventListener('visibilitychange', () => {
    lastTime = null;
    if (session.visibilityState !== 'visible') {
      if (game.state === 'playing') game._release();
      audio.ctx?.suspend().catch(() => {});
    } else if (!document.hidden && mode !== 'menu') audio.ctx?.resume().catch(() => {});
  });
  session.addEventListener('end', () => {
    refSpace.removeEventListener('reset', onReset);
    floorSpace?.removeEventListener('reset', onReset);
    xrInput.reset();
    backToMenu();
  }, { once: true });
}

const syncLauncher = setupLauncher(
  game, mode => mode === 'desktop' ? startDesktop() : startXR(mode),
  settings, startWave, options.practice, timings,
);

setupHangar(renderer, scene, game.ship);

// ------------------------------------------------------------------ XR planes

let nextPlanePoll = 0;
function pollPlanes(frame, time, placing) {
  // Only a new tracking origin invalidates the frozen combat layout.
  if (mode !== 'ar') return;
  if (!placing && ((game.state !== 'title' && game.state !== 'paused') || time < nextPlanePoll)) return;
  nextPlanePoll = time + 500;
  const planes = frame.detectedPlanes ?? [];
  const ref = renderer.xr.getReferenceSpace();
  const out = [];
  let changed = false;
  for (const p of planes) {
    const pose = frame.getPose(p.planeSpace, ref);
    if (!pose) continue;
    const previous = room.planeSource[out.length];
    const matrix = pose.transform.matrix;
    if (previous?.space === p.planeSpace && previous.updated === p.lastChangedTime &&
        matrix.every((value, i) => Math.abs(value - previous.matrix.elements[i]) < 0.005)) {
      out.push(previous);
    } else {
      changed = true;
      out.push({
        matrix: new THREE.Matrix4().fromArray(matrix), poly: p.polygon.map(pt => [pt.x, pt.z]),
        orientation: p.orientation, label: p.semanticLabel || '', space: p.planeSpace, updated: p.lastChangedTime,
      });
    }
  }
  if (!changed && out.length === room.planeSource.length) return;
  room.setPlanes(out);
  if (!placing) room.layoutRifts(); // placeFromHead lays them out with the new origin
}

// ------------------------------------------------------------------ loop

window.addEventListener('resize', () => {
  if (renderer.xr.isPresenting || document.getElementById('hangar').open) return;
  updateDesktopLens();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function animate(time, frame) {
  if (mode === 'menu' || document.hidden) return;
  if (frame && frame.session.visibilityState !== 'visible') return;
  const ms = lastTime == null ? 0 : time - lastTime;
  lastTime = time;
  const dt = THREE.MathUtils.clamp(ms / 1000, 0, 0.05);
  const session = renderer.xr.getSession();
  if (!options.substeps && !options.bot) timings.sample(game, mode, session?.frameRate, ms);
  if (settings.quality === 'auto' && !options.substeps && game.state === 'playing' &&
      budget.sample(ms, session ? session.frameRate || 72 : 60)) {
    configureDisplay(renderer, settings, !!session, budget.level);
  }
  let frameInput;
  if (renderer.xr.isPresenting && frame) {
    frameInput = xrInput.poll(frame);
    if (!frameInput.head || xrInput.placementPending) {
      lastTime = null;
      return;
    }
    pollPlanes(frame, time, frameInput.placeRoom);
    if (frameInput.placeRoom) {
      room.placeFromHead(frameInput.head.position, frameInput.head.quaternion, frameInput.floorY);
      game.hud.retilt();
    }
  } else if (mode === 'desktop') {
    const help = !options.bot && !options.touch && game.state === 'title';
    if (ui.hudHelp.hidden === help) ui.hudHelp.hidden = !help;
    if (options.touch) {
      const active = game.state === 'playing';
      if (ui.touch.hidden === active) ui.touch.hidden = !active;
      const canDeflect = game.deflector.ready && game.ship.active && !game.bomb;
      if (ui.deflect.disabled === canDeflect) ui.deflect.disabled = !canDeflect;
      const ready = game.ship.bombs > 0 && !game.ship.dead && !game.bomb;
      if (ui.bomb.disabled === ready) ui.bomb.disabled = !ready;
    }
    if (options.substeps) {
      // fixed-step fast-forward for automated play-throughs (software GL renders slowly)
      for (let i = 0; i < options.substeps - 1; i++) game.update(1 / 60, input.poll(nominalHead, 1 / 60));
      frameInput = input.poll(nominalHead, 1 / 60);
      game.update(1 / 60, frameInput);
      renderFrame();
      return;
    }
    frameInput = input.poll(nominalHead, dt);
  } else {
    return;
  }
  game.update(dt, frameInput);
  renderFrame();
}

function renderFrame() {
  const showRoom = fakeRoom && fakeRoom.group.visible && mode !== 'ar';
  if (!showRoom) {
    renderer.autoClear = true;
    renderer.render(scene, camera);
    return;
  }
  renderer.autoClear = false;
  renderer.clear();
  renderer.render(roomScene, camera);
  renderer.clearDepth();
  renderer.render(scene, camera);
}



// expose for automated tests and debugging
window.__rift = {
  game, room, renderer, scene, camera, options, startDesktop, models, THREE,
  // screen-space pixel position of a menu item, for automated UI tests
  menuItemScreen(i) {
    const p = game.menu.itemWorldPos(i).project(camera);
    return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight, labels: game.menu.items.map((it) => it.label) };
  },
  shipScreen() {
    const p = game.ship.pos.clone().applyMatrix4(room.arena.matrixWorld).project(camera);
    return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight };
  },
  diffScreen(i) {
    const p = game.diffBar.itemWorldPos(i).project(camera);
    return { x: (p.x + 1) / 2 * window.innerWidth, y: (1 - p.y) / 2 * window.innerHeight };
  },
  get overlayVisible() { return !ui.overlay.classList.contains('hidden'); },
};
