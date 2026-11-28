# The host you place yourself: plan v3, 2026-11-28

**Status: plan only. Nothing here is built.** Replaces v2. Changed from v2: the game no longer arranges the player's army. The player places and shapes it by hand, as in Total War.

## Boris's decisions (all 2026-11-28)

- Focus on A (the whole host) and B (a real battle line), and on how soldiers move and clash. Dots for now; 2D pixel-art planes maybe later.
- "Player must place army shape manually at the start like Total War games." No automatic arrangement.
- Pieces: **blocks he splits himself**, with Split and Merge buttons.
- When deployment opens: **the last placement is remembered; otherwise nothing is placed and he puts every piece down himself.**
- How close men stand: dynamic, up to shoulder to shoulder.
- Fight length: no time limit.
- Buildings flattened by huge battles: fine for now.
- Tests in the game's engine, on the map, with obstacles.

## What the player does at deployment

1. The field opens. If an earlier placement is remembered, the pieces stand as he last set them. If not, the field is empty and his unit types wait in a tray, one block per unit type.
2. He picks a piece and drags a line on the ground. The line is the piece's front: where it stands and how wide it is. How deep it stands follows from its men. A readout shows men, front in metres, ranks deep and men in the front rank while he drags.
3. **Split** cuts the picked piece into two equal pieces. **Merge** joins two pieces of the same unit type. He makes as many lines and reserves as he wants.
4. Several picked pieces dragged along one line form up side by side along it.
5. Start is available once every piece is placed.
6. When the battle starts, the placement is remembered for next time.

## What changes in the engine

Everything below is untested. Each part is built behind a switch and judged in the real engine on real ground.

| # | Change | Why | Where (read in the code) |
|---|---|---|---|
| 1 | A piece's ground comes from its men and the width the player drew. The old dot limit goes; soldiers drawn come from the graphics setting | Today size and shape are worked out on a fixed 240 x 150 m patch, and bigger armies get fewer dots | `spawn.ts` `computeLayouts`, `pixelCap`; `deploy.ts` `toField` |
| 2 | The engine takes a shape per piece, not only a position | Today `startBattle` passes positions only | `store/battleStore.ts` `startBattle`, `live.ts` `LiveOptions`, `spawn.ts` `SpawnInput` |
| 3 | Pieces of one unit type are separate fighting units in the battle and are added back together afterwards | Losses go back to the army by stack id today | `battleStore.ts` `applyBattleLosses`, `live.ts` `stackOf` |
| 4 | Men fighting come from the real width of the front, not from the block's head-count. The swarm bonus counts the whole unit type | With today's formula, cutting 100,000 men into 20 pieces would put 4,920 men in the fight instead of 1,096. Splitting would be a cheat | `rules.ts` `fightingMen`, `armyUtils.ts` lines 80 and 134 |
| 5 | Remembered placement is stored with the saved game as an extra optional entry | So it survives closing the game. Old saves still load | `gameStore.ts` `saveState` (ruins were added the same way) |
| 6 | Facing: a front drawn at an angle, and regiments that turn in battle | The rules treat every block as facing straight ahead today, and no block ever turns | `live.ts` `rect`, `gapM`, `contactShare`, `attackSide`; `formations.ts` |
| 7 | Spacing breathes: a piece squeezes shoulder to shoulder to pass a street and at the fighting front, then returns to the width the player drew | Boris: "dynamic, up to shoulder to shoulder". Today a block can only drop files to pass a gap | `formations.ts` `fitToGround`, `Formation.gap` |
| 8 | The front moves: push between touching pieces, morale per piece, holes when one breaks | Today one morale number per side; everyone breaks together | `live.ts` step 4 |
| 9 | No clock, and faster playback | Boris: "no time limit". Today dawn ends a fight after 15 minutes | `rules.ts` `maxTicks: 9000` |
| 10 | Bigger battlefields and a finer ground grid | 2,000 x 1,500 m is a number an agent picked in October. The grid is capped at 40,000 cells, so streets can close on big fields | `battlefield.ts` `FIELD_LIMITS`, `groundFromMap.ts` |

Numbers I am assuming, to be set by eye in the engine: standing spacing about 1 m per man each way; tightest about 0.6 m across and 0.9 m front to back. These are mine, not measured.

## Steps

One at a time. Each ends with a look in the real engine on real ground, the balance tool re-run, and a local commit.

| Step | Builds | Boris sees | Rows |
|---|---|---|---|
| 1 | Pieces at their real size; soldiers drawn by graphics setting. The dev page `?mapbattle=1` moves onto the live engine with real Riga ground and armies up to 500,000, so this can be watched without the saved game | 285,000 men covering city blocks | 1, 10 |
| 2 | Deployment by hand: tray, drag a front to place and size a piece, readout, Split and Merge, Start only when all are placed, placement remembered. Width decides who fights | He builds his own lines and reserves, and a wide or deep shape fights differently | 2, 3, 4, 5 |
| 3 | Facing and turning | Angled lines and refused flanks at deployment; regiments wheel in the fight | 6 |
| 4 | Breathing spacing and streets | Pieces packing through streets and forming up again | 7 |
| 5 | The front moves | A bending line, pieces giving way one at a time | 8 |
| 6 | No clock, speed with many soldiers, switch on in campaign battles | Real battles with the saved army | 9 |

## Open points, flagged, not decided

- **The enemy** has no player, so it still deploys by itself, as today (two rows, one block per unit type). Hand-made enemy formations per faction could be authored later with the same deployment screen.
- **Reserves.** There are no orders during a fight, and today every piece walks at the nearest enemy. A piece placed behind as a reserve would walk forward with the rest. One way to keep that in the player's hands is an order chosen per piece at deployment (attack, follow behind, hold). That is a new feature and needs Boris's yes; it would sit in step 5.
- **Today's "Auto-deploy" button** stays unless Boris says to remove it.
- **Forecast and auto-resolve** before a battle will use the remembered placement, or today's two rows when there is none. They are estimates, not deployments.
- **Pieces that no longer fit** (smaller field, building or water under them, a unit type that is new since last time) come back to the tray for him to place.
- Rows 4 and 8 move the balance tuned in October. The ladder is re-measured and re-tuned in steps 2 and 5.
- No outside review: Gemini returned an empty answer twice on 2026-11-28.
