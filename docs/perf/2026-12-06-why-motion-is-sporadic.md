# Why the battle animation is sporadic: causes in the code (2026-12-06)

Diagnosis only, so a rework does not rebuild the same thing. No game code was changed. Companion to `2026-12-06-battle-start-and-churn-measured.md` (the measurements) and to the research `docs/research/2026-12-05-massive-battle-architecture.md` (section 7 lists the two failure modes this repeats).

Set-up for every number: real-size battle, mixed undead 285,000 vs Vampire Hunters Dominion, Esplanāde (real ground), 2x, MEDIUM, `node scripts/battle-trace.mjs`. "Block" = a regiment's rectangle in the rules; "dot" = a drawn soldier-marker (one Crossbowman dot stands for about 54 men here, dots 7.3 m apart).

## The short answer

The animation is sporadic because **the layer that moves the blocks is not physical, and the layer that moves the dots has no physics of its own.**

1. The rules move each block by **editing its position, width and spacing directly** (push-apart, slide into a gap, narrow for a street). Nothing limits those edits to the block's walking speed, so a block "walks" 85 m in one 100 ms tick (about 850 m/s, 400x its pace of 2 m/s).
2. Every dot's place is looked up by its **index** (`slot % files`). When the block's width changes by even one file, nearly every dot's place changes by tens of metres, because the index now points to a different cell.
3. The dots chase their place with a **first-order pull that has no speed limit**: speed = about 2-23 per second x distance (it depends on the unit's discipline and on the dot's own random `lag`). A place 100 m away means 200-2,300 m/s.
4. On top, each dot's target carries a **time-driven sine wave and sway sized by dot spacing**, so even a perfectly still block makes its dots wander 5-8 m/s.

The earlier "lines" rework (`lib/battle/lines.ts`) fixes only the third item: dots become sane but stay hundreds of metres from their block (section 7). That is the research's own warning: "Letting the rule layer fight in 'blocks touching' while the dots do something else."

```mermaid
flowchart TD
  R["RULES (live.ts, every 100 ms, 4 sub-steps of 25 ms)<br/>blocks edited by position:<br/>separateFriendly, fitToGround slide, files and gap changes, state flips"]
  S["SLOT LOOKUP (formations.ts slotPosition)<br/>place = f(slot index, files, gap, anchor)<br/>a files change re-maps every index"]
  D["DOT CHASE (crowd.ts)<br/>speed = rate x distance, no cap<br/>+ sine wave + sway on the target"]
  G["GROUND PUSH-OUT (crowd.ts)<br/>half way to open ground, per frame"]
  V["DRAW (MapBattleView.tsx)<br/>one sim.step per display frame, raw positions"]
  R -->|"block jumps 20-85 m"| S -->|"every place jumps 70-400 m"| D --> G --> V
  D -.->|"1,000-13,000 m/s"| V
```

## The causes, in order of damage

### C1. Blocks are moved by position edits, not by movement (rules layer)

`lib/battle/formations.ts`, `lib/battle/live.ts`. A block's walk is capped (`step = min(dist - stopAt, f.speed * pace * ms)`, line 320: 0.2 m per 100 ms tick). But four other things change its position or shape in the same sub-step with no such cap:

| What | Where | What it does |
|---|---|---|
| `separateFriendly` | `formations.ts:103-122`, called at 337 | Pushes two "overlapping" friendly blocks sideways by 10% of their shared width per sub-step (line 117) |
| Slide into a gap | `formations.ts:161`, `:189` | `f.x += px * off * 0.15` per sub-step |
| Width and spacing | `:168`, `:197-199` | `f.files` changes by 20% of the difference per sub-step, `f.kx` eases toward its target |
| State flips | `:324-331` | `heldBehind` and `blockedAt` flip a block between ADVANCING, HOLDING and ENGAGED, which switches the dots' sway on and off (C4) |

Measured at the first tick: Crossbowmen +83.7 m, Inquisitors -76.6 m, Skeleton Warriors 52 m, Zombies 20.7 m (a walking block moves 0.2 m). Switching `separateFriendly` off brings every block to 0.1-0.2 m.

Why it fires at the start (logged, `--tracesep`):

- It measures block distance **between anchors as if they were centres**. An anchor is the block's *front edge*. Crossbowmen and Inquisitors are really 15.2 m apart yet the rule computes 17.1 m of overlap.
- The deployment itself is invalid for the ground: the ground fit narrows the Skeleton Archers from 69 to 56, 46, 37, 30 files over the first tick because their deployment strip is full of buildings. That makes them deeper (192 -> 350 m), and the rule then sees an overlap with the blocks beside them.
- So the first ticks of the battle are spent **repairing a bad deployment by teleporting**. A rework that keeps "fix constraints by editing positions" will do this again whatever it draws.

### C2. A dot's place is its index, and the index is mapped through `files` (slot layer)

`formations.ts:70-75`: `lateral = ((slot % f.files) - (f.files - 1) / 2) * f.gap; back = floor(slot / f.files) * f.gapY`. A dot keeps its `slot` number for life (`spawn.ts`); the grid it lands on depends on the current `files`. Change `files` and the whole block is re-dealt like a deck of cards.

Computed from that formula for the real blocks:

| Change | Median dot's place moves | 90th percentile | Largest |
|---|---|---|---|
| Crossbowmen 53 -> 52 files (**one file**) | 69 m | 281 m | 376 m |
| Archers 69 -> 56 | 124 m | 282 m | 407 m |
| Archers 37 -> 30 | 77 m | 156 m | 216 m |
| Archers 7 -> 5 | 297 m | 535 m | 595 m |
| Archers 4 -> 3 | 436 m | 779 m | 871 m |

So a width change is never a small adjustment: dots on both sides of the block swap places across it, and with the C3 chase they run straight through each other. The archers' regiment ends 3.5 km long (4 -> 3 files, 1,579 dots, `ceil(1579/3) * 6.6 m`). `deaths.ts closeRanks` (lines 51-61) re-slots only within a file, so it does not repair this. `lines.ts` has `regrid` (line 156) which re-slots in order; that is the right fix for this one item and the only part of lines mode that addresses a cause.

### C3. The dot chase has no speed limit and depends on frame time (dot layer)

`lib/battle/crowd.ts:168`, `:202-204`:

```
k = (0.004 + 0.012 * discipline) * lag        // per ms; lag = 0.55-1.45 random per dot (spawn.ts:281)
k = min(1, k * ms)
p.x += (tx - p.x) * k
```

Velocity is `k/ms x distance`: `k` per ms is 0.0022-0.0232, so 2-23 per second times the distance to the target. No maximum speed, no acceleration limit, no turn limit. A target 100 m away gives 200-2,300 m/s; with `ms` large enough `k` reaches 1 and the dot teleports.

It is also not time-step independent. With 6 ms display frames (as in the recording) and 2x speed, one long frame moves every Inquisitor dot a median 0.44 m (a 22 ms frame), 0.74 m (33 ms) or 1.63 m (64 ms, the cap in `MapBattleView.tsx:663`), against 0.46 m that normal 6 ms frames move it in 33 ms of real time: up to 3.5x. In the recording the whole-block jump at f132 measured about 5x. So frame hitches explain part of the single-frame jumps (f132, f172) but not all of them.

### C4. Personal noise is time-driven, sized by dot spacing, and tied to states (dot layer)

`crowd.ts:165`, `:196-200`, `spawn.ts:139-154`:

- `wave = sin(file * 0.11 + t * 0.0012 + idx * 1.7) * gap * (0.25 + 1.1 * (1 - discipline))`: a travelling wave along every rank, period 5.2 s, added to every target, always on.
- `sway = sin(t * 0.004 + phase) * gap * 0.35 * (1.2 - discipline)` across the facing, only while the block's state is ADVANCING (line 196). A state flip (C1) switches it on or off at once.
- `standOff` (`spawn.ts`): each dot's fixed offset from its grid place, up to several spacings at flanks and rear.
- Every amplitude is a **fraction of the dot spacing**. That was a fair stand-in when one dot was one man. At real size a Crossbowman dot is a group marker 7.3 m from the next, so the same fraction is metres of wander. A man's own wobble is a few tens of centimetres whatever the spacing.

Measured: with wave and sway off, median dot speed in steady state falls to the block's own pace (Warriors 7.6 -> 2.0 m/s, Inquisitors 6.7 -> 2.0, Crossbowmen 4.8 -> 2.3). In the recording the tracked Inquisitor dots move 0.11 of their spacing per video frame, the sim 0.104.

### C5. The ground push-out fights the slot pull, once per frame (dot layer)

`crowd.ts:206-209`: a dot on a building cell is moved **halfway** to the nearest open cell **every frame** (not per millisecond), while the same frame's pull toward a slot that may lie inside the building runs first. They settle on the boundary: 16.5% of Crossbowman dots and 12.8% of Warriors stand on a building cell in steady state (measured), seen in the recording as dots on the cathedral and roofs. Because the push-out is per frame, its strength changes with the frame rate.

### C6. Two clocks with no hand-over, and nothing smooths the picture

Rules tick from a `setInterval` of 100 ms, running `speed` ticks back to back; dots step per display frame with the raw frame time (`MapBattleView.tsx:645-664`); the draw uses the dots' raw positions. Every tick moves the target in a step, so dot speed is a sawtooth with the tick (Crossbowmen at frames 9, 12, 15, 18: 600-820 m/s; at frames 10, 11: 412 and 269). This amplifies C1-C4 but is not the root.

### C7. The "lines" rework stops the dots, not the cause

Same trace with `--lines` (`lib/battle/lines.ts`, the trial behind `motion=lines`):

| | Current crowd | Lines mode |
|---|---|---|
| Fastest dot, steady state | peaks 260-3,980 m/s by block | 4 m/s (capped, good) |
| Median dot speed | 4.8-8.5 m/s | 0.5-2.5 m/s |
| Dot distance from its place, 95th percentile | 10-15 m (Archers 21 m) | **Warriors 226 m, Zombies 188 m, Crossbowmen 125 m, Archers 1,436 m (peak 3.2 km)** |
| First frame | | Warriors median 1,810 m/s (probably the move out of buildings that `lines.ts` does to places inside them; not checked) |

Dots no longer jump, but because the blocks still jump (C1) and are still re-dealt (C2), capped soldiers are left 100-300 m behind their own block for the whole run. The rules fight with the block's position; the picture shows men somewhere else. That is the same split the research warned about.

## What a rework must not repeat

Each line is a rule drawn from the cause above, not a design:

1. **No position edits in the rules layer.** Separation, ground fit, blocking and turning must produce a desired velocity, turn or width change that is then limited by the block's own speed, acceleration, turn rate and a width-change rate (files per second). (C1)
2. **Deployment is validated before tick 0**, against the real ground and against sibling blocks, in the deployment phase, not repaired by the first ticks. The overlap test must use the block's true extent (front edge, depth). (C1)
3. **Place must be continuous in the block's shape.** Either re-slot in order whenever `files` changes (as `regrid` does), or define each dot's place in block-relative terms (across in -0.5..0.5, along in rank fraction) so a width change scales it instead of re-dealing it. (C2)
4. **The dot chase needs a speed cap, an acceleration cap and frame-time independence**, and a **feedback to the block**: when the slowest men cannot keep up, the block slows (research 6.2: the block's pace is its slowest man's), so dot-to-place error stays under about one spacing instead of growing to hundreds of metres. (C3, C7)
5. **Personal variation is fixed per man (hash), sized in metres of body, never by dot spacing, never a sine of the clock, never switched on or off by state.** (C4)
6. **Ground avoidance acts on the place (once, when the place is computed), not as a per-frame correction fighting the pull.** (C5)
7. **One clock for what the player sees**: the picture interpolates the block between ticks, and no rule may move a block by more than its pace allows between ticks. (C6)

Acceptance numbers the trace can check on this same scenario (to be agreed before building): block step at tick 1 no more than pace x dt (about 0.2 m); no dot over sprint speed outside a rout; dot-to-place error 95th percentile under one spacing; median dot speed within 1.5x of its block's pace; a 64 ms frame changes nothing visible (step proportional to time).

## What is proven and what is read

- **Measured:** C1 (switch-off and per-push log), C3 and C4 partly (calm switch, tracked video dots, frame-length test), C5 share on buildings, C6 sawtooth, C7 (lines trace).
- **Computed from the formula, not observed as motion:** C2 table.
- **Read from the code only:** that the push-out settles on the boundary (C5 mechanism), and the contact-phase behaviour (`crowd.ts:171-195`, lunges `sin(t * 0.008 + phase)`), which was not re-measured at real size in this pass.
- **Not explained:** the whole-block jumps at f132 and f172 beyond the frame-length effect (3.5x reproduced of 5x measured).

## Tool options added to `scripts/battle-trace.mjs`

`--lines` (lines mode), `--hitch --hitchEvery N --hitchMs M --baseMs B` (long display frames), `--tracesep` (every `separateFriendly` push), `--video` (displacement per video frame vs spacing), `--nosep --noslide --calm` (switch a mechanism off in the build only).
