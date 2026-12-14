# RIFT playtest and performance notes

The build targets Meta Quest Browser with Touch controllers. It also supports
mouse and touch in a regular WebGL 2 browser. This review covers the browser
build and emulated XR. The headset and human checks below are still open.

## Beyond Solar Wake

The flight test cleared all 12 stages in one browser, including all 37 waves,
all 10 bosses and a fresh launch after Zenith. The fixed-step autopilot used
invulnerability and normal outgoing damage. It retained five distinct upgrades
after the Helix, carried score between stages and left the flight log untouched.
The test records every phase rather than sampling the scene at the end of each
rendered frame. Run `npm run campaign` to replay it.

A second run used `RIFT_DAMAGE=1 node tests/e2e/frontier.mjs` with Normal
difficulty, seed 527 and automatic continues. It cleared all ten new stages.
The pilot used one continue in Drift Belt, two in Thunderhead and six in Last
Light. Each continue restored the wave or boss phase with the score reset.
This is one bot run. The pilot does not use a human deflection strategy.
Check those three stages with a player before adjusting the difficulty curve.

The launch tests cover mouse and touch. Practice navigation visited all 12
entries and launched the third phase of Zenith. The music worker loaded only
the Last Light bank and the player selected its boss track. The unit suite
checks the ten new score banks for headroom, loop continuity and a 32 MiB
per-bank limit. The relay test leaves the network untouched for a minute
before destroying the beam relay first and checking that its attacks stop.

The Quest 3 emulator exercised left-hand mixed reality and right-hand VR
in Last Light. The following are historical renderer counts over 48 frames
per scene with `RIFT_STAGE=12 npm run stereo`. They include submissions for
both cameras. See [Visibility in each eye](#visibility-in-each-eye) for the
viewport limitation of this earlier benchmark.

| Scene | Mixed reality draws | Triangles | VR draws | Triangles |
| --- | ---: | ---: | ---: | ---: |
| Signal Return | 48 | 6,247 | 52 | 11,484 |
| Zenith, Spires | 82 | 16,574 | 86 | 21,786 |

For headset testing, play the first passage of Drift Belt, the reversal in
Eventide and all three phases of Zenith. Check that the violet and amber
streams remain distinct against the planet and a real wall. Verify that the
locked lines match their warning positions, taking breaks as needed. Repeat
the finale after a longer warm session and compare the Flight log timings.

## What the studio review changed

We adapted game design, prototyping, level and combat design, art direction,
team polish, UI, audio, UX review, balance, profiling and QA workflows from
[Claude Code Game Studios](https://github.com/Donchitos/Claude-Code-Game-Studios/tree/abc0de79d6ceb0b5d7aa693945849b3937afbe6a/.claude).
The game's source, controls and existing tests supplied the design constraints.
The workflows require no Claude tooling to run the checks here.

| Player need | Design decision | How to check |
| --- | --- | --- |
| See the vulnerable core against a bright room | A white cockpit ring, red wingtips and a cyan protection countdown keep the silhouette visible. The background observatory appears in VR and on screen. | Fly near a light wall and a dark wall. Check the core, bullets and protection arc in each eye. |
| Learn one control at a time | The title shows controls for the active input. Practice can start at any wave or boss phase. A short grip loss has a grace period. | Use the launcher, flow and Quest tests, then try both hands on a headset. |
| Read the boss's final opening | Brackets close into a ring at the ship's depth. On screen the nose turns toward the core. Quest retains direct aim. | In the Heart test a single pointer follows the opening for eight seconds. The armor still rejects shots that miss it. |
| Learn to time a deflection | A three-volley drill uses the same timing and collision code as normal play. The free hand gets a short cue. Hits have no cost here. | Try pressing early, late and on the cue. Repeat with either hand and verify all nine shots can be returned. |
| See a choice change the next wave | Three pairs of upgrades in Stage 1 and two in Solar Wake create 32 builds. Pause shows the current picks. | Try Guard Wing with Rebound and Pulse Lance with Capacitor. Release the grip at the card screen, choose with the free hand and grab again. |
| Read a new attack | Cinders lock an aimed burst after a contracting flash. Eclipse Tide introduces each beam separately. The Solarch combines them. The Helix turns the cross diagonally. | Try the first burst without moving, with a 5 cm sidestep and with a timed deflection. Dodge the cross without activating the pulse. |
| Hear the fight change | The A–D–F–E call returns through Signal Return, The Gyre, Solar Wake and The Helix at 136, 150, 160 and 176 BPM. Seven stems per track change the mix across waves, upgrades and boss phases. | Listen across a wave clear, pause, boss entry, result and quick retry. Compare mute, music and effects controls independently. |
| Retry without losing a fair record | Continue restores stock and starts a new score at the last checkpoint. The one-credit medal requires a continuous clear. Practice and automated flights leave records alone. | Check the flight log after defeat, continue, practice and a fresh run. |

## Kestrel and the hangar

Kestrel is the default ship. From the launcher, open Hangar, rotate each ship,
equip Lancet, reload, and then switch to Kestrel. The model, launcher art and
exhaust should change together. Tests cover this flow with mouse and touch.
The Quest 3 emulator enters mixed reality with Lancet on the left, then
re-enters VR with Kestrel on the right. The preview returns the same WebGL
canvas to the game when it closes.

| Ship | Triangles | Hull and glow draws |
| --- | ---: | ---: |
| Kestrel | 1,840 | 2 |
| Lancet | 1,952 | 2 |

Both ships use the same collision marker and launch points. The hangar only
renders on interaction. No turntable rendering runs during a flight.

## Combat and readability

The combat checkpoint at `4fb06ab` passed 102 unit tests after a clean install
and generated identical release files. The Kestrel build passed 103 tests and
is the revised build in the opening fight comparison below.
The Quest 3 emulator exercised both controllers across mixed reality and VR.
The flight review compared the revised build with `ea97c92`. The camera and
input path in the opening fight stay fixed. Run the following after building
both checkouts.

```sh
node tests/e2e/combat.mjs /path/to/ea97c92/dist dist
```

The first 108 measured ticks matched for score, ship position, active enemies,
shots, volleys, kills and hits. The pilot landed 18 hits and destroyed six Darts
for 4,260 points. When two enemies overlap, an ordinary bolt now hits the
first one along its path. Piercing shots still strike each target once.

| Opening fight | Previous | Revised |
| --- | ---: | ---: |
| Mean impact distance from the collider surface | 5.840 mm | < 0.001 mm |
| Maximum impact distance | 27.717 mm | < 0.001 mm |
| Mean draws per frame | 29.30 | 30.11 |
| Mean triangles per frame | 6,431 | 6,772 |
| Peak triangles per frame | 7,500 | 7,710 |

The distance here measures the collision sphere. A detailed mesh can extend
beyond it. The revised build kept 28 geometries, 14 textures, 17 programs
and 34 arena children after each of three returns to title. Each fighter
class can draw up to six loose wings in one extra instanced draw.

On a headset, follow incoming rounds against light and dark backgrounds.
Try both hands and check that short firing ticks give way to stronger impact
pulses. Listen for the lower knock of a hit and the higher sound of a deflection
off the Gyre’s armor. Check that the cockpit ring remains visible through the shield
and that the ripple starts on the side that took the hit.

## Browser verification for the preceding release

Start from a clean install with the commands in the [README](../../README.md).
The browser checks use system Chromium and SwiftShader. A separate clean install
produced identical contents in `dist/`. Three.js is included in the build. The WebXR tests inject Meta’s IWER emulator into Chromium. It is excluded from the game bundle.

The desktop frame comparison uses the same 640 × 400 viewport, a fixed seed
and 48 sampled frames per encounter on each build. The profiler checks that
the ship position, enemy count, player shots and enemy bullets match frame
by frame. It counts all render passes. Run it on an idle machine.

```sh
npm run profile -- /path/to/ed27df6/dist dist
```

The clean Node 24.22 build at `ea97c92` passed 89 unit tests. Browser checks use Chromium
156. The browser tests exercised mouse and touch launches, practice,
pause, defeat, continue, menu exit, both stages, all five upgrade decisions,
both Quest hands in IWER, a simulated wall moving and disappearing, and a blurred XR session. They
also checked visible rendered pixels. The campaign test checks that a worker
has transferred the 2304 × 768 Solar Wake panorama before selecting Next Stage.
Direct entry to Solar Wake also works without waiting for a previous stage.
The effects fixture uploaded 516 bytes while active and zero bytes while idle.

The audio-enabled boss pass sampled 96 times, with at most seven effect voices
and three simultaneous loops. No loop was left running at victory. The Heart
load check passed its limit of 60 new audio nodes per game second. This measures
resource use. Listening and comfort checks still require a headset.

### Visibility in each eye

Run `npm run build` and `npm run eyes`. The Quest 3 emulator used to return
two cameras with a zero-width viewport on the right. The older draw counts
below measure submissions only. The current tests enable stereo explicitly
and verify two separate viewports. Pixel readback runs only in the test.

The Stage 4 fixture places the shielded ship in front of each readout, then
behind it. It counts the pixels where switching on the shield changes the
visible panel. The scoreboard, boss health bar, wave banner and hint must
all show the nearer shield in both eyes. The farther shield should only
show faintly through the glass. These crops compare the same two poses
in the left eye with the room hidden.

![Shield crossing the boss health bar and scoreboard before and after the XR draw order fix](shield-check.png)

In a 600 × 600 viewport per eye, the Kestrel hid a weapon pickup from the
left eye at arena coordinates (0.04, −0.3915, −0.58) metres. The test counts
pixels whose colour changes by more than 40 in any RGB channel when the
object is drawn. With the same pose, build `184916b` produced 0 left and 66
right. The new build produced 94 left and 113 right in both VR and mixed
reality. These higher-resolution crops illustrate the same overlap.

![Left and right eye views before and after the pickup cue](stereo-check.png)

The test isolates the gameplay pass and checks each pickup body and tag
separately, plus a score star, an incoming round and an unobstructed outgoing
shot. A left-only control must produce zero pixels on the right. A cleared
scene must match the baseline. On the headset, check that the dim cue stays
comfortable as the ship passes between your eyes and a pickup and that the
core marker stays legible. Objects outside one eye's field of view can still
disappear at the edge.

With both viewports active, 48 matched frames each of Spiral Garden and
The Gyre in VR and mixed reality added two draw calls per frame across both
eyes compared with `184916b`. Stars and incoming fire share one extra batch
per eye when near the ship's sightline. Each live pickup also draws its
eight-triangle gem once more per eye to tint hidden fragments. Measure
frame time and comfort on the headset.

### Historical stereo rendering counts

Run `npm run stereo -- /path/to/ed27df6/dist dist`. The comparison uses
48 frames per scene and mode, with the Quest 3 IWER profile and both eyes.
Each column reports the mean for the original build followed by this build.
The Gyre sample covers Crown. MR uses the fallback arena without room data.

| Mode | Scene | Draw calls per frame | Triangles per frame |
| --- | --- | ---: | ---: |
| Mixed reality | Spiral Garden | 93.83 → 75.83 | 101,765 → 10,025 |
| Mixed reality | The Gyre | 117.50 → 101.50 | 59,695 → 22,642 |
| VR | Spiral Garden | 121.83 → 79.83 | 102,681 → 15,233 |
| VR | The Gyre | 141.50 → 105.50 | 58,471 → 27,849 |

Solar Wake adds a second panorama and new enemies. Use `RIFT_SOLAR=1 npm run stereo`
for these standalone samples. Eclipse Tide covers the flanking turrets. The
Helix sample covers Orbit. Each sample includes both eyes.

| Mode | Scene | Draw calls per frame | Triangles per frame |
| --- | --- | ---: | ---: |
| Mixed reality | Eclipse Tide | 66 | 8,884 |
| Mixed reality | The Helix | 62 | 12,676 |
| VR | Eclipse Tide | 70 | 14,095 |
| VR | The Helix | 66 | 17,888 |

Lower geometry and draw counts reduce work for the renderer. Neither number
captures fragment shading, memory bandwidth, driver overhead or real device
thermal limits.

## Balance trials

The pilot takes damage and never continues. Each configuration uses the same
six seeds per difficulty. The first two rows differ only in whether the pilot
taps deflect when projectiles approach. The number in each cell is the number
of clears out of six.

| Stage 1 test | Easy | Normal | Hard |
| --- | ---: | ---: | ---: |
| First card each time, no deflection | 6 | 0 | 0 |
| First card each time, deflection | 6 | 3 | 0 |
| Second card each time, deflection | 6 | 3 | 0 |

```sh
npm run balance -- 6
npm run balance -- 6 --deflect
npm run balance -- 6 --deflect --bottom
```

The two Normal builds finished equally often in these trials. The pilot
automatically follows targets, can react on every simulation tick, and
seldom uses a bomb without assistance. It cannot estimate a new player's odds,
controller fatigue or the satisfaction of catching a volley. In a headset
playtest, compare survival until the first card, the number of deliberate
deflections, and whether the pilot understands each choice before selecting it.

### Solar Wake

Across 36 initial direct-entry trials, eleven of the fourteen lost ships were
hit by beams in Nova. Earlier waves now teach the movement in stages. Eclipse
Tide fixes a single horizontal line and later a vertical one. The Solarch
locks both lines at once. The Helix uses the diagonal pattern with a shorter
warning. Destroying the Solarch cancels its pending cross.

```sh
npm run balance -- 6 --solar --deflect
npm run balance -- 6 --solar --deflect --bottom
```

The repeat passed all 36 direct-entry flights with zero continues and zero
changes to player records. Four losses occurred on the earlier beam patterns
and eight on the Nova beams. A further three ships were lost to orbs. These
are counts from a small automated sample. The pilot starts these trials at
level three with two drones and no imported cards. It never spent a bomb in
these trials. Test the two stages back to back on Quest before drawing a
conclusion about relative difficulty. In particular, compare an intact build
with a pilot who finished the Gyre on the last ship.

## Quest floor and recentering

After a build, run `node tests/e2e/quest.mjs`. The VR check starts off centre
at a seated eye height of 1.20 m. Moving the local origin down 11 cm leaves
the physical floor fixed in the optional WebXR `bounded-floor` space. Both
rendered eyes should stay 1.20 m above the observatory floor. The test then
simulates a 0.9144 m tracking jump with no new floor measurement. The previous
build, `34c84e9`, put the eyes at 2.1144 m. Check that repeated resets and a
thumbstick click preserve the original height and that returning to the old
origin during flight keeps the ship in the same place relative to the hand.

## Checks still needed on Quest 3

1. Serve the build over HTTPS or use the USB localhost instructions. Test a
   seated and a standing launch, with clear space for both arms. Enter mixed
   reality with Room Setup available, then without it. Check wall placement,
   fallback portals, recentring, and return from the system menu. In VR, start
   off centre within the boundary and face to one side. Check the front window
   is ahead, the floor is underfoot and a lean leaves the room fixed. Hold the
   Meta button twice, then try a thumbstick click while paused. Check for height
   jumps, sideways drift and any separation between the ship and your hand.
2. Try both hands. Grab and release at different distances, fire, bomb, point
   at menus, check the wrist readout, switch hands and deliberately interrupt
   tracking. Check how haptics feel during sustained fire and a near miss.
3. Run each boss phase in practice. Ask a new player to explain when the
   Heart can be hit. Check the guide, laser warning, ship core and bright
   particles in each eye. Repeat with reduced flashes.
4. Listen through the speakers and headphones. Check the stereo position of
   nearby threats, loop transitions, audible distortion, pause and immediate
   silence on exit. Ask about comfort and fatigue. Stop if uncomfortable.
5. Compare an early flight with a longer warm session in both MR and VR.
   Open **Flight log → Last flight** after each exit. Record the headset,
   browser, graphics mode, refresh rate, per-section FPS and 95th percentile
   frame interval. Compare with the selected cadence, for example 13.9 ms
   at 72 Hz or 11.1 ms at 90 Hz. Use device profiling to verify compositor
   drops, GPU load, thermal behavior and memory.
