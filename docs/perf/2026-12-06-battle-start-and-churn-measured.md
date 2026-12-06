# Battle start and churn, measured (2026-12-06)

**This replaces `2026-12-06-video-frames-1-200.md`, whose main conclusions ("nothing marches", "dots shimmer in place") were wrong.**

Boris's correction: from the first moment after Fight the dots jump hundreds of metres a second and the crossbowmen churn. Measured below: he is right, and it is worse than "hundreds".

## What went wrong in the first analysis

I looked at frames and judged by eye. Three mistakes: I took the camera drag (frames 45-59) for the cause of everything that moved; I called 1-3 px per frame "shimmer" without converting it to metres; and I never measured the dots, only looked at them. This time every number below is a dot position read from the running battle, one display frame at a time.

## Method

- **Same battle as the recording:** test bench, real-size mode, mixed undead 285,000 vs Vampire Hunters Dominion, Esplanāde park, field 1,296 x 777 m, MEDIUM (6,624 dots), 2x, seed 1. Ground: the real map, saved as `docs/perf/ground/esplanade-park-1296x777.json`.
- **Real bench, in the browser, fixed 1/60 s frames** (`clock=manual`): 3 frames after Fight, the bench's own check reports `jumps 6623 of 6624 dots (fastest 5,406 m/s) ... block step 84.67 m`.
- **Headless twin** `node scripts/battle-trace.mjs` (new, `lib/battle/motionTrace.ts`): same code, same set-up, logs every dot's speed per block and frame. Its block step at the first tick is the same 84.67 m as the bench's. Fastest dot 5,553 m/s here vs 5,406 m/s in the browser (the headless run seeds its random numbers, the browser does not).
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

1. **The start shove is `separateFriendly` (`lib/battle/formations.ts`).** With it off every block moves 0.1-0.2 m at tick 1 (walking). The rule measures the distance between two blocks' anchors as if they were block centres, but an anchor is the block's **front edge**. At deployment the Crossbowmen and Inquisitors are really 15.1 m apart (front of one to back of the other) yet the rule computes a 17.2 m overlap, and pushes each sideways by 10% of their 292 m shared width, 29 m per tick, every tick until they have slid clear. The same happens on an open field with no buildings (trace with `--ground none`: Crossbowmen 76.8 m, Inquisitors 88 m at tick 1), so it does not depend on the map.
2. **The slide toward the middle of a gap** (`fitRealToGround`) adds about 12 m to the first tick and the 7-8 m steps that go on for 2 s next to buildings. It is a small part.
3. **The churn is the wave and sway in `lib/battle/crowd.ts`.** Off, dots move at the block's own pace (Warriors 7.6 -> 2.0 m/s, Inquisitors 6.7 -> 2.0, Crossbowmen 4.8 -> 2.3; share of Crossbowman dots over sprint speed 15% -> 3.9%). In the code the wave is `dot spacing x (0.25 + 1.1 x (1 - discipline))` with a 5.2 s period, and the march sway is `dot spacing x 0.35 x (1.2 - discipline)` at about 4 rad/s. Both are sized as a fraction of the spacing and timed in milliseconds, so in metres they grow with the spacing and the period stays the same. At real size a Crossbowman dot stands for about 54 men (50,021 men, 924 dots) and the dots are 7.3 m apart. Why these constants were chosen is not written down; this is my reading of the code, and I did not read the crossbowmen's discipline value.
4. **Do not just delete `separateFriendly`.** With it off the Skeleton Warriors churn at 33-50 m/s in steady state: the shove was hiding another instability between overlapping player blocks. The proper change is a correct overlap test (front edge, not centre) and the deployment gap, then re-measure.

## Video cross-check (what the recording shows)

- **f37-39:** Fight pressed, dots appear on their rectangles (f38, a 139 ms frame). **f40-44:** five almost identical frames (mean pixel change 0.02-0.05): nothing on screen changes in them.
- **f45-59:** the camera is being dragged (mean change 5-13 per frame), which hid the start. Landmarks make it readable anyway: at f44 the Crossbowman dots lie in a band across the top of the park, over the buildings on the left, and the Inquisitor block sits just left of the cathedral. By f48 the Crossbowmen are a cloud to the right of the cathedral and the Inquisitors a narrower block well to its left. The two clouds' centres are about 85 px apart at f44 and about 185 px apart at f60 (read off the picture by eye, give or take 20 px). The sim says they move apart by 160 m within 0.3 s. At f37 the Crossbowman rectangle is 315 px for 387 m, about 0.8 px per metre, so 160 m is about 130 px: the same order. This is what I called "camera orbit, dots shimmer" before.
- **Limit:** I could not track individual dots through the camera drag (no OpenCV on this machine; I used landmarks, not a dot tracker), so the video check is by landmarks and agrees in size and direction, not to the pixel. The exact numbers come from the bench.
- **f105-200 (camera still):** the "1-3 px per frame shimmer" I wrote off is the churn above. With the dots 8-12 px apart for 7.3 m (1.1-1.6 px per metre, an estimate), 1-3 px per video frame at 2x speed is about 12-35 m/s in battle time. That is faster than the sim's median on open ground (5.9 m/s) and in line with its faster dots (90th percentile about 9 m/s, spikes over 100 m/s). A by-eye pixel count is not a measurement, which is why this redo uses the sim's positions.
- The video's map showed 868 buildings and the bench run 698 (map tiles loaded further in the recording). The start shove does not depend on that (it also happens on an open field).

## Still open

- Frames f132 and f172 (a whole Crossbowman cloud changing size in one frame, 40 frames apart): not explained by anything above.
- Undead count falling by 1 with no contact (f163, f197, f200): not found.
- Skeleton Archers move at a median 32 m/s on open ground even in steady state (the regiment is stretched in a thin column): the cause of that is the squeeze to 3-4 files, not looked into further.
- Frames 201-3,662 of the recording are not re-read.

## Files

- `lib/battle/motionTrace.ts`, `scripts/battle-trace.mjs`: the per-dot speed trace and the probes.
- `docs/perf/trace-real-285k-12s.json`, `trace-real-285k-40s.json`, `trace-real-285k-openfield.json`, `probe-*.json`: the rows quoted above (`probe-x` = as recorded, `xnosep`, `xnoslide`, `xcalm`, ...).
- Nothing in the game itself was changed.
