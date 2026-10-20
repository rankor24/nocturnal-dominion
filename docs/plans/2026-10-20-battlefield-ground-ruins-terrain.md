# Battlefield ground, ruins and terrain (2026-10-20)

**Boris's choices (2026-10-20):** field anywhere within ~1 km of the target; regiments squeeze into a column for narrow streets and reform in the open; ruins stay on the campaign map for good; terrain = real raised 3D ground **with** faint contour lines. Order: A, B, C, D, one at a time.

Boris asked for five things:
1. Units go around the 3D buildings.
2. Units prefer roads and avoid water.
3. Before the battle, place a suggested battle area on the map and resize it or change its proportions.
4. Buildings near a heavy fight collapse: a puff of smoke and brick bits, leaving a rubble heap in the building's shape.
5. Terrain elevation, with faint contour lines.

## Where the code stands (read 2026-10-20)

- The fight always runs on one flat field of 240 x 150 m (`lib/battle/movement.ts` FIELD_WIDTH_M / FIELD_DEPTH_M; the simulation grid is 960 x 600 px at 0.25 m per px).
- In Riga there are only two battlefields, both open grass picked so no building or water is inside (`lib/battle/battlefield.ts` RIGA_FIELDS: Esplanāde, Vērmanes dārzs). Outside the city the field is laid on the territory.
- Regiments walk straight at their target (`lib/battle/formations.ts` stepFormations). Nothing on the ground is an obstacle; blocks never turn.
- Buildings: the whole city is LOD1 extrusions from `public/riga-buildings.pmtiles` (each with a stable id), and the centre is one LOD2 WebGL mesh (`lib/lod2Layer.ts`) where every vertex knows its building and a per-building texture already tints lairs. The same texture trick can drive a collapse.
- Ground data already on the map: OpenFreeMap vector tiles with `water`, `waterway` and `transportation` (road class, bridge flag).
- Auto-resolve and FINISH run the same live engine headless, so any obstacle must be data the engine holds, not something only the map draws.

So today items 1, 2 and 4 can never happen: the fields were chosen to avoid buildings, water and roads. Item 3 is the foundation for the rest.

## Steps (one at a time, Boris checks each)

| Step | What | Size |
|---|---|---|
| A. Battle area editor | Before deployment the suggested field is shown as a rectangle on the map. Drag to move, corner handles to resize, a handle to rotate. Suggested size grows with the armies (a 400-zombie raid ~150 x 100 m, a 100k host ~1 km wide). The engine takes the field's size per battle instead of the fixed 240 x 150 m. | ~5 files, ~350 lines |
| B. Ground map + pathing | When the field is fixed, the game samples what lies under it into a ground grid (2 m cells): building = blocked, water = blocked (bridges open), road = faster, grass = normal. Regiments steer around blocked cells along a flow field toward their target; a block squeezes its frontage to pass a street and widens again in the open; soldiers keep off building cells. Flyers ignore it. The grid is stored with the battle, so auto-resolve fights on the same ground. | ~6 files, ~500 lines |
| C. Collapsing buildings | Heavy fighting next to a building (clash heat, cannons, dragons) can bring it down: dust and brick particles burst out, the building sinks over ~2 s and a low dark rubble heap stays on its footprint. LOD1 buildings through map feature state, LOD2 through a collapse value per building in the mesh shader. Rubble becomes passable but slow ground. | ~5 files, ~400 lines |
| D. Contours and relief | Faint contour lines plus a soft hillshade from an elevation model (DEM, digital elevation model). Riga is about 0 to 15 m high near the centre, so lines every 1-2 m. | ~2 files, ~80 lines + a data step |

## Step A: done (2026-10-20)

- Before deployment the map shows the suggested field with handles: drag the middle (✥) to move it, a corner to resize it (the opposite corner stays put), the ring off the right flank (⟳) to turn it. A dotted ring marks how far it may go (1 km round the target). The size shows in the controls bar; "Suggested" goes back to the proposal; CONFIRM FIELD opens deployment; a "Battlefield" button in deployment reopens the editor.
- Limits (`FIELD_LIMITS`): width 100-2,000 m, depth 60-1,500 m, width:depth 0.6-3.
- **Regiments are the same size on any field** (Total War: the map never changes a unit). The lines are drawn on the old 240 x 150 m field and keep their metres round the centre; a bigger field only adds room round them, a smaller one squeezes them. The first trial scaled the regiments with the field instead: big fights ran 2-4x longer and a late army lost to a Church Stronghold, because archers 140 m behind their own line were out of range. Rejected.
- Suggested size (`suggestFieldSize`): 150 x 95 m up to 3,000 men, ~225 x 140 m at 25,000, ~355 x 220 m at 100,000, 420 x 260 m at 200,000+.
- The engine takes the field per battle (`FieldGeometry` in `lib/battle/movement.ts`: the px grid keeps 960 x 600 px worth of area and the field's proportions); speeds, ranges, charge and contact stay in real metres. On the old field it is exactly the old engine (stage ladder identical, cell for cell).
- Stage ladder on the suggested fields (2 seeds): same as before except two knife-edge fights: late 50k vs Church t3 (was a 78%-loss win, now a loss) and late 50k vs Merchant t4 (was a loss, now a 72%-loss win). Small raids are shorter (the armies start closer on a 150 m field).
- Checked in the game: editor at desktop and phone width (every handle reachable), resize / move / turn, a raid on a 600 x 380 m field (real speeds, peasants broke after ~10 s, Victory).
- Known: the suggestion does not yet avoid water (Peasant Hold 12's field lies on the Daugava). Step B's ground map fixes that. The flat-canvas fallback keeps the old fixed field.

## Step B: done (2026-10-20)

- **Ground map** (`lib/battle/ground.ts`, built by `lib/battle/groundFromMap.ts` when the field is confirmed): 2 m cells (coarser on a huge field, at most ~40,000 cells): open, road, rubble, building, water. Buildings = Riga LOD1 footprints (with their ids, heights and floor areas, ready for step C); water, rivers, roads and bridges = OpenFreeMap tiles (CARTO ground: buildings only). Stored with the battle (`battleStore.ground`), so auto-resolve fights on the same ground.
- **Routes** (`lib/battle/nav.ts`): a regiment whose straight way is blocked follows the cheapest route (Dijkstra per target, cached, redone every 2 s or when the target moves): roads 0.6, open 1, rubble 1.8, a little dearer along walls so routes keep to the middle of streets. Pace: roads x1.25, rubble x0.6. Flyers ignore the ground.
- **Columns:** a moving regiment narrows to fit the gap ahead (at least 3 abreast) and slides to its middle; moving sideways it gets wider and shallower instead; it widens back in the open. A regiment standing still never narrows.
- **Soldiers** are pushed out of buildings and water by the crowd (picture only).
- **Scouting:** a fresh suggestion shows the whole area round the target, then takes the place within 1 km (every 60 m, six turns) with the least building and water under it, not too far from the target. Peasant Hold 12's field moved off the Daugava.
- Measured headless (3,100 vs 3,200): open field 21 s; a wall of houses with an 8 m street across the field 91-103 s, the attackers filing through at 4% of their width and losing 55% instead of 32%; 0.1-0.4 ms a tick on average, up to 20 ms when a route is recomputed. Open-field results are unchanged (no ground = the old engine).
- Checked in the game: scouting, ground read on confirm (2 buildings, 15% water, 25% road), warriors routing round the houses while the archers held their line behind them and shot over the roofs, victory.
- Not done: line of sight (arrows fly over buildings), melee through a wall between two blocks touching on either side of it, deploying onto a building is allowed (the soldiers squeeze off it).

## Step C: done (2026-10-20)

- **Rule** (`lib/battle/ruin.ts`): every building on the field has a toughness of 0.04 per m³ (floor area x height, at least 50). Each tick the melee where two regiments meet strains the buildings within 6 m of the contact zone (fighting men x blows, heavier troops more: a 1,000 hp monster counts like eleven men); cannon and arbalest fire strains the ground round their target. Past its toughness a building falls: its cells turn to rubble (passable, slow), routes are redone, the log says so. A building holding one of the player's lairs never falls. Deterministic: auto-resolve and FINISH bring down the same buildings.
- Measured: a 3,000-man fight against a row of houses brings down 1 house after 10-18 s; 20,000 zombies brawling down a street lined with houses bring down 8; in the game a 20 x 20 m house on the contact line fell after 16 s.
- **Picture:** plain buildings sink through map feature state `ruin` (0..1, lib/mapStyle.ts) to an eighth of their height (at least 1.5 m) and grey to rubble colour; the detailed centre does the same in its shader (a second per-building texture, ragged top). The fall takes 2.2 s, speeding up. A burst of brick lumps (about 1.6 per m² of footprint) flies out and settles, most of it on a mound over the heap, the rest spilled round it; soft dust clouds rise and spread for ~4.5 s.
- **For good:** fallen buildings are saved in the campaign (`ruins` in the save), whoever wins, also on FINISH, auto-resolve and retreat. They show as rubble heaps on the campaign map and in later battles (rubble ground), and a lair cannot be placed in one.
- Not done: soldiers crushed by a falling building, line of sight through ruins, rubble on the campaign map is a plain heap (the brick lumps are battle-only).

## Step D: done (2026-10-20)

- **Data:** LĢIA's laser-scanned 20 m terrain model of Latvia (open data, CC BY), cut to the game's area (lng 23.30-25.05, lat 56.55-57.30: every territory plus a margin), faded to sea level over its last 4 km, tiled by `tools/riga-3d/build_dem.py` into `public/dem/{z}/{x}/{y}.png` (Terrarium, zoom 8-12, 499 tiles, 18 MB on disk, heights to 10 cm). Old Town reads 5.9 m, the river ~0-1 m, the area -10 to 138 m. The free EU-DEM tiles were rejected: ~20 m too high over Riga with the city blocks in them. The 400 MB archive was deleted after tiling (Boris); `~/.claude/work/riga-3d/dem_grid.npy` (91 MB) keeps the cut-out so tiles can be rebuilt with `--from-grid`.
- **Map:** 3D terrain drawn twice as tall (`TERRAIN_EXAGGERATION` 2; off on the LOW graphics setting), a soft hillshade, and faint contour lines from the same tiles (`maplibre-contour`, in a worker): every 10 m from afar down to every metre in the streets, major lines a little stronger. Both the campaign map and the battle map.
- **Things that follow the ground:** MapLibre raises its own layers, extrusions and markers. The detailed centre mesh gets each building's ground height (a per-building texture re-read when terrain tiles load); battle soldiers, arrows, blood, bricks and dust stand on heights sampled over the field (41 x n grid, bilinear); lair roof badges add the ground height.
- Checked in the game: terrain on, Old Town buildings seated on the ground close up, contour lines and shading visible but faint over the Daugava valley, a battle on raised ground with every soldier above the surface.
- Not done: terrain has no effect on the fight (slopes, height advantage); phone speed with terrain unmeasured (LOW turns it off).

## Decisions for Boris

1. **Field size limits (step A).** Free placement anywhere within ~1 km of the attacked territory (recommended), or only from a list of vetted spots.
2. **Narrow streets (step B).** Blocks squeeze into a column to pass streets and reform in the open (recommended, Total War-like), or blocks only go around buildings and never enter streets narrower than themselves.
3. **Ruins after the battle (step C).** Ruins stay on the campaign map for good (recommended: the war leaves marks), stay until the next night, or exist only during the battle.
4. **Terrain (step D).** Contour lines + faint shading on the flat map (recommended first), or a real raised 3D ground. Real relief means every custom layer (detailed buildings, soldiers, ruins) must follow the ground height; for 15 m of relief that is a lot of work for little visible change.

## Technical choices (mine)

- Field scale: the simulation grid stays 960 x 600 px and its metres per px change per battle, so speeds stay real metres per second and the drawing code is untouched.
- Obstacles from the tiles already loaded (MapLibre `querySourceFeatures` on buildings, water, transportation), rasterised once when the field is confirmed; no new downloads.
- DEM: free Terrarium tiles (AWS open data, ~30 m detail in Europe) for a first look; LĢIA's open 20 m terrain model (laser-scanned, lgia.gov.lv) converted to our own tiles if the free tiles look too coarse. Contours drawn with the `maplibre-contour` plugin.
- Balance: open-field matchups must stay as they are (re-run `npm run battle:matchups` after step B).

## Risks

- Pathing 100k armies: the flow field is per target block, not per soldier; it must stay under a few ms a tick (measure).
- Phone speed is still unmeasured, and step C adds particles.
- LĢIA's finer models (1 m) may not be free for private use; the 20 m model is listed as open data.
