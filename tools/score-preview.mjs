// Export three flight excerpts for review, without loading any preview files
// into the game. Uses the actual offline stems and wave mix gains. Requires FFmpeg.
import { spawnSync } from 'node:child_process';
import { RATE, STEMS } from '../src/audio/score.js';
import { ARRANGEMENTS } from '../src/audio/music.js';
import { renderScore } from '../src/audio/synth.js';

const sections = [['glass', 'wave'], ['forge', 'wavePeak'], ['drift', 'waveRise']];
const frames = RATE * 12;
const stereo = new Float32Array(sections.length * frames * 2);
for (const [i, [bank, mix]] of sections.entries()) {
  const abort = new AbortController();
  await renderScore(({ name, bars, channels }) => {
    if (name !== bank) return;
    const length = channels[0].length;
    const tap = Math.round(length / bars * 3 / 16);
    const levels = STEMS.map(stem => ARRANGEMENTS[mix][stem] ?? 0);
    const sends = STEMS.map(stem => ['lead', 'answer', 'arp'].includes(stem));
    for (let f = 0; f < frames; f++) {
      let dry = 0, left = 0, right = 0;
      for (const [j, ch] of channels.entries()) {
        dry += ch[f] * levels[j];
        if (!sends[j]) continue;
        left += ch[(f + length - tap) % length] * levels[j];
        right += ch[(f + length - tap * 2) % length] * levels[j];
      }
      const env = 0.51 * Math.min(1, f / (RATE * 0.04), (frames - f) / (RATE * 0.55));
      const p = 2 * (i * frames + f);
      stereo[p] = (dry + 0.34 * left) * env;
      stereo[p + 1] = (dry + 0.22 * right) * env;
    }
    abort.abort();
  }, null, bank, abort.signal);
}
const file = process.argv[2] ?? 'production/qa/flight-mix.mp3';
const proc = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(RATE),
  '-ac', '2', '-i', 'pipe:0', '-b:a', '112k', '-metadata', 'title=RIFT • Glass Tide / Ember Forge / Drift Belt', file],
{ input: new Uint8Array(stereo.buffer), stdio: ['pipe', 'inherit', 'inherit'] });
if (proc.error) throw proc.error;
process.exitCode = proc.status;
