# The host you place yourself: what was built and measured, 2026-11-28

Plan: `docs/plans/2026-11-28-show-the-whole-host_v3.md`. Branch `feature/host-in-lines` (local, not pushed, not merged into `main`).

## Built

| Step | What now happens |
|---|---|
| 1 | A piece's ground comes from its men and the width of its front (`lib/battle/host.ts`). Soldiers drawn come from the graphics setting (Low 1,000 to Benchmark 100,000 a side), one ratio for both sides. Field limits raised to 6,000 x 4,000 m; ground grid up to about 120,000 cells. Dev page `?mapbattle=1` runs the live engine at real size on real Riga ground (three spots, six armies up to 500,000 a side). Balance tool: `npm run battle:matchups -- --real`. |
| 2 | Deployment by hand (`lib/battle/pieces.ts`, `components/battle/DeployTray.tsx`): pieces in a tray, pick and drag on the map to draw a front, drag a placed piece to move it, Split, Merge, To tray. Start waits for every piece. Placement remembered in the save (`lastDeployment`). Men fighting come from the width of the front, so splitting gives no free fighters; swarm bonus counts the whole stack. |
| 3 | Turned fronts: contact, flank and rear measured on true corners. Pieces wheel toward their foe no faster than their flanks walk. |
| 4 | Spacing breathes: ranks close up toward the front in the fight; in a street files squeeze to shoulder to shoulder before the piece drops files. |
| 5 | Each piece has its own morale and breaks on its own (flank blows and panic shake the living only; undead lose heart only from their losses, at half rate; nobody breaks while a leader lives). Push: the weaker of two pieces in melee gives ground. A piece behind a friend waits behind it and moves up when it is gone. |
| 6 | No clock: a real-size fight ends only when one side has nobody left fighting, or after 10 minutes with no blow landing (cannot reach each other), with a 6-hour last guard. Playback 16x and 32x. Switched on for campaign battles on the map (`REAL_HOST_DEFAULT` in `lib/battle/host.ts`). The scouts' forecast uses the same rules and the remembered placement. |

The old fixed-size path (flat canvas without WebGL2, and the balance tool without `--real`) is unchanged: `npm run battle:matchups` gives numbers identical to `matchups-baseline-2026-11-28.json` after every step.

## Measured

Balance tool at real size, 10 seeds each (`matchups-final-real.json`), compared with the October balance (`matchups-balance-final.json`):

| Matchup | October wins | Now wins | Now fight length |
|---|---|---|---|
| 1k Town Guard vs 1k Town Guard | 60% | 60% | 46 s |
| archers+screen 20k vs Church t3 | 0% | 0% | 71 s |
| mixed 10k vs human 10k | 0% | 0% | 181 s |
| zombies 50k vs human 50k | 0% | 0% | 192 s |
| flyers 6k vs human 6k | 100% | 100% | 32 s |
| archers+screen 100k vs Merchant t3 | 100% | 100% | 162 s |
| mixed 100k vs Peasant t4 | 100% | 100% | 281 s |
| EQUAL POWER mixed 20k | 0% | 0% | 247 s |
| EQUAL POWER archers+screen 20k | 100% | 100% | 86 s |
| EQUAL POWER zombies 20k | 100% | 100% | 114 s |
| EQUAL POWER archers+champions 20k | 0% | **100%** | 162 s |

The one changed winner: the living now break piece by piece (flank blows and panic spread), instead of all at once at two thirds dead, so this equal-strength fight goes to the undead.

Headless checks with the game's code (scripts in the session scratchpad, not in the repo):
- Split, Merge, remembered placement and pieces added back after battle never lose or gain a man.
- 60,000 skeleton warriors vs 60,000 town guards: a 200 m front loses (102 s), an 800 m front wins (81 s), four pieces on the same 200 m front lose worse (148 s).
- Wall of houses with a 10 m street (3,100 vs 3,200): the warriors squeeze to shoulder to shoulder (67% of standing spacing) and drop from 43 to 12 dot files to pass; 468 s; slowest tick 7.2 ms.
- Second line 40 m behind a first: it keeps its distance for 30 s, closes as the first line shrinks, and moves up when the first is gone.

In the browser (dev page, real Old Town ground read from the map: 646 buildings, 23% water, 20% road, 2.9 m cells), 270,893 undead vs 87,542 Vampire Hunters on High (19,854 dots): the engine ran 9 min 19 s of battle; undead won by rout (25,759 living fled); 5 buildings fell. Battle tick 1.2-13 ms (heaviest in the main clash). At 32x playback that is up to 416 ms of work per 100 ms, so the heaviest phases of the biggest battles play slower than 32x.

## Not checked

- Nothing was looked at on screen: the browser pane was hidden or covered all session, so the map painted about once a second and screenshots failed. The deployment screen (tray, drawing a front, Split, Merge) has never been seen working.
- A campaign battle through the real game was not run (it would use Boris's own save).
- Frame time with many soldiers on the map, and phones.
- Spacings per unit type (`spacingOf` in `lib/battle/host.ts`) and the morale and push values (`RULES.flankedMoralePerSecond`, `panicPerSecond`, `pushMps`) are first guesses.

## Not built (flagged in the plan, waiting for Boris)

- Orders per piece at deployment (attack, follow behind, hold). Today a piece placed behind a friend follows it; a piece placed alone walks at the nearest enemy.
- Enemy formations by hand: the enemy still stands in the game's own two rows.
- The "Auto-deploy" button stays (it places one piece per unit type in two rows).
