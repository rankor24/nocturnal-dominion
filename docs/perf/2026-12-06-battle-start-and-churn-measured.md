# Battle start and churn, measured (2026-12-06)

**This replaces `2026-12-06-video-frames-1-200.md`, whose main conclusions ("nothing marches", "dots shimmer in place") were wrong.**

Boris's correction: from the first moment after Fight the dots jump hundreds of metres a second and the crossbowmen churn. Measured below: at the first rules tick the dots run at 1,000-5,500 m/s (up to 13,000 m/s for the Skeleton Archers), so it is worse than "hundreds".

**What I re-opened this time:** the recording's frames f37-39 in full; f44-61 as crops; f118-133 and f150-161 at full resolution, with every yellow dot tracked by program. The rest of frames 1-200 is the earlier log, not looked at again, and frames 201-3,662 are untouched.

## What went wrong in the first analysis

I looked at frames and judged by eye. Three mistakes: I took the camera drag (frames 45-59) for the cause of everything that moved; I called 1-3 px per frame "shimmer" without converting it to metres; and I never measured the dots, only looked at them. This time the numbers are dot positions read from the running battle one display frame at a time, plus dot positions tracked in the recording's still-camera frames.

## Method

- **Same battle as the recording:** test bench, real-size mode, mixed undead 285,000 vs Vampire Hunters Dominion, Esplanāde park, field 1,296 x 777 m, MEDIUM (6,624 dots), 2x, seed 1. Ground: the real map, saved as `docs/perf/ground/esplanade-park-1296x777.json`.
- **Real bench, in the browser, fixed 1/60 s frames** (`clock=manual`): 3 frames after Fight, the bench's own check reports `jumps 6623 of 6624 dots (fastest 5,406 m/s) ... block step 84.67 m`.
- **Headless twin** `node scripts/battle-trace.mjs` (new, `lib/battle/motionTrace.ts`): same code, same set-up, logs every dot's speed per block and frame. Its block step at the first tick is the same 84.67 m as the bench's. Fastest dot 5,553 m/s here vs 5,406 m/s in the browser (the headless run seeds its random numbers, the browser does not).
- **Where the twin differs from the recording's pacing:** the bench and twin step the dots in fixed 16.7 ms display frames (33.3 ms of battle at 2x). The live game steps them per real display frame (`MapBattleView.tsx`: `sim.step(dt * speed)` with `dt` capped at 64 ms; the recording's panel showed about 6 ms frames with occasional 22-33 ms ones) and runs `speed` rules ticks back to back every 100 ms. Per battle second the rules and the dots' paths are the same; frame-by-frame sizes in the first column of the tables below are for the fixed 16.7 ms clock. The recording's map also had 868 buildings and the bench run 698; the start shove does not depend on that (it happens on an open field too).
- **Speeds are battle-time m/s** (distance per frame divided by battle time per frame). Yardsticks: a walking man 1.4 m/s; a hard sprint 8 m/s (`RUN_MPS` in `motionCheck.ts`, a GUESS); the blocks' own walking pace in this run 2 m/s (0.2 m per 100 ms rules tick).

## Pictures (bench, top view)

1. [frame 0, before the first rules tick](../research/screenshots/2026-12-06-start-1-grid-before-first-tick.jpg): clean grid, every dot on its place.
2. [0.1 s of battle later](../research/screenshots/2026-12-06-start-2-0.1s-after.jpg): the grid is a scatter. Labels have jumped: Crossbowman about 80 px right, Inquisitor about 70 px left, Skeleton Archer about 94 px down.
3. [4.9 s, trails on (each dot's last second)](../research/screenshots/2026-12-06-start-3-trails-5s.jpg): every dot draws a tangled scribble, not a line. A thin stream of Skeleton Archer dots runs off the bottom of the field.
4. [Boris's recording, frames 44-60](../research/screenshots/2026-12-06-video-f44-f60-crossbow-inquisitor-split.jpg): same split, see "Video cross-check".

## The first 2 seconds, crossbowmen (924 dots, 7.3 m between dots)

| Frame | Battle time | What happens | Median dot speed | Fastest dot | Furthest from its place |
|---|---|---|---|---|---|
| 1-2 | 0.03-0.07 s | No block has moved yet (block step 0), yet the dots already move: 31 and 20 m/s with the wave switched off, so part of it is the dots settling from their spawn spots, the rest the wave | 52, then 31 m/s | 482 m/s | 16 m |
| **3** | **0.10 s** (first rules tick) | **Block shoved 84.7 m sideways in one tick** | **1,185 m/s** | **5,553 m/s** | **321 m** |
| 6 | 0.2 s | second shove, 16 m | 345 m/s | 1,197 m/s | 131 m |
| 9, 12, 15, 18 | each rules tick (every 3rd frame at 2x) | a further 7-8 m shove at each tick | 600-820 m/s | 2,690-3,450 m/s | 111-186 m |
| 30 | 1.0 s | | 575 m/s | 3,419 m/s | 153 m |
| 60 | 2.0 s | | 136 m/s | 698 m/s | 60 m |
| 66 | 2.2 s | first recorded frame with the median under sprint speed (frames 61-65 were not recorded) | under 8 m/s | | |

Every other block does the same at frame 3: Inquisitors median 723 m/s, one Witch Hunter block 715 m/s (the other 66), Skeleton Warriors 306 m/s, Zombies 114 m/s. In the bench, 6,623 of 6,624 dots are flagged as jumps (faster than 8 m/s) after those first 3 frames.

**Skeleton Archers are the worst.** Their regiment (1,579 dots) squeezes from 69 files wide to 14 at 0.2 s and to 3-4 files at 0.4-0.5 s (bench: `files 14/69` at 0.2 s, `4/69` at 0.4 s, `3/69` at 0.5 s). The dots run for their places: median 944 m/s at frame 3 and 4,786 m/s at frame 12 (headless twin); the bench's fastest dot in the first 4.9 s was 13,078 m/s, a dot 1,123 m from its place. That is the 1.5 km line across the Daugava in the first recording, and it starts in the first half second.

The block shoves also change where blocks stand: Crossbowmen 684 -> 768 m east, Inquisitors 664 -> 587 m west. Their lateral gap goes from 20 m to 180 m in 0.1 s.

## After the start: the churn (battle 3-30 s, medians over frames)

| Block | Dots on open ground, median | Dots standing inside a building | Share of dots in buildings |
|---|---|---|---|
| Crossbowmen | 5.9 m/s | 1.7 m/s | 16.5% |
| Inquisitors | 7.0 | 1.8 | 8.9% |
| Skeleton Warriors | 8.3 | 1.5 | 12.8% |
| Zombies | 8.5 | 1.6 | 8.7% |
| Skeleton Archers | 32.0 | 1.2 | 1.9% |

The block itself walks at 2 m/s. Dots on open ground move 3-4x faster than the block, in different directions (the tangles in picture 3). Dots that end up on a building cell are pinned there at 1-2 m/s: that is the yellow dots on the cathedral and roofs seen in the video (f115-149). Crossbowmen also spike: median over frames of the fastest dot 120 m/s, worst 3,668 m/s.

## Causes (each proved by switching one thing off in the headless twin)

Test: `node scripts/battle-trace.mjs --seconds 12 --speed 2 [--nosep] [--noslide] [--calm]`. The switches are applied inside the headless build only; the game files were not touched.

| Variant | Block step at tick 1: Crossbow / Inquisitor / Warrior / Zombie / Archer (m) | Crossbow dots at frame 3: median / fastest (m/s) | Crossbow median, battle 3-12 s (m/s) | Warrior median, 3-12 s |
|---|---|---|---|---|
| As recorded | 84.7 / 76.6 / 52.0 / 20.7 / 30.5 | 1,185 / 5,553 | 4.8 | 7.6 |
| `--nosep` (no `separateFriendly`) | **0.2 / 0.2 / 0.2 / 0.1 / 0.1** | 23 / 258 | 6.2 | 32.7 |
| `--noslide` (no slide toward the middle of a gap) | 72.4 / 72.6 / 51.8 / 20.8 / 31.1 | 1,088 / 5,190 | 4.3 | 7.6 |
| `--calm` (no wave along ranks, no sway on the march) | 84.7 / 76.6 / 52.0 / 20.7 / 30.5 | 1,182 / 5,864 | **2.3** | **2.0** |
| all three off | 0.2 / 0.2 / 0.2 / 0.1 / 0.1 | 12 / 166 | 2.9 | 49.1 |

1. **The start shove is `separateFriendly` (`lib/battle/formations.ts`), with two different triggers.** Every rules tick runs 4 formation sub-steps of 25 ms (`SUBSTEPS = 4`, `live.ts`) and this rule runs in each. I logged every push it made in the first tick (`--tracesep`):
   - *Crossbowmen vs Inquisitors (on the open field and on real ground alike):* the rule takes the distance between two blocks' anchors as the distance between block centres, but an anchor is a block's front edge. At deployment the two blocks are really 15.2 m apart (95.2 m front to front, minus the Inquisitors' 80 m depth), yet the rule computes (130 + 80) / 2 + 7.3 - 95.2 = +17.1 m of overlap and pushes each block sideways by 10% of their 292 m shared width. The four sub-steps push 29.3 + 20.6 + 16.8 + 10.9 = 77.6 m: the Inquisitors' measured 76.6 m. The Crossbowmen get the same 77.6 m one way, 6.3 m back from a pair with the Witch Hunters on their flank, and 12.3 m from the gap slide (item 2): 83.6 m east, measured 83.7 m.
   - *Player blocks (real ground only):* at deployment they do not overlap (the rule's value is -15 to -69 m). The ground fit then narrows the Skeleton Archers (69 -> 56 -> 46 -> 37 -> 30 files over the four sub-steps), which makes their block deeper (192 -> 350 m); then the same rule sees an overlap and pushes the Warriors 22.6 + 14.2 + 9.4 + 5.9 = 52.1 m (measured 52.0 m) and the Zombies 20.8 m (measured 20.7 m). On open ground nothing narrows and these blocks move 0.1-0.2 m.
   Switching `separateFriendly` off cuts every block's first-tick step to 0.1-0.2 m (table above).
2. **The slide toward the middle of a gap** (`fitRealToGround`) adds about 12 m to the first tick and the 7-8 m steps that go on for 2 s next to buildings. It is a small part.
3. **The churn is the wave and sway in `lib/battle/crowd.ts`.** Off, dots move at the block's own pace (Warriors 7.6 -> 2.0 m/s, Inquisitors 6.7 -> 2.0, Crossbowmen 4.8 -> 2.3; share of Crossbowman dots over sprint speed 15% -> 3.9%). In the code the wave is `dot spacing x (0.25 + 1.1 x (1 - discipline))` with a 5.2 s period, and the march sway is `dot spacing x 0.35 x (1.2 - discipline)` at about 4 rad/s. Both are sized as a fraction of the spacing and timed in milliseconds, so in metres they grow with the spacing and the period stays the same. At real size a Crossbowman dot stands for about 54 men (50,021 men, 924 dots) and the dots are 7.3 m apart. Why these constants were chosen is not written down; this is my reading of the code, and I did not read the crossbowmen's discipline value.
4. **Do not just delete `separateFriendly`.** With it off the Skeleton Warriors churn at 33-50 m/s in steady state: the shove was hiding another instability between overlapping player blocks. The proper change is a correct overlap test (front edge, not centre) and the deployment gap, then re-measure.

## Video cross-check (what the recording shows)

- **f37-39:** Fight pressed, dots appear on their rectangles (f38, a 139 ms frame). **f40-44:** five almost identical frames (mean pixel change 0.02-0.05): nothing on screen changes in them.
- **f45-59:** the camera is being dragged (mean change 5-13 per frame), which hid the start. Landmarks make it readable anyway: at f44 the Crossbowman dots lie in a band across the top of the park, over the buildings on the left, and the Inquisitor block sits just left of the cathedral. By f48 the Crossbowmen are a cloud to the right of the cathedral and the Inquisitors a narrower block well to its left. The two clouds' centres are about 85 px apart at f44 and about 185 px apart at f60 (read off the picture by eye, give or take 20 px). The sim says they move apart by 160 m within 0.3 s. At f37 the Crossbowman rectangle is 315 px for 387 m, about 0.8 px per metre, so 160 m is about 130 px: the same order. This is what I called "camera orbit, dots shimmer" before.
- **Limit:** I did not track dots through the camera drag at f45-59, so the start is checked against the recording by landmarks and agrees in size and direction, not to the pixel. The exact numbers for the start come from the bench and the twin.
- **Steady churn, tracked in the recording** (f119-130 and f150-161, camera still: background shift 0 px in every pair, checked by phase correlation). Every yellow dot of the Inquisitor block (about 165 dots, sparse enough to tell apart) was found in each frame and matched to its nearest dot in the next frame (full 2000 px frames). Median step per video frame 1.8-2.4 px (90th percentile 2.5-3.2 px, largest 3-6 px); nearest-neighbour spacing 18.5 px (f119-130) and 16 px (f150-161). That is **0.11 of the spacing per frame** (90th percentile 0.15). The same two numbers in the twin, over the same 66.7 ms of battle at battle 4-8 s: **0.104 and 0.151** for the Inquisitors (0.09 and 0.14-0.16 for Crossbowmen). So the twin reproduces the recording's steady churn without any px-to-metre guess. In metres that is about 0.44 m per video frame, 6-7 m/s, against a 1.4 m/s walk; a man at walking pace would move about 0.09 m per frame, an 0.02-spacing step. Pairs 11 (f130-131) and 19 (f161) show 0.0 px: duplicate frames, so the noise floor of this method is small.
- **Limit:** the Crossbowman cloud is too dense to track (dots merge into blobs, only 6-39 matched per frame), so the tracked numbers are Inquisitors; the sim gives Crossbowmen about the same ratio.
- The video's map showed 868 buildings and the bench run 698 (map tiles loaded further in the recording). The start shove does not depend on that (it also happens on an open field).

## Still open

- **f132 and f172** (a whole block changing in one video frame, 40 frames apart). Measured in the recording at f131 -> f132: every Inquisitor dot moves a median 11.0 px in one frame (99 of 168 matched, p90 16 px), which is 0.59 of the spacing against the usual 0.11, so at least 2.5 m (about 37 m/s) in 66.7 ms of battle; the next frame 5.2 px. The twin, with constant 16.7 ms frames, has no such event (block anchors move 0.2 m per tick at that time). Possible cause, **not tested**: the live game steps dots by the real frame time, so one long frame moves every dot a larger share of the way to its target.
- Undead count falling by 1 with no contact (f163, f197, f200): not found.
- Skeleton Archers move at a median 32 m/s on open ground even in steady state (the regiment is stretched in a thin column): the cause of that is the squeeze to 3-4 files, not looked into further.
- The start of the battle in the recording (f45-59) was read by landmarks only, because the camera was being dragged; frames 201-3,662 are untouched.

## Files

- `lib/battle/motionTrace.ts`, `scripts/battle-trace.mjs`: the per-dot speed trace and the probes.
- `docs/perf/trace-real-285k-12s.json`, `trace-real-285k-40s.json`, `trace-real-285k-openfield.json`, `probe-*.json`: the rows quoted above (`probe-x` = as recorded, `xnosep`, `xnoslide`, `xcalm`, ...).
- Nothing in the game itself was changed.
