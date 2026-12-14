# RIFT · Stages 3–5 playtest

[Start at Glass Tide](https://wildelmo.github.io/rift-quest/?stage=3) and choose **Next Stage** after each clear to carry the ship through the three encounters. These are screen captures from the browser run with damage enabled. The flight used seed 527 and lost one ship in each stage, with no continues.

[Listen to the score](https://raw.githubusercontent.com/wildelmo/rift-quest/main/production/qa/flight-mix.mp3) · Glass Tide begins at 0s, Ember Forge at 12s and Drift Belt at 24s. The sampler uses the rendered music stems and omits the gameplay effects.

## 03 · Cut a lane

Follow a gap in the first curtain, then try destroying the weaver in front of you. Its column should break up into stars. Head straight to [Prism](https://wildelmo.github.io/rift-quest/?stage=3&boss) to try the same trick against its gold spines. Concentrate fire on its jaws during the second phase charge.

![Prism weaving a curtain with three gold spines exposed](glass-flight.webp)

## 04 · Set a trap

In [Ember Forge](https://wildelmo.github.io/rift-quest/?stage=4), match the kilns' height. When a green ring appears, move out of the marked lane. The forge should strike the marked machines. Try it against [Anvil](https://wildelmo.github.io/rift-quest/?stage=4&boss), then line up horizontally with the exposed furnace and sidestep.

![Anvil with both presses intact and their vents exposed](forge-flight.webp)

## 05 · Reach the crew

In [Drift Belt](https://wildelmo.github.io/rift-quest/?stage=5), fly your ship to the green crosses inside the shifting gaps. Rescuing three crew in a passage restores a missing shield. Can you reach all 22 before extraction? The exit stays on the same timer even if you miss every pod.

![A rescue craft marked in green between moving rows of incoming shots](drift-flight.webp)

## During combat

Try taking **Swarm** early in the first wave. Aim at the closest target. The twins and drones fire straight while the seekers split. The next **Swarm+** increases the salvo to five for 15 seconds. Leave a drop alone to keep your current augment.

## Between waves

At power 3 or above, move the ship onto a labeled gun and hold it there briefly. Try **Rail** for piercing shots, **Swarm** for guided volleys, or **Classic** for spread fire. Skip both to keep your current gun. Once you have an alternate gun, the offers continue even if you lose a power level.

## Verification

- `npm test` covers lane ownership and pool reuse, charged attack interruption, strike targeting, rescue timing, gun cadence and the score banks.
- `npm run campaign` played through all 12 stages with invulnerability. `RIFT_DAMAGE=1 node tests/e2e/frontier.mjs 3 3` exercised the three redesigned stages together with damage enabled.
- After a build, `node tests/e2e/weapons.mjs` checks both swaps, skipping, carrying into the next stage, continuing, restarting and returning to Classic.
- `npm run eyes` measures visible pixels with the ship's wing in the way. The pod changed from 21 and 241 pixels to 254 and 458 in the two eye views. The test also checks the three weapon pickups, separately measuring their bodies and labels.
- `RIFT_STAGE=3 npm run stereo` samples 48 frames per scene in both modes. Substitute 4 or 5 for the other encounters. The table reports mean draw calls across both eyes. These are emulated Quest 3 submissions. Headset frame rate, player fatigue and the feel of the new timing still need an on-device check.

| Scene | Mixed reality | VR |
| --- | ---: | ---: |
| Weavers | 60 | 64 |
| Prism | 80 | 84 |
| Hammer Fall | 65 | 68.17 |
| Anvil | 62 | 66 |
| Life Signals | 58.5 | 62.5 |
| Escape Vector | 62.46 | 66.46 |
