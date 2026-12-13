// Dry combat takes. Times are in milliseconds, decay is one time constant.
// Render the moving parts into a single mono sample so a whole hull coming
// apart still needs only one voice. Each take gets its own scatter pattern.
const IMPACTS = {
  // duration, takes, output gain, layers
  shot: [124, 4, 0.41, ({ knock, grit, plate, rnd }) => {
    // Leading edge, pressure pulse, then a much smaller return clack.
    grit(0, 4, 3100, 0.45);
    knock(1, 16, 126, 0.59, 400, 3);
    grit(1, 14, 570, 0.44);
    knock(2, 8, 348, 0.31, 810, 4);
    grit(4, 22, 1440, 0.17, 4);
    plate(28 + rnd() * 7, 495, 0.17, 12);
  }],
  hit: [107, 4, 0.45, ({ knock, grit, plate, rnd }) => {
    grit(0, 5, 2650, 0.61);
    plate(1, 438, 0.44, 13);
    knock(2, 13, 198, 0.51, 190, 4);
    grit(6 + rnd() * 5, 10, 760, 0.37);
    grit(15 + rnd() * 6, 8, 2120, 0.22);
  }],
  tink: [133, 3, 0.45, ({ grit, plate, rnd }) => {
    // A glancing blow retains more ring than a direct hit.
    grit(0, 4, 3820, 0.49);
    plate(1, 718, 0.46, 26);
    grit(2, 14, 1530, 0.26);
    plate(12 + rnd() * 6, 1130, 0.16, 13);
  }],
  lance: [230, 1, 0.44, ({ knock, grit }) => {
    knock(0, 37, 79, 0.62, 310, 12);
    knock(2, 22, 162, 0.26, 650, 13);
    grit(2, 26, 910, 0.4);
    grit(12, 31, 2330, 0.28, 21);
    grit(18, 38, 389, 0.32, 9);
  }],
  // Incoming fire has a rising, breathier edge, distinct from the player.
  enemyShot: [125, 2, 0.22, ({ knock, grit }) => {
    grit(0, 13, 970, 0.4);
    knock(1, 17, 571, 0.32, -304, 12);
    grit(6, 15, 2510, 0.31, 9);
  }],
  enemyShotBig: [250, 1, 0.31, ({ knock, grit, plate }) => {
    plate(0, 312, 0.27, 21);
    knock(2, 37, 266, 0.45, -147, 24);
    knock(4, 23, 553, 0.23, -324, 15);
    grit(3, 34, 770, 0.48);
    grit(11, 35, 2210, 0.28, 17);
  }],
  pop: [450, 3, 0.67, ({ knock, grit, plate, shards }) => {
    grit(0, 13, 2040, 0.88);
    plate(2, 274, 0.57, 22);
    knock(5, 51, 82, 0.79, 173, 14);
    grit(5, 46, 423, 0.88);
    grit(20, 68, 167, 0.48, 9);
    shards(12, 282, 12, 0.38);
  }],
  armorBreak: [850, 2, 0.91, ({ knock, grit, plate, shards }) => {
    // Tear across several plates, leaving room below for the simultaneous boom.
    plate(0, 329, 0.56, 41);
    grit(1, 41, 1400, 0.94);
    knock(4, 67, 119, 0.51, 266, 18);
    grit(16, 85, 452, 0.84);
    plate(53, 235, 0.66, 59);
    grit(81, 72, 2410, 0.51);
    plate(119, 173, 0.39, 51);
    shards(6, 602, 25, 0.51);
  }],
  boom: [1300, 1, 0.94, ({ blast, grit, plate, shards }) => {
    blast(0, 1, 1);
    plate(32, 189, 0.49, 72);
    grit(81, 153, 237, 0.84, 49);
    shards(9, 907, 31, 0.48);
  }],
  bigboom: [3400, 1, 0.94, ({ blast, grit, plate, shards }) => {
    blast(0, 1.3, 1.4);
    plate(82, 151, 0.72, 144);
    grit(130, 461, 128, 1.01, 153);
    blast(355, 1.1, 0.89);
    shards(17, 1810, 56, 0.49);
    blast(938, 1.54, 0.47);
    grit(964, 397, 68, 0.62, 253);
    shards(1030, 1820, 24, 0.24);
  }],
  death: [1500, 1, 0.93, ({ blast, knock, plate, shards }) => {
    blast(0, 0.88, 0.94);
    plate(4, 182, 0.82, 72);
    // The player's power bus spins down underneath the fracture.
    knock(24, 228, 52, 0.45, 238, 173);
    knock(25, 189, 110, 0.24, 454, 148);
    plate(127, 137, 0.48, 103);
    shards(31, 1070, 33, 0.55);
  }],
};

function nextSeed(state) {
  return (Math.imul(state, 1664525) + 1013904223) | 0;
}

function renderImpact(name, take, sampleRate) {
  const [duration, , volume, layers] = IMPACTS[name];
  const samples = sampleRate / 1000;
  const data = new Float32Array(Math.ceil(duration * samples));
  let seed = (duration * 9679 + take * 40699) | 0;
  function rnd() {
    seed = nextSeed(seed);
    return (seed >>> 0) / 4294967296;
  }

  // A flexing surface settles quickly towards its rest frequency.
  function knock(at, life, hz, level, bend = 0, settle = 1) {
    const begin = Math.round(at * samples);
    const end = Math.min(data.length, begin + 6 * life * samples);
    const step = 2 * Math.PI * hz / sampleRate;
    const decay = Math.exp(-1 / (life * samples));
    const relax = Math.exp(-1 / (settle * samples));
    let phase = 0, offset = 2 * Math.PI * bend / sampleRate;
    for (let i = begin; i < end; i++) {
      data[i] += Math.sin(phase) * level;
      phase += step + offset;
      offset *= relax;
      level *= decay;
    }
  }

  // Two-pole bandpass with bandwidth compensation. Low-frequency air
  // displacement and high, short fractures can use the same level scale.
  function grit(at, life, hz, level, attack = 0.4) {
    const begin = Math.round(at * samples);
    const rise = attack * samples;
    const end = Math.min(data.length, begin + rise + 6 * life * samples);
    const w = 2 * Math.PI * hz / sampleRate;
    const alpha = Math.sin(w) * 0.72;
    const a = 2 * Math.cos(w) / (1 + alpha);
    const b = (1 - alpha) / (1 + alpha);
    const gain = Math.sqrt(alpha / (1 + alpha));
    const decay = Math.exp(-1 / (life * samples));
    let state = seed;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = begin; i < end; i++) {
      state = nextSeed(state);
      const x = (state >>> 0) / 2147483648 - 1;
      const y = gain * (x - x2) + a * y1 - b * y2;
      if (i - begin < rise) data[i] += level * y * (i - begin) / rise;
      else {
        data[i] += level * y;
        level *= decay;
      }
      x2 = x1; x1 = x; y2 = y1; y1 = y;
    }
    seed = state;
  }

  // Shorter, inharmonic upper modes give the metal a hard leading edge.
  function plate(at, hz, level, life) {
    hz *= 0.91 + 0.18 * rnd();
    knock(at, life, hz, level * 0.72, hz * 0.09, 4);
    knock(at, life * 0.81, hz * 1.628, level * 0.47);
    knock(at, life * 0.57, hz * 2.793, level * 0.38);
    knock(at, life * 0.31, hz * 4.114, level * 0.34);
    grit(at, life * 0.42, hz * 2.2, level);
  }

  function shards(at, span, count, level) {
    for (let i = 0; i < count; i++) {
      const t = (i + rnd()) / count;
      const start = at + span * t * t;
      const size = 0.42 + rnd();
      const gain = level * (1 - 0.8 * t) * size;
      grit(start, 8 * size, 1870 / size, gain);
      if (i % 3 === 0) plate(start, 495 / size, gain * 0.76, 17 * size);
    }
  }

  function blast(at, size, level) {
    grit(at, 34 * size, 1930 / size, 1.2 * level);
    knock(at + 4, 129 * size, 65 / size, level, 130 / size, 23 * size);
    grit(at + 4, 93 * size, 484 / size, 1.24 * level);
    grit(at + 9, 194 * size, 123 / size, 1.11 * level, 16);
    grit(at + 36, 213 * size, 78 / size, 0.91 * level, 41);
  }

  layers({ knock, grit, plate, blast, shards, rnd });
  // Gentle saturation, remove DC/subsonics and tame the top of the crackle.
  let low = 0, dc = 0, peak = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i];
    const soft = x / Math.sqrt(1 + x * x);
    low += 0.61 * (soft - low);
    dc += 0.005 * (low - dc);
    data[i] = volume * (low - dc) * Math.min(1, (data.length - 1 - i) / (samples * 4));
    peak = Math.max(peak, Math.abs(data[i]));
  }
  if (peak > 0.95) {
    const scale = 0.95 / peak;
    for (let i = 0; i < data.length; i++) data[i] *= scale;
  }
  return data;
}

// Render one group at a time so a browser that blocks module workers can
// still yield between cues. The worker transfers ownership of the PCM.
export function* renderImpacts(sampleRate) {
  for (const [name, [, count]] of Object.entries(IMPACTS)) {
    const takes = Array.from({ length: count }, (_, i) => renderImpact(name, i, sampleRate));
    yield [name, takes];
  }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: sampleRate }) => {
    const bank = [...renderImpacts(sampleRate)];
    self.postMessage(bank, bank.flatMap(([, takes]) => takes.map(data => data.buffer)));
  };
}
