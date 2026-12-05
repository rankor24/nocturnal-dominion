# Battle movement test on the real Riga map, 2026-12-05

Asked by Boris: test the battle system on the real Riga map (never made-up maps), frame by frame and in close-up, so that the army moves realistically from the top view, both as a whole and dot by dot. Inputs: `docs/research/2026-12-05-formation-numbers-and-recommendation.md` (slot formations, the 15 per-frame checks) and `docs/research/2026-12-05-massive-battle-architecture.md`.

## What was tested

- **Engine:** what campaign battles run today: the old fixed-size blocks (`REAL_HOST_DEFAULT = false`), the game's own rows (`deploy.ts autoDeploy`), the campaign's field size (`battlefield.ts suggestFieldSize`), live engine (`live.ts`) in 100 ms ticks, soldiers (`crowd.ts`) stepped every display frame. Real-size mode was not tested.
- **Ground:** read from the real map by the game's own code (`groundFromMap.ts`), saved as fixtures in `docs/perf/ground/`: Esplanāde park (open), Vērmanes dārzs (open, a campaign field), Old Town streets (60% buildings, 50 buildings), Dome Square (the cathedral in the middle of the field), and Esplanāde at 420 x 263 m for the big battle. The v2 prototype's "Old Riga" (`lib/battle/v2/grid.ts buildRigaScenario`) is a dozen hand-placed rectangles, so it was not used.
- **Armies:** 3,000 vs 3,000 (mixed undead vs town guard, crossbowmen, crusaders), 3,000 vs 1,500 (the humans rout), 194,000 vs 194,000 (the saved game's size). MEDIUM graphics, one dot per man up to 5,000 a side.
- **Speeds:** 1x and 32x (the campaign's top speed).

## Tools built for it

- Test bench `?mapbattle=1` (dev only, `components/dev/MapBattlePage.tsx`): engine switch (campaign blocks / real size), 1k to 500k presets, five real spots, cameras (top view, close-up on the front, on each block, on the worst dot), trails overlay (each dot's last second as a line), and `clock=manual`: the battle advances only in fixed 1/60 s frames through `window.__OHMYGAME_PLAYTEST__.step(ms)`, with the movement checks returned by `snapshot()`. `dump=1` saves the ground it read as a fixture (dev server endpoint in `vite.config.ts`, not in the build).
- `lib/battle/motionCheck.ts`: per-frame checks on every dot. Jumps (faster than 8 m/s, or 1.5 x a unit's own charge speed), zig-zag (direction reversed between two frames), overlapping dots (closer than their drawn size), dots inside buildings or water, slot error, rank straightness, speed spread inside a marching block.
- `npm run battle:motion` (`lib/battle/motionRun.ts`, `scripts/battle-motion.mjs`): the same battle and checks headless on the saved real ground, to the end of the battle plus 10 s. Options `--size --enemy --speed --seed --ground --label`.

Why the bench needs its own clock: in the playtest browser animation frames arrive about once a second, so a live recording would show dots lagging their blocks for a reason the player never sees.

## Baseline numbers (today's code)

3,000 vs 3,000, 1x, whole battle (`docs/perf/motion-baseline-3k-1x.json`):

| Ground | Fastest dot in one frame | Jumps (dot-frames) | Overlapping dots | Zig-zag | Dots in buildings (worst frame) | Ranks stray (rank spacings) |
|---|---|---|---|---|---|---|
| Esplanāde park | 447 m/s | 93,663 | 31% | 0.2% | 0 | 2.3 |
| Vērmanes dārzs | 418 m/s | 91,638 | 30% | 0.2% | 0 | 2.2 |
| Old Town streets | 16,137 m/s | 3,027,549 | 52% | 8.1% | 2,702 | 19 |
| Dome Square | 16,296 m/s | 3,549,119 | 56% | 8.3% | 2,357 | 20 |

Reference values from the research note: dots never overlap (check 2), ranks within 0.15 rank spacings on the march (check 3), speed spread within 0.05 (check 8), a man moves at about 1 to 2.3 m/s (section 2.5).

Rout (3,000 vs 1,500, `motion-baseline-3k-rout.json`), 32x (`motion-baseline-3k-32x.json`) and 194,000 a side (`motion-baseline-194k.json`) show the same causes.

## Findings, with their causes in the code

1. **Blocks a kilometre wide in streets (rules bug).** `formations.ts fitToGround`, old blocks moving more sideways than forward: the block widens until its depth fits the gap, `files = live / fit`. In a 2 m gap a 1,200-man crossbow block became one rank 1,199 men wide (about 1 km). Its men's places ended up 800 m away and they ran there at up to 16,000 m/s. `files` is also the width the rules fight with (`live.ts`), so the rules see the same 1 km block. Frames: `before-06`, `before-07`.
2. **Front ranks leave their block in contact.** `crowd.ts`: in contact the front quarter of the ranks each chase the nearest enemy soldier, then the next one. They pile into knots with gaps between them (frame `before-03`), wander up to 70 m from their block, and snap back at up to 2,249 m/s when the fight there ends. On open ground the worst cases are crusaders chasing the flying bone dragon's dots.
3. **Nobody stands still, nobody keeps step.** `spawn.ts standOff` puts every man up to several spacings off his place; `crowd.ts` adds a sine wave along every rank (standing blocks breathe front to back by about one spacing, frame `before-04`), a sway on the march, and a random follow speed per man (0.55 to 1.45). Speeds inside one marching block spread 2 to 4x the block's speed, ranks stray 1 to 2.7 rank spacings, and a third of the dots overlap another dot even on open ground.
4. **Dots in buildings flicker.** `crowd.ts` moves a dot that stands in a building halfway to the centre of the nearest open grid cell every frame, while its place in the block pulls it back in. Result: 8% of moving dots reverse direction every frame in the streets, staircase lines along the building grid, and dots piled against walls (frame `before-07`). At deployment the game's rows put blocks inside the Dome cathedral (frame `before-05`).
5. **Blocks slide diagonally (oblique march).** Old blocks never turn; they move straight at their target while facing ahead (frames `before-02`, `before-08`). Historically an oblique march of up to about 45 degrees is a drill movement, so this alone is not wrong; the sway and scatter of 3 are what make it look like smeared hatching.

## Not tested

Real-size mode; deployment by hand; flying units' look; arrows and spells (only seen in passing); phone screen sizes; the campaign screen itself (the bench uses the same view component, live engine and ground code, not the campaign's field scouting).

## Boris's own recording, frame by frame (added 2026-12-06)

Recording: `C:\Users\Boris\Videos\LLM-Captures\OhMyGame_2pHfB3ZoAi-20261205-231320-2ae1f5f12c\` (ShareX + Boris's `Code/Personal/llm-video-capture` packer: `video.mp4` 2:02 at 30 fps, 2000 x 1248, five storyboard sheets of 12 frames). What it shows: the test bench in **real-size mode** (the mode switched off for campaign battles on 2026-11-29), mixed undead 285,000 vs Vampire Hunters Dominion on Esplanāde, field 1,296 x 777 m, MEDIUM (6,624 dots), speeds 1x to 16x, camera moved by hand.

How it was read: all 60 storyboard frames; then the 25 stretches where the camera holds still (found by measuring the change between consecutive frames, under 1.2 grey levels on average); in those, strips of 8 consecutive frames (1/30 s apart) and one-second motion-trail images (ffmpeg `lagfun`, every dot's last second as a streak).

1. **A regiment stretched across the Daugava.** From 0:55 to about 2:30 of battle the Skeleton Archer regiment (85,500) is a straight line three dots wide, about 1.5 km long, from the battle across the river to the far bank; its label sits on the water (`boris-rec-01`). At 2:34 it is back at the fight as a cloud. Same cause as finding 1 above, in the real-size code: `formations.ts fitRealToGround` drops a piece to as few as 3 files to pass a gap, and the ranks behind run straight back through water and buildings.
2. **Every marching soldier snakes left and right.** In the trail images every dot draws an S-curve while it advances (`boris-rec-02`, 4x speed, and `boris-rec-03` at 59.5 s and 95 s, 1x). Cause: the march sway in `crowd.ts` (`sway = sin(t * 0.004 + phase)`), finding 3 above.
3. **Standing troops wriggle in place.** Crossbowmen holding their ground draw worm-shaped loops (`boris-rec-03`, 59.5 s and 104.5 s): the wave along the ranks, finding 3.
4. **No blocks, only clouds.** At real size on MEDIUM one dot stands for about 13 men, and each regiment is a loose cloud with uneven gaps; at the contact the two sides' dots mix (`boris-rec-05`). In the street close-up the dots are about 2 m wide blobs that hop a little every frame and cross each other (`boris-rec-04`, 81 s).
5. **Regiments smeared into long diagonal bands** (95 to 105 s): the archers spread along a diagonal ribbon across the park, not a block.
6. **Buildings come down.** The cathedral in Esplanāde park is rubble by 4:01 of battle; 28 buildings had fallen by the end (Boris said on 2026-11-28 that this is acceptable).
