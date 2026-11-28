# Show the whole host (option A): step plan, 2026-11-28

**Status: plan only. Nothing here is built.** Boris asked for this plan before any edit.

Boris, 2026-11-28: "Go with A, show the whole host: regiment ground follows head-count, replace the old dot limit, scale ranges, charge and starting gap with it."

**Goal:** an army of 285,000 looks like 285,000. The ground a regiment stands on comes from how many men it has, the number of soldiers drawn comes from the graphics setting, and the fight still works on real ground with buildings, water and streets.

## What was measured today (the reasons for this plan)

Every number below came from running the game's own code on 2026-11-28.

| Fact | Number | How |
|---|---|---|
| Soldiers drawn fall as the army grows | 23,763 men: 14,258 dots. 285,150 men: 6,069 dots (High, Ultra and Benchmark the same) | layout code, `lib/battle/spawn.ts` |
| Same army in the running game | 285,150 men: 6,383 dots | live battle, `layer.lastDrawn()` |
| Ground does not grow | 285,150 men on 4,787 m2, 4% of the 420 x 263 m field, 60 men per m2 | layout code |
| A bigger field makes it worse | same army on a 2,000 m field: 271 dots | layout code |
| Balance today equals October's accepted numbers | 11 matchups identical | `npm run battle:matchups`, `docs/perf/matchups-baseline-2026-11-28.json` |
| Cost of moving the soldiers (not drawing them) | 30,000 dots 1.1 ms a step; 62,670 dots 2.4-5.0 ms; 141,006 dots 8.8 ms | `npm run battle:stress`, `docs/perf/stress-2026-11-28-baseline-2026-11-28.json` |

Read in the code, not yet run:

- A regiment's ground is "dots x spacing squared", worked out on a fixed 240 x 150 m reference patch (`spawn.ts` `makeLayoutContext`, `computeLayouts`; `deploy.ts` `toField`). The dot limit `pixelCap` is counted on that patch in grid squares, and a grid square is more metres on a bigger field. That is why more men or a bigger field gives fewer dots.
- Ranges are fixed metres: bows 93 m, crossbows 67 m, magic 63 m (`rules.ts` reach x 150 m). Charge is the last 40 m. The centres of the two front rows start 54 m apart, and the shooters' row is centred 28.5 m behind its front row (`deploy.ts` `planRows`: rows at 0.32 / 0.68 and 0.13 / 0.87 of 150 m).
- A shooter block fires when the open ground between it and its target block is within range (`live.ts` `gapM`). Today that distance at contact is about 28 m (front block 22.8 m deep plus 5.7 m between rows). Calculated from those constants: with real ranges, shooters behind the front row still reach as long as the front block is no deeper than about 60 m (crossbows) to 85 m (bows).
- The ground grid has at most 40,000 cells (`groundFromMap.ts`): 2 m cells on a small field, 3.5 m on 900 x 560 m, 7.9 m on 2,000 x 1,250 m. A street narrower than a cell can close.
- The battlefield may be up to 2,000 x 1,500 m (`battlefield.ts` `FIELD_LIMITS`); the game suggests at most 420 x 263 m today.

## One thing I no longer assume

The card said "scale ranges, charge and starting gap with it". After reading the range code I do not take that as given. If every length grows, armies spend longer under arrows before they meet, because marching speed stays real. If ranges stay real, shooters behind the front row reach only while that row is no deeper than about 60 m; the 20 October trial failed because the rows were pushed 140 m apart. So keeping real ranges and limiting block depth may be enough. Step 3 measures both ways with the balance tool and Boris sees the numbers before one is chosen.

Second opinion: Gemini was asked twice on 2026-11-28 to check this plan against the code and returned an empty answer both times. The plan has had no outside review.

## Steps

One step at a time. Each ends with the balance tool re-run, a look in the real engine, a short report and a local commit. Nothing is pushed. Sizes are estimates.

| Step | What is built | What Boris sees | Check before it counts as done |
|---|---|---|---|
| 1. Test bench | The balance tool can fight on a chosen field and on ground with obstacles (open, a street between houses, a river with a bridge), and gets the six stage-ladder armies from `docs/plans/2026-10-19-unit-balance.md`. The dev page `?mapbattle=1` runs the live engine on real Riga ground, with army presets up to 500,000 and a readout (dots drawn, ms per battle tick, ms per frame). No rule changes. | Any army size fighting through real streets, without the saved game | Open-field numbers equal today's baseline file exactly. One battle watched through Old Town streets on today's rules. |
| 2. Ground follows head-count | Behind a switch that is off by default. Each unit type gets "ground per man"; a regiment's ground in metres comes from its men; the soldiers drawn come from the graphics setting (Low 1,000, Medium 5,000, High 15,000, Ultra 50,000, Benchmark 100,000 per side), never more than one per man; the old dot limit no longer applies to map battles; the suggested field grows to fit both hosts. | 285,000 men covering city blocks. A tightness slider on the dev page to set by eye how close men stand. | Switch off: numbers equal the baseline exactly. Switch on: dots rise with men at every setting; square metres per man equal the table. Watched at 24,000, 95,000 and 285,000 men. |
| 3. Make it fight right at the new size | Measured choice: real ranges with a limit on how deep a block may be, or ranges that grow with the host. Then starting gap, charge distance, and whatever the numbers show is broken. | A table: each ladder army, who wins and how long, before and after | Same winner as October in every ladder row, or the rows that changed are shown to Boris with the cause. |
| 4. Big fields on real ground | Finer ground grid on big fields (cells of 3 m or less up to 2 km) within a tick-time budget; regiments deploy on open ground, not on buildings or water; the ground is read for fields this size. | 285,000 men filing through streets and round blocks | No regiment stuck (the tool reports time spent not moving); tick time table; how many buildings fell. |
| 5. Speed with many soldiers | Measure frame time on the map at 15,000, 50,000 and 100,000 dots per side; cut per-frame work if it is over budget; drop detail automatically if a machine cannot keep up. | Smooth motion at the chosen setting | Frame-time table per setting, from the dev page. |
| 6. Switch it on in the game | Campaign battles, the scouts' forecast and auto-resolve use the new sizes; old code for the map path is removed; docs updated. | Real battles with the saved army | Full ladder and matchups; one real campaign battle start to finish; saved game unchanged in format. |

Files, by step (estimates):

1. `lib/battle/matchups.ts`, `scripts/battle-matchups.mjs`, `components/dev/MapBattlePage.tsx`, new `lib/battle/testGrounds.ts`. About 300 lines.
2. `lib/battle/spawn.ts`, `lib/battle/rules.ts`, `lib/battle/deploy.ts`, `lib/battle/battlefield.ts`, `components/battle/MapBattleView.tsx`. About 300 lines.
3. `lib/battle/rules.ts`, `lib/battle/live.ts`, `lib/battle/spawn.ts`, `lib/battle/movement.ts`. About 150 lines.
4. `lib/battle/groundFromMap.ts`, `lib/battle/nav.ts`, `lib/battle/deploy.ts`. About 250 lines.
5. `lib/battle/mapBattleLayer.ts`, `lib/battle/battleSim.ts`. Size depends on what step 5 measures.
6. `store/battleStore.ts`, `lib/battle/forecast.ts`, docs. About 100 lines.

## Decisions that are Boris's, and when they come up

- **Step 2: how close men stand.** Set by eye with the slider. Starting values are mine: hordes about 2.5 men per m2, drilled foot about 1.7, shooters about 1.2, riders and monsters much looser. For reference, close order in the sources was about one man per m2.
- **Step 3: fight length.** Bigger ground means longer marches. The table shows the new lengths.
- **Step 4: what a huge battle does to the city.** Ruins stay on the campaign map for good (Boris, 20 October). A 285,000-man fight across a built-up field may bring down many buildings. Step 4 reports the count; Boris keeps it or asks for a limit.

## Known limits and risks

1. A host of 475,000 does not fit one line inside 2 km at a sensible depth. Until option B adds second lines, the biggest armies stand in deep blocks.
2. The 20 October trial that grew regiments with the field was rejected (fights 2-4 times longer, archers out of range). Step 3 exists to measure this instead of assuming it is solved.
3. The cost of drawing 100,000 or more soldiers on the map is unmeasured. Only the cost of moving them is known.
4. Phones are unmeasured.
5. The flat fallback view (no WebGL2) keeps today's sizes.
6. Option B (many regiments, regiment morale) is not part of this plan. Splitting a block changes melee strength a lot (100,000 men: 1,096 fighting as one block, 4,920 as twenty), so it needs its own plan.

## Not in this plan

No change to unit stats, the campaign, the saved-game format, or how the battle is drawn beyond the number of soldiers. The moving sandbox (`docs/prototypes/battle-motion-sandbox.html`) is a rough sketch only; nothing here builds on it.
