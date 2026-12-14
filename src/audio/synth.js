// Offline instruments for the score. All voices write into circular stems so a
// cymbal, kick or pad can decay through the loop point without extra pre-roll.
import { STAGE, BOSS, RATE, STEMS } from './score.js';
import { THEMES, suite } from './frontier.js';
import { SOLAR, HELIX } from './solar.js';

const SAMPLE_COUNT = 4096;
const freq = midi => 440 * 2 ** ((midi - 69) / 12);
const lookup = (table, cycles) => table[(cycles * SAMPLE_COUNT) & (SAMPLE_COUNT - 1)];
const fade = x => Math.max(0, Math.min(1, x));

// Bound the partials of each wavetable to keep the top notes below Nyquist.
function wave(partials) {
  const table = new Float32Array(SAMPLE_COUNT);
  for (let k = 0; k < partials.length; k++) {
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      table[i] += partials[k] * Math.sin((k + 1) * i * 2 * Math.PI / SAMPLE_COUNT);
    }
  }
  return table;
}

function voice(out, start, duration, sample) {
  const offset = Math.round(start * RATE);
  const count = Math.round(duration * RATE);
  for (let i = 0; i < count; i++) {
    out[(offset + i) % out.length] += sample(i / RATE);
  }
}

const sine = wave([1]);
const sin = phase => lookup(sine, phase);
const bow = wave([1, 0.49, 0.16, -0.08, -0.13, 0.066, 0.092, -0.03, 0.044]);
const felt = wave([1, 0.27, -0.048, 0.026]);
const horn = wave([1, 0.6, 0.48, 0.29, 0.17, 0.13, 0.09, 0.07, 0.03, -0.02, -0.04, -0.07]);

// Detuned desks with independent slow pitch drift. Staggering the bows
// leaves the attack of the drum exposed and joins chord changes across bars.
function strings(out, start, midi, len, gain) {
  const f = freq(midi), life = len + 0.61;
  voice(out, start, life, t => {
    const p = t * f;
    const drift = 0.39 * sin(0.38 * t + midi * 0.13);
    const body = lookup(bow, p * 1.0037 + drift) + lookup(felt, p * 0.996 - drift)
      + 0.61 * lookup(bow, p * 1.001 - drift * 0.31);
    return gain * fade(t / 0.46) * fade((life - t) / 0.79) * body;
  });
}

// A single bowed line or a breath of low brass. Open the upper partials
// into the middle of each note and let the pitch settle independently.
function swell(out, start, midi, len, gain, heavy, ice) {
  const f = freq(midi), life = len + 0.29;
  let phase = 0;
  voice(out, start, life, t => {
    const push = fade(t / (heavy ? 0.13 : 0.38)) * fade((life - t) / 0.46);
    const vibrato = 0.003 * sin(4.3 * t) * fade(t - 0.22);
    phase += (1 - (heavy ? 0.059 : 0.018) * fade(1 - t / 0.17) ** 2 + vibrato) * f / RATE;
    const body = lookup(bow, phase * 0.996) + 0.82 * lookup(felt, phase * 1.004);
    const edge = heavy ? lookup(horn, phase) + 0.85 * lookup(bow, phase / 2) :
      ice ? sin(phase * 2.003 + 0.18 * sin(0.47 * t)) * 0.39 + 0.56 * sin(phase) : lookup(bow, phase);
    return gain * push * (body + push * edge);
  });
}

// Felt piano and its sympathetic strings. Slightly inharmonic partials
// die away before the fundamental, without a square-wave key click.
function hammer(out, start, midi, len, gain) {
  const f = freq(midi);
  voice(out, start, len, t => {
    const p = t * f;
    const strike = (0.35 * sin(p * 3.003) + 0.19 * sin(p * 5.027)) * Math.exp(-t * 12);
    const strings = lookup(felt, p) + 0.55 * sin(p * 1.0021) + 0.21 * sin(p * 2.0009);
    return gain * fade(t / 0.011) * fade((len - t) / 0.17) * Math.exp(-3.4 * t / len) * (strike + strings);
  });
}

function bass(out, start, midi, len, heavy) {
  const f = freq(midi);
  voice(out, start, len, t => {
    const p = t * f;
    const filter = (heavy ? 0.7 : 0.32) * Math.exp(-8 * t);
    const growl = lookup(horn, p * 1.994) * filter + 0.47 * lookup(bow, p * 2.005);
    return 0.215 * fade(t / 0.016) * fade((len - t) / 0.076) * (sin(p) + 0.44 * lookup(felt, p) + growl);
  });
}

// A large skin, the sympathetic second head and a filtered beater.
// The low partial controls weight. The skin reads on small speakers.
function drum(out, start, pitch, gain, random) {
  let noise = 0;
  voice(out, start, 0.83, t => {
    noise += 0.39 * (random() - noise);
    const p = pitch * t + 2.34 * (1 - Math.exp(-t * 29));
    const skin = sin(p) + sin(1.59 * p) * 0.42 + sin(2.13 * p) * 0.19;
    const hit = (noise * 1.5 + sin(3.78 * p) * 0.33) * Math.exp(-54 * t);
    const shell = 0.25 * sin(1.018 * p) * Math.exp(-4.8 * t);
    return gain * fade(t / 0.002) * fade((0.83 - t) / 0.11) * (skin * Math.exp(-10.2 * t) + shell + hit);
  });
}

// Shifting noise under a resonant plate. The foundry uses longer,
// inharmonic metal tails. Elsewhere the strike is a brushed backbeat.
function plate(out, start, pitch, gain, metal, random) {
  const life = metal ? 0.91 : 0.51;
  let slow = 0, fast = 0;
  voice(out, start, life, t => {
    const x = random();
    fast += (x - fast) * 0.66;
    slow += (x - slow) * 0.18;
    const dust = (fast - slow) * Math.exp(-t * 17);
    const p = pitch * t;
    const ring = sin(p) + 0.42 * sin(p * 2.76) + 0.29 * sin(p * 5.41);
    return gain * fade(t / 0.002) * fade((life - t) / 0.08) *
      (dust + 0.49 * ring * Math.exp(-t * (metal ? 5.6 : 18)));
  });
}

function rise(out, start, len, random) {
  let air = 0, low = 0;
  voice(out, start, len, t => {
    air += (random() - air) * (0.03 + 0.25 * t / len);
    low += (air - low) * 0.07;
    return 0.32 * (air - low) * (t / len) ** 2 * fade((len - t) / 0.18);
  });
}

// Keep the opening two stages' harmonic movement. The phrases now leave
// rests between the lead and response, with the rhythm in the lower voices.
const opening = new Map([
  [STAGE, { beat: [0, 6, 10], bass: [0, 3, 6, 10, 14], voice: 'strings' }],
  [BOSS, { beat: [0, 3, 7, 10, 13], bass: [0, 3, 5, 8, 10, 13], voice: 'brass', battle: true }],
  [SOLAR, { beat: [0, 7, 10, 13], bass: [0, 5, 8, 11, 14], voice: 'felt' }],
  [HELIX, { beat: [0, 3, 6, 8, 11, 14], bass: [0, 3, 6, 8, 11, 14], voice: 'strings', battle: true }],
]);

function bar(stems, song, n, random) {
  const [root, notes, melody, reply] = song.bars[n];
  const part = opening.get(song) || song;
  const { battle, voice } = part;
  const iron = voice === 'iron', ice = voice === 'ice';
  const step = 15 / song.bpm;
  const at = s => (n * 16 + s) * step;
  const wide = !battle && n >= song.bars.length / 2 && n < song.bars.length / 2 + 2;
  const fill = n % 4 === 3;
  const kicks = wide ? [0, 10] : fill ? part.beat.filter(s => s < 11) : part.beat;

  for (const s of kicks) drum(stems.drums, at(s), iron ? 49 : 55, s ? 0.58 : 0.81, random);
  if (!wide || n % 2) {
    plate(stems.drums, at(8) + 0.013, iron ? 219 : 171, iron ? 0.53 : 0.42, iron, random);
    drum(stems.drums, at(8), iron ? 95 : 128, 0.35, random);
  }
  const steps = wide ? [6, 13] : iron ? [3, 6, 11, 14] : ice ? [3, 11, 14] :
    part.half ? [2, 5, 10, 15] : [2, 6, 9, 11, 14];
  for (const s of steps) {
    plate(stems.percussion, at(s) + (s % 2 ? 0.015 : 0.004), iron ? 323 : 282 + s * 11,
      (s === 11 || s === 6 ? 0.21 : 0.112) * (1 + 0.085 * random()), iron, random);
  }
  if (fill || part.toms) {
    const rolls = fill ? [10, 12, 13.86, 14.08] : [5, 11];
    rolls.forEach((s, i) => drum(stems.percussion, at(s), 148 - i * 18, i === 2 ? 0.15 : 0.32, random));
  }
  if (fill) rise(stems.percussion, at(4), step * 12, random);

  const pulses = wide ? [0, 8] : battle && song.beat ? song.beat : part.bass;
  pulses.forEach((s, i) => {
    const length = ((pulses[i + 1] ?? 16) - s) * step;
    const midi = root > 43 ? root - 12 : root;
    bass(stems.bass, at(s), midi, length * (iron ? 0.77 : 0.93), battle || iron);
  });
  // Duck the bass on the kick so both remain clear through headset speakers.
  for (const s of kicks) {
    const offset = Math.round(at(s) * RATE);
    for (let i = 0; i < 0.19 * RATE; i++) {
      const t = i / RATE;
      stems.bass[offset + i] *= 1 - 0.7 * fade(t / 0.004) * (1 - t / 0.19) ** 2;
    }
  }

  notes.forEach((m, i) => strings(stems.pad, at(0) + i * 0.026, m, step * 16, 0.046));
  const pattern = wide ? [0, 10] : iron ? [0, 3, 8, 14] :
    ice ? [1, 7, 12] : n % 2 ? [0, 5, 8, 11, 14] : [0, 3, 6, 10, 13];
  pattern.forEach((s, i) => {
    const pitch = notes[(n + i * 3) % 4];
    hammer(stems.arp, at(s), pitch > 60 ? pitch - 12 : pitch, step * (iron ? 4 : 7), 0.146);
  });

  // The later planetary themes and the opening movements supply a dense
  // sketch. Phrase around its first and last accents in the tenor register.
  const line = part.line ? melody : n % 4 === 3 ? [] :
    n % 2 ? [[2, melody.at(-1)[1] - 12, 11]] :
      [[0, melody[0][1] - 12, 7], [8, melody.at(-1)[1] - 12, 8]];
  for (const [s, m, length] of line) {
    if (voice === 'felt' || voice === 'keys') hammer(stems.lead, at(s), m, step * length + 0.41, 0.28);
    else swell(stems.lead, at(s), m, step * length, 0.119, iron || battle || voice === 'brass', ice);
  }
  const [s, m] = reply[0];
  const response = m > 71 ? m - 12 : m;
  if (n % 2) strings(stems.answer, at(s), response, step * 5, 0.098);
  else hammer(stems.answer, at(s), response, step * 8, 0.189);
}

function cue(kind, tonic, random) {
  const win = kind === 'victory', loss = kind === 'gameover';
  const len = win ? 4.1 : loss ? 3.4 : 1.45;
  const data = new Float32Array(Math.round(len * RATE));
  const chord = win ? [0, 7, 12, 16, 26] : loss ? [0, 7, 13, 15] : [0, 7, 14];
  for (const offset of chord) strings(data, 0, tonic + offset, len - 0.65, 0.072);
  drum(data, 0, 62, 0.53, random);
  hammer(data, 0.022, tonic + 19, len * 0.76, 0.23);
  if (win || loss) swell(data, 0.53, tonic + (loss ? 12 : 16), len - 0.91, 0.14, win, false);
  for (let i = 0; i < data.length; i++) data[i] = 0.89 * Math.tanh(data[i]);
  return data;
}

// Calls emit once per ready clip so the stage can start while the boss renders.
// The optional pause lets the fallback renderer yield between bars.
export async function renderScore(emit, pause, bank = 'stage', signal) {
  if (signal?.aborted) return;
  const solar = bank === 'solar';
  const songs = THEMES[bank] ? suite(bank) : solar ? [['solar', SOLAR], ['helix', HELIX]] : [['stage', STAGE], ['boss', BOSS]];
  let seed = 63522;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  for (const name of ['clear', 'victory', 'gameover']) emit({ name, channels: [cue(name, songs[0][1].bars[0][0], random)] });
  for (const [name, song] of songs) {
    const length = Math.round(song.bars.length * 240 / song.bpm * RATE);
    const stems = Object.fromEntries(STEMS.map(k => [k, new Float32Array(length)]));
    for (let i = 0; i < song.bars.length; i++) {
      bar(stems, song, i, random);
      if (pause) await pause();
      if (signal?.aborted) return;
    }
    const d = stems.drums;
    // The asymmetric kick transient acquires DC after saturation. Remove
    // the mean from the entire loop to leave the seam and bass phase intact.
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] = Math.tanh(d[i]);
    const mean = sum / d.length;
    for (let i = 0; i < d.length; i++) d[i] -= mean;
    emit({ name, bars: song.bars.length, channels: STEMS.map(k => stems[k]) });
  }
}
