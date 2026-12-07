# Battle Scale, Stress Tests and Archers — Plan

> Follows `2026-10-01-battle-system-overhaul_v4.md` (built on `feature/battle-overhaul`, 8 commits, unmerged). This plan stacks on that branch. Merging stays Boris's call.
>
> **Status: plan only. Nothing here is built.** Phases S, R and V need only a yes. Phase A part 4 needs one product decision from Boris (below).
>
> Project rules that apply: no unit-test suite. The stress harness is a benchmark tool that prints numbers, not a test. Verification = `npm run build` + the filtered typecheck + before/after numbers from the harness + the built-in browser (screenshot, console, perf readout). Stage only the files each task names; the 24 `android-native/` deletions are not part of this work.

**Goal:** Find out how big a battle can get before it breaks, make the limit much higher, and make big armies readable on screen. Skeleton-archer armies are the first test case: they must look right (arrows you can see, men falling where arrows land) and be viable against strong armies.

---

## 1. What I measured on 2026-10-18

Method: the real resolver, real garrison generator, real formation code, run headless in Node (esbuild bundle of a scratch script). Drawing cost measured in the built-in browser pane (16 cores, Chromium). Absolute drawing numbers will differ on Boris's GPU; the ratios will not.

### Where the time goes

| Layer | Cost | Verdict |
|---|---|---|
| Resolver (rules) at the 500k army cap | 1–2 ms for the whole fight | Not a limit |
| Dot simulation (march, hold slot, kills, volleys), 200,000 dots | ~5 ms per frame | Fine |
| Spawning 200,000 dots | ~40 ms once | Fine |
| **Drawing dots with `drawImage` per dot (current method)** | **97 ms @ 25k · 293 ms @ 100k · 532 ms @ 200k** | **The wall** |
| Drawing dots with `fillRect` per dot | 16 ms @ 25k · 69 ms @ 100k · 152 ms @ 200k | 4× better, still too slow |
| **Writing dots into one pixel buffer, one `putImageData`** | **3 ms @ 25k · 5 ms @ 100k · 6 ms @ 200k** | **50–100× faster** |

Consequence: the quality tiers in `lib/battleQuality.ts` promise 5k / 15k / 50k / 100k visible dots *per side*. With today's drawing, even Medium (10k dots total) lands near 40 ms per frame (about 25 fps) in this pane, and Ultra / Benchmark run at a few frames per second. The tiers cannot be reached until drawing changes.

### Screen space is the second wall

At 100k dots per side with the current minimum gap (2.5 px), the front widths of one side add up to ~1,900 px. The field is 1,280 px wide (800 px in the modal at minimum). Blocks run off the screen or lie on top of each other. A 100k-dot block at 2.5 px pitch covers ~68% of a 1280×720 field on its own.

### Archer findings (resolver, seeded, 8 runs each)

| Test | Result |
|---|---|
| 1,000 Skeleton Archers vs 1,000 Skeleton Archers | 6.3 s |
| 1,000 Skeleton Archers vs 1,000 Crossbowmen | 2.4 s, archers lose |
| 50,000 Skeleton Archers vs 50,000 Town Guards | 3.8 s, archers win |
| 300,000 pure archers vs Church Dominion (199k units) | Archers kill the priests and seraphim in the first 2 s, then the enemy crossbows and witch hunters take them from 281k to 0 in under a second |
| Same, Vampire Hunters Dominion | Archers lose 8/8 at every size up to 300k |
| 100k archers vs Peasant Dominion (249k) | Win 8/8, 8 s, but archers lose 51% |

Why: archers, crossbows and casters all fire with **every rank** (only melee is limited to its front ranks), and `tickDamageScale 0.15` was tuned against melee. So ranged-vs-ranged is a Lanchester duel: the bigger side wins in 1–3 s, whatever the scale. Nobody sees an arrow barrage because the fight is over before the arrows land. Also, every ranged unit has the same reach (0.5), so a longbow gains nothing over a crossbow.

### Arrow visuals today

- An arrow is a 0.4 px dot with a 5-point trail, drawn with one `arc` per arrow. At normal size it is close to invisible.
- Each regiment fires at most 24 arrows per volley, one volley every 1.2–1.8 s. 100,000 archers look the same as 200.
- Arrows are decoration. The men who die are picked at random from the kill queue, not where an arrow lands.
- Each arrow allocates an object plus a history array. At 2,500 effects (Benchmark) that is garbage-collector churn.

---

## 2. Phase S — Stress harness (build first, so every later phase is measured)

**Files:** create `lib/battle/stress.ts`, `scripts/battle-stress.ts`, `components/dev/BattleStressPage.tsx`; modify `package.json` (one script), `App.tsx` (dev-only route `?stress=1`).

- **S1 Scenario definitions** (`lib/battle/stress.ts`). Pure data plus a headless runner that returns: resolver ms, timeline frames, fight seconds, winner and loss share, spawn / kills / formations / dots / volleys ms per frame, widest block and overflow in px, projectile peak.
- **S2 CLI** (`scripts/battle-stress.ts`, `npm run battle:stress`). Bundles with the esbuild already in `node_modules`, prints a table, writes `docs/perf/stress-YYYY-MM-DD-<label>.json` so before and after can be compared.
- **S3 Browser page** (`?stress=1`, dev builds only). Mounts `BattleCanvas` directly with synthetic armies, no store, no save data. Runs a scripted 20 s battle per scenario and records frame-time p50 / p95 / p99, draw / sim / effects split (existing `BattlePerfTracker`), JS heap before and after, projectile and dot counts. Results shown on screen and exposed as `window.__stressResults` so I can read them from the built-in browser. Boris can open the same page on his own machine to get GPU numbers.

### Scenario matrix

| Axis | Values |
|---|---|
| Real army per side | 1k · 5k · 15k · 50k · 100k · 250k · 500k (the cap) |
| Player composition | pure Skeleton Archers · archers + 30% Skeleton Warrior screen · archers + Skeleton Champions · mass zombies · mixed undead with Liches and Bone Dragons · all flyers (spectres, banshees) · artillery heavy |
| Enemy | each faction at Outpost, Established, Stronghold, Dominion (real garrisons) plus synthetic mirror armies |
| Screen | 800×600 (modal minimum) · 1280×720 · 1920×1080, dpr 1 and 2 |
| Quality | Low · Medium · High · Ultra · Benchmark |

### Archer-specific scenarios (the ones Boris asked for)

1. Archers hold a line while a melee horde marches in (time under fire, arrows in flight at once, overlap of volleys).
2. Archers vs archers at 1k, 10k, 100k (the duel length problem).
3. Archers behind a skeleton screen vs an enemy with strong ranged support.
4. Archers vs flyers (dragons, spectres) and vs a fast cavalry-like charge.
5. Worst case for effects: 500k archers firing at max volley rate for the full fight at 8× speed.
6. Long fight, 60 s, watch heap growth for leaks.

### Budgets (pass / fail)

| Quality | Visible dots / side | Target |
|---|---|---|
| Low | 1,000 | 60 fps at 800×600 |
| Medium | 5,000 | 60 fps at 1280×720 |
| High | 15,000 | 60 fps at 1280×720 |
| Ultra | 50,000 | 45 fps at 1280×720 |
| Benchmark | 100,000 | 30 fps at 1280×720 |

Also: no block wider than the field; no long frame (>50 ms) caused by garbage collection during a 60 s fight; resolver under 50 ms at the cap.

**Done when:** `npm run battle:stress` prints the full headless table, and `?stress=1` produces a frame-time table that I can read back. First run is the **baseline**, saved before any other phase changes anything.

---

## 3. Phase R — Rendering speed

**Files:** create `lib/battle/dotRaster.ts`; rewrite `lib/battle/corpseLayer.ts`, the effects pool in `lib/battle/effects.ts`; modify `lib/battle/renderCanvas2d.ts`, `components/BattleCanvas.tsx`, `lib/battle/deaths.ts`.

- **R1 Pixel-buffer dots.** All dots are written into one `Uint32Array` at device resolution (each team and stack tinted, flyers lighter) and put on screen with one `putImageData` into an offscreen layer that is composited with one `drawImage`. The per-dot sprite path stays only for large individuals (dragons, heroes) and for small armies, where the look matters more than speed. Expected: 200k dots in ~6 ms instead of ~530 ms.
- **R2 Corpses in a persistent buffer.** Dead men are written once into a pixel buffer that is never cleared, instead of one `drawImage` stamp per death (hundreds per frame at 8×).
- **R3 Effect pool.** Projectiles, gore and breath move into fixed-size typed arrays (struct-of-arrays, ring buffer). No per-arrow objects, no history arrays: the trail is derived from velocity. Drawing batched by colour (one path per colour). Removes the allocation churn and makes thousands of arrows cheap.
- **R4 Skip the dead.** `stepDots` and the draw loop currently walk every dot ever spawned, dead ones included. Keep a live-dot index so late-battle frames cost what is left, not what started.
- **R5 Adaptive detail.** If frame-time p95 stays over budget for 2 s, drop visible dots one tier and show a small "reduced detail" badge. Dots are only a picture of the real armies, so no rule changes. Makes the quality tiers a ceiling instead of a promise the machine cannot keep.

**Done when:** the stress page shows the budgets above met in the built-in browser, with before / after numbers in `docs/perf/`. The look at Low and Medium is compared with the baseline screenshots, not just the timings.

---

## 4. Phase V — Visibility of big armies

**Files:** modify `lib/battle/spawn.ts`, `lib/battle/renderCanvas2d.ts`, `lib/battleQuality.ts` (cap by pixels); create `lib/battle/banners.ts`.

- **V1 Blocks fit the field.** Visual block width is limited by a shared budget per side: `files = min(ceil(sqrt(n × 3)), maxFilesForField)`, with the pitch shrinking toward a 2 px floor and the block growing deeper instead of wider. This is a picture-only change: the rules keep using real counts and the 3:1 frontage formula. Deployment view and battle use the same function so the block you drag is the block that fights.
- **V2 Visible cap by pixels.** Visible dots per side = `min(quality cap, floor(side area × 0.45 / pitch²))`. A 100k tier on an 800×600 modal draws ~50k dots instead of overflowing.
- **V3 Regiment banners.** One small label per regiment (unit icon, live count, health bar, morale tint when routing) that follows the block, never overlaps a neighbour, and opens the existing stack card on tap. This is how a player reads a 500k fight when the dots are only 2 px.
- **V4 Casualty readability.** At 100k dots one death is invisible. Corpses keep a dark stain that builds up along the clash line, and recent deaths glow briefly, so the player can see where the fight is heaviest.
- **V5 (optional, needs Boris's yes) Camera.** Mouse-wheel zoom and drag pan, with overview mode at low zoom (blocks drawn as solid bodies with rank lines, dots appear when zoomed in). This is the Total War feel for huge armies, but it is a new interaction rather than a fix. Not started unless asked.

**Done when:** at every screen size in the matrix, no block leaves the field, labels do not overlap, and a screenshot of a 100k-per-side fight reads as two armies, not a smear.

---

## 5. Phase A — Archers

### A1–A3 Visuals (technical, no decision needed)

- **A1 Visible arrows.** Arrows become 2–3 px line segments with a short tail, drawn along a shallow arc (higher at mid-flight, small shadow on the ground). Flight time 0.8–1.6 s scaled by distance, so several volleys are in the air at once and a big archer line throws a visible sheet of arrows.
- **A2 Arrows scale with the army.** Arrows per volley grow with the square root of live archers, capped by the effect budget of the quality tier (so 100k archers look clearly different from 200). Volleys of one regiment fire on the same beat.
- **A3 Arrows kill.** When an arrow lands, it turns one pending ranged casualty of the target block into a death *at the landing point* (the slot is looked up directly from the position, no search). If the effect budget is full, deaths fall back to today's random pick, so counts never drift from the rules. Result: you see men fall where the arrows come down.

### A4 Rules — one decision for Boris

The findings above say ranged duels are over in 1–3 s and archers cannot win against top armies at any size. You told me you like skeleton archer armies even against top enemy armies. How strong that should be is your call; the structure is mine.

| Option | What changes | Result |
|---|---|---|
| **1. Longer barrage + range tiers (recommended)** | A separate, lower damage scale for ranged units, so a barrage takes 10–25 s instead of 2–6 s. Longbow outranges crossbow (Skeleton Archer 0.55, Crossbowman 0.45, Arbalest / cannon 0.50). Enemy ranged units shoot the front-rank screen first instead of preferring your rear rank. | A skeleton screen holding the line while mass archers fire becomes a real tactic. Arrows are visible for long enough to matter. Needs a balance pass with the harness. |
| 2. Numbers only | Raise Skeleton Archer damage / HP, leave the structure alone | Archers get stronger, but fights stay 1–3 s and arrows stay unseen |
| 3. Leave the rules | Visual work only | Archers still lose to every top garrison |

**Win-rate target I would aim for with option 1** (confirm or change): 300k archers + a 30% skeleton screen beat Stronghold garrisons reliably, have a fighting chance (about 40–60%) against Merchant and Church Dominion, and lose to Vampire Hunters Dominion. "Top" armies stay threatening without being unbeatable for archers.

Whichever option is picked, the harness measures it first: win rate, fight length and loss share per scenario, before and after.

---

## 6. Order and size

| Phase | Files | Approx. lines | Why this order |
|---|---|---|---|
| S Stress harness | 3 new, 2 small edits | ~450 | Measure first. Baseline before any change |
| R Rendering speed | 1 new, 6 changed | ~600 | Biggest measured win (drawing is ~100× the cost of everything else) |
| V Visibility | 1 new, 4 changed | ~400 | Needs R's buffers; fixes blocks leaving the screen |
| A Archers | 3 changed, plus rules if option 1 | ~400 | Arrows need R3's pool; rule tuning needs S's numbers |

Sequential, one phase at a time, each ending with a commit and a short report: what now works, how it was verified. Commits stay local; nothing is pushed.

## 7. What this plan does not do

- No change to who wins in normal-size fights (outside Phase A part 4, only if Boris picks option 1 or 2).
- No Web Worker or PixiJS/WebGL move. The pixel-buffer path should reach the budgets on Canvas 2D; WebGL is reconsidered only if the Benchmark tier misses 30 fps after Phase R.
- No save-format change.
- Per-regiment morale, charge and flanking stay out of scope (still unchosen from v4).
- The camera (V5) is not started without a yes.

## 8. Caveats

- Drawing numbers come from the built-in browser pane. Boris's real browser with a GPU may be faster or slower, so the stress page is also a one-click way to get his own numbers.
- The archer duel numbers come from the resolver only. The on-screen fight (blocks marching, contact distances) approximates it; `closingPerSpeed` remains the tuning knob.
