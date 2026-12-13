import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARRANGEMENTS } from '../src/audio/music.js';
import { BOSS, RATE, STAGE, STEMS } from '../src/audio/score.js';
import { THEMES, suite } from '../src/audio/frontier.js';
import { SOLAR, HELIX } from '../src/audio/solar.js';
import { Sfx } from '../src/audio/sfx.js';
import { renderScore } from '../src/audio/synth.js';

async function checkBank(bank, songs) {
  let bytes = 0;
  const clips = new Set();
  await renderScore(({ name, channels, bars }) => {
    clips.add(name);
    const song = songs[name];
    assert.equal(channels.length, song ? STEMS.length : 1);
    if (song) assert.equal(bars, song.bars.length);
    for (const [i, data] of channels.entries()) {
      bytes += data.byteLength;
      const id = song ? name + ' ' + STEMS[i] : name;
      if (song) assert.equal(data.length, Math.round(bars * 240 / song.bpm * RATE), id);
      let sum = 0, peak = 0, mean = 0;
      for (const sample of data) {
        peak = Math.max(peak, Math.abs(sample));
        sum += sample * sample;
        mean += sample;
      }
      assert.ok(peak < 1, id + ' must be finite with headroom');
      assert.ok(Math.sqrt(sum / data.length) > 0.01, id + ' must be audible');
      assert.ok(Math.abs(mean / data.length) < 0.003, id + ' DC offset');
      assert.ok(Math.abs(data.at(-1) - data[0]) < 0.04, id + ' discontinuity');
    }
  }, null, bank);
  assert.deepEqual(clips, new Set([...Object.keys(songs), 'clear', 'victory', 'gameover']));
  assert.ok(bytes < 32 * 1024 * 1024, 'keep the entire music bank under 32 MiB');
}

test('the score renders aligned, audible, loopable stems and bounded result cues', async () => {
  await checkBank('stage', { stage: STAGE, boss: BOSS });
});

test('Solar Wake and Helix fit the same mix and memory budgets as Stage 1', async () => {
  await checkBank('solar', { solar: SOLAR, helix: HELIX });
});

for (const bank of Object.keys(THEMES)) {
  test('Frontier score loops cleanly within budget · ' + bank, async () => {
    await checkBank(bank, Object.fromEntries(suite(bank)));
  });
}

test('a cancelled fallback render never replaces a newer bank', async () => {
  const abort = new AbortController();
  const songs = [];
  await renderScore(clip => { if (clip.bars) songs.push(clip.name); }, () => abort.abort(), 'solar', abort.signal);
  assert.equal(abort.signal.aborted, true);
  assert.deepEqual(songs, []);
});

test('each wave and boss phase has its own mix of valid stems', () => {
  const names = [
    'title', 'build', 'wave', 'waveRise', 'waveLead', 'wavePeak', 'breather', 'bossIntro', 'boss', 'lattice', 'heart', 'bossRage',
    'upgrade', 'launch', 'sunrise', 'flare', 'corona', 'helixIntro', 'orbit', 'nova',
  ];
  const mixes = new Set();
  for (const name of names) {
    const levels = ARRANGEMENTS[name];
    assert.ok(Object.keys(levels).length);
    for (const [stem, value] of Object.entries(levels)) {
      assert.ok(STEMS.includes(stem), name + ' ' + stem);
      assert.ok(value > 0 && value <= 1);
    }
    mixes.add(STEMS.map(s => levels[s] || 0).join(','));
  }
  assert.equal(mixes.size, names.length);
  assert.deepEqual(ARRANGEMENTS.silent, {});
});

// Only the source/gain methods used by a short, head-locked cue.
function effects() {
  const node = () => ({
    connect() {}, disconnect() {}, start() {}, stop() { this.stopped = true; }, gain: {}, playbackRate: {},
  });
  const fx = new Sfx();
  fx.attach({ currentTime: 0, createBufferSource: node, createGain: node }, node());
  fx.buffers = { coin: {}, shot: {}, warning: {} };
  return fx;
}

test('star chimes respect the cooldown at time zero, rise together and reset after a rest', () => {
  const fx = effects();
  const first = fx.play('coin');
  assert.equal(first.src.playbackRate.value, 1);
  assert.equal(fx.play('coin'), null);
  fx.ctx.currentTime = 0.15;
  const next = fx.play('coin');
  assert.ok(next.src.playbackRate.value > 1);
  fx.ctx.currentTime = 1;
  assert.equal(fx.play('coin').src.playbackRate.value, 1);
});

test('a busy frame reserves voices for warnings and obeys the total voice cap', () => {
  const fx = effects();
  for (let i = 0; i < 17; i++) {
    const name = 'effect' + i;
    fx.buffers[name] = {};
    assert.ok(fx.play(name));
  }
  assert.equal(fx.play('shot'), null);
  const alert = fx.play('warning');
  assert.ok(alert);
  alert.src.onended();
  assert.equal(fx.voices, 17);
  for (let i = 1; i <= 3; i++) {
    fx.ctx.currentTime = i;
    assert.ok(fx.play('warning'));
  }
  assert.equal(fx.voices, 20);
  fx.buffers.powerup = {};
  assert.equal(fx.play('powerup'), null);
});

test('leaving a session cancels one-shots and resets the next session’s cooldowns', () => {
  const fx = effects();
  const coin = fx.play('coin');
  const warning = fx.play('warning', null, { delay: 0.5 });
  fx.stopAll();
  fx.stopAll();
  assert.equal(fx.voices, 0);
  assert.equal(coin.src.stopped, true);
  assert.equal(warning.src.stopped, true);
  assert.equal(fx.play('coin').src.playbackRate.value, 1);
});

test('new abilities use bounded cues, with separate deflector and reflection sounds', () => {
  const fx = effects();
  for (const name of ['lance', 'parry', 'reflect', 'guard', 'upgrade']) {
    fx.buffers[name] = {};
    const sound = fx.play(name);
    assert.ok(sound);
    assert.equal(fx.play(name), null);
    if (name !== 'lance') assert.equal(sound.src.playbackRate.value, 1);
  }
  fx.ctx.currentTime = 0.1;
  assert.equal(fx.play('lance'), null);
  fx.ctx.currentTime = 0.15;
  assert.ok(fx.play('lance'));
  fx.stopAll();
  assert.equal(fx.voices, 0);
});
