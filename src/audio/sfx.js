// Procedural sound design. Every effect is synthesised once into an AudioBuffer with an
// OfflineAudioContext, then played through equal-power panners so explosions, lasers and the
// boss are heard where they are in the room. The very frequent small sounds (shots, hits,
// grazes, coins) skip the panner and reverb entirely: two nodes each, rate-capped.

const SR = 44100;

function noiseBuffer(ctx, seconds) {
  const len = Math.ceil(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < len; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    d[i] = (seed / 4294967296) * 2 - 1;
  }
  return buf;
}

function env(param, t0, points) {
  // points: [[time, value], ...] relative to t0; uses linear ramps, exp-ish via many points
  param.setValueAtTime(points[0][1], t0 + points[0][0]);
  for (let i = 1; i < points.length; i++) param.linearRampToValueAtTime(points[i][1], t0 + points[i][0]);
}

function expEnv(param, t0, from, to, dur) {
  param.setValueAtTime(Math.max(from, 1e-4), t0);
  param.exponentialRampToValueAtTime(Math.max(to, 1e-4), t0 + dur);
}

function distortionCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  return curve;
}

function tone(ctx, out, { type = 'sine', f0, f1 = f0, t = 0, dur, gain = 0.3, attack = 0.002, curve = 'exp', detune = 0 }) {
  const o = ctx.createOscillator();
  o.type = type;
  o.detune.value = detune;
  if (curve === 'exp') expEnv(o.frequency, t, f0, f1, dur);
  else { o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f1, t + dur); }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + dur + 0.02);
  return g;
}

function noise(ctx, out, { t = 0, dur, gain = 0.3, attack = 0.002, filter = 'bandpass', f0 = 1000, f1 = f0, q = 1, release = 'exp' }) {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, dur + 0.05);
  const f = ctx.createBiquadFilter();
  f.type = filter;
  f.Q.value = q;
  expEnv(f.frequency, t, f0, f1, dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  if (release === 'exp') g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  else g.gain.linearRampToValueAtTime(0, t + dur);
  src.connect(f).connect(g).connect(out);
  src.start(t);
  src.stop(t + dur + 0.05);
  return g;
}

// These colours are baked into the buffers. No waveshaper runs during play.
// Round off the top of the impact noise after saturation, especially for close hits.
function impact(ctx, out, drive) {
  const ws = ctx.createWaveShaper();
  ws.curve = distortionCurve(drive);
  ws.oversample = '2x';
  const rolloff = ctx.createBiquadFilter();
  rolloff.frequency.value = 5100;
  rolloff.Q.value = -3;
  ws.connect(rolloff).connect(out);
  return ws;
}

// The player and reward sounds share the same struck-glass colour as the score.
function chime(ctx, out, f, t, gain, dur = 0.28) {
  tone(ctx, out, { t, f0: f, dur, gain, attack: 0.004 });
  tone(ctx, out, { t, f0: f * 2.006, dur: dur * 0.72, gain: gain * 0.38 });
  tone(ctx, out, { t, f0: f * 3.01, dur: dur * 0.3, gain: gain * 0.15 });
}

const RECIPES = {
  shot: [0.105, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 1020, f1: 230, dur: 0.09, gain: 0.18 });
    tone(c, o, { f0: 1910, f1: 570, dur: 0.05, gain: 0.085 });
    noise(c, o, { dur: 0.041, gain: 0.13, f0: 4000, f1: 1200 });
  }],
  // The low deflector sweep opens the window. Only a successful return
  // adds the bright octave snap. The wing has its own descending answer.
  parry: [0.36, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 148, f1: 1175, dur: 0.31, gain: 0.29, attack: 0.012 });
    tone(c, o, { f0: 294, f1: 588, dur: 0.33, gain: 0.14, attack: 0.068 });
    noise(c, o, { f0: 420, f1: 2800, dur: 0.25, gain: 0.21, attack: 0.04, release: 'lin' });
  }],
  reflect: [0.48, (c, o) => {
    noise(c, o, { f0: 4200, f1: 1150, dur: 0.09, gain: 0.34 });
    tone(c, o, { f0: 2610, f1: 880, dur: 0.062, gain: 0.16 });
    chime(c, o, 587, 0, 0.24, 0.28);
    chime(c, o, 1175, 0.043, 0.22, 0.39);
  }],
  guard: [0.38, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 1320, f1: 330, dur: 0.12, gain: 0.21 });
    noise(c, o, { f0: 1880, f1: 880, dur: 0.085, gain: 0.22 });
    chime(c, o, 440, 0.025, 0.19, 0.21);
    chime(c, o, 294, 0.092, 0.21, 0.27);
  }],
  // One longer, deeper pass every sixth volley. The playback path is
  // as cheap as a regular shot, even with every upgrade active.
  lance: [0.23, (c, o) => {
    tone(c, o, { f0: 440, f1: 96, dur: 0.21, gain: 0.31 });
    tone(c, o, { type: 'triangle', f0: 1830, f1: 290, dur: 0.16, gain: 0.18 });
    noise(c, o, { f0: 2800, f1: 920, dur: 0.14, gain: 0.16 });
  }],
  upgrade: [1.05, (c, o) => {
    // Open fifths leave space for either stage's major or minor third.
    [294, 440, 587, 659, 880, 1175].forEach((f, i) => {
      chime(c, o, f, [0, 0.052, 0.104, 0.21, 0.262, 0.314][i], i === 5 ? 0.25 : 0.19, 0.62);
    });
    tone(c, o, { f0: 147, f1: 294, dur: 0.48, gain: 0.19, attack: 0.04 });
  }],
  hit: [0.085, (c, o) => {
    tone(c, o, { f0: 1170, f1: 680, dur: 0.067, gain: 0.21 });
    tone(c, o, { f0: 2670, f1: 2130, dur: 0.035, gain: 0.16 });
    noise(c, o, { dur: 0.04, gain: 0.29, f0: 3200, f1: 1100, q: 0.75 });
  }],
  tink: [0.28, (c, o) => {
    for (const [f0, dur, gain] of [[1720, 0.24, 0.16], [2570, 0.18, 0.12], [3940, 0.11, 0.07]]) {
      tone(c, o, { f0, dur, gain });
    }
    noise(c, o, { dur: 0.018, gain: 0.22, f0: 3500 });
  }],
  pop: [0.45, (c, o) => {
    noise(c, o, { dur: 0.32, gain: 0.55, f0: 2600, f1: 380, q: 0.7 });
    tone(c, o, { f0: 220, f1: 45, dur: 0.22, gain: 0.6 });
    for (let i = 0; i < 6; i++) noise(c, o, { t: 0.04 + i * 0.045 + Math.random() * 0.02, dur: 0.012, gain: 0.25, filter: 'highpass', f0: 2500 });
  }],
  boom: [1.3, (c, o) => {
    const ws = impact(c, o, 6);
    noise(c, ws, { dur: 1.1, gain: 0.7, filter: 'lowpass', f0: 4000, f1: 160, q: 0.5 });
    tone(c, ws, { f0: 140, f1: 32, dur: 0.7, gain: 0.9 });
    for (let i = 0; i < 10; i++) noise(c, o, { t: 0.05 + Math.random() * 0.6, dur: 0.02, gain: 0.18, filter: 'highpass', f0: 2000 });
  }],
  bigboom: [3.4, (c, o) => {
    const ws = impact(c, o, 10);
    noise(c, ws, { dur: 3.2, gain: 0.8, filter: 'lowpass', f0: 6000, f1: 90, q: 0.4 });
    tone(c, ws, { f0: 90, f1: 22, dur: 2.2, gain: 1.0 });
    tone(c, ws, { type: 'sawtooth', f0: 220, f1: 30, dur: 1.6, gain: 0.25 });
    for (let i = 0; i < 40; i++) noise(c, o, { t: 0.05 + Math.random() * 2.4, dur: 0.015 + Math.random() * 0.03, gain: 0.12 + Math.random() * 0.15, filter: 'highpass', f0: 1500 + Math.random() * 3000 });
  }],
  graze: [0.12, (c, o) => {
    // A fast, airy Doppler pass in the gap between the shot and the snare.
    noise(c, o, { dur: 0.088, gain: 0.17, f0: 3800, f1: 860, attack: 0.013 });
    tone(c, o, { f0: 2300, f1: 1250, t: 0.008, dur: 0.079, gain: 0.071 });
  }],
  powerup: [0.8, (c, o) => {
    [440, 587, 698, 659, 880, 1175].forEach((f, i) => chime(c, o, f, i * 0.062, 0.21, 0.39));
  }],
  drop: [0.8, (c, o) => {
    [880, 1175, 1319].forEach((f, i) => chime(c, o, f, i * 0.085, 0.23 - i * 0.02, 0.53));
  }],
  wave: [1.1, (c, o) => {
    const ws = impact(c, o, 4);
    tone(c, ws, { type: 'sawtooth', f0: 420, f1: 60, dur: 0.75, gain: 0.35 });
    noise(c, ws, { dur: 0.9, gain: 0.6, f0: 6000, f1: 300, q: 1.2 });
    tone(c, ws, { f0: 110, f1: 30, dur: 0.6, gain: 0.8 });
  }],
  bomb: [2.6, (c, o) => {
    const ws = impact(c, o, 5);
    // reverse swell
    noise(c, o, { dur: 0.45, gain: 0.5, attack: 0.4, filter: 'bandpass', f0: 400, f1: 4000, q: 0.8, release: 'lin' });
    noise(c, ws, { t: 0.42, dur: 2.0, gain: 0.8, filter: 'lowpass', f0: 5000, f1: 120, q: 0.4 });
    tone(c, ws, { t: 0.42, f0: 160, f1: 25, dur: 1.4, gain: 0.9 });
    for (let i = 0; i < 6; i++) tone(c, o, { t: 0.45 + i * 0.03, f0: 1200 + i * 400, f1: 3000 + i * 600, dur: 1.2, gain: 0.04 });
  }],
  death: [1.5, (c, o) => {
    const ws = impact(c, o, 12);
    noise(c, ws, { dur: 0.9, gain: 0.7, filter: 'lowpass', f0: 3000, f1: 200 });
    tone(c, ws, { type: 'sawtooth', f0: 600, f1: 40, dur: 1.2, gain: 0.35 });
    tone(c, o, { type: 'square', f0: 1200, f1: 80, dur: 0.8, gain: 0.08 });
  }],
  warning: [1.25, (c, o) => {
    // Semitone alarm. The second pulse lands on the Gyre's Eb.
    for (let k = 0; k < 2; k++) {
      const t = k * 0.6;
      const root = k ? 155.56 : 146.83;
      for (const [f, gain] of [[root * 0.999, 0.15], [root * 2.005, 0.18], [root * 3, 0.09]]) {
        const osc = c.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f * 0.91, t);
        osc.frequency.exponentialRampToValueAtTime(f, t + 0.09);
        const g = c.createGain();
        env(g.gain, t, [[0, 0], [0.038, gain], [0.36, gain * 0.85], [0.54, 0]]);
        const lp = c.createBiquadFilter();
        lp.frequency.value = 1640;
        osc.connect(lp).connect(g).connect(o);
        osc.start(t);
        osc.stop(t + 0.55);
      }
    }
  }],
  laserCharge: [0.9, (c, o) => {
    tone(c, o, { f0: 294, f1: 1960, dur: 0.85, gain: 0.17, attack: 0.59 });
    tone(c, o, { type: 'triangle', f0: 147, f1: 980, dur: 0.85, gain: 0.09, attack: 0.59 });
    noise(c, o, { f0: 820, f1: 3700, dur: 0.75, gain: 0.08, attack: 0.54 });
  }],
  laserHum: [1.0, (c, o) => {
    // Integer cycles close the loop. The two middle partials beat twice a
    // second, keeping the sustained warning audible without a sharp buzz.
    for (const [f, gain] of [[73, 0.14], [146, 0.12], [148, 0.07], [294, 0.07], [880, 0.031]]) {
      const osc = c.createOscillator();
      osc.frequency.value = f;
      const g = c.createGain();
      g.gain.value = gain;
      osc.connect(g).connect(o);
      osc.start(0);
      osc.stop(1);
    }
  }],
  enemyShot: [0.12, (c, o) => {
    tone(c, o, { f0: 1100, f1: 420, dur: 0.09, gain: 0.12 });
  }],
  enemyShotBig: [0.25, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 600, f1: 160, dur: 0.2, gain: 0.25 });
    noise(c, o, { dur: 0.1, gain: 0.12, f0: 1500, f1: 400 });
  }],
  rift: [2.8, (c, o) => {
    noise(c, o, { dur: 2.4, gain: 0.55, attack: 0.9, filter: 'lowpass', f0: 200, f1: 900, q: 2, release: 'lin' });
    tone(c, o, { f0: 48, f1: 38, dur: 2.5, gain: 0.6, attack: 0.6 });
    for (let i = 0; i < 5; i++) tone(c, o, { t: 0.2 + i * 0.25, f0: 2600 - i * 300, f1: 500, dur: 1.2, gain: 0.05 });
  }],
  shield: [0.7, (c, o) => {
    for (const [f, g] of [[1200, 0.12], [1800, 0.09], [2400, 0.07], [3600, 0.04]]) tone(c, o, { f0: f, f1: f * 1.02, dur: 0.6, gain: g, attack: 0.02 });
    noise(c, o, { dur: 0.4, gain: 0.08, filter: 'highpass', f0: 7000 });
  }],
  shieldBreak: [0.8, (c, o) => {
    for (let i = 0; i < 14; i++) tone(c, o, { t: Math.random() * 0.3, f0: 1600 + Math.random() * 3200, dur: 0.15 + Math.random() * 0.3, gain: 0.07 });
    noise(c, o, { dur: 0.5, gain: 0.35, filter: 'highpass', f0: 3000, f1: 1200 });
  }],
  ui: [0.12, (c, o) => {
    chime(c, o, 1175, 0, 0.119, 0.096);
    noise(c, o, { dur: 0.018, gain: 0.09, f0: 2400 });
  }],
  grab: [0.42, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 147, f1: 587, dur: 0.18, gain: 0.3, attack: 0.022 });
    chime(c, o, 587, 0.043, 0.18);
    chime(c, o, 880, 0.085, 0.14);
  }],
  release: [0.35, (c, o) => {
    tone(c, o, { type: 'triangle', f0: 587, f1: 147, dur: 0.29, gain: 0.19, attack: 0.015 });
    chime(c, o, 440, 0.045, 0.13);
  }],
  coin: [0.145, (c, o) => {
    chime(c, o, 1175, 0, 0.096, 0.125);
  }],
  extend: [1.1, (c, o) => {
    [587, 740, 880, 1175, 1480].forEach((f, i) => chime(c, o, f, i * 0.094, 0.174, 0.58));
  }],
  armorBreak: [0.9, (c, o) => {
    const ws = impact(c, o, 8);
    noise(c, ws, { dur: 0.6, gain: 0.6, filter: 'bandpass', f0: 1800, f1: 300, q: 0.6 });
    for (let i = 0; i < 8; i++) tone(c, o, { t: Math.random() * 0.2, f0: 900 + Math.random() * 2500, dur: 0.3, gain: 0.06 });
    tone(c, ws, { f0: 180, f1: 40, dur: 0.5, gain: 0.7 });
  }],
  thrum: [2.25, (c, o) => {
    for (const [f0, gain] of [[73.4, 0.4], [110, 0.22], [146.8, 0.2], [149.5, 0.14]]) {
      tone(c, o, { type: 'triangle', f0, f1: f0 * 0.88, dur: 2.1, gain, attack: 0.34 });
    }
    noise(c, o, { dur: 1.8, gain: 0.35, filter: 'lowpass', f0: 1260, f1: 160, attack: 0.28 });
  }],
};

// Per-sound concurrency caps (default DEFAULT_LIMIT).
const LIMITS = { parry: 1, reflect: 1, guard: 1, upgrade: 1, lance: 2, shot: 3, hit: 3, tink: 2, graze: 2, coin: 3, enemyShot: 3, enemyShotBig: 2, pop: 4, boom: 3, laserHum: 3, laserCharge: 3, armorBreak: 2 };
const DEFAULT_LIMIT = 3;
// The Quest's audio thread is the bottleneck: cap total simultaneous voices. (HRTF panning is
// not used at all: it is the most expensive node there is.)
const MAX_VOICES = 20;
// Frequent, tiny sounds: no panner, no reverb send, and a floor on how often each can retrigger.
const LEAN_GAP = { lance: 0.12, shot: 0.055, hit: 0.06, graze: 0.09, coin: 0.08, tink: 0.07, enemyShot: 0.1, ui: 0.04 };
// Reverb sends are shared buses at fixed levels rather than a new gain node per sound.
const REVERB_LEVELS = [0.15, 0.3, 0.5, 0.7, 0.9];
// Reserve a few slots for alerts and direct input on crowded frames.
const PRIORITY_SLOTS = 3;
// Trim saturated transients before they reach the shared limiter.
const TRIM = { bigboom: 0.68, boom: 0.8, bomb: 0.8, death: 0.69, armorBreak: 0.74 };
// Keep rewards in key. Stars in one chain climb D minor pentatonic.
const TUNED = new Set(['parry', 'reflect', 'guard', 'upgrade', 'ui', 'grab', 'release', 'powerup', 'drop', 'extend', 'warning']);
const COIN_RATES = [1, 2 ** (3 / 12), 2 ** (5 / 12), 2 ** (7 / 12), 2 ** (10 / 12), 2];
const PRIORITY = new Set(['parry', 'reflect', 'guard', 'upgrade', 'bigboom', 'death', 'bomb', 'warning', 'laserCharge', 'powerup', 'extend', 'shieldBreak', 'grab', 'ui']);

export class Sfx {
  constructor() {
    this.ctx = null;
    this.buffers = {};
    this.ready = false;
    this.active = {};
    this.lastPlay = {};
    this.sounds = new Set();
    this.loops = new Set();
    this.volume = 1; // the player's EFFECTS volume (applied on the output node)
  }

  /** Synthesises every buffer. Safe to call before a user gesture. */
  async prepare() {
    const entries = Object.entries(RECIPES);
    await Promise.all(entries.map(async ([name, [dur, fn]]) => {
      const ctx = new OfflineAudioContext(1, Math.ceil(SR * dur), SR);
      const out = ctx.createGain();
      out.connect(ctx.destination);
      fn(ctx, out);
      const buf = await ctx.startRendering();
      // normalise anything that clips so layered explosions stay clean
      const d = buf.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
      if (peak > 0.95) for (let i = 0; i < d.length; i++) d[i] *= 0.95 / peak;
      this.buffers[name] = buf;
    }));
  }

  /** Must be called from a user gesture. */
  attach(ctx, destination, reverbSend) {
    this.ctx = ctx;
    // Effects output: every effect (and its reverb send) goes through here, so the EFFECTS
    // slider also reaches sounds that are already playing, such as loops.
    this.out = ctx.createGain();
    this.out.gain.value = this.volume;
    this.out.connect(destination);
    this.reverbSend = null;
    this.sends = [];
    if (reverbSend) {
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = this.volume;
      this.reverbSend.connect(reverbSend);
      this.sends = REVERB_LEVELS.map((lv) => {
        const s = ctx.createGain();
        s.gain.value = lv;
        s.connect(this.reverbSend);
        return s;
      });
    }
    this.ready = true;
  }

  /** The player's effects volume, 0..1 (0 silences everything). Safe to call before attach. */
  setVolume(v) {
    this.volume = Math.min(1, Math.max(0, v));
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(this.volume, t, 0.04);
    if (this.reverbSend) this.reverbSend.gain.setTargetAtTime(this.volume, t, 0.04);
  }

  updateListener(m) {
    // m: THREE.Matrix4 world matrix of the head
    if (!this.ctx) return;
    const L = this.ctx.listener;
    const e = m.elements;
    const px = e[12], py = e[13], pz = e[14];
    const fx = -e[8], fy = -e[9], fz = -e[10];
    const ux = e[4], uy = e[5], uz = e[6];
    const t = this.ctx.currentTime;
    if (L.positionX) {
      L.positionX.setValueAtTime(px, t); L.positionY.setValueAtTime(py, t); L.positionZ.setValueAtTime(pz, t);
      L.forwardX.setValueAtTime(fx, t); L.forwardY.setValueAtTime(fy, t); L.forwardZ.setValueAtTime(fz, t);
      L.upX.setValueAtTime(ux, t); L.upY.setValueAtTime(uy, t); L.upZ.setValueAtTime(uz, t);
    } else {
      L.setPosition(px, py, pz);
      L.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  _panner(pos) {
    const p = this.ctx.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = 0.6;
    p.maxDistance = 30;
    p.rolloffFactor = 0.7;
    if (p.positionX) {
      p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z;
    } else p.setPosition(pos.x, pos.y, pos.z);
    return p;
  }

  /**
   * Play a buffer. pos is a world-space {x,y,z} (omit for head-locked).
   * opts: vol, rate, rateJitter, reverb (0..1), minGap seconds
   */
  play(name, pos = null, opts = {}) {
    if (!this.ready || !this.buffers[name]) return null;
    const now = this.ctx.currentTime;
    const lean = name in LEAN_GAP;
    const minGap = Math.max(opts.minGap ?? 0.025, lean ? LEAN_GAP[name] : 0);
    const elapsed = now - (this.lastPlay[name] ?? -Infinity);
    if (elapsed < minGap) return null;
    const limit = LIMITS[name] ?? DEFAULT_LIMIT;
    if ((this.active[name] || 0) >= limit) return null;
    if (this.voices >= MAX_VOICES - (PRIORITY.has(name) ? 0 : PRIORITY_SLOTS)) return null;
    let rate = 1;
    if (name === 'coin') {
      this.coinStep = elapsed < 0.32 ? (this.coinStep + 1) % COIN_RATES.length : 0;
      rate = COIN_RATES[this.coinStep];
    }
    this.lastPlay[name] = now;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[name];
    const jitter = opts.rateJitter ?? (name === 'coin' || TUNED.has(name) ? 0 : 0.04);
    src.playbackRate.value = (opts.rate ?? rate) * (1 + (Math.random() * 2 - 1) * jitter);
    const g = this.ctx.createGain();
    g.gain.value = (opts.vol ?? 1) * (TRIM[name] ?? 1);
    src.connect(g);
    let tail = g;
    if (pos && !lean) {
      const p = this._panner(pos);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.out);
    const rv = lean ? 0 : opts.reverb ?? 0.15;
    if (rv > 0 && this.sends.length) {
      // nearest shared send level
      let best = 0;
      for (let i = 1; i < REVERB_LEVELS.length; i++) if (Math.abs(REVERB_LEVELS[i] - rv) < Math.abs(REVERB_LEVELS[best] - rv)) best = i;
      tail.connect(this.sends[best]);
    }
    this.active[name] = (this.active[name] || 0) + 1;
    const sound = { name, src, gain: g, panner: tail !== g ? tail : null };
    this.sounds.add(sound);
    src.onended = () => this._release(sound);
    if (opts.loop) src.loop = true;
    src.start(now + (opts.delay ?? 0));
    return sound;
  }

  get voices() {
    return this.sounds.size;
  }

  _release(sound) {
    if (!this.sounds.delete(sound)) return;
    this.active[sound.name]--;
    sound.src.onended = null;
    sound.src.disconnect();
    sound.gain.disconnect();
    sound.panner?.disconnect();
  }

  // Suspend freezes sources and their scheduled fades. Stop and disconnect
  // them first so the next session doesn't replay the end of the last one.
  stopAll() {
    this.stopAllLoops();
    for (const sound of this.sounds) {
      sound.src.stop();
      this._release(sound);
    }
    this.lastPlay = {};
  }

  /**
   * Start a looping sound and return a handle with setPos / setVol / stop.
   * Loops are tracked and always end: they stop themselves after maxDuration seconds even if the
   * owner forgets, and stopAllLoops() silences every one (used on resets, pause and exit).
   */
  loop(name, pos, vol = 1, maxDuration = 6) {
    const h = this.play(name, pos, { loop: true, vol: 0, rateJitter: 0, minGap: 0 });
    if (!h) return null;
    const ctx = this.ctx;
    h.gain.gain.setTargetAtTime(vol, ctx.currentTime, 0.05);
    // hard stop scheduled up front: a leaked handle can never buzz forever
    h.src.stop(ctx.currentTime + maxDuration);
    const loops = this.loops;
    let stopped = false;
    const handle = {
      setPos(p) {
        if (stopped || !h.panner) return;
        if (h.panner.positionX) {
          h.panner.positionX.value = p.x; h.panner.positionY.value = p.y; h.panner.positionZ.value = p.z;
        }
      },
      setVol(v) { if (!stopped) h.gain.gain.setTargetAtTime(v, ctx.currentTime, 0.05); },
      setRate(r) { if (!stopped) h.src.playbackRate.setTargetAtTime(r, ctx.currentTime, 0.05); },
      stop() {
        if (stopped) return;
        stopped = true;
        loops.delete(handle);
        h.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
        try { h.src.stop(ctx.currentTime + 0.2); } catch { /* already stopped */ }
      },
    };
    h.src.addEventListener('ended', () => { stopped = true; loops.delete(handle); });
    loops.add(handle);
    return handle;
  }

  /** Stop every looping sound (lasers, hums). */
  stopAllLoops() {
    for (const l of [...this.loops]) l.stop();
  }
}
