export function displaySettings() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem('rift.display')); } catch { /* optional */ }
  return {
    quality: ['sharp', 'fast'].includes(saved?.quality) ? saved.quality : 'auto',
    reduce: typeof saved?.reduce === 'boolean' ? saved.reduce : matchMedia('(prefers-reduced-motion: reduce)').matches,
  };
}

// Count missed vs. on-time frames over windows. Avoid resizing on startup,
// the occasional hitch, or a single late frame as a new enemy appears.
export class FrameBudget {
  constructor() {
    this.level = 0;
    this.frames = this.late = this.good = 0;
  }

  sample(ms, hz) {
    if (ms <= 0 || ms > 120) return false;
    if (ms > 1300 / hz) this.late++;
    if (++this.frames < hz * 2) return false;
    this.good = this.late < this.frames * 0.03 ? this.good + 1 : 0;
    const previous = this.level;
    if (this.late > this.frames * 0.15) this.level = Math.min(2, this.level + 1);
    else if (this.good >= 4 && this.level) {
      this.level--;
      this.good = 0;
    }
    this.frames = this.late = 0;
    return previous !== this.level;
  }
}

export function configureDisplay(renderer, settings, xr, level = 0) {
  const fast = settings.quality === 'fast', sharp = settings.quality === 'sharp';
  if (xr) {
    // WebXR locks framebuffer size for a session. Foveation can change live.
    if (!renderer.xr.isPresenting) renderer.xr.setFramebufferScaleFactor(fast ? 0.85 : 1);
    renderer.xr.setFoveation(fast ? 0.8 : sharp ? 0.15 : [0.35, 0.55, 0.75][level]);
  } else {
    const ratio = fast ? 0.85 : sharp ? Math.min(devicePixelRatio, 2) :
      Math.min(devicePixelRatio, 1.5) * [1, 0.88, 0.76][level];
    if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  }
}

// One bounded histogram per encounter. Use animation timestamps, including
// long frames, before the simulation clamps dt. Keep only the latest flight.
export class FlightTimings {
  constructor() {
    this.sections = new Map();
  }

  sample(game, mode, hz, ms) {
    if (game.state !== 'playing') {
      this.active = false;
      return;
    }
    if (this.flight !== game.stats) {
      this.flight = game.stats;
      this.mode = mode;
      this.hz = hz;
      this.sections.clear();
      this.active = false;
    }
    if (!this.active || !(ms > 0)) {
      this.active = true;
      return;
    }
    const phase = game.boss?.phase;
    const name = game.stageIndex > 1 ? (game.boss?.activePhase ? phase : game.world.name + ' ' + game.waveLabel)
      : phase === 'crown' || phase === 'lattice' || phase === 'heart' || phase === 'orbit' || phase === 'nova'
      ? phase : game.waveLabel.startsWith('WAVE ')
        ? (game.stageIndex ? 'Solar ' : '') + game.waveLabel
        : game.stageIndex ? 'Helix transitions' : 'Gyre transitions';
    let row = this.sections.get(name);
    if (!row) {
      row = { count: 0, total: 0, bins: new Uint32Array(2001) };
      this.sections.set(name, row);
    }
    row.count++;
    row.total += ms;
    row.bins[Math.min(2000, Math.round(ms * 2))]++;
  }

  report() {
    const rows = [];
    for (const [name, { count, total, bins }] of this.sections) {
      if (total < 1000) continue;
      let remaining = Math.ceil(count * 0.95);
      const index = bins.findIndex(n => (remaining -= n) <= 0);
      rows.push({ name, fps: Math.round(1000 * count / total), p95: index / 2 });
    }
    return rows;
  }
}
