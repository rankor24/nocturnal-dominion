# Why the battle animation is sporadic, v2: full movement accounting (2026-12-06)

Diagnosis only. No game file was changed for it. The new measurements come from probe lines that `scripts/battle-trace.mjs` inserts into `formations.ts`, `live.ts` and `crowd.ts` **inside its own headless build only**. This replaces the ranking in `2026-12-06-why-motion-is-sporadic.md` (v1, kept unchanged). "What v1 got wrong" lists the corrections.

**Code analysed:** commit `15b8eb2` plus the uncommitted trial code in the working tree (`lib/battle/motion.ts` flags `lines`, `ownCount`, `streetFix`, plus their hooks in `crowd.ts`, `formations.ts`, `live.ts`, `battleSim.ts`). All three flags are **off** by default and were off in every run below, so the game's default path is what was measured.

**Set-up for every number:** real-size battle, mixed undead 285,000 (270,893 after the preset's own rounding) vs the Vampire Hunters' Dominion garrison (87,542). Esplanāde, real ground fixture `docs/perf/ground/esplanade-park-1296x777.json`, MEDIUM, 2× speed, 6 ms display frames. Rules run on **the bench's clock**: every 100 ms of real time, 2 ticks back to back (`MapBattlePage.tsx:219`). The first-tick shove sizes in D3 come from the earlier run with 16.7 ms frames and ticks spread between frames; the rules gave identical block movement under both clocks (checked: Crossbowmen 1,568 m of place movement in the first 2 s in both, Archer turn 10.9° in both).

**Scope:** the real-size test bench only, one seed, one ground (the saved Esplanāde fixture), this one army pair. Campaign battles run the real-size mode switched off. A run without buildings (`--ground none`, saved as `c-noground`) is the reference for what remains on open ground. Twin = this headless copy. "Place" = the point in the block a dot is pulled toward (`slotPosition`). "Path" = how far the dot is actually drawn moving.

## The answer in one paragraph

The rules steer each block of 100–1,800 dots (one dot ≈ 54 men) **by one point**, its front-centre, which looks about 17 m ahead on a 2.9 m grid. A sideways "slide into the gap" moves that point into another cell, so the route points a different way, sometimes 35° off, every 25 ms. The block's **width** is set from a ground sensor laid across that swinging direction, with no smoothing and no hysteresis, so the width target jumps by tens of metres and the width follows it, up and down. Every width change **re-deals every dot to a new place** (`slot % files`), tens to hundreds of metres away. The dots then sprint there with no speed limit. On top, a quarter to almost half of some blocks' places lie **inside buildings from deployment**, and the dots there are pushed out once per frame and pulled back in once per frame, a buzz with no net movement. The push-apart of friendly blocks, which v1 ranked first, is only one of the triggers that starts the width hunting. Once the fighting starts (first losses between 10 and 20 s here, melee contact later), two more sources appear: the front ranks' one-on-one chase of enemy dots, and the rout, whose random walk is stepped per frame.

## How the causes connect

```mermaid
flowchart TD
  DEP["DEPLOYMENT ignores the ground<br/>host.ts:127 autoHostDeploy(army, side, size)<br/>37-45% of some blocks' places inside buildings"]
  SEP["PUSH-APART  formations.ts:103-122<br/>84 m shove at tick 1, no ground check"]
  SLIDE["GAP SLIDE  formations.ts:189<br/>anchor += 15% of off-centre, per sub-step"]
  STEER["STEERING BY ONE POINT  nav.ts:234-262<br/>front-centre, 6 cells (17 m) ahead, 8 directions"]
  SENSE["WIDTH SENSOR  formations.ts:183-194<br/>one line across the march direction,<br/>floor(), no hysteresis"]
  FILES["WIDTH CHANGES  formations.ts:197-199<br/>files and spacing chase the target, 20% per sub-step"]
  TURN["TURNING  formations.ts:236-253<br/>about the front edge, limited by half-width only"]
  DEAL["RE-DEAL  formations.ts:70-75<br/>place = f(slot % files): every place moves 10s-100s of m"]
  CHASE["DOT CHASE  crowd.ts:168, 202-204<br/>speed = rate x distance, no cap"]
  PUSH["PUSH-OUT BUZZ  crowd.ts:206-209<br/>half way out of buildings every frame vs pull back in"]
  NOISE["PERSONAL NOISE  crowd.ts:165, 196-200; spawn.ts:139-154<br/>wave, sway, stand-off sized by dot spacing"]
  CONTACT["CONTACT CHASE  crowd.ts:171-189<br/>front ranks chase the nearest enemy dot, lunge = sine x 7 m"]
  ROUT["ROUT  crowd.ts:153-160<br/>random walk damped and added per frame"]
  SCREEN["WHAT YOU SEE: jumps, churning clouds, km-long lines, dots on roofs"]
  DEP --> SEP
  DEP --> PUSH
  SEP --> SLIDE
  SLIDE --> STEER --> SENSE
  SLIDE -.->|"moves the point the sensor sits on"| SENSE
  SENSE --> FILES --> DEAL
  FILES -->|"narrow = deep column"| TURN --> DEAL
  DEAL --> CHASE --> SCREEN
  PUSH --> SCREEN
  NOISE --> CHASE
  CONTACT --> SCREEN
  ROUT --> SCREEN
```

## The accounting

Every metre of block and dot movement was split by the rule that produced it (`lib/battle/motionAccount.ts`): block anchor movement per rule, and each dot's place movement split into block walked/shoved, block turned, width re-deal, spacing change and slot-number change (kills). Then all mechanisms were switched off one after another. **For the march (0-12 s) the accounting closes.** With everything off, each dot's drawn path equals its place's movement (Crossbowmen 20 vs 20 m in 12 s, Warriors 21 vs 21 m, 0% of frames faster than a sprint), so no hidden source is left. **Over 120 s** (first losses between 10 and 20 s, first rout at 28 s, contact-mode movement after 40 s) it closes once the dots' path is split by what drives them (place, contact chase, rout): in the all-off run the place-following path equals the place movement for every block, and everything left over is contact chase (D11) or rout (D12).

![Place movement by source](img/2026-12-06-v2-place-movement-by-source.svg)

![Switch-off ladder](img/2026-12-06-v2-switch-off-ladder.svg)

Read the ladder like this: red is the game as it is; each row below removes one more mechanism; the white tick is how far the dot's place moved. Where the bar is much longer than the tick, the dot moves without its place moving. That is noise or buzz.

| Block | Its own walk, 12 s | Width re-deal | Turning | Game as is: drawn path | All off: drawn path |
|---|---|---|---|---|---|
| Crossbowmen | ~20 m | **1,551 m** | 7 m | 929 m | 20 m |
| Skeleton Archers | ~18 m | **3,534 m** | **741 m** | 3,584 m | 16 m |
| Witch Hunters #8 | ~17 m | **425 m** | 81 m | 534 m | 18 m |
| Inquisitors | ~22 m | 0 | 7 m | 192 m | 23 m |
| Skeleton Warriors | ~21 m | 0 | 6 m | 192 m | 21 m |
| Zombies | ~11 m | 0 | 3 m | 179 m | 12 m |

(Metres per dot, battle 0–12 s. Source: runs `c-base` and `c-alloff-nopushout`, see "Reproduce".)

## The causes, measured

### D1. Width hunting is the amplifier (rules layer). New in v2.

`fitRealToGround`, `formations.ts:177-200` (real-size pieces; the old-size branch at lines 139-170 never runs for them, because line 140 returns early).

How it works in code:
- **Sensor:** `nav.span(f.x + ux*ahead, f.y + uy*ahead, across…)`. One line across the march direction `(ux, uy)`, laid through the front-centre plus 2 cells ahead (line 183).
- **Target:** spacing `kx = free / full`; below `kxMin`, `files = floor(free / (gap0 * kxMin))` (lines 192-194). No band and no memory, so half a grid cell of difference can flip a whole file.
- **Easing per call, not per time:** `kx += (target - kx) * 0.2` and `files += 20% of the difference` on each of the 4 sub-steps per tick (lines 197-199). That is 59% of the way per tick, whatever the tick length.
- **Feedback:** while moving, the anchor slides 15% of the gap's off-centre per sub-step (line 189). That moves the very point the sensor and the route start from.

Measured (Crossbowmen, `--fitlog`, chart below):
- Over the first 14 ticks (56 consecutive sub-steps) the march direction changes by a median **15.8°** between two 25 ms sub-steps, and by more than 20° in **32%** of them.
- Over the same sub-steps the free width the sensor sees jumps a median **79 m** (90th percentile 186 m), between 140 m and 393 m for a block 387 m wide.
- Files go 53→48→49→51→49→47→47→49→47→44→45→48→52→48→46→41→43→48→49 over the first 2.8 s: **15 width changes in 2 s, 7 of them reversals**. Each one re-deals all 924 dots.
- With the slide off (`--noslide`), over the same first 14 ticks the median direction change is **0°** and changes over 20° fall from 32% to **7.4%**; width changes in the first 2 s go from 15 to 11. With the whole fit off (`--nofit`), place movement in the first 2 s drops from 1,568 m to 104 m per dot.
- **It does not settle, it freezes.** After about 2 s the Crossbowmen walk more sideways than forwards, and in 404 of the 480 sub-steps of the 12 s run `fitRealToGround` returned at once (`formations.ts:179`, "moving sideways") without looking at the ground. The width stays wherever the last flip left it, and the next forward step starts the hunting again.

![Crossbowmen steering and sensor](img/2026-12-06-v2-crossbow-steering-sensor.svg)

The **Skeleton Archers** hunt without any direction swing: direction steady (0.1°), free width changes at most 1.4 m (half a cell). After the first squeeze to 3–4 files, `floor()` with no hysteresis flips them between 3, 4, 5 and 6 files: **10 width changes, 6 reversals** in 2–12 s. At 3–6 files the column is 1.7–3.5 km deep, so each flip re-deals 1,579 dots by hundreds of metres (v1 table: 4→3 files moves the median place 436 m). It gets worse with time: from 40 to 120 s the Archers change width **124 times, 106 of them reversals**, re-dealing each of their dots **26,382 m** in 80 s (run `L-base`).

### D2. Steering by one point (rules layer). New in v2.

`nav.waypoint`, `nav.ts:234-262`, `LOOKAHEAD = 6` (`nav.ts:18`), used at `formations.ts:308-313`. A 387 m wide block steers by the route of its front-centre: the cheapest path from that one cell, 6 cells (about 17 m) ahead, over 8 neighbour directions. A block that wide cannot meaningfully change course by 30° in 25 ms, but one point on a grid can. This is why the width sensor turns (D1). `nav.clear(…, cell * 1.5)` (line 308), which decides between straight ahead and the route, also tests only a band 9 m wide for the whole block.

### D3. Push-apart is a trigger, not the main cause. Re-ranked from v1.

`separateFriendly`, `formations.ts:103-122`, called once per sub-step (line 337).
- Treats anchors (front edges) as centres, as v1 said. It also **never checks the ground**, so it can shove a block onto buildings or water, and its rate is per call (10% of the overlap), not per time.
- Measured at the first tick: Crossbowmen 84 m, Inquisitors 78 m, Skeleton Archers 73 m, Warriors 52 m.
- **Switching it off moves the problem instead of removing it.** The Crossbowmen calm down (first 2 s: 1,568 → 4 m of place movement per dot), but the Skeleton Warriors, no longer shoved, start width hunting: 61 → **1,184 m** in the first 2 s, 23 → **1,243 m** in 2–12 s. Which block hunts depends on where the shoves leave it.

### D4. Turning a deep column sweeps its tail (rules layer). New in v2.

`turnToward`, `formations.ts:236-253`. The block turns about its front-centre (x, y stay). The turn per sub-step is limited by `turnRate * ms / (width / 2)` (line 245), so the flanks walk at half pace. Nothing limits the **back**, which moves `angle × depth`.
- Computed: for the Archers at 3 files (13 m wide at kx 0.67, 3.5 km deep), the tail moves about 3,474 / 6.6 ≈ **530×** the flank speed.
- Measured: Archers turned 10.9° in 0.1–2 s and their tail swept 637 m. Over 12 s turning moved each Archer place **741 m**, and each Witch Hunter #8 place (3 files) 81 m.
- D1 feeds this: hunting makes blocks narrow, and narrow blocks are deep.

### D5. Deployment ignores the ground (setup). New in v2 as a measured fact.

`autoHostDeploy(army, side, field)`, `host.ts:127`, takes the field size only. Measured with every mover off: **39%** of Skeleton Warriors' places, **37%** of Skeleton Archers', **45%** of Witch Hunters #8's and **17%** of Crossbowmen's lie on building or water cells. The first ticks then try to fix that by shoving and narrowing (D1, D3). This is v1's "deployment is invalid", now with numbers.

### D6. The building push-out buzzes (dot layer). Under-rated in v1.

`crowd.ts:206-209`. Each frame a dot standing on a building cell is moved halfway to the nearest open cell. In the same frame the pull (lines 202-204) drew it back toward a place inside the building.
- In the all-off run (rules geometry, wave, sway and stand-off all off), the dots' drawn path is still 8–11× their place movement: Warriors **204 m vs 21 m**, Archers 154 vs 18, Witch Hunters #8 159 vs 17, Zombies 96 vs 11. Switching the push-out off as well brings it to 21, 16, 18 and 12 m.
- So for every block standing on buildings, this buzz is the largest steady motion once the rules are quiet.
- Before the first tick (first 0.1 s) dots already move 3–5 m (30–50 m/s). The push-out is most of that: the all-off run moves 0.7–3.7 m, the all-off run without push-out 0.4–0.7 m.

### D7. Personal noise (dot layer). Confirmed, smaller than D1–D6.

Wave and sway (`crowd.ts:165`, `196-200`) are sized by dot spacing, as v1 said. In the ladder they are the step from violet to blue: Crossbowmen 109 → 61 m, Inquisitors 92 → 28 m, Zombies 172 → 103 m in 12 s. The stand-off offsets (`spawn.ts:139-154`, median 2.6–3.1 m, largest 15–22 m, fixed in world axes from the spawn file and rank) change little on their own (61 → 58 m). They matter after a re-deal, because a dot keeps its "flank straggler" offset wherever it lands.

### D8. The dot chase does not create movement; it converts place jumps into speed. Sharpened from v1.

`crowd.ts:168, 202-204` (v1 C3 stands: no speed cap, `k = min(1, k*ms)`, frame-time dependent). The accounting shows the chase adds no path of its own: with all sources off, path equals place movement. It is why every source above appears as a sprint (Crossbowmen 90% of dot-frames over 8 m/s in 0.1–2 s), not why there is motion.

### D9. Clocks and steps (read from code, partly measured).

- **Frame rate and the rules.** The rules do not depend on frame rate before anyone dies: the interleaved clock and the bench's burst clock give the same block movement, measured. After deaths they do: `deaths.ts:74` writes the picture's kills into `f.live`, which the rules read for depth until the end of the tick (read; the `ownCount` trial targets this).
- **Per-call easing.** `kx`, `files` (`formations.ts:197-199`) and the push-apart (`:117`) change per call, not per millisecond, so their speed depends on `SUBSTEPS` (read).
- **Rout.** The rout random walk is damped and added per frame, not per millisecond (`crowd.ts:156-159`, read; not exercised in 12 s).
- **Burst clock.** 2 ticks land in one display frame at 2×, so every place jump arrives in one frame (read; `MapBattlePage.tsx:219`).

### D10. Every run is on different ground (setup). New in v2.

`groundFromMap.ts:64-79` reads buildings and water with `querySourceFeatures`, i.e. only from map tiles loaded when Fight is pressed. Your recording's panel says **868 buildings**; the saved fixture the twin uses has **698** on the same 448 × 269 grid. The mechanisms are the same code, but the moments when widths flip differ from run to run and with the camera.

### D11. The contact chase (dot layer, once blocks meet). New in v2.

`crowd.ts:171-189`. When a melee block is in contact, the dots of its front quarter of ranks (at least 2) stop following their place. Each one picks the nearest enemy dot (`nearest`, searched in a grid of about 2 spacings) and stands at a lunge distance `gap * (0.85 + 0.55 * sin(t * 0.008 + phase))` from him, plus a push from crowded friends. The pull rate rises to `0.01 + 0.012 * lag` per ms, faster than the march pull.
- The target is another moving dot, and the nearest one can change every frame, so the target jumps whenever the nearest enemy changes. The lunge is a sine of the clock, sized by dot spacing (7 m), not by an arm's length.
- Measured (all-off run, 40-120 s): Inquisitors draw **384 m** per dot in contact mode, Skeleton Warriors 81 m, Zombies 51 m, while their places move 163, 0.1 and 81 m.

### D12. The rout is stepped per frame (dot layer, once a block breaks). New in v2.

`crowd.ts:153-160`. A routing dot gets a random push `(random - 0.5) * 0.02 * ms` added to its velocity, the velocity is damped by 0.96 **per frame**, and the velocity is added to the position **per frame**, not multiplied by time. On top it drifts by `(lag - 1) * 0.6 * speed`, so slow dots (lag under 1) drift back toward the enemy and fast ones away.
- Measured: Witch Hunters #5 break at 28 s. From 40 to 120 s their dots draw **2,208 m** per dot while their block's place moves 210 m, with **94%** of dot-frames faster than a sprint (game as is; 2,213 m in the all-off run, so none of D1-D7 is involved).
- Because the steps are per frame, the same rout looks faster at higher frame rates (read; not measured at other frame rates).

## Your recording, frame by frame, against these causes

| Frames (video) | What you saw | Cause | Status |
|---|---|---|---|
| f38-52 | dots leave their places as soon as they appear | D6 buzz on the 17-45% of places inside buildings, plus D7 | measured in twin (first 0.1 s: 3-5 m per dot) |
| f44-60 | Crossbowmen and Inquisitors split apart, hundreds of m/s | D3 shove 84 / 78 m at the first tick, then D1 hunting (15 width changes in 2 s) | measured in twin, same block step as the bench (84.67 m) |
| first recording, 0:55-2:30 | Skeleton Archer line 1.5 km across the Daugava | D5 (37% of their places in buildings) → D1 squeeze 69 → 4 files in 0.5 s, 3 by 1 s → re-deal into a km-deep column → D4 tail sweeps (530× flank speed) | measured in twin (files 69 → 4 → 3 → 6, tail 637 m in 2 s) |
| f115-149 | yellow dots on the cathedral and roofs | D5 + D6: places inside buildings, dots buzzing on the edge | measured (Crossbowmen 16-21% of dot-frames on building cells) |
| steady churn | neighbours move in different directions | D6 buzz and D7 noise; D8 turns them into speed | measured (ladder) |
| later in the recording, blocks in contact | front dots jitter round each other, lunging | D11 contact chase (lunge sine sized by 7 m spacing, nearest enemy changes per frame) | measured in twin (Inquisitors 384 m per dot in contact mode, 40-120 s) |
| a block breaking | its dots scatter at sprint speeds in all directions | D12 rout stepped per frame | measured in twin (Witch Hunters #5, 94% of frames over sprint speed) |
| f132 (6.3 s), f172 (9.0 s) | whole Crossbowman cloud widens, then narrows, in one frame; its label jumps 25 px | D1: a width or spacing flip re-deals the whole block in one tick, and the label (block centre) moves with the new depth | **inferred.** The twin shows the same kind of event (3.0 s: 43 → 49 files, spacing 0.69 → 0.81, anchor 14 m west) but not at 6.3 s, because the twin's ground differs (D10). The map stood still (buildings at identical pixels in f131/f132), so it is not the camera. |

## What v1 got wrong

1. **Wrong code branch.** v1 cited `formations.ts:161` and `:168` (the slide and file change of the old fixed-size blocks). Real-size pieces return at line 140 and use `fitRealToGround` (lines 177-200).
2. **Wrong ranking.** v1 put the push-apart first. The accounting shows width re-deals are the largest source by far (Crossbowmen 1,551 m per dot, Archers 3,534 m, against an 84 m shove). Switching the push-apart off moves the hunting to another block.
3. **Missed causes:** steering by one point (D2), why widths hunt (D1 mechanism), turning about the front edge with a depth-blind limit (D4), and deployment ignoring the ground (D5, as numbers).
4. **Under-rated the push-out buzz** (D6). Once the rules are quiet, it is the largest motion for blocks standing on buildings.
5. **"State flips switch the sway on and off"** (v1 C1 table). Measured: after the first tick no block changes state in 12 s except Witch Hunters #5 (once). Not a cause in this battle.
6. **f132 / f172 "partly frame hitches".** Replaced by D1 on different ground (D10). The frame-length effect v1 measured is real (D8) but not needed to explain a one-frame change of the whole cloud.
7. **"No game code was changed".** The working tree held uncommitted trial code (flags off). It did not affect the numbers, but the statement was incomplete.
8. **The fight was not covered.** v1 measured only the march. The contact chase (D11) and the rout (D12) are separate sources it did not name.

## What a rework must not repeat (updated from v1)

1. **Steer a block as a body, not as a point.** The direction comes from the route of the whole front (or is smoothed), and its change is limited by the block's turn rate. (D2)
2. **No width decision from one instantaneous sample.** The sensor covers the ground the block will actually pass, the target has hysteresis (a band, plus a minimum time between changes), and width changes at a rate in files per second, not per call. (D1)
3. **A width change must not re-deal anyone.** Places stay continuous in the block's shape (block-relative coordinates, or an order-keeping re-slot as `lines.ts regrid` does). (D1, v1 C2)
4. **No position edits in the rules layer.** Push-apart, slide and push become velocities limited by pace, they check the ground, and their rates are per second. (D3)
5. **Turn about the middle and limit the turn by the farthest man**, depth included. (D4)
6. **Deployment validated against the ground before tick 0**: no place inside a building or water. (D5)
7. **Ground avoidance on the place, once, not on the dot every frame.** (D6)
8. **Personal noise in metres of body, fixed per man, not a sine of the clock.** (D7)
9. **The dot chase capped in speed and acceleration, per millisecond.** (D8)
10. **The ground read deterministically** (from the data, not from what tiles happen to be loaded), so a battle can be replayed. (D10)
11. **Fighting men target a stable foe or a stable spot on the contact line**, keep it for a while, and lunge by an arm's length in metres, not by dot spacing. (D11)
12. **The rout stepped per millisecond**, with each man's flight speed fixed per man and always away from the enemy. (D12)

Acceptance numbers the accounting can check on this scenario (to agree before building): width re-deal 0 m per dot; turning moves no place faster than sprint speed; drawn path per dot no more than 1.5× place movement; block anchor never faster than its pace; 0% of places inside buildings at tick 0.

## What is proven and what is not

- **Measured in the twin:** D11 and D12 (path split by mode, 120 s runs), D1 (sensor log, width sequence, switch-offs), D2 (direction swing; 32% → 7.4% of sub-steps over 20° with `--noslide`), D3 (shove sizes; the switch-off moves the hunting to the Warriors), D4 (tail sweep, place rotation), D5 (share of places on buildings with all movers off), D6 (ladder step), D7, D8 (closure), D9 (rules identical under both clocks before deaths), D10 (building count 868 vs 698).
- **Computed:** the 530× tail ratio, v1's re-deal table.
- **Read from code only:** per-call easing rates, rout per-frame terms, `f.live` written by picture kills, burst delivery of 2 ticks per frame.
- **Not verified:** that f132/f172 are D1 events in your run. That needs your run's ground: a run with `&dump=1` saves it, and the twin can then replay it event by event. Other army pairs, seeds and grounds are not measured. The open-ground run `c-noground` exists but is not analysed here.

## Reproduce

All runs: `node scripts/battle-trace.mjs --account --quiet --burst --baseMs 6 --speed 2 --seconds 12 --label <name> [switches]` (the long runs `L-base` and `L-alloff-nopushout` use `--seconds 120`). Time windows: 0-0.1 s, 0.1-2 s, 2-12 s, 12-40 s, 40 s-end. Run them one at a time: they share one temporary bundle file. Results go to `~/.claude/work/nd-motion-account/<name>.json`.

Switches (each applied in the headless build only): `--nosep --noslide --nofit --noturn --nobreathe --nopush --calm --nojit --nopushout`. `--fitlog --fitBlock 6 --fitTicks 14` prints the sensor per sub-step. `--log crossbow --logFrom 5.4 --logTo 9.6` prints chosen blocks tick by tick. Charts: `~/.claude/work/nd-motion-account/charts.mjs`.
