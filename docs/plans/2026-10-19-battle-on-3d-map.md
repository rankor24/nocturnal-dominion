# Battles on the 3D map, and soldiers instead of rectangles (2026-10-19)

Requested by Boris: the 3D map is the default map; real battles are fought on it too; armies must behave like crowds of soldiers, not like rectangles that rotate as one piece.

## What changed

1. **Default map.** Ground = OpenFreeMap (keyless, no watermark); CARTO is opt-in (`buildMapStyle('carto')`). See `lib/mapStyle.ts`, README.
2. **Real battles on the map.** `components/battle/MapBattleView.tsx` replaces the flat canvas inside `BattleModal` (same inputs). Deployment: regiments are outlined blocks on the ground, drag your own, tap any to inspect it. Combat: soldiers stand on real ground (`lib/battle/mapBattleLayer.ts`). The canvas remains as fallback without WebGL2 (or open the game with `?canvas=1`).
3. **Where.** `lib/battle/battlefield.ts`: in Riga, the nearest of two vetted building-free grass fields inside the detailed LOD2 centre (Esplanāde, Vērmanes dārzs; chosen against OpenStreetMap for water and main roads). Outside Riga the field sits on the territory, the army standing on the Citadel's side.
4. **Soldiers, not rectangles.** `lib/battle/crowd.ts`.
   - No block ever turns (facing is fixed, also when routing). Cause of the "huge block rotates": a routing block turned 180 degrees around its front centre, so the edge soldiers had to sprint to keep their slots.
   - Each soldier has own traits (`jx, jy, lag, phase` on `BattleParticle`): off-grid stand, pace, rhythm. Flanks, front rank and tail are ragged.
   - In contact, the front quarter of the ranks picks the nearest enemy soldier (spatial grid), closes in, lunges and falls back at its own rhythm, avoids stacking on mates. Ranks behind lean forward. A slow wave runs along each line. Marching soldiers sway. A routing soldier runs at own speed. The fallen stagger a few steps.
   - Picture only: counts, frontage and the resolver are unchanged.

## Verified

Build; typecheck (only the 52 old icon errors); real flow in the browser: raid a Church stronghold from the map, deployment on the map, drag a regiment, START BATTLE, combat, results card, leave. Headless stress (`npm run battle:stress`): per step 2.4-5.7 ms at 40-140k dots.

## Known limits

- The battle opens a second WebGL map next to the (hidden) world map: more memory on phones. Not measured on a phone.
- Two vetted fields only; any other Riga fight reuses the nearest one.
- Soldiers are round dots; at 50k+ per side drilled blocks still read as dense slabs from far away.
- Deployment banners and outlines only; no terrain effects on combat.

## Try it

Game: map tab -> tap an enemy territory -> Raid or Conquer. Dev page: `http://localhost:3020/?mapbattle=1` (presets, pause, speed; `__mapBattle.start/advance/pause` from DevTools).

## Real speeds and morale (same day, second pass)

Boris: realistic movement speed per unit type now that the map is real size; less running away, more fighting to the death; is the battle still an animation of a pre-calculated result?

- **Speeds.** `lib/battle/movement.ts`: metres per second for all 28 unit types (zombie 0.8, infantry 1.4-1.8, knights 3.5-4, wraiths 7, banshee 9, dragons 14-16, seraphim 12, cannon 0.6). Before, a speed-5 infantry unit closed at 9 m/s (a sprint). The field is 240 x 150 m (`FIELD_WIDTH_M`, `FIELD_DEPTH_M`); the formation speed and the resolver use the same numbers.
- **Resolver clock fixed.** It used to count contact when regiment *centres* were 4.5 m apart, the picture when their *edges* touched (about 20 m earlier). It now measures the distance between block edges in metres, from the same block sizes the picture draws (fixed field and quality, so the result never depends on the device); melee reach is 1.5 m.
- **Morale.** `moraleLossScale` 150 -> 110, `moraleStackDestroyed` 10 -> 3. A human army without a leader now breaks at about 91% dead (was about 70%); undead and leader armies never broke early.
- **Measured** with `npm run battle:matchups` (40 seeds per matchup, `docs/perf/matchups-before|speeds|morale.json`): loser dead at the end 68-74% -> 91-92%; long fights 12 s -> 16 s; first sword blow 1-3.5 s -> 1.1-3.3 s (see limits).

## Is it a real simulation? (answer given to Boris)

No. `resolveBattle` (lib/battle/resolve.ts) computes the whole fight before the first frame, per regiment: every 100 ms tick each regiment deals damage to one other regiment from its count, hit points, damage and defence; only the regiments' deployment positions (and now speeds and block sizes) decide who is in reach. The soldiers on the map are a picture of those counts; nothing a soldier does changes the result.

## Limits

- Blocks of big armies fill most of the 150 m field, so the two lines start only about 10 m apart and meet within 1-3 s whatever the speeds. A longer approach needs a bigger open field (or smaller blocks).
- Many matchups are very one-sided (0% or 100% wins): a balance pass is still open.
