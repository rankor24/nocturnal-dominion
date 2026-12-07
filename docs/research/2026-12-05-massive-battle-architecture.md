# Massive-scale urban battle: architecture research for Nocturnal Dominion

Date: 2026-12-05 · Author: Research Bot · For: Nocturnal Dominion Specialist (Boris's request)
Save as: `docs/research/2026-12-05-massive-battle-architecture.md`

---

## 1. Answer first

**Recommendation: a two-tier design. Don't make the soldier dots smarter. Replace the rigid rectangle that sits above them.**

| Tier | What it is | Runs where | Decides outcomes? |
|---|---|---|---|
| **Tier 0: sub-bodies** | Each regiment splits into squads of roughly 50–200 men (my guess, tunable). A squad is a *deformable* block: width, depth, front curve, morale. Squads follow a goal flow field, squeeze their width to fit a street and grow deeper (men conserved), and push or pull against enemy squads through a pressure balance. | Main thread or worker, fixed 100 ms ticks, deterministic. This is the same place `live.ts` runs today, and auto-resolve runs it too. | **Yes.** Casualties, morale and breaks come from here. |
| **Tier 1: soldiers** | Every soldier is a point in typed arrays (SoA). Each is steered toward a slot in its squad's deformable shape, kept out of walls by an SDF, pushed apart by a density/pressure grid, and drawn in one instanced draw call. | Worker (CPU) first. WASM or GPU only if measurement says so. | **No.** Display and feel only. Deaths are *assigned* from Tier 0 counts. |
| **Tier 1b: cluster agents** | Far from the camera or the contact line, one simulated point stands for k soldiers (k = 1–10). The vertex shader draws k dots around it from a hash of the id. | Same worker. | No. |

Why this and not the other three:

- The failure you saw has two separate causes. **(a)** The rule layer treats a regiment as a plank (`live.ts` `Rect`), so a 100 m-wide block can't flow into an 8–20 m street and can't bend. **(b)** The dots are cosmetic and tethered to grid slots (`crowd.ts`), so making them sparser and more numerous exposes the plank. Fixing only the dots, or only the pathing, fails both ways.
- The literature splits cleanly. Continuum methods (Treuille 2006, Narain 2009) give smooth flow and density but break down in tight contact and have no inertia. Pure agent methods (PBD, ORCA) give local realism but need a separate global navigator and, on their own, produce either gridlock or goo. Games that look right at scale (see §3) keep the **battle logic coarse and decoupled from the display** and put the detail in presentation.
- Determinism with auto-resolve is easy only if the agent layer can't change outcomes. That is the one hard constraint in your brief, and Tier 0 authority satisfies it by construction.

**What this costs:** a new squad layer in `live.ts`/`formations.ts` (replacing `Rect`), a flow-field + SDF module replacing per-target Dijkstra in `nav.ts`, and a rewrite of `crowd.ts` from an array of objects to typed arrays in a worker. Nothing here needs a library install.

**One thing I could not source: browser throughput numbers.** I found no published browser benchmark for 100k–500k agents with spatial hashing. The performance section is arithmetic plus a measurement plan, not a claim. Run the micro-benchmark in §6.4 before you commit to WASM or GPU.

---

## 2. The four architectures compared

Ratings are **my judgement from the sources in §9**, not measured. 5 = best.

| | **A. Continuum / hybrid grid** (Continuum Crowds, Aggregate Dynamics) | **B. Squad + deformable front, particle soldiers** (Total War style) | **C. Pure agent ECS** (SoA + hash + flow fields + PBD/ORCA; CPU worker/WASM or GPU) | **D. Multi-scale** (1:1 near, cluster agents far) |
|---|---|---|---|---|
| Urban building flow | **5**. One potential field per goal group routes around obstacles naturally. | 3. Squads need a width-squeeze rule and a flow field; solvable (see §4). | 3. Needs a separate navigator (flow field tiles). PBD alone doesn't route. | 3. Inherits whatever the fine layer uses. |
| Push-pull / line break / overrun | 2. Smooth pressure, but no inertia (charges) and no contact-regime fidelity. No morale. | **4.** Front curve + per-segment morale gives breaks and cascades. Overrun needs an explicit momentum rule. | 3. Emergent but unpredictable. Isandlwana-style flank breakthrough did emerge in a 20k-agent model, but with tuned rules (§3.5). Hard to tune; hard to make deterministic across machines. | 3. Depends on the layer underneath. |
| Max scale at 60 FPS in browser | 4. Cost scales with grid cells, not agents. | 4. Cost scales with squads for logic, agents for display only. | 2–3. Cost scales with agents × neighbours. **Unmeasured** in browser. | **5.** Simulates fewer than it draws. |
| MapLibre WebGL2 fit | 4. Grid as a texture, easy to draw as density shading. | 4. Instanced draw, shared depth. | 4. Same draw path. GPU sim adds state-restore risk (§6.3). | 4. Same. |
| Auto-resolve determinism | 3. Grid solve is deterministic if iteration order is fixed, but it's a different sim from the macro one. | **5.** Logic tier already is the macro sim. | 2. Agent physics *is* the outcome, so auto-resolve must run it all (slow) or diverge. | 4. The coarse tier can be authoritative. |
| Build complexity | 3. Eikonal/fast-marching + solver. | 3. Replaces `Rect`; most of `live.ts` rules survive. | 3–4. New engine plus worker plumbing. | 4. Adds LOD logic on top of something else. |

**Verdict: B as the core, D's "simulate fewer than you draw" as the scale trick, and a small piece of A (a density/pressure grid) for the push feel.** Pure A is out on contact fidelity and charges. Pure C is out on determinism and tuning risk.

### Why not pure A (the sourced reasons)

- Treuille et al. build a per-group potential field with unit cost C = (αf + βg + γ)/f, where f is density-dependent speed and g discomfort. It assumes agents in a group share a goal and have no inertia. It is explicitly aimed at moderately dense walking, not packed combat contact. *(read: paper text)*
- Narain et al. (Aggregate Dynamics) fix this with a pressure p ≥ 0 that exists only where density hits ρmax (a complementarity problem solved with preconditioned CG). Their own text says it is local with no lookahead, so it needs a global navigator beside it. Their reported speed (about 1M agents at 3 s/frame on a 2009 CPU) is not a browser number. *(read: paper text)*

### Why not pure C

- Weiss et al. (PBD crowds) run constraints for contact, time-to-collision avoidance, friction and cohesion on a GPU with hash grids and a Jacobi solver, deterministic and fast on CUDA. They still need a separate navigator. A WebGL2 port has no compute shaders, so the neighbour-heavy solve would have to be bent into transform-feedback or texture passes. *(read: paper; the WebGL2 constraint is my inference, see §6.3)*
- ORCA/VO methods oscillate, deadlock and misbehave at corners and in dense shared-goal crowds (Sunshine-Hill's write-up). *(read)*

---

## 3. What the evidence says (findings with sources)

### 3.1 Navigation at city scale: flow fields, sectors, portals
Emerson's **Flow Field Tiles** (Supreme Commander 2 / Planetary Annihilation) is the closest match to your terrain problem.
- Map is split into 10×10 sectors. A portal graph + A* gives the coarse route. Each sector holds three fields: **cost** (8-bit), **integration** (24-bit), **flow** (8-bit).
- Fields are cached and reference-counted, rebuilt only for **dirty sectors**, time-sliced.
- Obstacles are cost stamps; large units get a wall cushion so they don't scrape along walls.
- Steering and physics sit on top. The flow field only gives direction.
- It routes *groups to a goal*, so cost scales with distinct goals, not with units. *(read)*

Pentheny's congestion-map approach feeds average density/velocity back into path cost, with hysteresis. Good as a macro cost term (squads avoid streets already jammed). It is not a local solver. *(read)*

### 3.2 Distance field for walls
Rong & Tan's **Jump Flooding Algorithm** gives an approximate Voronoi/distance transform in log₂(n) GPU passes. It is approximate, and the sign (inside/outside) needs separate handling. *(read)*
**You already have an exact enough CPU version:** `nav.ts` `refresh()` runs a two-pass chamfer clearance and a BFS nearest-open map. See §5.

### 3.3 Crowd pressure and what "push" physically is
- Helbing et al.'s panic model adds a **compression body force** and **sliding friction** when bodies overlap, and shows arching/clogging at exits and "faster-is-slower". For a battle line this is the reason a naive "everyone pushes forward" rule gives jams at street mouths. *(read)*
- Narain's pressure term is the cleanest way to stop interpenetration at a density cap without per-pair springs. *(read)*

### 3.4 Morale-driven breakdown
- King's **leaky-bucket** model and Collins/Fletcher's organisational-breakdown work both treat a unit as holding a morale reservoir drained by losses and by perceived exposure, with collapse when it empties; Collins/Fletcher conclude maneuver matters most. This is the sourced backbone for "line breaks propagate". *(read: both)*
- Lanchester-type equations have known limits for exactly this reason (no geometry, no morale). *(read)*

### 3.5 Emergent flank breakthrough
The Isandlwana agent model (about 20k agents) reproduces a crescent formation and flank break-through from local rules. *(read.)* **Caveat:** that is an emergent *result under tuned rules*; it's evidence the approach can work, not that it will be easy to control or to reproduce bit-for-bit across machines.

### 3.6 Games
- Game Developer's Total War combat-AI piece: battle logic is **decoupled from display**, and maps are hand-built partly to avoid street-pathing trouble. This is the most relevant *industry* signal: they avoided exactly your problem by design. *(read)*
- Manor Lords article: read, but I'm not citing mechanics from it because my notes don't preserve enough detail to quote reliably. *(weak: do not rely)*
- Bannerlord: only the general layered-AI description (individual/formation/tactics). *(thin)*
- The AIIDE Total War combat-outcome paper (relevant to auto-resolve alignment) was **blocked by bot protection and is unread**.

### 3.7 Browser and WebGL
- **MapLibre custom layer** (docs read): `renderingMode: "3d"` "use the depth buffer and share it with other layers"; `"2d"` has no depth. `render` may assume blending/depth state allow blending and clipping; blend is `ONE, ONE_MINUS_SRC_ALPHA` (premultiplied alpha); **no other GL state may be assumed**. `prerender` is for rendering into a texture and **must bind its own framebuffer**. Layer should handle `webglcontextlost`/`restored`. Stencil is not mentioned for normal `render`. → Your existing `mapBattleLayer.ts` is on the right path; a GPU sim would add state-save/restore and an offscreen FBO in `prerender`.
- **MDN transform feedback**: `transformFeedbackVaryings(program, varyings, bufferMode)` must be called before `linkProgram`; modes INTERLEAVED/SEPARATE. The page does **not** cover scatter-write or neighbour-access limits. My claim that WebGL2 transform feedback can't do neighbour-heavy solves without texture tricks is **inference from the lack of compute shaders, not sourced here**.
- **MDN WebGL best practices**: batch draw calls, avoid `readPixels`/`getBufferSubData` stalls (use fences), prefer static VAOs, use `texStorage`/`texSubImage`. *(read; the tail of the page was summarised by the fetch tool, not verbatim)*
- `SharedArrayBuffer` needs cross-origin isolation (COOP/COEP); WASM SIMD is available in current Chromium. One study found worker offload dominated the interactive wins, and WASM kernels ran ~1.5–1.85× faster but end-to-end WASM+WebGL was *slower* in that study. *(secondary: treat as a hint, not a number to plan on.)*

---

## 4. Deep dive: the recommended design

### 4.1 Data structures

```ts
// Tier 0 — authoritative, deterministic, runs in auto-resolve too
SubBody (SoA arrays, one index per squad, ~ N_men/100 entries, i.e. 5k squads at 500k men)
  cx, cy          Float32   centre
  hx, hy          Float32   heading (unit)
  men             Int32     living men (from stack counts)
  width, depth    Float32   deformable; invariant: width * depth * ρ0 ≈ men
  front[K]        Float32   offset of the front edge per lateral segment (K ≈ 8–16)
  segMorale[K]    Float32   per-segment morale 0..1
  state           Uint8     MARCH / ENGAGED / ROUTING / RALLY
  regiment        Int32     index into the existing Formation/stack (keeps live.ts rules)

// Tier 1 — presentation + local physics (worker)
Soldier SoA (N up to ~500k, or fewer when clustered)
  x, y, vx, vy    Float32 ×4
  body            Int32     owning SubBody
  slot            Uint16    lateral/rank slot in body shape
  weight          Uint8     1 for single men, k for cluster agents
  flags           Uint8     alive, fleeing, flyer
// Memory (arithmetic): 4×4 + 4 + 2 + 1 + 1 = 24 B × 500k = 12 MB. Not a concern.

// Static + dynamic fields (shared with both tiers)
SDF         Float32[cols*rows]   distance to nearest solid cell (exists as `clearance` in nav.ts)
SDFGrad     Int8x2                direction away from wall (for sliding)
Cost        Uint8[]               road/open/rubble/solid
FlowTiles   per goal group: integration Float32 + flow Uint8 (8 directions) per 16×16 tile, dirty flags
Density     Float32[cells at 2 m]  soldiers per m² by team (splat each tick)
Pressure    Float32[cells at 2 m]  from density above ρmax (see 4.5)
```

### 4.2 Tick loop (fixed 100 ms, same as `RULES.tickMs`)

```
Tier 0 (every tick, all modes)
 1. Retarget: each squad picks enemy squad / goal region (reuse existing target logic in live.ts).
 2. Flow-field lookup: direction from the goal group's flow tile at squad centre.
 3. Squeeze: width_target = min(desired_width, 2 * clearance_at_centre * c); depth = men / (width * ρ0).
    (Conserves men: a column in a street is long and thin, a plaza opens it out.)
 4. Contact: for each lateral segment of the front, find enemy segments within reach → local engagement.
 5. Push-pull per segment (4.4), advance/retreat the front curve.
 6. Damage per segment from fighters = min(men_in_segment, files_in_segment * fightingRanks)
    → reuse RULES.meleePerSecond etc.; flank/rear multipliers from segment geometry, not whole-rect geometry.
 7. Morale per segment (4.4); breaks, cascades; routing squads flee along a *away-from-enemy* flow field.
 8. Collapse events (ruin.ts) → dirty SDF window + dirty flow tiles.
 9. Emit per-squad casualty counts + segment states to the worker.

Tier 1 (worker, every tick + sub-steps to display rate)
 a. Hash grid rebuild (counting sort, no linked lists of objects).
 b. Each soldier: slot target from SubBody shape (+ per-soldier noise from hash, not Math.random) → desired velocity.
 c. Add: SDF wall repulsion + slide, pressure-gradient push, neighbour separation (≤ 8 neighbours).
 d. Integrate (semi-implicit Euler, clamp speed). Post-pass: push out of walls via SDFGrad.
 e. Apply deaths: remove `casualties[body]` soldiers from that body, choosing those nearest the contact segment first.
 f. Upload positions to GPU (one bufferSubData).
```

### 4.3 Movement around buildings (exact method)

1. **Goal groups.** One flow field per *goal region*, not per regiment: e.g. "toward enemy side centroid", "toward lair X", "away from enemy" for routs. A battle has a handful. (Current `nav.ts` keys fields per target regiment.)
2. **Fields.** Cost field from `GROUND.kind` (road 0.6, open 1, rubble 1.8, closed = ∞: the numbers already in `ground.ts`). Integration field by Dijkstra/fast-sweep from the goal, **per 16×16 tile**, tiles linked by portals on tile borders (Emerson). Flow = steepest descent of integration, 8 directions, plus an LOS shortcut when the straight line to the goal is clear.
3. **Wall cushion.** Add cost `w / (1 + clearance)` near walls (you already have `0.6 / (1 + clearance)`). Keep it.
4. **Local steering.** Squad centre follows flow direction; soldiers follow their slot; the SDF gradient adds a wall-normal push proportional to `max(0, r_body − sdf)`.
5. **Street squeeze (the fix for the rigid box).** Step 3 of the tick above. A squad never has to fit in a street at its "natural" width.
6. **Collapse into rubble.** The chamfer SDF is a *local propagation*, so after a collapse recompute only a window = footprint bbox + `clearanceCap` cells, and mark only tiles that intersect it dirty. Today `Nav.refresh()` redoes the whole grid and `this.fields.clear()` drops every cached route. *(design: my proposal, derived from Emerson's dirty-sector scheme.)*

**Known trap:** 8–20 m streets on a 2–3 m grid (`buildGround` picks `max(2, sqrt(area/120000))` metres) leave 3–8 free cells. If footprint rasterisation is conservative (marks any touched cell), narrow streets seal. I **did not confirm** that this is what happens in your data, so check by counting open cells across a known 8 m street. If it is, sample at 1 m or use the SDF threshold (solid where SDF < 0) instead of cell centres.

### 4.4 Push-pull, line breaks, overrun (the math)

**Segments.** Each squad's front is K lateral segments of width w_s ≈ 6–10 m (guess). For each segment i facing an enemy segment j:

- Local strength `S_i = fighters_i · dmg_i · m_i^α · cohesion_i` (m_i = segment morale 0–1; α ≈ 1 to 2, tuned).
- Reserve pressure `R_i = ρ0 · depth_behind_i · κ` — the men behind add shove, saturating (a deep block pushes, but not linearly forever).
- Net push `P_i = (S_i + R_i) − (S_j + R_j)`.
- Front velocity `v_i = v_max · tanh(P_i / P0)`, clamped, and slowed by terrain pace (`ground.ts PACE`).
- Front moves: `front_i += v_i · dt`. The depth behind shrinks/grows to conserve men (mass transfer from rear ranks forward).

This gives: a stronger/deeper side advances *only where it is stronger*, giving a bulge in the line (push) and a dent where it's weaker (pull), which is what a rigid rectangle can't show.

**Morale (leaky bucket, King; organisational breakdown, Collins).**
`dm_i/dt = −a·(casualty_rate_i) − b·flank_exposure_i − c·rear_exposure_i − d·(routing_neighbour_i) + r·cohesion_i·(leader_i)`
- `flank_exposure_i` = share of the segment's lateral neighbours that are gone/routed/enemy-occupied. This replaces the whole-rect `wrapShare()` in `live.ts` with a per-segment version.
- When `m_i < θ`, segment i routs; its soldiers become free fleeing agents; its neighbours' `flank_exposure` rises automatically, so a break **cascades** without a scripted rule.
- Constants a–d, r, θ, α are **tuning parameters I'm not claiming values for**. The sourced part is the structure (reservoir, drain by losses, collapse at empty, maneuver dominant).

**Overrun / breakthrough.** Define `p_charge = mass · speed` of the attacker's contact segment and `p_hold = ρ·depth·cohesion·m` of the defender's. If `p_charge > λ · p_hold` on contact (λ tuned), the defender segment **doesn't trade blows**: it takes ridden-down casualties proportional to the excess, is displaced along the attacker's heading, and its morale takes a large one-off hit. Cavalry and heavy monsters (the `heft()` idea already in `ruin.ts`) carry high mass. This rule is my design; I found no source giving a standard formula for it.

**Envelopment** needs no special code: when attacker segments of one squad sit beside or behind the defender's end segments, `flank_exposure` and `rear_exposure` rise by geometry.

### 4.5 Soldiers: pressure and spacing (Tier 1)

- Splat soldiers into a 2 m density grid each tick.
- Pressure `p = k_p · max(0, ρ − ρmax)` (Narain's constraint, relaxed to a stiff penalty so it needs no CG solve).
- Push on a soldier: `−∇p` plus an SDF wall term. No pair-by-pair springs beyond the nearest 8.
- Separation radius per unit class (your `f.gap`), at about 0.5–0.9 m for packed foot (guess; the current code uses `f.gap * 0.7`).
- Front-rank duelling: reuse the idea in `crowd.ts` (front ranks pick the nearest enemy and lunge), but target = *segment contact point*, not a global nearest search, so the front stays a line and not a swarm.

### 4.6 Cluster agents (Tier 1b)

- Camera or contact distance > R_detail → merge groups of up to k soldiers into one agent with `weight = k`.
- Draw: the vertex shader offsets k dots from `hash(id, j)` inside a disc of radius `r_k`. No per-dot state. Stable between frames because the hash is deterministic.
- Death in a cluster reduces `weight` and the drawn count. No agent-level simulation required.
- This is what lets you *draw* 500k without *simulating* 500k.

### 4.7 Rendering

- One instanced draw: quad or point sprite per drawn soldier; instance attributes in a single `Float32Array` (x, y, team/state packed). `renderingMode: "3d"`, premultiplied alpha, no state assumed beyond what the docs promise (set program, blend, depth every frame).
- Density shading: draw the density/pressure grid as a low-res texture under the dots (extends the existing `clashHeat.ts`, whose 14 px cell heat grid is the same idea).
- Persistent corpses: render into an FBO in `prerender` (MapLibre requires binding your own framebuffer there) and composite as a ground texture in `render`. `corpseLayer.ts` (27 lines) is the existing stub.
- Keep `readPixels`, `getError` and similar per-frame calls out of the loop (MDN best practices).

### 4.8 Determinism and auto-resolve

- Tier 0 = authoritative. Auto-resolve calls `LiveBattle.step(false)` with the new squad layer and **no Tier 1**. Same fixed dt, same seed (`rng.ts`), same iteration order.
- Tier 1 never feeds back (deaths *assigned*; wall pushes cosmetic). So agent physics can differ across CPUs without changing outcomes.
- Do **not** use `Math.sin/cos/exp` inside Tier 0 if bit-exact replay across browsers matters: ECMAScript lets engines approximate them. Use `Math.fround`, `+ − × ÷ sqrt` (which are exactly specified), and table lookups. *(spec fact from my knowledge; not re-fetched this session.)*
- `crowd.ts` currently calls `Math.random()` in the routing branch. Harmless while it's cosmetic. It must go (hash noise instead) if Tier 1 ever matters to replay.
- Reconciliation test: run the watched battle and auto-resolve with the same seed and assert identical final counts. `perf.ts`/`stress.ts` already exist for the harness.

---

## 5. What exists today (read from `lib/battle/`)

| Need | Status | Evidence |
|---|---|---|
| Regiment as one rigid box | **exists (the problem)** | `live.ts` `rect()`, `Rect`; width from `widthOf(f)`, depth from `count / files` |
| Turned fronts / wheel (real size) | partial | commit history "turned fronts and regiments that wheel"; but `formations.ts` header comment says "No block ever turns". **Comment looks stale; I did not run it.** |
| Flank / rear geometry | exists, **whole-rect only** | `live.ts` `wrapShare`, `attackSide`, `spanIn` |
| Per-piece morale and rout | exists (real size) | `live.ts` `pm`, `routed`, `flanked`, `mainFoe` |
| Per-segment morale, cascade | **missing** | not found in files read |
| Overrun / charge momentum | **missing** | not found in files read |
| Pathing | partial | `nav.ts`: Dijkstra over the whole grid **per target regiment**; cache 20 ticks or 2 cells of target movement; waypoint = 6 cells down the slope |
| Wall distance | exists | `nav.ts` chamfer `clearance`, BFS `nearestOpen`; used in cost `0.6/(1+clearance)` |
| Local update on collapse | **missing** | `Nav.refresh()` recomputes everything and clears all cached fields |
| Flow field tiles / portals | **missing** | n/a |
| Soldier agents | partial, **cosmetic** | `crowd.ts`: `BattleParticle[]` (array of objects, not typed arrays), 3×3 hash cells, ≤ 8 separation neighbours, slot-tether, `nav.pushOut` is a cell-centre teleport at 0.5 blend |
| Density / pressure grid | **missing** | only `clashHeat.ts` (deaths glow) |
| Cluster/weighted agents | **missing** | visible cap is a plain count: `battleQuality.ts` `maxVisiblePerSide` LOW 1k, MED 5k, HIGH 15k, ULTRA 50k, BENCHMARK 100k |
| Worker / SoA / WASM / GPU sim | **not found** | not in the files I read; `grep` for workers not run |
| Auto-resolve on same ticks | exists | `live.ts` `step(draw = true)` header; "auto-resolve runs the same ticks to the end without drawing" |
| Buildings collapsing | exists | `ruin.ts` strain vs toughness, `GROUND.RUBBLE` |
| Map layer sharing depth | exists | `mapBattleLayer.ts` header |
| Perf harness | exists | `perf.ts`, `stress.ts` (`ARMY_SIZES` up to 500k) |
| Persistent corpse texture | partial | `corpseLayer.ts` 27 lines (contents not reviewed) |

`Math.random()` in the routing branch of `crowd.ts` is the only non-seeded call I noticed in the files read.

---

## 6. Performance (arithmetic, not benchmarks)

### 6.1 Budget
16.7 ms per frame at 60 FPS. The sim runs at 10 Hz for Tier 0, but Tier 1 needs per-frame motion, so sub-steps of the same tick or interpolation between ticks.

### 6.2 Counts
| Army per side | Squads of 100 | Agents drawn | Agents simulated at k = 5 far / 1 near |
|---|---|---|---|
| 20k | 200 | 40k | ~10–20k (mixed) |
| 250k | 2,500 | 500k | ~120k (mixed) |
| 500k | 5,000 | 1M | ~220k (mixed) |

The last column is **illustrative**, not measured: it assumes ~half the agents are within detail range (guess).
Positions upload: 500k × 8 B = 4 MB per frame, 240 MB/s at 60 fps (arithmetic; whether that's comfortable is **unmeasured**).

### 6.3 CPU worker vs WASM vs GPU
- **Start with a plain TypeScript worker on typed arrays.** Build the benchmark first (6.4).
- **SharedArrayBuffer** lets main and worker share arrays without copy but requires COOP/COEP headers on the page, which can break embedding third-party resources. Check your Vite dev/prod headers before committing.
- **WASM** only after the TS worker is profiled and the hash+neighbour loop is the hotspot.
- **GPU (transform feedback)**: possible for per-agent update from textures, but WebGL2 has no compute shaders, and neighbour queries need hash data in textures. Added risk with MapLibre's shared GL state, offscreen FBO in `prerender` and context loss. Not recommended until CPU is proven too slow.

### 6.4 Micro-benchmark to run (1 file, in the repo)
1. SoA of N = 100k/250k/500k points, counting-sort hash, 8-neighbour separation + SDF lookup.
2. Measure ms per step in a Worker, Chrome desktop.
3. Compare plain TS vs a WASM version of the same loop **only if** TS exceeds ~6 ms.
Outcome decides how many agents are simulated vs clustered.

---

## 7. Pitfalls (the two failure modes and more)

**Recreating the rigid box**
- Keeping any Tier 0 object as one big oriented rectangle with whole-block flank/overlap maths. Make geometry per-segment.
- Giving squads a fixed `w:d` aspect (`RULES.formationAspect: 3`) that ignores clearance.
- Letting the rule layer fight in "blocks touching" while the dots do something else. The player sees the dots; the dots must follow Tier 0.

**Recreating the ant-blob**
- Pure local rules without a global flow field. Soldiers form clumps at corners and at street mouths (Helbing's clogging).
- Pushing everyone forward with no density cap: you get interpenetration, then a spring explosion.
- Tethering to slots too hard (rigid) or too loosely (blob). Use per-soldier noise (hash-based) and a pressure term, not just sway.
- Uniform noise or `Math.random` that makes lines shimmer every frame.

**Other**
- ORCA/VO in dense same-goal crowds: oscillation and deadlock (Sunshine-Hill).
- Per-target Dijkstra over the whole grid scales with *number of targets*, not with goal groups. With 5k squads it becomes the frame budget.
- Whole-grid rebuild on every collapse during a fight with 50 buildings coming down.
- Faster-is-slower: speed up the push and exits clog (Helbing).
- Local-only pressure with no lookahead (Narain): units pile at a wall instead of detouring. Always pair with the goal flow field.
- Drawing more dots without simulating the front's thickness: this is the exact "worse look and feel" edit you just reverted from.

---

## 8. Suggested build order (each step shippable, switched off until seen working)

1. **Measure first**: micro-benchmark §6.4. Sanity-check that `buildGround` doesn't seal an 8 m street.
2. **Goal-group flow fields** replacing per-target Dijkstra (`nav.ts`), same API (`waypoint`). Biggest nav win, easiest to test.
3. **Squad split + street squeeze** in `live.ts`/`formations.ts` (Tier 0 shapes only, existing damage rules, no push-pull yet). Visible change: columns flow through streets.
4. **Per-segment front, push-pull, morale cascade, overrun.** Tune on small battles, compare to `RULES` sanity checks (e.g. 1000 vs 1000 Town Guards ≈ 30 s in the current comment).
5. **Tier 1 rewrite**: SoA worker, hash, SDF, pressure; deaths assigned from Tier 0.
6. **Cluster agents + shader-side dot expansion**; density shading; persistent corpse FBO.
7. Only then: WASM/GPU if profiling demands it.

---

## 9. Sources

Marked **R** = opened and read this session; **R\*** = opened and read but only partly usable (garbled layout or thin); **U** = not opened/blocked; **W** = weak, don't rely.
URLs are given where I'm confident; otherwise title/venue so you can find them.

| # | Source | Status | Used for |
|---|---|---|---|
| 1 | Treuille, Cooper, Popović, *Continuum Crowds*, SIGGRAPH 2006 (grail.cs.washington.edu/projects/crowd-flows/) | R | Potential field, cost function, limits |
| 2 | Narain, Golas, Curtis, Lin, *Aggregate Dynamics for Dynamic Crowd Simulation*, SIGGRAPH Asia 2009 | R | Pressure complementarity, LOD hint |
| 3 | Weiss et al., GPU PBD crowds (2019 journal version; the 2017 URL gave 404) | R\* (table garbled; I cite only the abstract-level scale and the one readable timing) | PBD constraints, deterministic GPU crowd |
| 4 | Emerson, *Crowd Pathfinding and Steering Using Flow Field Tiles*, Game AI Pro | R | Tiles, portals, dirty sectors |
| 5 | Pentheny, congestion maps (Game AI Pro) | R | Density feedback in cost |
| 6 | Sunshine-Hill, ORCA/VO write-up | R | VO failure modes |
| 7 | Rong & Tan, *Jump Flooding in GPU*, I3D 2006 | R | Distance transform on GPU |
| 8 | Bjore, formations/steering (thesis or notes) | R | Formation steering, not used in detail |
| 9 | DigiPen thesis, hierarchical crowd continuum | R | Hierarchical CC, not used in detail |
| 10 | Park (2012) crowd work | R\* | Background |
| 11 | Helbing, Farkas, Vicsek, *Simulating dynamical features of escape panic*, Nature 2000 (arXiv cond-mat/0009448) | R | Compression force, clogging, faster-is-slower |
| 12 | Isandlwana agent-based model (about 20k agents) | R | Emergent crescent/flank break-through |
| 13 | Collins & Fletcher, organisational breakdown / morale | R | Morale-driven collapse |
| 14 | King, leaky-bucket defeat model | R | Morale reservoir |
| 15 | Particles paper (crowd particle approach; title not preserved in my notes) | R\* | Background |
| 16 | Game Developer, Total War combat AI | R | Decoupled logic/display, hand-built maps |
| 17 | Manor Lords article | R, **W** | Not cited for mechanics |
| 18 | MapLibre `CustomLayerInterface` docs (maplibre.org/maplibre-gl-js/docs/API/interfaces/CustomLayerInterface/) | R | Depth sharing, GL state, prerender |
| 19 | MDN `transformFeedbackVaryings` (developer.mozilla.org/en-US/docs/Web/API/WebGL2RenderingContext/transformFeedbackVaryings) | R | Mechanism only; limits not covered |
| 20 | MDN WebGL best practices | R\* (tail summarised by the tool) | Stalls, batching |
| 21 | Repo files in `lib/battle/` (live, nav, crowd, ground, ruin, rules, formations, mapBattleLayer, perf, stress, clashHeat, battleQuality) | R | Exists/partial/missing |
| 22 | AIIDE Total War combat-outcome paper | **U** (blocked by bot protection) | Would inform auto-resolve alignment |
| 23 | Browser WASM/worker study (one paper) | R\*, **W** | Directional hint only |
| 24 | Bannerlord AI descriptions | **W** | Not relied on |

---

## 10. Gaps and honesty notes

- **Source floor:** I opened about 20 sources (counting the repo and docs), at the low end of the 20–40 target. Gaps below are the reason it isn't higher.
- **No browser benchmark** for 100k–500k agents (hash grid, boids, PBD) was found. All performance statements are arithmetic or direction only. §6.4 is the way to close it.
- **No source for the overrun rule or per-segment morale constants.** The *structure* is sourced (leaky bucket, breakdown, emergent flank break). The formulas and constants in §4.4 are **my design and need tuning on your data.**
- **Unread:** the AIIDE Total War combat-outcome paper; Bannerlord and Manor Lords technical write-ups beyond a thin read; any Unity DOTS/Ultimate Epic Battle Simulator talk; They Are Billions flow-field devlogs; a deterministic-lockstep RTS source. Each of these would sharpen the comparison and none changes the recommendation.
- **WebGL2 limits claim** (no neighbour-heavy solves in transform feedback) rests on the absence of compute shaders and was **not** confirmed by a source page.
- **Math determinism claim** (engines may approximate `Math.sin` etc.) is from my own knowledge of the ECMAScript spec, not re-checked here.
- **Not verified in your code:** whether narrow streets actually seal in your ground grids, whether `formations.ts`'s "No block ever turns" comment is stale, whether any worker or SoA code exists elsewhere in the repo.
- Nothing was installed or run; no repo files were changed.

Optional follow-up (say yes and I'll do it): a one-page HTML/Obsidian version of this, saved to `/workspace/notes/research/2026-12-05-massive-battle-architecture/`. Repo deep-dives (e.g. open-source flow-field-tile or crowd libraries) can go to GitHub Scout.
