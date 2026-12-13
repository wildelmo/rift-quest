import { buildOption } from './models.js';
import { COLORS } from './fx.js';

// Each pair asks for a different decision. Earlier choices survive a
// continue, so there is no way to take the other card by losing a ship.
const pair = (key, label, detail) => ({ key, label, detail });
const pairs = [
  [pair('lance', 'PULSE LANCE', 'Fire a piercing beam every sixth volley.'),
    pair('guard', 'GUARD WING', 'A drone blocks one nearby shot every 4s.')],
  [pair('capacitor', 'CAPACITOR', 'Hold the deflector open for half a second.'),
    pair('rebound', 'REBOUND', 'Split each reflected shot into two.')],
  [pair('overdrive', 'OVERDRIVE', 'Fire 25% faster on a chain of 5 or more.'),
    pair('salvage', 'SALVAGE', 'Recover a bomb every 12 grazes.')],
  [pair('nova', 'NOVA', 'Bombs release a salvo of six seekers.'),
    pair('repair', 'REPAIR', 'Gain an extra ship and a shield now.')],
  [pair('pierce', 'PHASE ROUNDS', 'Twin shots pass through their targets.'),
    pair('prism', 'PRISM', 'Add two close beams to each volley.')],
];
export const MODS = Object.fromEntries(pairs.flat().map(mod => [mod.key, mod]));

export function choicesFor(stageIndex, waveIndex) {
  if (stageIndex > 1) return [];
  return (stageIndex ? pairs.slice(3) : pairs.slice(0, 3))[waveIndex] ?? [];
}

// A small satellite guards against single shots. It deliberately leaves
// lasers, collisions and the rest of a dense volley for the pilot to dodge.
export class GuardWing {
  constructor(game) {
    this.game = game;
    this.body = buildOption();
    this.body.scale.setScalar(0.85);
    game.arena.add(this.body);
    this.reset();
  }

  reset() {
    this.body.visible = false;
    this.delay = 0;
  }

  update(dt) {
    const g = this.game, ship = g.ship;
    this.delay = Math.max(0, this.delay - dt);
    this.body.visible = g.state === 'playing' && !ship.dead && !this.delay;
    if (!this.body.visible) return;
    const pos = this.body.position;
    const theta = g.time * 3.2;
    pos.set(Math.cos(theta) * 0.069, Math.sin(theta) * 0.045, -0.016).add(ship.pos);
    this.body.rotation.y += 3 * dt;
    if (g.deflector.active || !ship.vulnerable) return;
    let chosen = -1, closest = 0.09 ** 2;
    const { live, free } = g.bullets;
    for (let i = 0; i < live.length; i++) {
      const b = live[i];
      const x = ship.pos.x - b.x, y = ship.pos.y - b.y, z = ship.pos.z - b.z;
      const d = x * x + y * y + z * z;
      if (d >= closest || x * b.vx + y * b.vy + z * b.vz <= 0) continue;
      chosen = i;
      closest = d;
    }
    if (chosen < 0) return;
    const b = live[chosen];
    live[chosen] = live[live.length - 1];
    live.pop();
    b.alive = false;
    free.push(b);
    g.fx.ring(pos, 0.04, COLORS.cyan, 0.25);
    pos.set(b.x, b.y, b.z);
    g.fx.ring(pos, 0.075, COLORS.green, 0.29);
    g.fx.sparks(pos, 8, COLORS.cyan, 0.4);
    g.sfx.play('guard', null, { vol: 0.7 });
    g.haptic(0.2, 45);
    this.delay = 4;
    this.body.visible = false;
  }
}
