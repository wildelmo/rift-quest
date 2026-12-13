// Offline instruments for the score. All voices write into circular stems so a
// cymbal, kick or pad can decay through the loop point without extra pre-roll.
import { STAGE, BOSS, RATE, STEMS } from './score.js';
import { THEMES, suite } from './frontier.js';
import { SOLAR, HELIX } from './solar.js';

const SAMPLE_COUNT = 4096;
const freq = midi => 440 * 2 ** ((midi - 69) / 12);
const lookup = (table, cycles) => table[(cycles * SAMPLE_COUNT) & (SAMPLE_COUNT - 1)];
const fade = x => Math.max(0, Math.min(1, x));

// Harmonics are explicit. Even the bright register (D6 on the reed) stays
// below Nyquist, so there's no inharmonic buzz from folding a saw or pulse.
function wave(partials) {
  const table = new Float32Array(SAMPLE_COUNT);
  for (let k = 0; k < partials.length; k++) {
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      table[i] += partials[k] * Math.sin((k + 1) * i * 2 * Math.PI / SAMPLE_COUNT);
    }
  }
  return table;
}

const sine = wave([1]);
const saw = wave([1, 0.44, 0.31, 0.19, 0.15, 0.11, 0.09, 0.07, 0.05, 0.04]);
const brass = wave([1, 0.37, 0.17, 0.05, -0.08, -0.07, 0, 0.04]);
const reed = wave([1, -0.08, 0.24, 0.09, 0.13, 0, 0.05]);
const bell = wave([1, 0.16, 0.09, 0.02]);
const sin = phase => lookup(sine, phase);

function voice(out, start, duration, sample) {
  const offset = Math.round(start * RATE);
  const count = Math.round(duration * RATE);
  for (let i = 0; i < count; i++) {
    out[(offset + i) % out.length] += sample(i / RATE);
  }
}

function pad(out, start, midi, len, v) {
  const f = freq(midi);
  voice(out, start, len + 0.36, t => {
    const p = f * t;
    const swell = fade(t / 0.22) * fade((len + 0.36 - t) / 0.44);
    const drift = 0.13 * sin(t * 0.57 + midi * 0.3);
    const choir = lookup(brass, p * 1.003 + drift) + lookup(reed, p * 0.997 - drift) + sin(p);
    return v * swell * choir;
  });
}

function lead(out, start, midi, len, v, bend) {
  const f = freq(midi);
  let p = 0;
  voice(out, start, len + 0.1, t => {
    const vibrato = 0.005 * fade((t - 0.095) / 0.16) * sin(t * 5.4);
    p += f * (1 + vibrato + bend * fade(1 - t / 0.042) ** 2) / RATE;
    const body = lookup(reed, p * 0.997) + lookup(brass, p * 1.003);
    const edge = lookup(saw, p) * (0.21 + 0.48 * Math.exp(-t * 14));
    const shape = fade(t / 0.008) * fade((len + 0.1 - t) / 0.13);
    return v * shape * (body + edge + 0.29 * sin(p / 2));
  });
}

function pluck(out, start, midi, len, v, glass) {
  const f = freq(midi);
  voice(out, start, len, t => {
    const p = f * t;
    const edge = Math.exp(-t * 17) * (0.39 * sin(p * 2.01) + 0.19 * sin(p * 5.09));
    const body = glass ? lookup(bell, p) + 0.58 * sin(p * 1.004) : lookup(reed, p);
    return v * fade(t / 0.003) * fade((len - t) / 0.045) * Math.exp(-3.3 * t / len) * (body + edge);
  });
}

function bass(out, start, midi, len, v, heavy) {
  const f = freq(midi);
  voice(out, start, len, t => {
    const p = f * t;
    const bite = (heavy ? 0.88 : 0.55) * Math.exp(-18 * t);
    const edge = lookup(saw, p * 2.004) * bite + 0.28 * lookup(brass, p * 1.996);
    const body = 0.71 * sin(p) + 0.47 * lookup(saw, p);
    return v * fade(t / 0.004) * fade((len - t) / 0.03) * (body + edge);
  });
}

function drum(out, start, pitch, v, tom = false) {
  // Pitch starts well above the fundamental for a short mallet transient.
  voice(out, start, 0.44, t => {
    const p = pitch * t + 3.3 * (1 - Math.exp(-40 * t)) + 1.3 * (1 - Math.exp(-480 * t));
    const body = sin(p) + (tom ? 0.31 * sin(p * 1.55) : 0.15 * sin(p * 2));
    return v * fade(t * 1600) * Math.exp(-t * 14) * fade((0.44 - t) * 25) * body;
  });
}

function snare(out, start, v, random) {
  let prev = 0;
  voice(out, start, 0.24, t => {
    const p = 182 * t + 1.5 * (1 - Math.exp(-50 * t));
    const skin = (sin(p) + 0.36 * sin(p * 1.58)) * Math.exp(-t * 29);
    const x = random();
    const clap = (x + 0.53 * prev) * (1 + 0.23 * sin(t * 86)) * Math.exp(-t * 17);
    prev = x;
    return v * fade(t * 1100) * fade((0.24 - t) * 38) * (skin + 0.88 * clap);
  });
}

function hat(out, start, len, v, random) {
  let prev = 0;
  voice(out, start, len, t => {
    const x = random();
    const wash = x - prev + 0.23 * sin(t * 7690) + 0.14 * sin(t * 5930);
    prev = x;
    return v * fade(t * 1300) * fade((len - t) * 90) * Math.exp(-4.4 * t / len) * wash;
  });
}

const ARPS = [
  [0, 2, 1, 3, 2, 1, 2, 3, 0, 1, 3, 2, 1, 3, 2, 1],
  [3, 1, 2, 0, 1, 2, 3, 2, 3, 1, 2, 3, 1, 2, 1, 0],
];
const BASS = [
  [[0, 0, 2], [2, 12, 1], [3, 0, 2], [6, 0, 2], [8, 0, 2], [10, 12, 1], [11, 0, 2], [14, 12, 2]],
  [[0, 0, 2], [2, 0, 2], [5, 12, 1], [6, 0, 2], [8, 0, 3], [11, 12, 1], [12, 0, 2], [14, 0, 1]],
];
const GYRE_BASS = [[0, 0, 2], [2, 0, 1], [3, 12, 1], [5, 0, 1], [6, 0, 2], [8, 0, 1], [9, 12, 1], [10, 0, 1], [11, 0, 2], [13, 0, 1], [14, 12, 1], [15, 0, 1]];

function bar(stems, song, n, random) {
  const [root, notes, melody, reply] = song.bars[n];
  const step = 15 / song.bpm;
  const at = s => (n * 16 + s) * step;
  const boss = song === BOSS;
  const fill = n % 4 === 3;
  const bridge = !boss && n >= 8 && n < 12;
  const kicks = bridge ? [0, 6, 10] : boss && n % 2 ? [0, 3, 6, 8, 12, 14] : [0, 4, 8, 12];
  for (const s of kicks) drum(stems.drums, at(s), 50, s === 0 ? 0.87 : 0.76);
  for (const s of bridge ? [8] : [4, 12]) snare(stems.drums, at(s) + 0.007, 0.36, random);
  if (n % 2) snare(stems.drums, at(fill ? 10 : 15), 0.11, random);
  for (let s = 0; s < 16; s++) {
    const offbeat = s % 4 === 2;
    const t = at(s) + (s % 2 ? 0.008 : 0);
    if (s % 2 === 0 || boss || fill) {
      hat(stems.percussion, t, offbeat ? 0.19 : 0.065, offbeat ? 0.136 : s % 2 ? 0.041 : 0.067, random);
    }
    if ((!bridge || s % 2 === 0) && !(fill && s >= 12)) {
      const midi = notes[ARPS[(n >> 1) % 2][s]] + (s >= 8 && n % 2 ? 12 : 0);
      pluck(stems.arp, t, midi, step * 2.8, offbeat ? 0.23 : s % 2 ? 0.094 : 0.165, false);
    }
  }
  if (fill) {
    const hits = n % 8 === 7 ? [8, 10, 11, 12, 14, 15] : [11, 12, 14];
    for (const s of hits) drum(stems.percussion, at(s), 180 - (s - 8) * 14, 0.36, true);
  }
  if (n % 4 === 0) hat(stems.percussion, at(0), 1.3, 0.11, random);

  const pattern = boss ? GYRE_BASS : BASS[n % 2];
  for (const [s, oct, length] of pattern) {
    if (fill && s >= 14) continue;
    bass(stems.bass, at(s), root + oct, length * step, oct ? 0.17 : 0.225, boss);
  }
  for (const m of notes) pad(stems.pad, at(0), m, step * 16, 0.056);
  for (const [s, m, length] of melody) {
    lead(stems.lead, at(s), m, step * length * 0.91, length >= 3 ? 0.142 : 0.121, s === 0 ? -0.1 : -0.026);
  }
  for (const [s, m, length] of reply) pluck(stems.answer, at(s), m, (length + 4) * step, 0.25, true);

  duckBass(stems.bass, kicks, at, step);
}

function duckBass(out, kicks, at, step) {
  // Print the sidechain into the bass. A 4 ms dip avoids a hard gain step.
  for (const s of kicks) {
    const offset = Math.round(at(s) * RATE);
    for (let i = 0; i < step * 2 * RATE; i++) {
      const t = i / RATE;
      out[offset + i] *= 1 - 0.67 * fade(t / 0.004) * (1 - t / (2 * step)) ** 2;
    }
  }
}

// Bright, octave-doubled lead for Solar Wake. The two detuned partials
// widen as the note opens. Helix takes the same line down into a growl.
function flare(out, start, midi, len, v, helix) {
  const f = freq(midi);
  let phase = 0;
  voice(out, start, len + 0.076, t => {
    const sweep = fade(1 - t / 0.026);
    const vibrato = fade((t - 0.076) / 0.14) * 0.006 * sin(t * 6.1);
    phase += f * (1 + vibrato - sweep * sweep * 0.08) / RATE;
    const spread = 0.17 * sin(phase * 0.013);
    const edge = lookup(brass, phase + spread) + lookup(reed, phase - spread);
    const low = lookup(saw, phase * 0.5) + 0.52 * sin(phase * 0.501);
    const attack = Math.exp(-t * 17) * sin(phase * 3);
    const shape = fade(t / 0.005) * fade((len + 0.076 - t) / 0.098);
    const body = edge * (helix ? 0.62 : 0.95) + low * (helix ? 1.42 : 0.56);
    return v * shape * (body + attack * 0.38);
  });
}

// Hammered electric piano used for answers and the offbeat chord stabs.
function keys(out, start, midi, len, v) {
  const f = freq(midi);
  voice(out, start, len, t => {
    const p = t * f;
    const hammer = Math.exp(-t * 22) * (0.37 * sin(p * 3.009) + 0.22 * sin(p * 6.018));
    const sustain = sin(p) + 0.47 * lookup(bell, p * 1.002) + 0.29 * sin(p * 2.001);
    return v * fade(t / 0.003) * fade((len - t) / 0.035) * Math.exp(-2.5 * t / len) * (sustain + hammer);
  });
}

const RUN = [[0, 0, 2], [2, 12, 2], [5, 0, 1], [6, 12, 2], [8, 0, 1], [9, 0, 2], [11, 12, 1], [12, 0, 2], [14, 12, 2]];
const SPIRAL = [[0, 0, 2], [2, 12, 1], [3, 0, 2], [5, 12, 1], [6, 0, 1], [7, 12, 1], [8, 0, 2], [10, 12, 1], [11, 0, 2], [13, 12, 1], [14, 0, 2]];

function solarBar(stems, song, n, random) {
  const [root, notes, melody, reply] = song.bars[n];
  const step = 15 / song.bpm;
  const at = s => (n * 16 + s) * step;
  const helix = song === HELIX;
  const breakbeat = n >= 8 && n < 12;
  const fill = n % 4 === 3;

  // Alternating two-step breaks, a half-time bridge, and two 3+3+2
  // rotations for the boss. The snare and hats pull slightly apart.
  const kicks = breakbeat ? [0, 6, 11] : helix ? [0, 3, 6, 8, 11, 14]
    : n % 2 ? [0, 5, 10, 13] : [0, 7, 10];
  for (const s of kicks) drum(stems.drums, at(s), helix ? 55 : 62, s === 0 ? 0.92 : 0.74);
  for (const s of breakbeat ? [8] : [4, 12]) {
    snare(stems.drums, at(s), 0.41, random);
    snare(stems.drums, at(s) + 0.017, 0.16, random);
  }
  for (const s of fill ? [9, 10, 13, 14, 15] : [7, 15]) {
    snare(stems.percussion, at(s) + 0.008, fill ? 0.205 : 0.092, random);
  }
  for (let s = 0; s < 16; s++) {
    if (breakbeat && s % 2) continue;
    const offbeat = s % 4 === 2;
    hat(stems.percussion, at(s) + (s % 2 ? 0.011 : 0), offbeat ? 0.16 : 0.062,
      offbeat ? 0.123 : s % 2 ? 0.058 : 0.092, random);
  }
  if (n % 4 === 0) hat(stems.percussion, at(0), 1.55, 0.12, random);
  if (fill) {
    for (const s of [8, 11, 14]) drum(stems.percussion, at(s), 165 - 14 * (s - 8), 0.35, true);
  }
  for (const [s, oct, length] of helix ? SPIRAL : RUN) {
    if (fill && s >= 13) continue;
    bass(stems.bass, at(s), root + oct, length * step, oct ? 0.194 : 0.242, helix);
  }
  for (const m of notes) pad(stems.pad, at(0), m, step * 16, 0.051);

  // Split the chord between hands, swapping registers against the bass.
  for (const s of helix ? [0, 3, 6, 8, 11, 14] : [2, 6, 9, 14]) {
    const pair = (n + s) % 2;
    keys(stems.arp, at(s), notes[pair], step * 4.5, 0.127);
    keys(stems.arp, at(s) + 0.009, notes[pair + 2], step * 4, 0.118);
  }
  for (const [s, m, length] of melody) {
    flare(stems.lead, at(s), m, step * length * 0.92, helix ? 0.145 : 0.154, helix);
  }
  for (const [s, m, length] of reply) keys(stems.answer, at(s), m, step * (length + 4), 0.212);
  duckBass(stems.bass, kicks, at, step);
}

function frontierBar(stems, song, n, random) {
  const [root, chord, melody, reply] = song.bars[n];
  const step = 15 / song.bpm;
  const at = s => (n * 16 + s) * step;
  const bridge = n >= 4 && n < 8 && !song.battle;
  const kicks = bridge ? [0, 6, 11] : song.beat;
  for (const s of kicks) drum(stems.drums, at(s), song.battle ? 49 : 57, s ? 0.74 : 0.9);
  for (const s of bridge || song.half ? [8] : [4, 12]) snare(stems.drums, at(s), 0.44, random);
  for (let s = 0; s < 16; s += bridge ? 2 : 1) {
    hat(stems.percussion, at(s) + (s % 2 ? 0.009 : 0), s % 4 === 2 ? 0.17 : 0.08,
      s % 4 === 2 ? 0.134 : 0.057, random);
    if (s % 2 === 0) {
      const m = chord[(s / 2 + n) % 4];
      pluck(stems.arp, at(s), m + (s % 4 ? 12 : 0), step * 4, 0.17, song.voice === 'bell');
    }
  }
  if (n % 4 === 3 || song.toms) {
    for (const s of [9, 12, 14]) drum(stems.percussion, at(s), 190 - (s - 9) * 17, 0.32, true);
  }
  song.bass.forEach((s, i) => {
    const length = Math.min(3, (song.bass[i + 1] ?? 16) - s);
    bass(stems.bass, at(s), root + (i % 3 === 1 ? 12 : 0), step * length, 0.231, song.battle);
  });
  for (const m of chord) pad(stems.pad, at(0), m, step * 16, 0.048);
  for (const [s, m, length] of melody) {
    const len = step * length;
    if (song.battle || song.voice === 'brass') flare(stems.lead, at(s), m, len * 0.84, 0.105, song.battle);
    else if (song.voice === 'keys') keys(stems.lead, at(s), m, len + 0.34, 0.29);
    else if (song.voice === 'bell') pluck(stems.lead, at(s), m, len + 0.45, 0.28, true);
    else lead(stems.lead, at(s), m, len * 0.9, 0.134, -0.05);
  }
  for (const [s, m] of reply) pluck(stems.answer, at(s), m + 12, step * 6, 0.208, true);
  duckBass(stems.bass, kicks, at, step);
}

function cue(kind, solar) {
  const win = kind === 'victory';
  const loss = kind === 'gameover';
  const len = win ? 4.1 : loss ? 3.4 : 1.45;
  const data = new Float32Array(Math.round(len * RATE));
  // Resolve the opening minor third to F# for the major-key victory fanfare.
  const notes = solar
    ? win ? [78, 76, 78, 81, 85, 86] : loss ? [78, 76, 74, 71, 66] : [78, 76, 78, 81, 86]
    : win ? [69, 74, 78, 76, 81, 86] : loss ? [77, 76, 74, 69, 62] : [69, 74, 77, 76, 81];
  const beat = win ? 0.15 : loss ? 0.23 : 0.085;
  notes.forEach((m, i) => {
    pluck(data, i * beat, m, i === notes.length - 1 ? 1 : beat * 3, 0.29, true);
    if (win || loss) lead(data, i * beat, m, i === notes.length - 1 ? 1.3 : beat, 0.094, 0);
  });
  if (win || loss) {
    const chord = solar && loss ? [47, 54, 59, 62, 66] : [50, 57, 62, win ? 66 : 65, 69];
    for (const m of chord) pad(data, 0, m, len - 0.45, 0.049);
    drum(data, 0, 73, 0.64, true);
  }
  for (let i = 0; i < data.length; i++) data[i] = 0.89 * Math.tanh(data[i]);
  return data;
}

// Calls emit once per ready clip so the stage can start while the boss renders.
// The optional pause lets the fallback renderer yield between bars.
export async function renderScore(emit, pause, bank = 'stage', signal) {
  if (signal?.aborted) return;
  const solar = bank === 'solar';
  const songs = THEMES[bank] ? suite(bank) : solar ? [['solar', SOLAR], ['helix', HELIX]] : [['stage', STAGE], ['boss', BOSS]];
  const renderBar = THEMES[bank] ? frontierBar : solar ? solarBar : bar;
  let seed = 63522;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  for (const name of ['clear', 'victory', 'gameover']) emit({ name, channels: [cue(name, solar)] });
  for (const [name, song] of songs) {
    const length = Math.round(song.bars.length * 240 / song.bpm * RATE);
    const stems = Object.fromEntries(STEMS.map(k => [k, new Float32Array(length)]));
    for (let i = 0; i < song.bars.length; i++) {
      renderBar(stems, song, i, random);
      if (pause) await pause();
      if (signal?.aborted) return;
    }
    const d = stems.drums;
    for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i]);
    emit({ name, bars: song.bars.length, channels: STEMS.map(k => stems[k]) });
  }
}
