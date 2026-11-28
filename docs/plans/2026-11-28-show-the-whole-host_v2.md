# The host in lines: plan v2, 2026-11-28

**Status: plan only. Nothing here is built.** Replaces `2026-11-28-show-the-whole-host.md`, which Boris judged too thin ("all you suggested to edit is draw dots same as army says").

## Boris's decisions (2026-11-28)

- Focus on A (the whole host) and B (a real battle line), and on how soldiers move and clash. Dots stay for now; 2D pixel-art planes may replace them later.
- How close men stand: **dynamic, up to shoulder to shoulder**.
- Fight length: **no time limit**.
- Buildings brought down by huge battles: **yes, does not matter now**.
- Tests happen in the game's engine, on the map, with obstacles.

## Two limits of today's code that this plan does not keep

- **"2 km".** `lib/battle/battlefield.ts` `FIELD_LIMITS.maxWidthM: 2000` (depth 1,500). An agent picked those numbers on 20 October when the field editor was built. Boris's own choice then was only "anywhere within about a kilometre of the target". It is a number in our code and can be raised.
- **"One line".** `lib/battle/deploy.ts` `planRows` puts every melee unit type side by side in one FRONT row and every shooter in one REAR row, and each unit type is a single block. That is today's deployment, not a rule of war. This plan replaces it with lines of regiments.

## What will be different in the game

Everything below is an idea that has not been tested in the engine. Each one is built behind a switch and judged on real ground before it stays.

| # | Behaviour | What Boris sees | What changes in the engine |
|---|---|---|---|
| 1 | **Men own the ground, and spacing breathes** | A host spreads out on open ground, packs shoulder to shoulder in a street and at the fighting front, and loosens again behind it. 285,000 men cover city blocks | A regiment's ground comes from its men times its spacing. Spacing becomes a live value per regiment (`Formation.gap`), easing between loose and tight. The old dot limit goes; soldiers drawn come from the graphics setting |
| 2 | **A host in lines of regiments** | Each unit type stands as many regiments: a first line, a second line behind the gaps, shooters behind them, a reserve. The number of lines grows until the host fits the ground | Stacks are split into regiments for the battle only and merged back for the result. `planRows` becomes an order of battle with as many lines as needed |
| 3 | **Frontage decides who fights** | A wide thin line brings more blades to bear but has nothing behind it; a deep host fights with fewer at once but keeps feeding the front; a column in a street fights with a handful | Men fighting come from the real width of the front divided by spacing, instead of the fixed formula `fightingMen` (which assumes one 3:1 block) |
| 4 | **The front moves** | Where one regiment is stronger it gains ground and the other steps back, so the line bends. A regiment that breaks leaves a hole; the enemy pours in and takes its neighbours in the flank; the regiment behind moves up to plug it | Push between touching regiments. Morale per regiment, spreading to neighbours. A "move up" order for the line behind. Flank and rear blows already exist (`attackSide`, `wrapShare`) |
| 5 | **Regiments find their own way through the city** | A line breaks into columns down several parallel streets and forms up again beyond them, instead of one slab squeezing through one gap | Regiments turn at a limited rate (today no block ever turns). Each regiment routes on its own (`nav.ts` already works per regiment). Finer ground grid on big fields. Field limits raised |
| 6 | **No clock** | Battles last as long as they last | The 15-minute "dawn" cut-off (`rules.ts` `maxTicks: 9000`) is removed. Faster playback speeds are added for long marches |
| 7 | **Soldiers show it** | Dots close up and open out with the spacing, lean in at the front, pile up where they fall. Each soldier carries a facing and a state (marching, fighting, fleeing, fallen) for pixel-art planes later | `crowd.ts`, `mapBattleLayer.ts` |

Numbers I am assuming, to be set by eye in the engine: tightest spacing about 0.6 m per man across and 0.9 m front to back (about 2 men per m2); loose marching spacing about 1.5 m each way. These are my figures, not measured or sourced.

## Steps

Each step ends with a look in the real engine on real ground, the balance tool re-run, and a local commit. Every change sits behind a switch until the last step.

| Step | Builds | Boris sees | Rows above |
|---|---|---|---|
| 1 | Ground from men with breathing spacing; soldiers drawn by graphics setting. To test it on real ground without the saved game, the dev page `?mapbattle=1` is moved onto the live engine with real Riga ground and army presets up to 500,000 | 285,000 men covering blocks, packing in streets, spreading in the open | 1, 7 |
| 2 | Regiments and lines; frontage decides who fights; deployment by unit type and line | A host in three or more lines; wide or deep changes how it fights | 2, 3 |
| 3 | Push, regiment morale, holes, plugging from behind, pursuit | A bending front, wings giving way one at a time | 4 |
| 4 | Turning, routes per regiment through streets, finer ground grid, bigger fields | Columns through parallel streets, re-forming beyond | 5 |
| 5 | No clock, faster playback, speed with many soldiers, switch on for campaign battles, forecast and auto-resolve | Real battles with the saved army | 6 |

## What is known and what is not

- Measured today: the dot and ground numbers that started this (see the v1 file), the balance baseline (`docs/perf/matchups-baseline-2026-11-28.json`), and the cost of moving soldiers (141,006 dots: 8.8 ms a step).
- Read in the code: a regiment's rectangle for the rules is already "files x spacing" by "ranks x spacing" (`live.ts` `rect`), so a changing spacing reaches the rules without new plumbing. Regiments can already change their number of files to pass a gap (`formations.ts` `fitToGround`).
- Not known: how any of rows 1-7 behave in the engine; what they do to the October balance ladder; the cost of drawing 100,000 or more soldiers on the map; phones. Splitting blocks and changing who fights (rows 2 and 3) will move the balance, and the ladder has to be re-measured and re-tuned.
- No outside review: Gemini returned an empty answer twice on 2026-11-28.
