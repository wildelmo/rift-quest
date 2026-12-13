import { launch, flight, v, gate, rake, centre } from './flight.js';
import { sunbeams } from '../sunbeams.js';

const { sin, cos, PI } = Math;
const VERTICAL = PI / 2;
function courier(t, side) {
  return v(0.64 * side * cos(PI * t), 0.12 + side * 0.27 * sin(PI * t), -0.96);
}

// All attacks are issued on the same game clock as the countdown. Nothing
// waits for the squadron to die. Pausing or losing tracking stops both.
function transit(name, duration, brief, draw) {
  return [name, function* (g) {
    yield* launch(g, name, brief);
    yield 2.5;
    for (let i = 0; i < duration * 2; i++) {
      const left = duration - Math.floor(i / 2);
      if (!(i % 2)) g.hud.showHint('EXTRACTION  ·  ' + left + 's', 1.15);
      if (left === 5 && !(i % 2)) g.sfx.play('ui', null, { vol: 0.65 });
      draw(g, i);
      yield 0.5;
    }
    g.addScore(30000);
  }];
}

export const drift = {
  name: 'Drift Belt', song: 'drift', tint: [0xffd997, 0x69a5f7], timed: true,
  brief: 'Survive three timed passages through a shattered moon. Shooting is optional. Stay clear until extraction.',
  waves: [
    transit('THE CHANNEL', 32, 'SURVIVE  ·  FOLLOW THE MOVING GAP', (g, i) => {
      const s = Math.floor(i / 8) % 2 ? -1 : 1;
      if (i % 8 < 5) gate(g, 0, 0.21 * sin(i * 0.35), s * (0.24 - i % 8 * 0.12), 'amber');
      if (i % 16 === 6) flight(g, s, courier, 4, 6, { shots: 1 });
    }),
    transit('SHEAR ZONE', 38, 'SIDEWAYS GATES  ·  DODGE THE LOCKED BEAM', (g, i) => {
      const j = i % 12;
      const s = Math.floor(i / 12) % 2 ? 1 : -1;
      if (j < 6) gate(g, VERTICAL, 0.16 * cos(i * 0.25), s * (0.3 - j * 0.12), 'violet');
      if (j === 6) sunbeams(g, centre(), s * 0.38, null, { warn: 1.6 });
      if (j === 10) rake(g, centre(), g.ship.pos, VERTICAL, 9, 1.05);
    }),
    transit('ESCAPE VECTOR', 44, 'GATES TURN A QUARTER AT A TIME', (g, i) => {
      const j = i % 10, k = Math.floor(i / 10);
      const angle = k * PI / 4;
      if (j < 6) gate(g, angle, sin(i * 0.28) * 0.17, j * 0.095 - 0.24, k % 2 ? 'amber' : 'medium', 0.53);
      if (!j) flight(g, k % 2 ? 1 : -1, courier, 4, 5, { shots: 1 });
      if (j === 7) rake(g, centre(), g.ship.pos, angle + VERTICAL);
    }),
  ],
};
