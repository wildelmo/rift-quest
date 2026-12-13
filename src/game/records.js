// A continue resets the score. Record each life stock once, on defeat or victory.
const KEY = 'rift.log';
const empty = { flights: 0, clears: 0, wave: 0, chain: 0, grazes: 0, clean: 0, oneCredit: 0, solar: 0, mirror: 0, perfect: 0, furthest: 0 };

export const MEDALS = [
  ['First contact', 'Reach the second wave', (r) => r.wave >= 2],
  ['Untouchable', 'Finish a wave without a hit', (r) => r.clean > 0],
  ['Thread the needle', 'Graze 50 shots in one stage', (r) => r.grazes >= 50],
  ['Chain reaction', 'Reach a 25-kill chain', (r) => r.chain >= 25],
  ['Gyre breaker', 'Defeat the Gyre', (r) => r.clears > 0],
  ['Mirror', 'Return three shots with one deflection', r => r.mirror >= 3],
  ['Daybreak', 'Defeat the Helix', r => r.solar > 0],
  ['Solar ace', 'Beat the Gyre and Helix without continuing', r => r.perfect > 0],
  ['Clear passage', 'Escape the Drift Belt', r => r.furthest >= 5],
  ['Radio silence', 'Shut down Ghost Signal', r => r.furthest >= 9],
  ['Homecoming', 'Defeat Zenith at Last Light', r => r.furthest >= 12],
  ['One credit', 'Clear a stage without continuing', (r) => r.oneCredit > 0],
];

export function readLog() {
  const log = { ...empty };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    for (const key of Object.keys(log)) {
      if (Number.isSafeInteger(saved?.[key]) && saved[key] >= 0) log[key] = saved[key];
    }
  } catch { /* Private browsing or a corrupt record */ }
  return log;
}

export function recordFlight(log, game) {
  const locked = MEDALS.filter(([, , test]) => !test(log));
  const clear = game.state === 'victory';
  log.flights++;
  if (clear) {
    log.clears++;
    log.furthest = Math.max(log.furthest, game.stageIndex + 1);
  }
  if (clear && game.stageIndex === 1) {
    log.solar++;
    if (game.carry && !game.continues) log.perfect++;
  }
  log.mirror = Math.max(log.mirror, game.deflector?.best ?? 0);
  if (clear && !game.continues) log.oneCredit++;
  log.wave = Math.max(log.wave, game.waveIndex + 1);
  log.chain = Math.max(log.chain, game.maxChain);
  log.grazes = Math.max(log.grazes, game.grazes);
  log.clean = Math.max(log.clean, game.stats.noMissWaves);
  try { localStorage.setItem(KEY, JSON.stringify(log)); } catch { /* Keep in memory */ }
  return locked.filter(([, , test]) => test(log)).map(([name]) => name);
}
