# RIFT · Stages 3–5 playtest

[Start at Glass Tide](https://wildelmo.github.io/rift-quest/?stage=3) and choose **Next Stage** after each clear to carry the ship through all three stages. To try just one encounter, use the practice links below. The screenshots come from the browser build.

[Listen to the score](https://raw.githubusercontent.com/wildelmo/rift-quest/main/production/qa/flight-mix.mp3) · Glass Tide begins at 0s, Ember Forge at 12s and Drift Belt at 24s. The sampler uses the rendered music stems and omits the gameplay effects.

## 03 · Cut a lane

Follow a gap in the first curtain, then try destroying the weaver in front of you. Its column should break up into stars. Head straight to [Prism](https://wildelmo.github.io/rift-quest/?stage=3&boss) to try the same trick against its gold spines. Concentrate fire on its jaws during the second phase charge.

![Prism weaving a curtain with three gold spines exposed](glass-flight.webp)

## 04 · Ember Forge

**[Hot Pursuit](https://wildelmo.github.io/rift-quest/?stage=4)** · Let the first hunter approach. At the chime, look for four orange ticks around your ship. Tap the **other trigger** on Quest, **Shift** on desktop or **Deflect** on touch to hijack it. You can also dodge or fire into the open jaws to interrupt the rush.

![A hunter opens its jaws as the orange sight locks on the ship](forge-hunter.webp)

**Wingman** · The stolen hunter turns cyan and stays with you for the stage. When the meter reads **READY**, aim at an enemy and tap the same control. The hunter clears a path through incoming shots, strikes once and returns. The pulse still reflects nearby fire. If you miss the first opportunity, try a later hunter.

![The stolen hunter banks into formation above the ship](forge-wing.webp)

**[Flashpoint](https://wildelmo.github.io/rift-quest/?stage=4&wave=2)** · A gold cell clears nearby shots when it explodes. Hold fire until the green pulse to catch the carrier in the blast too. Hunters keep launching until the carrier goes down.

![A gold fuel cell alongside the exposed carrier vent](forge-carrier.webp)

**[Breach](https://wildelmo.github.io/rift-quest/?stage=4&wave=3)** · Shoot the left vent to erase incoming rows, or break the right one to stop the hunters. Try lining up with one vent and dodging when it flashes green. The factory will destroy its own door. Once both doors are down, lure the strike onto the moving reactor.

![The left battery has rows of gold lights and the right hangar has red jaws](forge-doors.webp)

**[Anvil](https://wildelmo.github.io/rift-quest/?stage=4&boss)** · Match the height of a moving press, then dodge the marked row. Entering directly starts the fight solo. Start at [Breach](https://wildelmo.github.io/rift-quest/?stage=4&wave=3) and leave the right door up until you capture a hunter to bring a wingman.

![Anvil with both presses intact and their vents exposed](forge-flight.webp)

**Meltdown** · When both presses break, watch for the same orange sight. Dodge as soon as it appears, or tap the deflector during the warning. Your wingman can interrupt Anvil even if you've already turned away. A successful intercept cancels the burst and earns 7,500 points.

![Anvil opens its jaws with the cyan wingman ready to intercept](forge-meltdown.webp)

## 05 · Reach the crew

In [Drift Belt](https://wildelmo.github.io/rift-quest/?stage=5), fly your ship to the green crosses inside the shifting gaps. Rescuing three crew in a passage restores a missing shield. Can you reach all 22 before extraction? The exit stays on the same timer even if you miss every pod.

![A rescue craft marked in green between moving rows of incoming shots](drift-flight.webp)

## During combat

Try taking **Swarm** early in the first wave. Aim at the closest target. The twins and drones fire straight while the seekers split. The next **Swarm+** increases the salvo to five for 15 seconds. Leave a drop alone to keep your current augment.

## Between waves

At power 3 or above, move the ship onto a labeled gun and hold it there briefly. Try **Rail** for piercing shots, **Swarm** for guided volleys, or **Classic** for spread fire. Skip both to keep your current gun. Once you have an alternate gun, the offers continue even if you lose a power level.

## Verification

- `npm test` covers lane ownership and pool reuse, charged attack interruption, strike targeting, rescue timing, gun cadence and the score banks.
- `npm run campaign` plays through all 12 stages with invulnerability. With damage enabled, `RIFT_DAMAGE=1 node tests/e2e/frontier.mjs 3 3` cleared all three stages without a continue. The automated pilot used seed 527 and finished Ember Forge without capturing a hunter.
- After a build, `node tests/e2e/forge.mjs` captures a hunter and launches it again during Flashpoint. It interrupts Anvil's first rush, allows the second to land and checks victory and cleanup. Set `CAPTURE` to a directory to save the encounters. The run protects the pilot and briefly withholds fire to let each attack develop.
- `RIFT_STAGE=4 node tests/e2e/quest.mjs` uses the opposite controller's trigger to capture a hunter while flying left-handed in mixed reality and right-handed in VR.
- `node tests/e2e/weapons.mjs` checks combat drops, both swaps, skipping, carrying into the next stage, continuing, restarting and returning to Classic.
- `npm run eyes` checks both eye views for the targeting mark, captured hunter, [shield overlap](rift.md#visibility-in-each-eye), rescue pod, incoming fire and pickup labels. Set `RIFT_STAGE=4` or `RIFT_STAGE=5` to run one fixture.
- `RIFT_STAGE=3 npm run stereo` samples 48 frames per scene in both modes. Substitute 4 or 5 for the other encounters. The table reports mean draw calls across both eyes. These are emulated Quest 3 submissions. Headset frame rate, player fatigue and the feel of the new timing still need an on-device check.

| Scene | Mixed reality | VR |
| --- | ---: | ---: |
| Weavers | 60 | 64 |
| Prism | 80 | 84 |
| Hot Pursuit | 64 | 68 |
| Wingman and next hunter | 89.25 | 93.25 |
| Flashpoint | 58.67 | 62.67 |
| Breach | 68 | 72 |
| Anvil | 70 | 74 |
| Meltdown | 73.13 | 77.13 |
| Life Signals | 58.5 | 62.5 |
| Escape Vector | 62.46 | 66.46 |
