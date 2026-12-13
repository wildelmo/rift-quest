import * as THREE from 'three';
import { sunbeams } from './sunbeams.js';
import { TAU } from '../engine/math.js';
import { spawnBloom, spawnFormation } from './enemies.js';
import { spawnCinder, spawnSolarch } from './solar-enemies.js';

// Stage 2 · SOLAR WAKE. Bursts are timed around the new deflect, but every
// pattern has a movement solution. All routes stay in the forward hemisphere.
export const SOLAR_WAVES = [
  { id: 1, name: 'SUNSKIMMERS', script: sunskimmers },
  { id: 2, name: 'ECLIPSE TIDE', script: eclipseTide },
  { id: 3, name: 'THE SOLARCH', script: solarch },
];

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const mouth = (g, key) => g.room.rifts[key].mouth(V(), 0.08);

// Elliptical comet paths around the solar disc. A positive sign sweeps
// clockwise from the left-hand limb. Ribbons at different depths can cross.
function orbit(from, to, sign, radius, revolutions, high) {
  const points = [from];
  const n = Math.ceil(12 * revolutions);
  for (let i = 0; i <= n; i++) {
    const angle = TAU * revolutions * i / n;
    points.push(V(-sign * radius * Math.cos(angle), 0.16 + radius * 0.55 * Math.sin(angle) * (high ? 1 : -1),
      -0.88 + 0.19 * Math.sin(angle * 2)));
  }
  points.push(to);
  return points;
}

function skimmers(g, side, high, count = 5) {
  const from = mouth(g, side > 0 ? 'frontL' : 'frontR');
  const to = mouth(g, side > 0 ? 'frontR' : 'frontL');
  const path = orbit(from, to, side, 0.64, 1.5, high);
  spawnFormation(g, count, () => path,
    7.1, { spacing: 0.21, shots: 2, burst: 2, kind: 'amber', firstShot: 1.7, interval: 1.8, jink: 0.012 });
}

function* sunskimmers(g) {
  g.openRifts(['frontL', 'frontR', 'front']);
  yield 0.85;
  // One telegraph against an empty field. Its second shot is a quarter
  // turn from the first. Move vertically, then horizontally, or deflect.
  const left = mouth(g, 'frontL'), right = mouth(g, 'frontR'), front = mouth(g, 'front');
  g._hintOnce('gold-volley', 'DEFLECT THE GOLD VOLLEY  ·  OR SLIP BETWEEN', 4);
  spawnCinder(g, front, V(-0.21, 0.21, -1.04), { lead: true, drop: true });
  yield 3.7;
  skimmers(g, -1, true);
  yield 2.4;
  spawnCinder(g, right, V(0.45, 0.32, -0.9), { turn: -1 });
  yield 3.4;
  skimmers(g, 1, false);
  yield 3.3;
  // Echo the lesson from two directions with a beat of separation.
  spawnCinder(g, left, V(-0.49, 0.1, -0.91), { rounds: 2 });
  spawnCinder(g, right, V(0.49, 0.22, -0.91), { rounds: 2, delay: 0.78, drop: true });
  yield 4.6;
  skimmers(g, -1, false, 4);
  yield 1.4;
  skimmers(g, 1, true, 4);
  yield 4.3;
  // A pair rotates in opposition around a trailing flight of skimmers.
  spawnCinder(g, left, V(-0.45, 0.37, -1.08), { turn: -1 });
  spawnCinder(g, right, V(0.52, -0.02, -0.81), { delay: 0.48 });
  yield 2.6;
  skimmers(g, 1, true);
  yield () => !g.hasHostiles();
}

function* eclipseTide(g) {
  g.openRifts(['frontL', 'frontR', 'ceiling', 'front']);
  yield 0.9;
  const left = mouth(g, 'frontL'), right = mouth(g, 'frontR'), crown = mouth(g, 'ceiling');
  // An eclipse hides one stream behind the other every half-turn. The
  // inner ribbon dives low, leaving an opening along the top of the deck.
  const ribbon = (side, count, high) => {
    const a = side > 0 ? left : right, b = side > 0 ? right : left;
    const path = orbit(a, b, side, side > 0 ? 0.6 : 0.4, 1.5, high);
    g.swarm.stream(path, count, 7.5, { interval: 0.075, spread: 0.036, aimedShots: 5 });
    g.sfx.play('rift', g.worldPos(a), { vol: 0.65 });
  };
  ribbon(1, 24, true);
  yield 1.4;
  ribbon(-1, 24, true);
  yield 1;
  // Rehearse each axis during a gap in the aimed volleys. The Solarch
  // combines these lines before the Helix turns the pattern diagonally.
  g._hintOnce('sunbeam', 'DODGE UP OR DOWN  —  BEAMS CANNOT BE DEFLECTED', 2.3);
  sunbeams(g, crown, 0, null);
  yield 2.4;
  spawnCinder(g, crown, V(0, 0.48, -0.89), { turn: -1, rounds: 2 });
  yield 4.8;
  // Broad rotating fans leave the centre open. A Cinder then bisects it.
  for (const side of [-1, 1]) {
    spawnBloom(g, side < 0 ? left : right, V(0.54 * side, 0.19, -0.75), {
      arms: 3, phaseStep: side * 0.24, interval: 0.16, duration: 7.1,
      kind: 'violet', cone: 0.42, hp: 46, drop: side > 0,
    });
  }
  yield 2.2;
  spawnCinder(g, mouth(g, 'front'), V(-0.05, -0.07, -1.1), { turn: -1 });
  yield 4.4;
  skimmers(g, -1, true);
  yield 2.2;
  g._hintOnce('sunbeam-side', 'VERTICAL BEAM  —  MOVE TO EITHER SIDE', 2.3);
  sunbeams(g, crown, Math.PI / 2, null);
  yield 2.7;
  // Two eclipses, with a moment of calm before the second closes.
  for (const side of [-1, 1]) {
    ribbon(side, 20, false);
    spawnCinder(g, side > 0 ? right : left, V(side * 0.44, 0.32, -1.0), { turn: side, drop: side > 0 });
    yield 3.6;
  }
  skimmers(g, 1, false);
  yield () => !g.hasHostiles();
}

function* solarch(g) {
  // A pair of outriders draws the shape of the incoming solar crown.
  g.openRifts(['frontL', 'frontR', 'front']);
  yield 0.8;
  skimmers(g, 1, true, 4);
  skimmers(g, -1, false, 4);
  yield 4.9;
  const front = mouth(g, 'front');
  g.room.rifts.front.kick();
  g._hintOnce('solarch', 'HIT THE CORE  ·  GOLD RING SHOWS ARMOUR', 3.4);
  const arch = spawnSolarch(g, front);
  // Give the player a clear read on the first pattern. Cinders rejoin
  // between bursts, then leave the field to the reversed corona.
  yield () => !arch.alive || arch.t >= 5.8;
  if (arch.alive) spawnCinder(g, mouth(g, 'frontL'), V(-0.54, 0.04, -0.8), { turn: -1, rounds: 2 });
  yield () => !arch.alive || arch.t >= 10.4;
  if (arch.alive) spawnCinder(g, mouth(g, 'frontR'), V(0.54, 0.37, -0.84), { rounds: 2 });
  yield () => !g.hasHostiles();
}
