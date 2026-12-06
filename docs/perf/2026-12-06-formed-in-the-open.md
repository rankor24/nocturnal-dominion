# Formed in the open, free walk in tight places (2026-12-06)

Boris, 2026-12-06: the free walk (`?motion=flow`) "looks good between buildings", but in parks, parking lots and squares
the regiments should hold formation. The mjgdev video (docs/research/2026-12-05-formation-numbers-and-recommendation.md,
3.1 and 6.2 step 7) mixes the two: block in the open, narrower or a stream through a gap, block again after it, and it
stays narrow when another gap follows soon.

## What it does (lib/battle/flowCrowd.ts)

Each real regiment on foot is in one of two modes, decided every rules tick (100 ms):

- **Formed.** The regiment has its own front-middle point (the anchor). The anchor walks the route field toward the
  enemy, turns no faster than the outer flank can walk, and waits while the men are out of place (dressing the ranks).
  Every man has a place (slot) in a grid of ranks and files behind the anchor and walks to it, moving with the block.
  At arm's length from the enemy the anchor stops; the front rank goes at the foe man to man, the ranks behind keep
  their places. A foe in the air (a dragon) does not break the ranks.
- **Loose.** The free walk as before: each man follows the route field by himself, a stream through the streets.

Switching, with hysteresis (the "be smart about it" part):

| From | To | When |
|---|---|---|
| Formed | narrower formed | the outline does not fit 3 cells (about 6 m) ahead, but a narrower one (70% or 50% of the frontage, more ranks) does |
| Formed | loose | not even the narrowest outline fits |
| Narrowed | wider | the wider outline fits for **25 cells (about 50 m)** ahead, for 1.5 s in a row |
| Loose | formed | in front of its leading man (or where it stands) the outline fits **and** the way stays open for about 50 m after it, for 1.5 s in a row |

Breaking ranks looks 6 m ahead, forming up looks 50 m ahead. So a regiment between two streets with a small courtyard
in between stays in its stream; it forms up only where there is real room.

"Fits" is tested on the real building and water cells under the outline (13 x 7 sample points; up to 3% may be closed,
a lamp post or a corner). Men who stand cut off from their place by a building (deployed behind it) walk a small route
field grown from the block's own ground, so they come round the building instead of pressing against it.

Switches: on by default with `?motion=flow`; `?motion=flow&form=off` gives the pure free walk to compare. Off in the
game, like the free walk itself.

## Checked (headless, `node scripts/battle-formed.mjs`)

Mixed undead 5,000 vs human 5,000, seed 1, on real ground read from the map by the test bench (new fixtures
`docs/perf/ground/*-244x349.json`, the field size of that army).

| Ground | Free walk only | Formed in the open |
|---|---|---|
| Vērmanes dārzs (park) | blocks fall into lines and streams within seconds | all 7 regiments formed from the start, tidy grids, front-to-front fights |
| Esplanāde (park with buildings at the edges) | streams and lines | all 7 formed by 1.6 s; archers deployed behind a building come round it and join by about 40 s |
| Old Town (streets) | streams | streets stay streams; archers and liches form up in the open square to the south (9.5 s, 20 s); the 2,500-man Town Guard stays loose in a small square because a street follows within 50 m |

Pictures (left free walk only, right formed; strong colour = formed, pale = loose): `docs/perf/img/formed/`.

Speed: 285,000 vs Vampire Hunters on the Esplanāde fixture, 30 battle seconds: 4.1 s formed vs 4.4 s free walk only.

## Open

- A formed regiment wheels round its front middle; a wide block turning 90° takes a while and its rear ranks walk far.
- Very big regiments (2,500 men) rarely fit a city square at 50% frontage; a narrower column option could be added.
- The 5,000 fixtures were read without the base map's roads (no network in the test machine), so road speed-ups are
  missing there; buildings and water are right.
