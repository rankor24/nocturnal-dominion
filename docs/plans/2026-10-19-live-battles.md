# Live battles (option B) and a balance pass (plan, 2026-10-19)

Boris: keep the calculator for auto-resolve; the battle you watch becomes a live simulation (option B). Battles end too abruptly and too fast for huge armies; "they barely touch and tens of thousands die"; too much fleeing and scattering; undead should take half the morale penalty of humans; balancing is needed.

## Why it looks wrong today (from the code)

1. Arrows are about 15x too deadly: every shooter fires every 100 ms tick (`rangedDamageScale` 0.045 x whole count).
2. Contact is not measured: a regiment touching the enemy only at a corner fights with its whole front.
3. The armies start about 10 m apart (big blocks fill the 150 m field), so contact comes in 1-3 s.
4. "Scattering points" = blood specks (3 per death, thrown 15-20 m on the life-size map) and the fallen staggering 1.5 spacings.

## Design

**One rules engine, two speeds.** `lib/battle/live.ts` (`LiveBattle`) steps the battle in fixed 100 ms ticks from where the regiments really are:
- regiments move (the existing formation movement, now at fixed ticks so the result does not depend on the frame rate);
- each regiment picks a target from the real geometry: whoever touches it, otherwise the nearest enemy block;
- **melee damage only where blocks touch**: the regiment's fighting front times the share of its width that overlaps the enemy block; hits from the flank x1.3, from behind x1.6;
- **ranged at a believable rate**: a shot every few seconds per man, accuracy falling with range; a shooter caught in melee fights hand to hand at half strength;
- morale per side: losses weighted by kind, undead x0.5; a leader halves losses; a side breaks at 0.
- The watched battle runs it in step with the clock (1x-8x). **Auto-resolve** (new button in deployment, and FINISH mid-fight) runs the same engine to the end at full speed without drawing, so its result matches what you would have watched. The old calculator stays only for the flat-canvas fallback.

**Calmer picture.** One small blood speck per death that stays near the body and fades fast; the fallen drop where they stand.

**More room to close.** Front rows start further apart (blocks a bit shallower), so the lines meet after roughly 10-15 s of marching under arrow fire.

## Targets (my picks, easy to change)

| What | Target |
|---|---|
| 1,000 vs 1,000 Town Guard | about 45 s at 1x |
| 20,000-strong armies | 2-4 min at 1x (30-60 s at 4x) |
| Deaths before the lines touch | a few percent, from arrows |
| Loser when it ends | humans ~90% dead, undead fight to the end |
| Equal army strength (the game's power score) | wins between 35% and 65% |

## Steps

1. Calmer blood and corpses.
2. Rules: kind-weighted morale (undead x0.5) shared by both engines; deployment spacing; longer battle limit.
3. `LiveBattle` + headless benchmark; calibrate melee and ranged rates to the targets.
4. Store and map view: watched battles run live; Auto-resolve and FINISH fast-forward.
5. Browser check of the full flow, screenshots, docs.

## Done (same day)

All five steps are built and checked in the real game (raid a Church territory from the map: deployment, START, 8x, pause mid-fight, FINISH, results; then Auto-resolve from deployment).

Bugs found and fixed on the way, each from a traced fight (`docs/perf/matchups-live-*.json`):
- A block touched by two enemy regiments fought only one of them; the other got free hits. Now a block splits its front among everyone touching it.
- A destroyed regiment stayed on the ground as an invisible block that kept others "in contact" (a 4-minute stall). Block sizes now follow head-counts every tick.
- Damage overflowed from one victim into the next: a 20-damage knight "killed" 2.5 skeletons per stroke. Now one blow kills at most one man (monsters with 150+ hp cleave 2, 1000+ hp cleave 6).
- Block sizes on the ground depended on the graphics quality setting, so the same battle could end differently on Low and Ultra. Footprints are now fixed; only the number of dots drawn changes.
- Wider hosts now wrap round the ends of a narrower line (the overhang hits the flanks).

Final rules: melee 2 blows per fighting man per second, arrows 0.03 shots per man per second, magic 0.05; flank x1.3, rear x1.6; undead morale x0.5; strength score = sqrt(damage rate x staying power) with shooters weighted 2.5 (calibrated so equal-strength fights are close).

Measured (`npm run battle:matchups`, 20 seeds, docs/perf/matchups-live-final.json):

| | Before (calculator) | Now (live) |
|---|---|---|
| 1,000 vs 1,000 Town Guard | 53 s | 43 s (12 s march, then the clash) |
| 10,000-20,000-strong armies | 3-17 s | 2-3 min |
| 100,000-strong | 5-17 s | 2.5-4 min |
| Dead before the lines touch | up to 51% | 0-10% (arrows on the march) |
| Equal-strength fights: winner's losses | 6-56% (walkovers) | 54-69% (close fights) |
| Auto-resolve / FINISH | jump to pre-computed end | same rules run to the end in 20-50 ms |

Still open (product questions for Boris):
- Unit stats make some matchups lopsided by design: Holy Crusaders (20 damage, 80 hp, 10 armour) against skeletons (8 hp) or zombies (2 damage) trade about 1 for 30. Zombie hordes are weaker than their strength score says.
- Winners often lose most of their army, because losers now fight to ~90% dead.
- The flat-canvas fallback (no WebGL2) and the dev page `?mapbattle=1` still use the old pre-computed calculator.
