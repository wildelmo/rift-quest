import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FrameBudget, configureDisplay, FlightTimings } from '../src/engine/display.js';
import { readLog, recordFlight } from '../src/game/records.js';
import { Game } from '../src/game/game.js';
import { Group, PerspectiveCamera } from 'three';
import { DesktopInput, XRInput } from '../src/input/input.js';

test('frame budget ignores hitches, reacts to sustained drops and recovers slowly', () => {
  const budget = new FrameBudget();
  const window = (ms) => {
    let changes = 0;
    for (let i = 0; i < 144; i++) if (budget.sample(ms, 72)) changes++;
    return changes;
  };
  assert.equal(window(300), 0);
  assert.equal(window(14), 0);
  assert.equal(window(28), 1);
  assert.equal(window(28), 1);
  assert.equal(window(28), 0);
  assert.equal(budget.level, 2);
  for (let i = 0; i < 3; i++) assert.equal(window(14), 0);
  assert.equal(window(14), 1);
  assert.equal(budget.level, 1);
});

test('adaptive XR changes only foveation during presentation', () => {
  const xr = { isPresenting: true, setFoveation(v) { this.value = v; } };
  configureDisplay({ xr }, { quality: 'auto' }, true, 2);
  assert.equal(xr.value, 0.75);
  configureDisplay({ xr }, { quality: 'sharp' }, true);
  assert.equal(xr.value, 0.15);
});

test('flight log reports browser cadence per encounter and excludes pauses and earlier runs', () => {
  const timing = new FlightTimings();
  const game = { stats: {}, state: 'playing', waveLabel: 'WAVE 2', boss: { phase: 'dormant' } };
  const tick = ms => timing.sample(game, 'vr', 90, ms);
  tick(400); // no preceding gameplay frame
  for (let i = 0; i < 96; i++) tick(10);
  for (let i = 0; i < 4; i++) tick(20);
  game.state = 'paused';
  tick(3000);
  game.state = 'playing';
  tick(900);
  game.boss.phase = 'heart';
  for (let i = 0; i < 50; i++) tick(20);
  assert.deepEqual(timing.report(), [
    { name: 'WAVE 2', fps: 96, p95: 10 },
    { name: 'heart', fps: 50, p95: 20 },
  ]);
  game.stats = {};
  tick(20);
  assert.deepEqual(timing.report(), []);
});

test('medals unlock once, continue clears do not earn One credit', () => {
  const log = readLog();
  const game = { state: 'gameover', waveIndex: 1, stats: { noMissWaves: 1 }, maxChain: 12, grazes: 50 };
  assert.deepEqual(recordFlight(log, game), ['First contact', 'Untouchable', 'Thread the needle']);
  game.continues = 1;
  game.state = 'victory';
  game.grazes = 5;
  assert.deepEqual(recordFlight(log, game), ['Gyre breaker']);
  game.continues = 0;
  assert.deepEqual(recordFlight(log, game), ['One credit']);
  assert.equal(log.grazes, 50);
  assert.equal(log.clears, 2);
  assert.equal(log.flights, 3);
});

test('practice, debug runs and autopilot cannot overwrite flight records', () => {
  for (const options of [{practice:true}, {god:true}, {bot:true}, {speed:2}, {substeps:1}]) {
    const game = { options, log: readLog(), score: 50000, hiScore: 5 };
    assert.equal(Game.prototype._recordScore.call(game), false);
    assert.equal(game.hiScore, 5);
    assert.equal(game.log.flights, 0);
    assert.deepEqual(game.newMedals, []);
  }
});

test('tracking loss grants a short grace period then pauses play', () => {
  const game = Object.assign(Object.create(Game.prototype), {
    ship: { held: true }, heldHand: 'left', state: 'playing', lostTime: 0,
    menu: { visible: false }, diffBar: { visible: false }, halo: {}, haptic() {},
    sfx: { play() {}, stopAllLoops() {} },
  });
  const lost = { hands: {} };
  game._handleHands(0.05, lost);
  assert.equal(game.state, 'playing');
  for (let i = 0; i < 4; i++) game._handleHands(0.05, lost);
  assert.equal(game.state, 'paused');
  assert.equal(game.heldHand, null);
});

test('Touch Plus buttons map to independent edges on both controllers', () => {
  const buttons = Array.from({length: 6}, () => ({ value: 0, pressed: false }));
  const sources = ['left','right'].map(handedness => ({ handedness, gamepad: { buttons } }));
  const input = new XRInput({ xr: {
    getSession: () => ({ inputSources: sources }), getReferenceSpace: () => ({}),
  } });
  const frame = { getViewerPose: () => null, getPose: () => null };
  for (const [i, key] of [[0,'trigger'], [1,'squeeze'], [3,'stick'], [4,'a'], [5,'b']]) {
    buttons[i] = { value: 1, pressed: true };
    for (const hand of Object.values(input.poll(frame).hands)) assert.equal(hand.edges[key], true);
    for (const hand of Object.values(input.poll(frame).hands)) assert.equal(hand.edges[key], false);
    buttons[i] = { value: 0, pressed: false };
    input.poll(frame);
  }
});

test('a clear cashes in the original stock and cannot award an extra ship', () => {
  const game = Object.assign(Object.create(Game.prototype), {
    options: { practice: true }, stageIndex: 0, state: 'playing', score: 390000, time: 80,
    ship: { lives: 1, bombs: 2 }, stats: { started: 0 }, maxChain: 7,
    hud: { showPanel(kind, data) { this.result = data; } },
    music: { play() {}, jingle() {} }, screens: { setMode() {}, announce() {} },
    scheduler: { start() {} },
  });
  game.victory();
  assert.equal(game.ship.lives, 1);
  assert.equal(game.hud.result.score, 460000);
  assert.deepEqual(game.hud.result.rows.at(-2), ['SHIPS LEFT', '1 × 50,000']);
  game.addScore(100);
  assert.equal(game.score, game.hud.result.score);
});

test('deflection and campaign medals survive a new flight and respect continues', () => {
  const log = readLog();
  const game = {
    state: 'victory', stageIndex: 0, waveIndex: 3, stats: { noMissWaves: 0 },
    maxChain: 12, grazes: 0, deflector: { best: 3 }, continues: 0,
  };
  assert.ok(recordFlight(log, game).includes('Mirror'));
  Object.assign(game, { stageIndex: 1, carry: {}, continues: 1, deflector: { best: 1 } });
  assert.deepEqual(recordFlight(log, game), ['Daybreak']);
  game.continues = 0;
  assert.deepEqual(recordFlight(log, game), ['Solar ace']);
  assert.deepEqual(recordFlight(log, game), []);
  assert.equal(log.mirror, 3);
  assert.equal(log.solar, 3);
  game.stageIndex = 4;
  assert.deepEqual(recordFlight(log, game), ['Clear passage']);
  game.stageIndex = 8;
  assert.deepEqual(recordFlight(log, game), ['Radio silence']);
  game.stageIndex = 11;
  assert.deepEqual(recordFlight(log, game), ['Homecoming']);
  assert.deepEqual(recordFlight(log, game), []);
});

test('a short B or R tap between frames is delivered exactly once and reset drops pending taps', () => {
  const prev = globalThis.window;
  const win = globalThis.window = new EventTarget();
  try {
    const cam = new PerspectiveCamera();
    const arena = new Group();
    const input = new DesktopInput(new EventTarget(), cam, () => arena);
    const tap = code => {
      for (const type of ['keydown', 'keyup']) win.dispatchEvent(Object.assign(new Event(type), { code }));
    };
    const poll = () => input.poll(cam).hands.right.edges;
    input.enabled = true;
    for (const [key, edge] of [['KeyB', 'b'], ['KeyR', 'stick']]) {
      tap(key);
      assert.equal(poll()[edge], true);
      tap(key);
      assert.equal(poll()[edge], true);
      assert.equal(poll()[edge], false);
      tap(key);
      input.reset();
      assert.equal(poll()[edge], false);
    }
  } finally {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  }
});
