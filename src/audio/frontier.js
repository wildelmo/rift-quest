// Degree notation, zero is the tonic. Each world has a twelve-bar A/B/A'
// route, a rhythm section and a separate eight-bar response for its sentinel.
// The reply line changes register in the middle four. Four-note chord
// voicings stay close by inverting the upper three degrees as needed.
const minor = [0, 2, 3, 5, 7, 8, 10];
const dorian = [0, 2, 3, 5, 7, 9, 10];
const major = [0, 2, 4, 5, 7, 9, 11];

export const THEMES = {
  glass: {
    bpm: 128, tonic: 40, mode: dorian, voice: 'keys',
    chords: [0, 3, 5, 1, 2, 6, 3, 4, 0, 3, 2, 6],
    beat: [0, 7, 10, 14], bass: [0, 3, 6, 10, 12], rhythm: [0, 3, 7, 10, 12],
    call: [4, 8, 9, 5, 4], reply: [11, 9, 8, 4, 5],
    boss: { bpm: 152, chords: [0, 0, 5, 4, 2, 1, 3, 6], motif: [9, 8, 4, 2, 0], beat: [0, 3, 7, 9, 12] },
  },
  forge: {
    bpm: 142, tonic: 36, mode: minor, voice: 'brass', toms: true,
    chords: [0, 0, 2, 1, 5, 4, 3, 4, 0, 2, 6, 4],
    beat: [0, 4, 6, 8, 12], bass: [0, 2, 4, 7, 8, 12, 14], rhythm: [0, 2, 4, 8, 11, 12],
    call: [0, 0, 4, 3, 2, 0], reply: [7, 4, 5, 4, 1, 2],
    boss: { bpm: 156, chords: [0, 1, 0, 4, 5, 3, 1, 0], motif: [7, 2, 2, 3, 4, 1], beat: [0, 2, 5, 8, 10, 13] },
  },
  drift: {
    bpm: 154, tonic: 41, mode: minor, voice: 'reed',
    chords: [0, 4, 5, 2, 3, 4, 6, 4, 5, 6, 0, 4],
    beat: [0, 5, 8, 11, 14], bass: [0, 2, 3, 6, 8, 10, 11, 14], rhythm: [0, 4, 7, 10],
    call: [0, 2, 4, 8], reply: [9, 7, 4, 5],
  },
  veil: {
    bpm: 116, tonic: 38, mode: dorian, voice: 'bell',
    chords: [0, 3, 0, 6, 2, 1, 3, 5, 0, 3, 1, 6],
    beat: [0, 3, 8, 13], bass: [0, 5, 6, 9, 12], rhythm: [0, 3, 6, 8, 13],
    call: [2, 4, 7, 5, 8], reply: [9, 11, 8, 5, 4],
    boss: { bpm: 138, chords: [3, 2, 0, 1, 3, 2, 6, 0], motif: [7, 9, 4, 5, 7], beat: [0, 3, 6, 10, 13] },
  },
  storm: {
    bpm: 168, tonic: 39, mode: minor, voice: 'keys',
    chords: [0, 2, 0, 5, 6, 4, 3, 2, 0, 1, 5, 6],
    beat: [0, 3, 5, 10, 13], bass: [0, 2, 5, 6, 8, 10, 13, 15], rhythm: [0, 2, 3, 6, 10, 13],
    call: [0, 7, 4, 2, 1, 4], reply: [11, 9, 7, 4, 3],
    boss: { bpm: 178, chords: [0, 2, 3, 1, 0, 2, 5, 4], motif: [11, 4, 7, 9, 7], beat: [0, 5, 8, 11, 14] },
  },
  mirror: {
    bpm: 132, tonic: 42, mode: major, voice: 'reed', half: true,
    chords: [0, 4, 5, 3, 1, 3, 2, 4, 5, 2, 3, 0],
    beat: [0, 6, 10, 11], bass: [0, 3, 7, 8, 10, 13], rhythm: [0, 4, 6, 9, 12],
    call: [0, 2, 3, 4, 7], reply: [11, 9, 8, 7, 4],
    boss: { bpm: 162, chords: [5, 4, 3, 1, 1, 3, 4, 5], motif: [9, 7, 5, 7, 9], beat: [0, 3, 6, 9, 12] },
  },
  ghost: {
    bpm: 108, tonic: 37, mode: minor, voice: 'bell', half: true,
    chords: [0, 0, 6, 2, 1, 5, 0, 3, 5, 1, 4, 4],
    beat: [0, 6, 9], bass: [0, 3, 7, 10, 15], rhythm: [0, 1, 4, 11],
    call: [7, 7, 4, 2], reply: [1, 5, 4, 0],
  },
  red: {
    bpm: 158, tonic: 35, mode: minor, voice: 'brass', toms: true,
    chords: [0, 1, 4, 0, 2, 6, 5, 3, 0, 0, 1, 4],
    beat: [0, 3, 4, 8, 11, 12], bass: [0, 1, 3, 4, 6, 8, 9, 11, 12, 14], rhythm: [0, 2, 4, 7, 9, 10, 12],
    call: [4, 4, 3, 2, 0, 1, 4], reply: [5, 4, 7, 4, 1],
    boss: { bpm: 174, chords: [4, 4, 5, 0, 1, 0, 5, 4], motif: [4, 11, 10, 7, 8, 4], beat: [0, 1, 4, 7, 10, 12] },
  },
  eventide: {
    bpm: 124, tonic: 36, mode: [0, 1, 3, 5, 7, 8, 11], voice: 'keys', half: true,
    chords: [0, 0, 0, 1, 5, 3, 4, 6, 0, 1, 0, 4],
    beat: [0, 5, 10, 14], bass: [0, 4, 5, 8, 12, 13], rhythm: [0, 2.667, 5.333, 8, 12],
    call: [0, 7, 6, 4, 2], reply: [8, 7, 6, 5, 4],
    boss: { bpm: 149, chords: [0, 1, 4, 0, 3, 5, 6, 4], motif: [11, 8, 7, 6, 4], beat: [0, 3, 6, 8, 12] },
  },
  zenith: {
    bpm: 148, tonic: 38, mode: minor, voice: 'reed', toms: true,
    chords: [0, 5, 2, 6, 3, 5, 6, 4, 0, 2, 3, 4],
    beat: [0, 4, 8, 11, 14], bass: [0, 2, 3, 6, 8, 10, 12, 14], rhythm: [0, 3, 6, 8, 14],
    call: [4, 7, 9, 8, 7], reply: [11, 9, 7, 8, 4],
    boss: { bpm: 170, chords: [0, 0, 3, 4, 5, 6, 4, 0], motif: [4, 7, 9, 8, 4, 7], beat: [0, 3, 5, 8, 11, 14] },
  },
};

export function suite(key) {
  const theme = THEMES[key];
  const pitch = i => theme.tonic + theme.mode[(i % 7 + 7) % 7] + 12 * Math.floor(i / 7);
  function write(boss) {
    const part = boss ? theme.boss : theme;
    const bars = part.chords.map((d, n) => {
      const root = pitch(d);
      const voicing = [0, 2, 4, 8].map(i => {
        const p = pitch(d + i) + 12;
        return p > 68 ? p - 12 : p;
      });
      const lift = !boss && n >= 4 && n < 8;
      const motif = boss ? part.motif : n % 2 ? theme.reply : theme.call;
      const rhythm = boss ? part.beat : theme.rhythm;
      const melody = rhythm.map((t, j) => {
        const k = (j + (lift ? 2 : n % 4 === 3 ? 1 : 0)) % motif.length;
        const step = motif[k] + (n % 4 === 2 ? 2 : 0) + (d > 3 ? d - 7 : d);
        return [t, pitch(step) + (boss || lift ? 12 : 24), (rhythm[j + 1] ?? 16) - t];
      });
      const reply = (n % 2 ? [1, 6, 9, 14] : [2, 5, 11, 13]).map((t, j) =>
        [t, pitch(theme.reply[(j + n) % theme.reply.length]) + (lift ? 24 : 12)]);
      return [root, voicing, melody, reply];
    });
    return { ...theme, ...part, bars, battle: boss };
  }
  const songs = [[key, write(false)]];
  if (theme.boss) songs.push([key + '-boss', write(true)]);
  return songs;
}
