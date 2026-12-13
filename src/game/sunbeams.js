import * as THREE from 'three';
import { COLORS } from './fx.js';

// Lock the pattern to the position at the chime. The preview never follows
// the player. Later encounters combine the two lines and shorten the wait.
export function sunbeams(g, source, angle, owner, { cross = false, warn = 1.55 } = {}) {
  const centre = g.ship.pos.clone();
  g.sfx.play('laserCharge', g.worldPos(source), { vol: 1 });
  for (let i = 0; i < (cross ? 2 : 1); i++) {
    const a = angle + i * Math.PI / 2;
    const dir = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
    g.lasers.add(l => {
      l.origin.copy(centre).addScaledVector(dir, -0.92);
      l.dir.copy(dir);
    }, {
      owner, warn, fire: 0.48, width: 0.029, length: 1.84, depth: 0.06, color: COLORS.violet,
      onFire: i === 0 ? () => {
        g.sfx.play('enemyShotBig', g.worldPos(centre), { vol: 0.9 });
        g.haptic(0.3, 65, 'both');
      } : null,
    });
  }
}
