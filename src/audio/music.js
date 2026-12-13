import { RATE, STEMS } from './score.js';

// Stage and boss each run as a single phase-locked, multichannel loop. Waves
// trade the two melodic parts. The lattice exposes the clockwork arpeggio
// during the laser patterns, and the pulse drops back as the eye opens.
export const ARRANGEMENTS = {
  silent: {},
  title:     { pad: 0.97, arp: 0.48, answer: 0.71, lead: 0.22 },
  build:     { pad: 0.75, arp: 0.94, answer: 0.64, bass: 0.64, percussion: 0.67 },
  wave:      { pad: 0.57, arp: 0.44, answer: 0.34, lead: 0.88, bass: 0.8,  drums: 0.88, percussion: 0.44 },
  waveRise:  { pad: 0.71, arp: 0.91, answer: 0.96, lead: 0.42, bass: 0.9,  drums: 0.88, percussion: 0.82 },
  waveLead:  { pad: 0.35, arp: 0.73, answer: 0.6,  lead: 1,    bass: 0.92, drums: 0.97, percussion: 0.92 },
  wavePeak:  { pad: 0.63, arp: 0.86, answer: 0.91, lead: 1,    bass: 1,    drums: 1,    percussion: 1 },
  breather:  { pad: 0.99, arp: 0.33, answer: 0.87, bass: 0.27 },
  bossIntro: { pad: 1,    bass: 0.63, percussion: 0.44 },
  boss:      { pad: 0.46, arp: 0.56, answer: 0.41, lead: 0.94, bass: 1,    drums: 0.92, percussion: 0.82 },
  lattice:   { pad: 0.69, arp: 1,    answer: 1,    lead: 0.25, bass: 0.91, drums: 0.85, percussion: 1 },
  heart:     { pad: 0.91, arp: 0.38, answer: 0.67, lead: 0.97, bass: 0.84, drums: 0.7,  percussion: 0.37 },
  bossRage:  { pad: 0.63, arp: 0.91, answer: 0.88, lead: 1,    bass: 1,    drums: 1,    percussion: 1 },
  upgrade:   { pad: 0.90, arp: 0.63, answer: 0.56, percussion: 0.14 },
  launch:    { pad: 0.87, arp: 0.92, answer: 0.71, bass: 0.54, percussion: 0.72 },
  sunrise:   { pad: 0.54, arp: 0.64, answer: 0.49, lead: 0.77, bass: 0.86, drums: 0.9,  percussion: 0.78 },
  flare:     { pad: 0.83, arp: 0.91, answer: 0.96, lead: 0.49, bass: 0.89, drums: 0.94, percussion: 0.94 },
  corona:    { pad: 0.73, arp: 0.83, answer: 0.88, lead: 0.86, bass: 1,    drums: 1,    percussion: 1 },
  helixIntro: { pad: 0.81, arp: 0.45, bass: 0.72, percussion: 0.35 },
  orbit:     { pad: 0.42, arp: 0.96, answer: 0.91, lead: 0.49, bass: 0.87, drums: 0.86, percussion: 0.86 },
  nova:      { pad: 0.64, arp: 0.58, answer: 0.74, lead: 0.82, bass: 0.99, drums: 0.98, percussion: 1 },
};

// Fixed mix headroom in addition to the player's music slider.
const BUS_LEVEL = 0.51;

function renderInWorker(accept, bank, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./score-worker.js', import.meta.url), { type: 'module' });
    const finish = (error) => {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      if (error) reject(error);
      else resolve();
    };
    const cancel = () => finish();
    signal.addEventListener('abort', cancel, { once: true });
    worker.onerror = e => finish(new Error(e.message));
    worker.onmessage = ({ data }) => {
      try {
        if (data.error) throw new Error(data.error);
        if (data.done) finish();
        else accept(data);
      } catch (e) {
        finish(e);
      }
    };
    worker.postMessage(bank);
  });
}

export class Music {
  constructor() {
    this.userVolume = 1;
    this.ctx = null;
    this.playing = false;
    this._muffle = 0;
    this.arrangement = '';
    this.stems = {};
    this.cues = {};
    this.player = null;
    this.players = new Set();
  }

  /**
   * Keep one flight's score in memory. While switching banks the current
   * source owns its retiring buffer until the incoming loop crosses in.
   * Switching back during a render cancels the worker and any pending copies.
   */
  prerender(bank = 'stage') {
    if (this.bank === bank) return this.ready;
    if (typeof AudioBuffer === 'undefined') return Promise.resolve();
    this._render?.abort();
    this._render = new AbortController();
    const { signal } = this._render;
    this.bank = bank;
    this.stems = {};
    this.cues = {};
    const accept = ({ name, bars, channels }) => {
      if (signal.aborted || this.stems[name] || this.cues[name]) return;
      // A quick A → B → A retry can leave the A source playing. Reuse
      // its original buffer instead of keeping a second full copy.
      let buffer = this.player?.key === name ? this.player.src.buffer : null;
      if (!buffer) {
        buffer = new AudioBuffer({ numberOfChannels: channels.length, length: channels[0].length, sampleRate: RATE });
        channels.forEach((c, i) => buffer.copyToChannel(c, i));
      }
      if (bars) this.stems[name] = { buffer, barLen: buffer.duration / bars, bars };
      else this.cues[name] = buffer;
      this.tick();
    };
    this.ready = renderInWorker(accept, bank, signal).catch(async () => {
      // Some embedded browsers disallow module workers. Render the same score
      // in small batches instead of scheduling oscillators during combat.
      const { renderScore } = await import('./synth.js');
      await renderScore(accept, () => new Promise(resolve => setTimeout(resolve, 0)), bank, signal);
    }).catch(e => console.warn('Music rendering failed', e));
    return this.ready;
  }

  attach(ctx, destination, reverbSend) {
    this.ctx = ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = BUS_LEVEL;
    this.bed = ctx.createGain();
    this.bed.connect(this.bus);
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = Math.min(20000, ctx.sampleRate / 2);
    this.filter.Q.value = -1;
    this.volume = ctx.createGain();
    this.volume.gain.value = this.userVolume;
    this.bus.connect(this.filter).connect(this.volume).connect(destination);
    this.reverbSend = null;
    if (reverbSend) {
      this.reverbSend = ctx.createGain();
      this.reverbSend.gain.value = this.userVolume;
      this.reverbSend.connect(reverbSend);
    }
  }

  play(songName = 'stage', arrangement = 'title') {
    if ((arrangement === 'build' || arrangement === 'launch') && this.cue) {
      // A quick retry can precede the end of the previous run's fanfare.
      const t = this.ctx.currentTime;
      this._stopCue(t);
      this.bed.gain.cancelScheduledValues(t);
      this.bed.gain.setTargetAtTime(1, t, 0.06);
    }
    this.song = songName;
    const bank = songName === 'boss' ? 'stage' : songName === 'helix' ? 'solar' : songName.replace(/-boss$/, '');
    if (this.ctx) this.prerender(bank);
    this.arrange(arrangement);
    this.playing = !!this.ctx;
    this.tick();
  }

  arrange(name) {
    if (name === this.arrangement) return;
    this.arrangement = name;
    if (this.player && this.player.key === this.song) {
      this._mix(this.player, this.ctx.currentTime, name === 'silent' ? 0.1 : 0.18);
    }
  }

  stop() {
    this.playing = false;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    // The caller may suspend immediately. Don't leave a fade waiting to
    // play out the next time this context resumes.
    for (const p of this.players) {
      p.src.stop(now);
      this._disconnect(p);
    }
    this.player = null;
    if (this.cue) this.cue.src.stop(now);
    this.cue = null;
    this.bed.gain.cancelScheduledValues(now);
    this.bed.gain.setValueAtTime(1, now);
  }

  tick() {
    // A start request can arrive before either loop is ready. Keep the old
    // loop running until the new one is available. No per-beat work.
    if (!this.playing || this.player?.key === this.song || !this.stems[this.song]) return;
    const now = this.ctx.currentTime;
    const cur = this.player;
    let when = now + 0.03;
    if (cur && (this.song === 'boss' || this.song === 'helix' || this.song.endsWith('-boss'))) {
      // Begin the sentinel on the next downbeat. A restart or return to
      // the menu should respond immediately even during this transition.
      when = cur.t0 + Math.max(0, Math.ceil((when - cur.t0) / cur.barLen)) * cur.barLen;
    }
    for (const p of this.players) this._fadeOut(p, when);
    this._startPlayer(this.song, when);
  }

  _startPlayer(key, when) {
    const c = this.ctx;
    const { buffer, barLen } = this.stems[key];
    const p = { key, t0: when, barLen, gains: {} };
    p.src = c.createBufferSource();
    p.src.buffer = buffer;
    p.src.loop = true;
    const split = c.createChannelSplitter(STEMS.length);
    p.src.connect(split);
    p.out = c.createGain();
    p.out.connect(this.bed);
    p.send = c.createGain();
    if (this.reverbSend) p.send.connect(this.reverbSend);
    // Circular stems already contain the previous bar's release at sample 0.
    for (const output of [p.out, p.send]) {
      output.gain.setValueAtTime(0, when);
      output.gain.linearRampToValueAtTime(1, when + 0.006);
    }

    // Dotted eighth echoes alternate ears. Two finite, filtered taps keep
    // the dry signal centred and never feed the delay back into itself.
    const lp = c.createBiquadFilter();
    lp.frequency.value = 3300;
    lp.Q.value = -3;
    p.send.connect(lp);
    const stereo = c.createChannelMerger(2);
    for (let i = 0; i < 2; i++) {
      const tap = c.createDelay(1);
      tap.delayTime.value = barLen * (i + 1) * 3 / 16;
      const volume = c.createGain();
      volume.gain.value = i === 0 ? 0.34 : 0.22;
      lp.connect(tap).connect(volume).connect(stereo, 0, i);
    }
    stereo.connect(p.out);

    STEMS.forEach((name, ch) => {
      const g = c.createGain();
      split.connect(g, ch);
      g.connect(p.out);
      if (name === 'arp' || name === 'answer' || name === 'lead') g.connect(p.send);
      p.gains[name] = g;
    });
    this._mix(p, when, 0);
    p.src.onended = () => this._disconnect(p);
    p.src.start(when);
    this.players.add(p);
    this.player = p;
  }

  _disconnect(p) {
    if (!this.players.delete(p)) return;
    p.src.disconnect();
    p.out.disconnect();
    p.send.disconnect();
  }

  _mix(p, t, glide) {
    const levels = ARRANGEMENTS[this.arrangement] || ARRANGEMENTS.silent;
    for (const name of STEMS) {
      const gain = p.gains[name].gain;
      if (glide) gain.setTargetAtTime(levels[name] || 0, t, glide);
      else gain.value = levels[name] || 0;
    }
  }

  _fadeOut(p, when) {
    if (p.t0 >= when) {
      // A scheduled transition was cancelled before its downbeat.
      p.src.stop(when);
      return;
    }
    p.out.gain.setTargetAtTime(0, when, 0.035);
    p.send.gain.setTargetAtTime(0, when, 0.035);
    p.src.stop(when + 0.22);
  }

  /** Keep the score moving in slow motion or pause, with a softer top and tail. */
  setMuffle(amount) {
    if (!this.ctx || Math.abs(amount - this._muffle) < 0.005) return;
    this._muffle = amount;
    const t = this.ctx.currentTime;
    const f = Math.min(20000 * (1 - amount) ** 3 + 350, this.ctx.sampleRate / 2);
    this.filter.frequency.setTargetAtTime(f, t, 0.15);
    this.bus.gain.setTargetAtTime(BUS_LEVEL * (1 - amount * 0.45), t, 0.15);
    this._wetLevel(t);
  }

  _wetLevel(t) {
    const gain = this.userVolume * (1 - this._muffle);
    if (this.reverbSend) this.reverbSend.gain.setTargetAtTime(gain, t, 0.04);
  }

  setVolume(v) {
    this.userVolume = Math.min(1, Math.max(0, v));
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.volume.gain.setTargetAtTime(this.userVolume, t, 0.04);
    this._wetLevel(t);
  }

  _stopCue(t) {
    if (!this.cue) return;
    this.cue.gain.gain.setTargetAtTime(0, t, 0.01);
    this.cue.src.stop(t + 0.06);
    this.cue = null;
  }

  /** Make space for the result cue, then bring the current arrangement back. */
  jingle(kind) {
    const c = this.ctx;
    const buffer = this.cues[kind];
    if (!c || !buffer) return;
    const t = c.currentTime;
    this._stopCue(t);
    const src = c.createBufferSource();
    src.buffer = buffer;
    const gain = c.createGain();
    src.connect(gain).connect(this.bus);
    if (this.reverbSend) gain.connect(this.reverbSend);
    this.cue = { src, gain };
    src.onended = () => {
      if (this.cue?.src === src) this.cue = null;
      src.disconnect();
      gain.disconnect();
    };
    this.bed.gain.cancelScheduledValues(t);
    this.bed.gain.setTargetAtTime(kind === 'clear' ? 0.55 : 0.12, t, 0.03);
    this.bed.gain.setTargetAtTime(1, t + buffer.duration * 0.58, 0.28);
    src.start(t + 0.04);
  }
}
