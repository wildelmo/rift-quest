import * as THREE from 'three';
import { COLORS } from './fx.js';

// Real orbs, interception geometry and controller edges, with a new charge
// for every attempt. Only the timing, aim snapshot and damage are scripted.
export function* deflectDrill(g) {
  const key = g.options.xr ? 'OTHER TRIGGER' : g.options.touch ? 'DEFLECT' : 'SHIFT';
  const pulse = g.deflector;
  let successes = 0, returns = 0, best = 0;
  g.ship.bombs = 0;
  g.waveLabel = 'DEFLECT';
  g.music.arrange('wave');
  g.hud.showBanner('DEFLECT', 'KEEP YOUR SHIP STILL  ·  WAIT FOR THE CUE', 'wave', 2.8);
  g.hud.showHint('TAP ' + key + ' WHEN THE SHOTS GET CLOSE', 3);
  g.openRifts(['front']);
  yield 3.1;
  for (let i = 0; i < 3; i++) {
    pulse.reset();
    const count = 2 * i + 1;
    const travel = [2.1, 1.75, 1.4][i];
    const dest = g.ship.pos.clone();
    const origin = dest.clone().add(new THREE.Vector3([0, -0.32, 0.32][i], 0.17, -1.12));
    const velocity = dest.sub(origin).divideScalar(travel);
    g.waveLabel = 'TRY ' + (i + 1) + ' / 3';
    g.hud.showHint('HOLD STEADY  —  WAIT FOR THE SIGNAL', travel - 0.4);
    g.sfx.play('enemyShotBig', g.worldPos(origin), { vol: 0.65 });
    g.fx.ring(origin, 0.17, COLORS.amber, 0.4);
    const launched = g.ship.time;
    for (let j = -i; j <= i; j++) {
      g.bullets.spawn(origin.x + 0.025 * j, origin.y, origin.z,
        velocity.x, velocity.y, velocity.z, 'large', { rawSpeed: true, force: true, life: travel + 0.45 });
    }
    yield travel - 0.4;
    g.hud.showHint('TAP ' + key + ' NOW', 0.69);
    g.haptic(0.29, 32, 'both');
    g.sfx.play('ui', null, { vol: 0.75 });
    yield 0.82;
    g.bullets.cancelAll(false);
    const hits = pulse.reflected;
    const offset = pulse.activatedAt - launched - travel;
    if (hits) {
      successes++;
      returns += hits;
      best = Math.max(best, hits);
      g.addScore(1000 * hits);
      g.hud.showBanner('RETURN ×' + hits, 'CAUGHT ' + hits + ' OF ' + count, 'clear', 1.9);
      g.sfx.play('upgrade', null, { vol: 0.7 });
    } else {
      const message = pulse.activatedAt === null ? 'TAP ' + key + ' ON THE CUE'
        : offset < -0.35 - pulse.radius / velocity.length() ? 'TOO EARLY  ·  WAIT FOR THE CUE'
        : offset > 0 ? 'TOO LATE  ·  TAP A LITTLE SOONER' : 'HOLD STILL SO THE SHOTS REACH YOU';
      g.hud.showBanner('MISSED', message, 'wave', 1.9);
    }
    yield 2.1;
  }
  g.closeRifts();
  g.waveLabel = 'DEFLECT';
  g.state = 'victory';
  g.newMedals = [];
  g.screens.setMode('clear');
  g.music.arrange('breather');
  g.music.jingle('clear');
  g.hud.showPanel('results', {
    score: g.score,
    rows: [
      ['VOLLEYS CAUGHT', successes + ' / 3'], ['SHOTS RETURNED', returns + ' / 9'],
      ['BEST PULSE', String(best)], ['FLIGHT CONTROL', key],
      ['RECHARGE IN FLIGHT', '5.5 SECONDS'], ['EACH GRAZE', '+10% CHARGE'],
    ],
  });
  yield 0.7;
  g.restReady = true;
}
