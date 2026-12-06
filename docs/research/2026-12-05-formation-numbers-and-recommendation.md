# What a formation looks like in numbers, and how to build one for Nocturnal Dominion (1–5k men)

Date: 2026-12-05. Read-only research. Scope as changed by Boris: small army of about 1–5k men that moves properly. Item 2 (game survey) is dropped except for the few findings that feed the recommendation. Item 3 (collision at 50k–500k) is postponed to one paragraph (section 5).

Labels: **SOURCED** = a page, PDF or video was opened and the number read there. **MEASURED** = I measured it myself on frames of Boris's video. **DERIVED** = arithmetic on sourced numbers, shown. **GUESS** = mine, not backed by a source. **SNIPPET** = only seen in a search result.

How the work was split (so you know what to trust): the video in section 3 I downloaded, cut into frames and measured myself. The historical numbers (section 2) and the game and collision findings (sections 4–5) were read by three research helpers; I read their notes and spot-checked the key numbers against the notes' own quotes but did not re-open every page myself.

---

## 1. Answer first

1. **A visible formation is a grid of slots, and each man stays on his slot.** Every source that shows tidy ranks (the mjgdev video, Age of Empires, Company of Heroes, 0 A.D.) does it with slots plus a pull toward the slot, not with crowd physics. Crowd physics (pressure, density, randomness) is what makes blobs.
2. **Your v2 breaks this on purpose in four places** (listed by the specialist; code lines in section 6). In the video, a standing formation is exact: ranks sit within 1 pixel of each other on a 72 pixel spacing (MEASURED, section 3.3). v2 scatters each man 3 m, pushes flanks 7 m and the rear 10 m off their slots, and has no man-to-man collision.
3. **Real drill is tight, games are loose.** Historical close order is about 0.46 m shoulder to shoulder and 0.33–0.9 m front to back (SOURCED). The mjgdev video shows men with a clear gap of roughly 1.5 to 2.7 body widths sideways (MEASURED). Pick the loose look so dots never touch.
4. **For 1–5k men you do not need clever scale tricks.** One regiment is 100–600 men. A simple grid-based push-out between neighbours costs almost nothing at that size, so you can have real "no dot passes through another" and keep the slot shape.
5. **"Organic" should be deleted as a goal.** Replace it with the per-frame checks in section 2.7, each with a number. If the numbers pass, the picture looks like an army. If they fail, it is a blob, whatever it is called.

---

## 2. Item 1: what a formation is, in numbers

### 2.1 Spacing per man

| Period / source | Side to side | Front to back | Label |
|---|---|---|---|
| Pike, close order (Raynsford 1642; Rawlins 1681) | 1.5 ft = 0.46 m | 3 ft = 0.91 m (Raynsford); Rawlins lists 1.5 ft close order in both rank and file | SOURCED |
| Pike, "order" / open / double | 3 / 6 / 12 ft (0.91 / 1.83 / 3.66 m) | same | SOURCED |
| Roman (Polybius 18.30; Vegetius III) | 3 ft per man (0.91 m) | ranks 6 ft apart (1.83 m) | SOURCED |
| French Napoleonic (Colin, quoting Servan 1797, Escalle) | 18–22 in (0.46–0.56 m); Servan measured 21 in at rest after alignment and about 24 in (0.61 m, +14%) after a march or after fire | 13 in (0.325 m) | SOURCED |
| Napoleonic, other nations (balagan.info; napolun.com) | official 22 in (0.56 m); in battle 27–30 in (0.67–0.76 m) | British 0.63 m, Prussian 0.63–0.66 m, Austrian 1.25 m | SOURCED (secondary) |
| US Civil War (Hardee 1855; Hess via Wikipedia) | about 21.2 in per man, DERIVED: 475-man regiment in two ranks = 237.5 per rank; 140 yd = 5,040 in; 5,040 / 237.5 = 21.2 in | 13 in breast to back (16 in in route step) | SOURCED + DERIVED |
| Roman maniple, art depictions (Wikipedia, Roman infantry tactics) | gaps of 65–75 cm between soldiers | – | SOURCED (secondary) |

Take-away: **the tightest attested side-to-side pitch is 0.46 m, the loosest drilled one 0.91 m**, and the usual Napoleonic value is about 0.5–0.6 m. Spacing grows by about 14% after marching or firing (Servan), which is a ready-made "loosened after movement" rule.

Sources: https://distantreader.org/stacks/earlyprint/txt/A67733.txt (Raynsford), https://distantreader.org/stacks/earlyprint/txt/A80295.txt (Rawlins), https://sourcebooks.web.fordham.edu/ancient/polybius-maniple.asp, https://www.austerlitz.org/download/Colin.Tactique.pdf, https://balagan.info/battalion-line-column-and-square-tactical-formations-during-the-napoleonic-wars, https://napolun.com/mirror/web2.airmail.net/napoleon/Prussian_infantry.htm, https://archive.org/stream/rifleinfantrytac12hard/rifleinfantrytac12hard_djvu.txt (Hardee, noisy OCR), https://en.wikipedia.org/wiki/Infantry_in_the_American_Civil_War, https://en.wikipedia.org/wiki/Triplex_acies.

### 2.2 Gaps between units

| What | Number | Label / source |
|---|---|---|
| Minimum interval between adjacent battalions | 15.6 m, "roughly one company front" | SOURCED (secondary): https://napolun.com/mirror/napoleonistyka.atspace.com/infantry_tactics_4.htm |
| Roman maniples, interval | 10–20 m | SOURCED via Wikipedia (Taylor) |
| Distance between lines | Prussian about 200 m; Civil War support line about 100 yd (91 m) behind | SOURCED: https://warhistory.org/@msw/article/military-practice-in-prussia-1740-1763-the-tactical-level ; https://emergingcivilwar.com/2014/09/03/a-matter-of-tactics/ |
| Column distances (distance between sub-units in column) | 18.25 m open, 9 m half, 4.5 m quarter | SOURCED (secondary) balagan.info |
| Swedish brigade squadron (about 500 men) | pike block 36 files × 6 ranks; musket blocks 32 × 6 and two of 8 × 6 | SOURCED (secondary): https://balagan.info/swedish-brigade-of-the-thirty-years-war |

### 2.3 How ranks stay straight

- Men touch elbows lightly toward the guide side and never pass the alignment; they dress on basis men (markers) set on the line (Hardee, Scott). SOURCED.
- **No numeric alignment tolerance was found anywhere.** Any "rank straight within X" threshold below is therefore DERIVED from spacing or a GUESS, never historical.

### 2.4 Wheeling, turning, deploying

- Wheel in march: the pivot man takes a 9 in step, the outer man the full 28 in step (Hardee). SOURCED. So speed along the line rises **linearly from pivot to outer end**.
- DERIVED (no historical wheel time was found): a 100-man rank wheeling 90° at 90 steps per minute takes about 82 s (arc = π/2 × 55.3 m); a 20-man company about 16 s. Formula: t = (π/2) × (N−1) × s / (pace × cadence).
- DERIVED: spread of speeds inside one wheel is large (coefficient of variation about 0.58). **A "speed spread" check must be switched off during a wheel**, or measured against each man's own target speed.
- Column into line: done by companies or divisions, men peeling off to the side. Game timings of 25 s and 42 s exist only in a wargame blog (https://kriegsimulation.blogspot.com/2015/09/scourge-of-war-waterloo-formations.html), not history.

### 2.5 Marching speed

| Army | Cadence | Speed | Label |
|---|---|---|---|
| US, 28 in pace | 90/min and 110/min | 1.07 and 1.30 m/s | DERIVED from Hardee |
| US double quick, 33 in | 165/min | 2.31 m/s | DERIVED |
| French 1791, 0.67 m pace | 76 / 100 / 120 per min | 0.85 / 1.12 / 1.34 m/s | DERIVED from Colin |
| Prussian, 0.73 m pace | 75 / 108 per min | 0.91 / 1.31 m/s | DERIVED; pace length is my halving of "2 steps = 146 cm" (napolun), and the Hamilton page for the cadence came back empty (SNIPPET) |

Colin quotes the French regulation: troops marching at 120/min for long "could not fail to come apart". So a regiment at full pace loosens by itself: a realistic effect, and a good reason to keep a check on spacing.

### 2.6 Closing gaps, disorder, rout, and a real melee line

- **Front man falls:** the third rank "replaces the men who fall in the first and second rank; otherwise we must close the files, leaving intervals … that cavalry will exploit" (Burnod, in Colin). Rawlins 1681: the next man steps "in the place of him that falls". So the repair is **a man stepping forward from behind in the same file**, not the line sliding sideways. SOURCED.
- A column can double in length within about 50 steps once the drill packing is released (Colin). SOURCED. This is the only source for "how fast order dissolves in marching".
- **Melee up close** (Sabin, "The Mechanics of Battle in the Second Punic War", JRS 90 (2000), read through Devereaux's summary https://acoup.blog/2025/12/18/intermission-battle-pulses/ and the Cambridge footnotes; the main text was a scanned image I could not read):
  - battles lasted 1–3 hours; victors rarely lost more than 5% killed;
  - the picture is stand-off punctuated by local charges: a "micro-pulse" where a line withdraws a yard or two, and a "macro-lull" that separates the lines by about 10–20 yards;
  - separating needs an order or a collapse.
- Du Picq (Battle Studies): "the contagion of recoil is so strong that the stopping of the head means the falling back of the rear"; rear-rank men watching often broke before their turn. SOURCED (https://www.gutenberg.org/files/7294/7294-h/7294-h.htm, first 100k of 495k characters).
- "Push of pike": rear ranks add weight to the push; Wikipedia gives no numbers (SOURCED, https://en.wikipedia.org/wiki/Push_of_pike). A forum claim that blocks pushed several hundred metres is SNIPPET and unreliable.
- **Not found at all:** a measured density or speed profile for a shaken or routing unit, and a measured push-of-pike duration. Anything the game does for "shaken" and "routing" is a design choice (see 6.5), not history.

### 2.7 Per-frame checks to run on every frame

Let `s` be the nominal side-to-side pitch of the regiment in game metres, `d` the nominal rank pitch, `r` the drawn body radius of one dot. Every check is computed from the stored man positions only. "Slot error" needs each man's slot position from the formation grid, which the new design stores anyway.

| # | Check (what is computed) | Pass threshold | Label of the threshold |
|---|---|---|---|
| 1 | **Minimum distance** between any two men in the whole battle (spatial grid, so it is linear) | at least 2r (dots never overlap); in absolute terms never below 0.45 m | 2r is geometry; 0.45 m DERIVED from the tightest attested spacing, 18 in = 0.457 m |
| 2 | **Overlapping pairs per frame** (distance < 2r) | 0 in a regiment at rest or marching; fewer than 1% of men during melee; 0 persisting longer than 1 s | 0 is the Boris requirement; 1% and 1 s are GUESS |
| 3 | **Rank straightness**: for each rank, fit a line through the men and take the RMS sideways distance from it, divided by `d` | at most 0.05 standing, 0.15 marching, 0.35 after wheel or in melee | MEASURED baseline in Iron Kings static grid: under 0.015 (section 3.3); the rest are GUESS |
| 4 | **File straightness**, the same across a column of men | same thresholds as 3 | GUESS |
| 5 | **Slot error**: distance of each man from his slot, divided by `s`; report the 95th percentile and the maximum | standing: p95 at most 0.05, max at most 0.15; marching: p95 at most 0.25, max at most 0.6; melee: p95 at most 1.0 | GUESS (no historical tolerance exists); but the 0.05 comes from the video, where standing men sit on their slots to the pixel |
| 6 | **Mean frontage** (average distance to the left and right neighbour in a rank) divided by `s` | 0.95 to 1.20 | 1.14 DERIVED from Servan 24 in / 21 in; margins GUESS |
| 7 | **Gap in a rank**: neighbour distance divided by `s` | any value above 2.0 is a "hole" and counts; a regiment with holes during peace or marching fails | 2.0 DERIVED (Colin: column length doubles when packing is released); other bounds GUESS |
| 8 | **Speed spread** inside one regiment: standard deviation of speed divided by mean (CV), straight march | at most 0.05 | GUESS |
| 9 | **Speed spread during a wheel**: compare each man's speed with his own target speed (pivot to outer end increases linearly) | CV of the error at most 0.1 | expected raw CV 0.58 is DERIVED; 0.1 is GUESS |
| 10 | **Unit speed** | between 0.85 and 1.34 m/s for a normal march | DERIVED, section 2.5 |
| 11 | **Gap between regiments** in the same line (closest man to closest man) | at least one company front, about 15 m for battalions of the historical scale; scale this down with the drawn body size | 15.6 m SOURCED (secondary); the scaling rule is GUESS |
| 12 | **Wheel time** | within 25% of the formula in 2.4 for the regiment's frontage | DERIVED formula, 25% GUESS |
| 13 | **Regiment block shape**: bounding rectangle of the slots vs the number of men; fraction of the slot grid occupied | at least 0.9 on the march before contact; any value is fine in rout | GUESS |
| 14 | **Order of men in a file never changes** (no man passes the man in front in the same file) except by a fill-in step | 0 swaps per frame except logged fill-ins | design rule, derived from Burnod/Rawlins: repair is by stepping forward in the file |
| 15 | **Passing a building**: minimum distance from any man to the building edge, and slot error afterwards (recovers to row 5 limits within a set time) | at least r; recovery within 10 s | r is geometry; 10 s GUESS |

Run checks 1, 2, 3, 5, 6, 7, 8 on every frame for the whole battle and write a per-frame log. Fail the build if check 2 is above 0 at rest.

---

## 3. Item 4: Boris's video, close up

Video: mjgdev, "How to Teach an Army to Move", https://www.youtube.com/watch?v=B6RpoL8G3Nk, 5:45, 1920×1080 at 60 fps (checked with ffprobe). I downloaded it, cut a frame every 5 s, and seeked to exact times for four measured frames. **The sampled times are accurate to about ±5 s.** The two exact frames (4:25 and 5:00) are exact seeks. Pixel numbers include the black outline of each body, which adds about 2–4 pixels, so ratios are approximate. Nothing below is from audio; it comes from what the frames show plus the chapter names the video itself lists (in the specialist's notes: pathfinding 0:00, direction maps 1:26, formation logic 2:13, collisions 3:06, advanced navigation 3:28, complex unit interactions 4:27).

### 3.1 Frame by frame (approximate times)

| Time | What the frame shows | Why it matters |
|---|---|---|
| about 1:25–1:35 | A single red man and a blue man drawn as rounded capsules (a body with a head circle). A house box between. The bodies are capsules, about 1.6 times longer than wide, not dots. | Each man is a body with a size, not a point. |
| about 1:45–1:55 | The direction map appears: faint contour rings around a purple target, small tick marks showing which way to walk from any spot. The red man bends around the house. | One map per destination, each man reads it. |
| about 2:00–2:05 | Three or so men near the house, loosely together, one arrow showing a heading. | Before formations: a little cluster, not ranks. |
| about 2:00–2:15 | Six men in a 3×2 grid standing beside the house. | First slots. |
| about 2:15–2:25 | A path (blue line) wiggling between five houses, the formation's leader (red) sitting inside a small grid of men at the start. | The block follows one central path. |
| about 2:20–2:30 | Same path, men in a staggered rectangle around the red leader, small dashes between men. | Slots are fixed offsets around a leader. |
| about 2:25 | Close-up, men 2–3 body lengths apart, one highlighted with a cyan ring while the red leader has a red ring. | Each man tracks a slot and the man in front. |
| about 2:30–2:35 | Dotted lines run from each man to a faint ghost outline: the empty slots he is aiming for. | Slots exist as target points. |
| about 2:40–2:55 | 3×3 grid of men with the red leader dead centre; rows and columns visibly straight and evenly spaced. | Standing formation is perfect rows and columns. |
| about 2:55–3:05 | The 3×3 grid walks toward a wall with a gap. The grid keeps its shape in open ground. | Block moves as one. |
| about 3:00–3:05 | At the gap, the front men bunch into three overlapping stacks, bodies drawn on top of each other. | **The failure he explains: each man only looks at the man in front.** |
| about 3:10–3:30 | The grid runs into the gap and **jams**: a tight heap of overlapped bodies, then a line of men side by side in the gap. | Dots passing through each other is exactly what he shows as broken. |
| about 3:20 | Blood spray around a pile at the gap. | Shown as the cost of a jam (my reading; no audio checked). |
| about 3:30–3:35 | Grey background close-up. Bodies are solid and push each other; a cyan translucent cone ahead of the red man marks the predicted move of the neighbour. | Fix 1 (physical bodies) and fix 2 (predict neighbour, give way). |
| about 3:40–4:00 | 3×3 grid again, then a wider grid of about 40 men facing the wall. | Block narrows to fit. |
| about 4:00–4:15 | About 6×7 grid facing the gap; the same grid crossing as a long loose crowd of about 60 men on both sides of the wall (frames at about 4:00, 4:10, 4:15). | Crossing a gap is loose and messy by design. |
| about 4:15–4:30 | After the gap, one side shows a messy cluster, the other side a clean grid. | Reform after the gap. |
| about 4:25 (exact seek) | **7×7 grid of 49 men** to the right of a wall with a gap. | Measured below. |
| about 4:30–4:50 | Several formations in different colours (yellow, green, purple, teal) side by side in clean grids, one rotated 45°. Gaps between units are clear. | Units sit apart, rotate as a block. |
| about 4:50–5:15 | Green 2×5 and 5×5 blocks, one split into two wings with the middle left empty, a teal block in the gap. | Units narrow, split and go around. |
| about 5:15–5:25 | Green blocks pass either side of a house (square roof) and rejoin. | Passing a building: split, go round, reform. |
| about 5:25–5:45 | Green block walks through the gap between wall pieces, men bending into a curve at the wall, then a thin wave line after. | Look-ahead: stays narrow through a gap, wide after. |

### 3.2 What the frames say, in plain words

1. **Order at rest is exact**, and it stays exact while the block walks in open ground.
2. **The formation is not a crowd that gets tidied up.** Each man has a target spot, shown as a faint outline.
3. **Disorder is allowed only at a bottleneck**, and it recovers afterwards.
4. **Different units sit as separate clean rectangles with a clear gap.**
5. **Units narrow, split, rotate and reform as blocks.**

### 3.3 Measurements on exact frames (MEASURED, 1920×1080 pixels)

| Frame | Men | Body (incl. outline) | Pitch side to side | Pitch front to back | Ratios | Rank scatter |
|---|---|---|---|---|---|---|
| 4:25 (exact seek), 7×7 grid | 49 | 22 px wide × 35 px long | 54 px | 72 px | 2.5 body widths; 2.1 body lengths | each rank's y values differ by at most 1 px (rows at 325–326, 396–398, 468–469, 540, 612, 682–683) = under 0.014 of the 72 px pitch; columns identical to the pixel |
| 5:00 (exact seek), 5×5 grid | 25 | 34 px wide × 59 px long | about 125 px | about 130 px | 3.7 body widths; 2.2 body lengths | rows within 2 px; columns within 2 px; the pitch is almost equal both ways (about 0.04 of pitch at worst) |

So the video's standing formations are **loose**: a clear space of about 1.5–2.7 body widths between neighbours sideways and about 1.1–1.2 body lengths front to back. This is wider than real close order (side pitch about 1 body width, since the video body is 50 cm wide per the specialist's earlier note). That is the look Boris called good, and it is the opposite of 8 random dots in a 3 m circle. Rank scatter at rest is **about 1–2 px on 72–130 px pitch**, i.e. 1–3% of pitch.

The video never shows a measured number for ranks while walking or in melee. **I did not measure motion frames**; the check thresholds for marching and melee in 2.7 stay GUESS.

### 3.4 Second reference

I did not add one. I found no second reference strong enough to describe frame by frame: the game sources that were opened are text (developer articles, patch notes, source code) and none gives footage I could read; historical reenactment drill footage was not found and watched. The text sources are used in sections 4 and 6.

---

## 4. What shipped games and engines do (only what feeds the recommendation)

Item 2 was dropped; this is the short version of what was found. The detail file was read from the games helper's notes.

- **One pattern repeats.** Every source that works gives each man a fixed offset (slot) from an anchor, moves the block with one cheap path, pulls men to slots, lets them overlap slightly instead of colliding, and answers "blocked" by changing the block (squeeze, split, repath), not by every man resolving every contact.
  - Age of Empires (Pottinger, dev article): each unit "tries to maintain a unique relative position"; groups move at the slowest man's speed; wheeling = stop, rotate, reform; when blocked, scale the offsets down (swordsmen then "stand on top of each other"), break and go round, or halve the formation; "no matter what you do, units will overlap". SOURCED: https://gamedeveloper.com/programming/implementing-coordinated-movement and https://gamedeveloper.com/programming/coordinated-unit-movement.
  - **Company of Heroes (Jurney, AI Game Programming Wisdom 4, full text read):** each follower aims at an offset from the leader's predicted position about 2 s ahead; a speed modifier slows him if he is ahead of the slot along the movement axis and speeds him up if behind, sideways error ignored; offsets are snapped to the nearest reachable point by a cheap A* (50–100 nodes) so the shape "squeezes in organically at chokepoints"; a small per-man random drift removes the robotic look; repaths are throttled to every 0.5–0.75 s; when a man dies, roles are reassigned with the minimum number of swaps. SOURCED (PDF hosted at https://forum.arongranberg.com/uploads/short-url/rWod3K2KhNWcOEdjewnsLXQKU6A.pdf).
  - **0 A.D. source code:** slots built as a centred grid; each man takes the nearest free slot; speed of the slowest member; **rearrangement is blocked while the unit is attacking and when more than 5% of members are in critical states**; dead men's slots are refilled afterwards. SOURCED: https://docs.wildfiregames.com/javascript/simulation/Formation.js.html.
  - Supreme Commander 2 (Emerson, Game AI Pro ch. 23): one flow field shared by all units heading the same way; units "push each other around … using physics" rather than hard-block. "Hundreds to thousands" of agents. SOURCED: https://www.gameaipro.com/GameAIPro/GameAIPro_Chapter23_Crowd_Pathfinding_and_Steering_Using_Flow_Field_Tiles.pdf.
- **Failure cases found** (players unless marked): Total War units "blob" once men chase duel partners; one stuck edge man stalls the whole block (an essay by a historian, not Creative Assembly); official Total War patch notes list "reduced instances of unit collision which caused jittering" and "slightly reduced the spacing of melee units" (https://wiki.totalwar.com/w/Total_War_ROME_II:_Patch_9.html, SOURCED), so collision and spacing are tuned by hand and cause jitter at density. Bannerlord: every soldier runs its own AI; the battle-size slider is 200–1000 and a mod range of 2–2048 exists (https://github.com/FusRoDah061/MBBattleSizeUnlocker, SOURCED); no source on its collision internals was opened.
- Not found: any developer text on Total War collision, on Ultimate General, on Cossacks internals or on Manor Lords slots. Those games are not used as evidence.

---

## 5. Item 3 (postponed), one paragraph

For 50k–500k men no source shows a browser build that keeps ranks, avoids overlap and handles buildings. The nearest measured numbers: a browser WebGPU build of 10,000 collision-avoiding "robots" ran at about 120 fps on an Apple M1 in a tuned setting (https://blog.noumenalai.com/10-000-robots-with-collision-avoidance-in-webgpu-in-html, SOURCED); a native GPU grid separation test did 1,000,000 boids in 3.4–7 ms on a GTX 1080 (https://gengsner.github.io/posts/boids, SOURCED); a position-based crowd paper ran 100,048 agents at 43.7 ms per frame on a 2013 laptop GPU in CUDA, 10,032 agents at 13.6–14.1 ms (https://web.cs.ucla.edu/~dt/papers/cag19/cag19.pdf, SOURCED). Density-only methods (pressure grids, continuum crowds) let men overlap, because they limit "men per square" and not distance; Narain 2009 needs a separate pairwise push-out for that (SOURCED). Revisit this when 1–5k men work.

---

## 6. Item 5: recommendation for Nocturnal Dominion

### 6.1 The approach in one picture

```mermaid
flowchart TD
  A["Regiment = one block<br/>(anchor point + heading + slot grid)"] --> B["Block moves along ONE path<br/>(flow field or A* for the regiment only)"]
  B --> C["Each man: target = his slot on the moving block"]
  C --> D["Speed from slot error<br/>(behind slot: faster, ahead: slower)<br/>+ brake by gap to the man in front"]
  D --> E["Push-out pass with a grid<br/>no two bodies closer than 2r"]
  E --> F["Contact: freeze shape,<br/>fill dead slots from behind"]
  B -.->|"gap or building ahead"| G["Block narrows or splits,<br/>then reforms"]
```

Everything below is GUESS-grade design built on the sourced patterns above, except where a source is named. None of it has been tested at ND's scale.

### 6.2 One regiment marching, turning, passing a building

1. **Fixed slot grid.** A regiment of N men gets C columns (frontage) and R ranks. Spacing from section 3.3 look: side pitch about 2.5 body widths, rank pitch about 2 body lengths (MEASURED look from the video). Slot (row, col) = anchor + heading rotated × offset. No random offsets. (Replaces v2's 3 m scatter and 7–10 m flank/rear pushes.)
2. **The anchor moves along one path**, the regiment's own, never one per man. Its speed is the slowest man's speed (Pottinger, 0 A.D.).
3. **Men follow slots, not each other.** Target = slot at the anchor's position about 2 s ahead (Jurney); speed multiplier from along-axis error only (Jurney); one fixed speed per man (see 6.6).
4. **Gap brake** (the video's "brake by gap to the man in front"): speed is capped so the gap to the man ahead in the same file stays at least 2r; this alone cannot stop sideways overlap, so it is paired with step 5.
5. **Hard no-overlap pass.** A uniform grid with cell size about 2r; each man checks its own and 8 neighbouring cells and moves apart by half the overlap; 2–4 substeps per frame; then the slot pull brings him back. Cost: linear in men. At 1–5k men this is small; the nearest sourced browser number is 10,000 agents with a heavier job at about 120 fps (M1, WebGPU), and a plain JS worker should be able to do 5k (GUESS, to be measured).
   - Weak spots on record: one pass can leave overlap in deep piles (Narain 2009), fast men can tunnel (limit step distance to under r per substep: GUESS), grid overflow in dense cells (size the cell list for a block packed at 2r).
6. **Turning (wheel):** rotate the slot grid about the pivot; each man's target speed rises linearly from pivot to outer end (Hardee, DERIVED). Do not let men take the shortest line to their new slot; that is what makes a line twist into a blob. Use the formula in 2.4 for expected time.
7. **Passing a building:** the anchor's path avoids it; if the path width is below the block's width, **reduce the number of columns and add ranks** (same N men, narrower, deeper), then reform to the old width after the gap. Look ahead past the next gap: stay narrow if another narrow part follows (the video, 5:25–5:45). Slots that fall inside the building are pushed to the nearest free point by a cheap search (Jurney's A* snap) rather than ignored, so no man ends in the wall.
8. **Spacing after movement** loosens by 14% (Servan) and settles back when halted: a free "tired" effect that makes a march look believable, but keep checks 5–7 within limits.

### 6.3 Two lines in contact: push and break

1. **Freeze the shape at contact.** Like 0 A.D., no rearrangement while attacking; each front man keeps his slot, with slot pull weakened a bit so lines can be shoved.
2. **Push as a pulse, not a drift.** From Sabin: the contact is a stand-off with micro-pulses of 1–2 yards and lulls where lines separate 10–20 yards. In the sim: the block anchor of the winning side moves forward a little with the pressure difference; the losing side's anchor moves back by the same amount, limited to a pulse (about 1–2 m at human scale) per fight tick; men only follow their own anchor, so lines stay straight while they shift. (Numbers are Sabin's, scaled by your body size; the mechanism is GUESS.)
3. **Fill-in:** when a front-rank man dies, the man behind in the same file steps up one rank (Burnod, Rawlins). The order inside a file is unchanged (check 14). Rear ranks with no one left behind shorten the file; if a whole file empties, the neighbour files close up only after the fight pauses (as in 0 A.D. and as Burnod warns).
4. **Break:** when the unit is shaken, **slot pull goes down in steps** and men get individual targets away from the enemy; the spacing check (6, 7) is expected to fail on purpose, and that failure is the visual: gaps and stragglers (design choice, no historical measurement exists).
5. **No dot passes another during contact:** step 5 of 6.2 runs on both sides together, and the front men of the two lines also see each other as obstacles (same grid, bigger radius). Check 2 stays at under 1%.

### 6.4 Drop from v2

| Drop | Replace with |
|---|---|
| 8 dots scattered at random inside a 3 m circle for each man (`webglRenderer.ts:66-71`) | One body per man, drawn at the slot-pitch scale as a capsule or an oriented dot; if a crowd look is needed, 2–3 dots on a fixed pattern, never random per frame |
| Random pushes of up to 7 m sideways and 10 m back at flanks and rear (`crowdWorker.ts:393-397`) | No offsets at all. Disorder only from game state (shaken, routing, jam) and only through weaker slot pull |
| 2 m "pressure" grid that levels density (`crowdWorker.ts:423-430`) | A distance-based push-out (cell about 2r). Keep a density grid only for display or for choosing a path, never for positions |
| Random pull strength 0.68–1.32× per man (`crowdWorker.ts:203, :412`) | One pull strength per regiment; per-man variation of 2–3% at most so check 8 passes |
| No man-to-man collision | The grid push-out above |
| The "organic" name and goal | The 15 numbered checks in 2.7 |

### 6.5 Do first

1. Write the per-frame checks 1, 2, 3, 5, 6, 7, 8 and run them on v2 now. This gives a baseline: how many overlaps, how far from slots, how wide the speed spread. Without that the next version cannot be called better.
2. Build one standing regiment of 200 men that passes all checks while doing nothing. If that fails, nothing else matters.
3. Then march it, then wheel it, then the building, then contact.

### 6.6 Open numbers that need Boris's or the team's decision (not research)

- The drawn body size at default zoom and whether dots are one per man.
- Pitch: tight (like real drill, 0.46–0.6 m) or loose (video look). The loose look is the one Boris called good; the tight look needs bodies drawn smaller than the pitch.

---

## 7. Coverage and gaps

**Read or measured by me:** the mjgdev video (downloaded, frames sampled every 5 s, four exact frames, two measured); ffprobe metadata.

**Read by helpers (full text unless noted):** Raynsford 1642, Rawlins 1681, Hardee, Scott, Polybius, Vegetius, Du Picq (first 100k of 495k characters), Colin; Jurney (full), Emerson ch. 23 (full), Pottinger parts 1 and 2, 0 A.D. Formation.js, Total War wiki formation doc and Patch 9 notes, TaleWorlds combat-AI dev blog (mirror); Weiss 2019, Flex paper, Narain 2009, Treuille 2006, ORCA GPU paper, noumenal, gengsner boids, Blids, particle-life, Georgia Tech formation slides, IDM page. About 40 drill pages and about 27 game pages were opened in total across the helpers; I did not re-open them.

**Seen only as snippets, not used as evidence:** Hamilton Papers Prussian paces (page empty), Total War 56,000 figure, Bannerlord patch-note lines, Cossacks counts, Ultimate General details, UEBS2, Manor Lords details, ORCA vs. social-force background pages, JS vs WASM vs WebGPU blog benchmarks.

**Could not open:** TaleWorlds blog, TWCenter, ModDB, the Planetary Annihilation forum, the Manor Lords developer interview, the Hardee text is noisy OCR, Karwansaray and directforums (blocked), Sabin main text (scanned image).

**Not found at all:**
- A numeric rank-alignment tolerance in drill books.
- A historical wheel duration; the times here are derived.
- A measured profile of a routing or shaken unit.
- A measured push-of-pike duration.
- Body width/depth in a drilled line, so check 1 uses the tightest attested spacing.
- Any developer description of Total War man-to-man collision.
- A second strong close-up reference; the video is the only frame-level source.
- Motion frames from the video were not measured, only standing grids.
- Whether the video's bodies are exactly 50 cm wide: taken from the specialist's earlier note, not from the video.

**Weak points to keep in mind:** all the marching/melee thresholds in 2.7 are GUESS except where marked; the rank-straight and slot-error numbers at rest come from a single video's standing grids.
