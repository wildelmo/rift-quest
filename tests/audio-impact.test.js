import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderImpacts } from '../src/audio/sfx-worker.js';
import { Sfx } from '../src/audio/sfx.js';

const rate = 44100;

test('combat samples start clean, stay in range and leave room for the score', () => {
  const bank = Object.fromEntries(renderImpacts(rate));
  // Energy below roughly 440 Hz distinguishes the player's thump from
  // the brighter glancing strike, even on the shortest takes.
  const cutoff = 1 - Math.exp(-2 * Math.PI * 440 / rate);
  let bytes = 0;
  for (const [name, takes] of Object.entries(bank)) {
    for (const data of takes) {
      bytes += data.byteLength;
      assert.ok(data[0] === 0 && data.at(-1) === 0, name + ' endpoints');
      let peak = 0, power = 0, mean = 0, onset = 0, low = 0, body = 0;
      for (let i = 0; i < data.length; i++) {
        const x = data[i];
        peak = Math.max(peak, Math.abs(x));
        power += x * x;
        mean += x;
        low += cutoff * (x - low);
        body += low * low;
        if (i < 0.01 * rate) onset += x * x;
      }
      if (name === 'shot') assert.ok(body / power > 0.45, 'shot has weight');
      if (name === 'hit') assert.ok(body / power > 0.3, 'direct hit has weight');
      if (name === 'tink') assert.ok(body / power < 0.25, 'glancing hit stays distinct');
      assert.ok(peak <= 0.95, name + ' peak');
      assert.ok(Math.abs(mean / data.length) < 0.001, name + ' DC offset');
      assert.ok(onset > 0.1, name + ' responds in the first 10 ms');
      assert.ok(Math.sqrt(power / data.length) < 0.24, name + ' RMS');
    }
  }
  for (const name of ['shot', 'hit', 'tink', 'pop']) {
    const takes = bank[name];
    assert.ok(takes.length >= 3);
    for (let i = 1; i < takes.length; i++) assert.notDeepEqual(takes[i], takes[i - 1]);
  }
  assert.ok(bank.shot[0].length < 0.15 * rate);
  assert.ok(bank.tink[0].length < 0.14 * rate);
  assert.ok(bank.pop[0].length < bank.boom[0].length);
  assert.ok(bank.boom[0].length < bank.bigboom[0].length);
  assert.ok(bytes < 2.5 * 1024 * 1024, 'bounded mono combat bank');
});

test('early input is quiet and rapid fire rotates cached takes only on audible shots', async t => {
  // A locked-down browser can reject module workers before they even start.
  const original = globalThis.AudioBuffer;
  const worker = globalThis.Worker;
  globalThis.Worker = class {
    constructor() { throw new Error('Worker disabled'); }
  };
  t.after(() => {
    if (original) globalThis.AudioBuffer = original;
    else delete globalThis.AudioBuffer;
    if (worker) globalThis.Worker = worker;
    else delete globalThis.Worker;
  });
  globalThis.AudioBuffer = class {
    copyToChannel(data) { this.data = data; }
  };
  const node = () => ({ gain: {}, playbackRate: {}, connect() {}, disconnect() {}, start() {}, stop() {} });
  const fx = new Sfx();
  fx.attach({ currentTime: 0, createBufferSource: node, createGain: node }, node());
  const pending = fx._prepareImpacts();
  assert.equal(fx.play('shot'), null);
  assert.equal(fx.voices, 0);
  await pending;
  const takes = fx.takes.shot.buffers;
  for (const buffer of [...takes, takes[0]]) {
    const shot = fx.play('shot');
    assert.equal(shot.src.buffer, buffer);
    assert.equal(fx.play('shot'), null);
    assert.equal(fx.voices, 1);
    shot.src.onended();
    fx.ctx.currentTime += 1 / 12;
  }
  assert.equal(fx.voices, 0);
});
