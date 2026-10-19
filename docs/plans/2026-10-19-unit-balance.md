# Unit balance for new / early / mid / late / end game (2026-10-19)

Boris: "Balance all units so it is interesting and fun to play. HoMM and Total War are the inspiration. Ideally enormous 100k+ armies at the end."

## What was wrong (measured with the live engine, `scratchpad/roster-entry.ts`)

1. **Garrisons were 1.5-3x their designed size.** `generateEnemyGarrison` multiplied each faction's unit ratios by a tier factor, but the ratios summed to 105-150, not 50, so a Stronghold held 59-83k men (comment: ~25k) and a Dominion 207-326k (comment: ~100k). Nothing between a new lair and a 200k host had a territory it could take.
2. **Numbers did not count in melee.** A block fought only along the width where it touched the enemy, so 3,000 zombies met 175 crusaders 57 men wide and died to the last; the "Str" number had assumed all 190 front men swing.
3. **Arrows and spells decided fights before the lines met**, and regeneration healed 7.5% of a regiment per second (liches were untouchable).
4. Humans only broke at ~90% dead, so every win cost the winner most of its army.

## Rules (lib/battle)

- **Surround rule** (`live.ts` wrapShare): a wider line folds its wings onto the enemy's flanks (x1.3) and, when much wider, behind him (x1.6, at most his own width). A horde three times as wide as an elite block fights it on four sides.
- **The charge** (`formations.ts`): ground melee runs the last 40 m at double pace, so it spends less time under fire.
- Ranged 0.012 and magic 0.04 telling hits per man per second (were 0.03 / 0.05); melee 1.5 blows per fighting man per second (was 2). Regeneration 0.5%/s (was 7.5%/s).
- Humans break at about two thirds dead (`moraleLossScale` 150); undead at half the rate never break.
- Strength score: shooters weighted x4, casters x2 (`rangedPowerWeight`, `magicPowerWeight`), lifesteal +20% / regeneration +15% staying power (were +40% / +30%). Equal-Str armies now lose 43-73% each (`docs/perf/matchups-balance-final.json`).

## Garrison ladder (`store/battleStore.ts` GARRISON_SIZE, +-20%)

| Tier | Men | Who holds it on the map |
|---|---|---|
| Outpost / scouted | 150 | peasant villages near the citadel |
| Established (t2) | 3,000 | peasants, merchants, vampire houses |
| Stronghold (t3) | 25,000 | merchants, houses, the Church |
| Dominion (t4) | 100,000 | vampire hunters (plus 2-5 heroes / seraphim) |

Faction difficulty on top of tier: a Church t2 (crusaders, priests, crossbows) is worth three peasant t2s.

## Unit stats (`types/units.ts`)

Only three numbers changed; the rest of the roster was sound once the rules were right: zombie damage 2 -> 3, banshee 15/25 -> 18/30 (so it is clearly twice a spectre), blood knight damage 25 -> 28 (so it edges a crusader man for man).

## Stage ladder, measured (3 seeds, win rate / own losses)

| Stage army | Takes | Loses to |
|---|---|---|
| New: 400 zombies | peasant and merchant t1 (2-17% lost) | everything t2 |
| Early: 3,100 (skeletons, archers, zombies) | peasant t2 (47%) | merchant t2 and up |
| Mid: 20,000 (champions, hulks, spectres, mercenaries, fodder) | peasant t3 (45%), church / merchant / hunter t2 (5-35%) | any t3 but peasants |
| Late: 50,000 (knights, marksmen, liches, banshees + the above) | merchant t3 (21%), hunter t3 (37%), church t3 (77%), peasant t4 (42%) | church / merchant / hunter t4 |
| End: 120,000 (dragons, lords, ancient liches, hero) | merchant t4 (22%), church t4 (99%, pyrrhic) | hunter t4 |
| Final: 200,000 | everything, hunter / church t4 at 28-30% | nothing |

Fight length at 1x: 1k vs 1k Town Guard 31 s; equal-strength 20k fights 2.5-3 min; 120k vs a Dominion 2.5-3.5 min.

Checked in the game: early army (3,100) raided Peasant Villages Hold 7 (t2, 2,619): won in ~25 s losing 755 (24%), archers untouched behind the screen, the peasants broke at two thirds dead (`docs/map/balance-raid-*.jpg`).

## Still open

- The flat-canvas fallback (no WebGL2) and the dev page `?mapbattle=1` still use the old pre-computed calculator, which has no surround rule or charge.
- Dragons that fly ahead of the army alone get mobbed and die (auto-deploy puts them at the front); a player who holds them back does better. Their "Str" assumes they fight with the line.
- Hunter t4 (115k with witch hunters, legendary hunters, seraphim) needs about 200k: the intended final boss, untested by Boris.
