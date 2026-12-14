import { WAVES } from './stage.js';
import { SOLAR_WAVES } from './solar.js';
import { Gyre } from './boss.js';
import { Helix } from './helix.js';
import { Sentinel } from './frontier/sentinel.js';
import { glass } from './frontier/glass.js';
import { forge } from './frontier/forge.js';
import { drift } from './frontier/drift.js';
import { veil } from './frontier/veil.js';
import { storm } from './frontier/storm.js';
import { mirror } from './frontier/mirror.js';
import { ghost } from './frontier/ghost.js';
import { red } from './frontier/red.js';
import { eventide } from './frontier/eventide.js';
import { zenith } from './frontier/zenith.js';

const phases = (...names) => names.map(name => ({ name }));
const frontier = [
  glass,
  forge,
  drift,
  veil,
  storm,
  mirror,
  ghost,
  red,
  eventide,
  zenith,
];

export const CAMPAIGN = [
  {
    name: 'The Gyre', boss: 'THE GYRE', song: 'stage', battle: 'boss',
    brief: 'Break the crown and follow the eye to the heart.',
    waves: WAVES, phases: phases('Crown', 'Lattice', 'Heart'),
    mixes: ['wave', 'waveRise', 'waveLead', 'wavePeak'], createBoss: g => new Gyre(g),
  },
  {
    name: 'Solar Wake', boss: 'THE HELIX', song: 'solar', battle: 'helix',
    brief: 'Thread golden volleys and break the twin suns.',
    waves: SOLAR_WAVES, phases: phases('Orbit', 'Nova'),
    mixes: ['sunrise', 'flare', 'corona'], createBoss: g => new Helix(g),
  },
  ...frontier.map(w => ({
    mixes: ['wave', 'waveRise', 'wavePeak'], phases: [], ...w,
    battle: w.boss ? w.song + '-boss' : null,
    createBoss: w.createBoss ?? (w.boss ? g => new Sentinel(g) : null),
    waves: w.waves.map(([name, script], i) => ({ id: i + 1, name, script })),
  })),
];
