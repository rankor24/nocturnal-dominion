# Mass free walk (`?motion=swarm`): 500k vs 500k, every man drawn, measured

2026-12-06. Boris asked: free walk at 500,000 a side, no drawn soldier dropped, 1000x faster, smooth at 16x and 32x.
This is the first stage: the walking engine rebuilt, measured headless. Not yet seen on screen.

## Bench

`npm run battle:swarm -- --size 500000 --ticks 600 --threads 16 [--far] [--watched 16] [--finish] [--flowAll]`
(`lib/battle/swarmBench.ts`): mixed undead against a mirror host, each side scaled to exactly 500,000 men, one dot per
man (1,000,000 dots), Old Town streets ground. BV24: Ryzen 7 5800XT, 8 cores / 16 threads.

Ground correction: the ground fixtures are stored in the px of the field they were read for (Old Town: 2.19 px = 2.9 m
on a 1,296 m field). A 500k battle is laid out on 1,990 x 1,228 m (2.06 m per px), so reading the fixture as it is
shrank the city into one corner. `fitGround` places it at its true size in the middle, open ground round it. The old
"Old Town 4.1-6.1 s per step" figures from earlier today used the shrunk city and 975,250 men; the baseline below is
redone on the corrected ground with exactly 1,000,000.

## Results (rules step = 100 ms of battle; median unless said)

| Engine | Threads | Step | Factor |
|---|---|---|---|
| Free walk (`motion=flow`, lib/battle/flowCrowd.ts), all 1M drawn | 1 | 4,192 ms (first 4 steps) | 1x |
| Mass free walk (`motion=swarm`) | 1 | ~260 ms | ~16x |
| Mass free walk | 16 | 47 ms before contact; through the fight 66 ms (p90 111, p99 242, worst 424) | ~64x |
| Mass free walk | 8 | 77 ms through the fight (p90 114) | ~54x |
| Mass free walk, far men every 4th tick (`far=4`) | 16 | 68 ms through the fight | no gain measured |

Per step on 16 threads: walking 47 ms, grid bookkeeping 17 ms, route maps 9 ms (average; one map per side per second,
about 45 ms each on this thread), gaps between blocks 1.5 ms, deaths 0.3 ms.

What 16x and 32x need: a 100 ms step in 6.25 ms (16x) or 3.1 ms (32x). Measured 66 ms: 16x is about 10x away, 32x
about 21x away. On this CPU the walk costs about 250 ns per man per step on one thread and scales about 5x over 16
threads; 32x would need under 20 ns. Not reachable on the CPU in JavaScript: the next stage is the GPU (below).

## Same result everywhere (Boris: "always identical")

Every man's position fingerprinted every 10 ticks (`SwarmCrowd.fingerprint`):
- 500k: 1, 8 and 16 threads give the same fingerprints.
- 10k vs 10k to the end: auto-resolve, watched at 16x, watched at 2x on 8 threads: the same 90 fingerprints, the same
  result (enemy wins, annihilated, tick 911, 7,476 survivors).
How: each man's step reads only the previous step; everything men add up together is whole numbers (counts, lowest
index, contact distance in 1/16 px, block sums in 1/16 px); who dies is decided in the rules tick (`applyDeaths`), not
in the frame loop. (The approved free walk does not have this: its men die in the frame loop with random dice, and an
auto-resolve never kills a walking man, so there a watched battle can end differently from its auto-resolve.)

## Spacing (what Boris would see as missing dots)

20k vs 20k, Old Town, watched at 2x; distance from each drawn man to his nearest comrade (m), at 5 / 20 / 40 s:

| | median | closest 10% | share nearer than 0.3 m |
|---|---|---|---|
| Free walk (approved) | 0.40-0.44 / 0.34-0.35 / 0.32-0.57 | 0.22-0.25 / 0.19-0.20 / 0.11-0.24 | 20-28% / 34-37% / 16-44% |
| Mass free walk | 0.35-0.40 / 0.36-0.37 / 0.35-0.44 | 0.11-0.13 / 0.12-0.13 / 0.11-0.14 | 35-40% / 38% / 30-42% |

Same range; the mass walk has more men very close together early. Needs Boris's eye on screen.

## Game unchanged

`scripts/battle-trace.mjs --account` (every movement value per block) against a clean copy of commit a75d1e2: switch off
1,814 of 1,814 values identical; approved free walk 1,899 of 1,899. `npm run build` passes.

## Not done yet (next stages)

1. Shared memory in the browser (needed for more than one thread there): headers on the bench page only, after finding
   the request that blacked out the map on 2026-12-06. Without it the browser runs 1 thread: ~260 ms a step.
2. The rules loop in its own worker: today the step runs on the page's thread, so even 66 ms stalls the picture.
3. Drawing 1,000,000 dots: today every frame copies every man into the soldier records and the layer rebuilds its
   buffer from them; needs one GPU buffer filled straight from the flat arrays, glide in the shader.
4. 16x / 32x: the walk on the GPU (WebGPU compute). Results stay identical only if auto-resolve runs the same GPU code;
   the rules would read the GPU's block sums one or more ticks late (fixed lag). Needs Boris's go.
5. A real 500k ground read from the map (`?mapbattle=1&dump=1` at the 500k field size) instead of the padded fixture.
6. Far men (`far=4`) showed no gain in this battle; the bookkeeping still touches every man every step.

## Round 2 (same day): in the browser, every core, drawing from the arrays

- Head-counts per cell in 2 bytes instead of 4 (the grid twice smaller): 1 thread 335 -> 293 ms a step, fingerprints
  unchanged. (1 byte was tried: men moved out of buildings at deployment pile up to 408 on one 0.8 m cell, which
  overflowed and changed the battle. That pile-up is a look problem the approved free walk has too.)
- Shared memory in the browser, bench page only (`vite.config.ts` isolateSwarmBench): the page with `motion=swarm` and
  the files it asks for (Referer) get the isolation headers, `credentialless` so map tiles and styles still load.
  The black map of the first attempt was MapLibre's tile worker being refused (an isolated page's workers need the
  header too). Checked: the game page and the `motion=flow` bench get no headers (curl), the game's Riga map draws
  (screenshot), the swarm bench draws tiles and buildings.
- Drawing (lib/battle/swarmDraw.ts): the graphics card reads the engine's arrays (uploaded once per step) and glides
  the dots itself; the soldier records are no longer copied every frame (arrows read the engine's positions).

Measured in the browser preview, Zombie horde 500,000 vs human 500,000 on Esplanāde, 16 threads (15 workers ready),
1,000,000 dots drawn:

| Per display frame | Before | After |
|---|---|---|
| Copy dots into soldier records | 59 ms | 0.0 ms |
| Fill and upload the layer's buffer | 92.5 ms | 8-10 ms |

Rules step in the browser: 51 ms (worst 61-67) early in the battle, 83 ms (worst 166) at 19 s in the previous run.
The preview draws one frame a second, so frame rate was not measured; the step still runs on the page's own thread,
so at 1x the picture pauses about half of every 100 ms. Next: the rules loop in its own worker.
