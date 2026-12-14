import { Vector3 } from 'three';
import { spawnFormation, spawnBloom, spawnWraith } from '../enemies.js';
import { COLORS } from '../fx.js';
import { cone, dirTo, fan } from '../patterns.js';

export const v = (x, y, z) => new Vector3(x, y, z);
export const mouth = (g, name) => g.room.rifts[name].mouth(v(), 0.08);
export const flank = (g, side) => mouth(g, side < 0 ? 'frontL' : 'frontR');
export const centre = () => v(0, 0.12, -1.15);
export const live = b => b.parts.filter(p => p.alive);
export const clear = g => () => !g.hasHostiles();

export function* launch(g, key, hint) {
  g.openRifts(['frontL', 'frontR', 'front', 'ceiling']);
  yield 0.75;
  g._hintOnce(key, hint, 3.4);
}

// Author the flight curve in the forward hemisphere. Offset each member
// along it, staggering aimed bursts without spawning behind the player.
export function flight(g, side, curve, count = 5, duration = 7, opts = {}) {
  const from = flank(g, side), to = flank(g, -side);
  const points = [from];
  for (let i = 0; i <= 16; i++) points.push(curve(i / 16, side));
  points.push(to);
  spawnFormation(g, count, () => points, duration, {
    shots: 2, burst: 2, firstShot: 1.35, interval: 2.3, spacing: 0.28, jink: 0.009, ...opts,
  });
}

export function bloom(g, side, opts = {}) {
  return spawnBloom(g, flank(g, side), v(side * 0.43, 0.18, -0.9),
    { duration: 6.7, hp: 65, cone: 0.36, arms: 3, interval: 0.19, phaseStep: side * 0.23, ...opts });
}

export function raider(g, side, hops = 5) {
  return spawnWraith(g, flank(g, side), { hops, hp: 14, fan: 5 });
}

export function signal(g, from, time = 0.55) {
  g.fx.ring(from, 0.22, COLORS.amber, time);
  g.sfx.play('laserCharge', g.worldPos(from), { vol: 0.54, rate: 1.45 });
}

function salvo(g, from, dirs, speed, kind, turn) {
  const opts = turn ? { turn, turnAxis: v(0, 0, 1) } : undefined;
  for (const d of dirs) g.bullets.spawn(from.x, from.y, from.z, d.x * speed, d.y * speed, d.z * speed, kind, opts);
  g.sfx.play('enemyShot', g.worldPos(from), { vol: 0.68 });
}

export function wheel(g, from, target, count, radius, phase, kind = 'violet', turn = 0, speed = 0.42) {
  salvo(g, from, cone(dirTo(from, target), count, radius, phase), speed, kind, turn);
}

export function rake(g, from, target, angle, count = 9, spread = 0.94, kind = 'amber', speed = 0.47) {
  salvo(g, from, fan(dirTo(from, target), count, spread, angle), speed, kind, 0);
}

// Parallel rows remain legible in depth. A missing section always spans
// several ship diameters, even on Hard where no rounds are thinned out.
export function gate(g, angle, gap, offset = 0, kind = 'medium', speed = 0.47, source = null) {
  const opts = source === null ? undefined : { source };
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let i = -10; i <= 10; i++) {
    const t = i * 0.053;
    if (Math.abs(t - gap) < 0.081) continue;
    g.bullets.spawn(c * t - s * offset, s * t + c * offset, -1.34, 0, 0, speed, kind, opts);
  }
  g.sfx.play('enemyShotBig', g.worldPos(centre()), { vol: 0.56, rate: 1.25 });
}
