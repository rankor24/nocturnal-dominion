# Playtest: a new game from the first lair to the last conquest (2026-10-20)

Played in the built-in browser on a fresh save: real clicks for each new kind of action (placing a lair, research, recruiting, a conquest with the battle screen), and a bot that repeats the routine at game speed (`tick(3)` per step, ~14 game-hours in all). Fights were run with the real live engine through the real modal.

## Timeline (game time, bot play with a conquest every 5-15 min)

| Game time | Army | Territories | What it could take |
|---|---|---|---|
| 0 min | 0 | 0 | first lair (free) |
| 10 min | 717 | 0 | outposts (150 men) |
| 13 min | 2,100 | 0 | peasant towns (3,000) |
| 30 min | 23,000 | - | Merchant / house t2 |
| 1 h | 64,000 (Str 126k) | - | Merchant t3 (lost 19%) |
| 3 h | 100k+ (Str 240k) | 12 | Church / house t3 (lost 40-55%) |
| ~8 h | 250-300k (Str 600-720k) | 48 | Hunter Dominions t4 (lost 45-50%) |
| ~14 h | 350k (Str 880k) | 54 of 60 | everything but 3 villages and one Necros hold |

The ladder from the balance pass holds when the army is mixed. What the economy decides is how fast it gets there: 100k men in under two game-hours, the whole map in about a day.

## Fixed during the playtest (commits aecc1f3, c24318f and the one after)

1. **A new game could not start from the Dominion tab**: "Place on Map" was greyed out for a 5,000-blood price the game never charges for the first lair.
2. **Influence cap made half the tech tree unreachable**: 1,000 + 1,000 per Citadel level against techs and buildings costing 20,000-250,000. Each held territory now adds 1,000 x (tier + 1).
3. **Essence cap made the Concentrated Essence chain unreachable** (Alchemy Wing 1,000 Essence against +100 per Altar, each Altar 1.5x dearer): Altars store +500.
4. **A price above the storage cap had no explanation**: army buttons, building dialog and research panel now say which resource, what the cap is and which buildings add room.
5. **A battle replaced the army with its own copy**, throwing away units raised while it ran: losses are now taken off the live army.
6. **Raid loot was flat** (300 bone from a 21,000-man hold): it grows with the tier (x1, x4, x12, x30). A conquered hold keeps its tier minus one (it was always an outpost) and the cost on the button is actually charged.
7. **Results screen could not be dismissed on a short screen** (button below the fold): it scrolls. Raid victory no longer says "Claim Dominion".
8. **Unit, building and faction art was 169 MB** (3 MB PNGs at 40 px) on the Dominion and Army screens: 512 px WebP copies, 5 MB. The original PNGs are still in `public/assets` (see below).
9. **No warning before a doomed conquest**: a 114,000-man army (Str 238k) was destroyed to the last man by a 28,000-man vampire garrison (Str 157k). The conquest panel now shows a scouts' forecast: the fight played out three times with the real engine.
10. **Buying 100k units took hundreds of clicks**: a MAX button raises as many rituals as the stores allow. The in-progress list shows six rituals and a total, and counts read "9x", not "9.00x".

## Open, for Boris

- **Pace.** 100k men in under two game-hours and the whole map in a day, if the player returns often enough to spend what the stores hold. If the game is meant to last days or weeks, the levers are unit and building costs, the slave multiplier (a Feeding Pit with 300 slaves makes 7.5x the souls) and territory income. Not changed: it is a feel decision.
- **"Str" flatters cheap armies.** Mass skeleton archers read as strong and lose to elites that regenerate. The forecast now says so, but the number on the Army tab still adds men up. Option: weight Str by quality, or show it next to the forecast.
- **Original art still ships.** `public/assets/{units,buildings,factions,dominion}/*.png` (170 MB) are no longer used but are still copied into every build. Moving them out of `public/` is a one-line git move; left alone because other agents work on the art.
- **Seeds change knife-edge fights.** A fight the forecast calls a toss-up can go either way; the panel says "Toss-up: won 2 of 3".
- Smaller: resource names in the bar clip on a narrow phone; the map's placement prompt sits in the middle of the map; territory labels overlap when two lairs are close.
- The unit portraits are very dark (average brightness 28-61 of 255): readable only on the larger cards.
