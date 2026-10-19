# Nocturnal Dominion

Dark fantasy strategy game built with React, TypeScript, Vite, Zustand, MapLibre GL, and Canvas 2D.

You play as a vampire ruler expanding a night empire: build lairs, manage resources, recruit undead armies, research dark technologies, claim territory on a world map, and resolve large battles with a custom top-down battle renderer.

## Current status

- Main app: React/Vite web game.
- State: local browser save via Zustand stores.
- Map: tilted 3D world/territory map (MapLibre GL) with Riga's buildings from open city data: extruded everywhere, real roofs in the historic centre.
- AI flavor text: optional Google Gemini integration.
- Battle renderer: optimized Canvas 2D subsystem with visible-unit quality tiers and performance overlay.
- Native experiment: `android-native/` contains Kotlin/Gradle migration work, not the main runtime.

## Tech stack

| Area | Tech |
|---|---|
| UI | React 19 + TypeScript |
| Build | Vite 6 |
| State | Zustand |
| Map | MapLibre GL + PMTiles (3D buildings) |
| Icons | react-icons |
| AI text | `@google/genai` via Vite env |
| Battle view | Canvas 2D |
| Native experiment | Kotlin + Gradle under `android-native/` |

## Setup

```bash
npm install
npm run dev
```

Open the local URL printed by Vite.

## Build

```bash
npm run build
```

Preview production build:

```bash
npm run preview
```

## Environment variables

Optional Gemini key for generated lore/flavor text:

```env
GEMINI_API_KEY=your_key_here
```

`vite.config.ts` maps this into `process.env.API_KEY` and `process.env.GEMINI_API_KEY` for the browser build.

If no key exists, `services/geminiService.ts` falls back to simple text for several events.

The map ground is OpenFreeMap (keyless vector tiles of OpenStreetMap, no registration; credit "© OpenMapTiles © OpenStreetMap contributors" is shown on the map). Nothing to configure.

Optional: CARTO raster ground instead (`buildMapStyle('carto')` in `lib/mapStyle.ts`). It needs a basemap key (free at https://carto.com/basemaps/apikey/, 5M tile requests a month, non-commercial):

```env
CARTO_API_KEY=your_key_here
CARTO_API_NAME=label_of_the_key_in_the_carto_dashboard
```

Put them in `.env.local` (git-ignored) and restart `npm run dev`. `vite.config.ts` maps `CARTO_API_KEY` into the browser build and `lib/mapStyle.ts` appends it as `?key=` to the tile URLs. `CARTO_API_NAME` is only a label for you; the code does not use it. `CARTO_API_KEY` must be the **basemaps key** from the page above (free, no account, arrives by email). A CARTO Platform access token (a long `eyJ…` JWT from the CARTO workspace) is a different credential: the tile server ignores it and keeps drawing the watermark. Without it the tiles show an "API KEY REQUIRED" watermark. The key ends up in the browser bundle, so restrict it to your site in the CARTO dashboard. CARTO's terms also require "© OpenStreetMap contributors, © CARTO" on the map.

## Project structure

```text
nocturnal-dominion/
├─ App.tsx                         # Main React app shell and tab/modal orchestration
├─ index.html                      # Vite HTML entry
├─ index.tsx                       # React entry import
├─ vite.config.ts                  # Vite config and env mapping
├─ package.json                    # Scripts and dependencies
├─ types.ts                        # Barrel export for domain types
├─ components/                     # React UI components
│  ├─ ArmyTab.tsx                  # Recruitment, army stacks, upgrades
│  ├─ BattleCanvas.tsx             # Canvas battle viewport orchestration
│  ├─ BuildingInspector.tsx        # Building detail/actions UI
│  ├─ CourtTab.tsx                 # Court/hero-related UI
│  ├─ GameInitializer.tsx          # Startup/load initialization
│  ├─ LairTab.tsx                  # Base/lair management UI
│  ├─ MapTab.tsx                   # World map tab shell
│  ├─ MercenaryTab.tsx             # Mercenary/recruitment UI
│  ├─ ResearchTab.tsx              # Research tree UI
│  ├─ ResourceDisplay.tsx          # Top resource bar
│  ├─ WorldMap.tsx                 # MapLibre map component (territories, markers, 3D buildings)
│  └─ modals/
│     ├─ BattleModal.tsx           # Battle flow wrapper around canvas
│     ├─ LogModal.tsx              # System/debug log viewer
│     ├─ OfflineModal.tsx          # Offline progress modal
│     └─ SettingsModal.tsx         # Difficulty and graphics quality settings
├─ store/                          # Zustand state stores
│  ├─ gameStore.ts                 # Main economy, buildings, army, save/load, settings
│  ├─ battleStore.ts               # Battle lifecycle, round simulation, rewards/losses
│  ├─ factionStore.ts              # Enemy factions and diplomacy/relations
│  ├─ progressionStore.ts          # Progression milestones/unlocks
│  └─ territoryStore.ts            # Map territory ownership and claiming
├─ types/                          # Domain models and game data definitions
│  ├─ buildings.ts                 # Building types, catalog, costs, production
│  ├─ factions.ts                  # Faction IDs and faction models
│  ├─ items.ts                     # Item/equipment models
│  ├─ resources.ts                 # Resource enum/types
│  ├─ state.ts                     # Global game state, settings, initial state
│  ├─ tech.ts                      # Tech tree data and effects
│  ├─ units.ts                     # Unit catalog, stats, army stack models
│  └─ world.ts                     # World/scout/territory models
├─ lib/                            # Shared helpers and battle subsystem
│  ├─ armyUtils.ts                 # Army calculations
│  ├─ geoUtils.ts                  # Map/geography helpers
│  ├─ mapStyle.ts                  # Map style: OpenFreeMap ground (CARTO optional) + extruded Riga buildings, camera defaults
│  ├─ lod2Layer.ts                 # WebGL layer: the historic centre with real roofs, drawn as one mesh
│  ├─ icons.ts                     # Central icon exports
│  ├─ resourceUtils.ts             # Resource/time/night calculations
│  ├─ battleQuality.ts             # Visible-unit quality tiers
│  └─ battle/
│     ├─ deaths.ts                 # Indexed visual casualty application
│     ├─ pixelLayer.ts             # Pixel-buffer layer: dots and corpses written as raw pixels
│     ├─ effects.ts                # Arrow pool, gore ring, magic/breath effects
│     ├─ perf.ts                   # Battle performance tracker + overlay
│     ├─ roles.ts                  # Combat role, flying, formation discipline helpers
│     └─ types.ts                  # Battle particle/effect data structures
├─ hooks/
│  └─ useResourceSystem.ts         # Resource tick hook
├─ services/
│  └─ geminiService.ts             # Gemini text generation/fallback service
├─ android-native/                 # Experimental native/Kotlin migration workspace
│  ├─ MIGRATION.md                 # Native migration notes
│  ├─ android/                     # Android launcher module
│  └─ core/                        # Kotlin game/battle/domain core
├─ plan.md                         # Battle optimization implementation plan
└─ Vampire game.json               # Original/exported project metadata or design data
```

## Main systems

### App shell

`App.tsx` owns the visible game shell:

- active tab state
- settings/log/offline/battle modals
- top-level layout
- navigation between lair, army, court, map, research, and mercenary screens

### Game state

`store/gameStore.ts` is the main gameplay truth:

- resources
- buildings
- army
- recruitment queue
- research
- inventory
- settings
- local save/load
- offline/resource ticking support

`types/state.ts` defines `GameState`, `GameSettings`, `GraphicsQuality`, and `INITIAL_STATE`.

### Battle state

`store/battleStore.ts` handles battle lifecycle and gameplay results:

- seeded garrisons (`lib/battle/rng.ts`) — the map preview is the army you fight
- `lib/battle/resolve.ts` resolves the whole fight up front into a timeline of short internal ticks (ranks, specials, items, morale, rout)
- the store plays the timeline back as one continuous fight, blending between ticks every 100 ms (pause, 1×/2×/4×/8×, finish, mid-battle retreat)
- all balance constants live in `lib/battle/rules.ts`; DevTools `__ndBattle.sample(territoryId, n)` reports win/rout rates

Gameplay truth stays in stores: army counts, HP, morale/rewards. Canvas particles are visual representatives only.

### Battle renderer

`components/BattleCanvas.tsx` is the visual battle viewport. It handles:

- deployment drag input
- regiment spawning from army stacks
- frame loop
- regiment movement, kill sync, effects
- performance overlay (Benchmark quality only)

Each stack is a regiment block: blocks march on the resolver's engagements, stop face to face, and thin from the front rank as the rear steps up. Dots only hold their slot.

Battle helpers live under `lib/battle/`:

- `types.ts` — particle/effect interfaces
- `roles.ts` — melee/ranged/magic, flying, formation discipline
- `pixelLayer.ts` / `color.ts` — dots and corpses are written into a `Uint32Array` and uploaded once per frame (~50–100× cheaper than one `drawImage` per dot)
- `battleSim.ts` — all of a battle's dots, regiments, kill queue and effects; the canvas and the stress runner drive the same object
- `playback.ts` — timeline sampling shared by the store and the stress page
- `stress.ts` — stress scenarios; `npm run battle:stress` runs them headless, dev page `?stress=1` plays them on the real canvas
- `perf.ts` — frame/simulation/render/effects counters
- `formations.ts` — regiment blocks: march, face, stop at contact/range, block, slide, rout
- `simulation.ts` — dots hold their slot; clash-line churn; volleys
- `spawn.ts` — block layout (shared with deployment) + spawning
- `deaths.ts` — kill queue; front rank falls, rear rank steps up
- `effects.ts` — arrow/shell pool (typed arrays, arcs, land on the man they were aimed at), gore ring, beams and breath
- `corpseLayer.ts` — pixel buffer holding every corpse
- `renderCanvas2d.ts` — deployment view, dot plotting, regiment labels (unit, soldiers left, health)
- `clashHeat.ts` — glow where men are falling, so a 100,000-dot fight shows where it is heaviest

Battle visual quality comes from `lib/battleQuality.ts`:

| Tier | Max visible units per side | Purpose |
|---|---:|---|
| Low | 1,000 | Slow machines/debugging |
| Medium | 5,000 | Default playable web target |
| High | 15,000 | Good desktop target |
| Ultra | 50,000 | Stress/strong desktop target |
| Benchmark | 100,000 | Stress mode, not normal play |

Important: visible units are not real units. A dot can represent multiple soldiers when armies are large. The field also caps the dots: `pixelCap` in `spawn.ts` keeps at least 2 device pixels between neighbours, so a small window shows fewer dots than the tier allows (about 31k per side at 1280×720, 48k at 1920×1080 with dpr 1). Blocks take a slot of the field in proportion to army size (`planRows` in `deploy.ts`) and tighten their spacing before they would leave the screen or overlap a neighbour. If drawing the dots blows the frame budget for ~2 s, the canvas draws every n-th dot and shows "reduced detail".

### Battle stress tests

Dev tools, not a test suite: they print numbers.

```bash
npm run battle:stress                    # headless: real resolver, regiments and kill queue, every scenario in lib/battle/stress.ts
npm run battle:stress -- archers --label my-change   # only scenarios whose id contains "archers"; saves docs/perf/stress-<date>-my-change.json
```

In dev mode, open `http://localhost:3000/?stress=1` to play the same scenarios on the real canvas and read frame times (CPU ms per frame, split into sim / render / effects, heap before and after). From DevTools: `await __stress.run(0, { seconds: 10 })`, or `await __stress.run(__stress.make('archers+screen', 100000, 'MERCHANT_GUILD:4', 'hd', 'BENCHMARK'), { seconds: 8, hold: true })`. Results of the 2026-10-18 pass are in `docs/perf/`.

### Map and territory

`components/WorldMap.tsx`, `components/MapTab.tsx`, `store/territoryStore.ts`, `lib/mapStyle.ts` and `lib/geoUtils.ts` support world-map play. Riga's 116,000 buildings come from `public/riga-buildings.pmtiles` (5.8 MB, four detail levels). From zoom 15 the historic centre (Old Town + Art Nouveau district) is drawn with real roofs as one 3D mesh, `public/riga-centre-lod2.bin.gz` (9.2 MB, 1.5 million triangles, `lib/lod2Layer.ts`). Both are built by `tools/riga-3d/` from Riga City Council's open LOD1/LOD2 models (CC BY 4.0, credited in the map's attribution control). The map starts tilted at 58°; drag with two fingers / right mouse to rotate and tilt.

`vite.config.ts` excludes `maplibre-gl` from dependency pre-bundling: MapLibre starts its tile worker from a path next to its own file, and pre-bundling moves the file.


- map display
- scouting/territory data
- claiming locations
- territory ownership state

### Content definitions

Most game content is data-driven in `types/`:

- `types/units.ts` — units, stats, upgrades, recruitment requirements
- `types/buildings.ts` — buildings, costs, production, placement rules
- `types/tech.ts` — research tree and effects
- `types/resources.ts` — resource types
- `types/factions.ts` — factions

## Save data

The app uses browser local storage through Zustand store actions. Save key currently lives in `store/gameStore.ts`.

Changing state shape can affect existing saves. Migrations should be handled in `loadState()`.

## Notes for future work

- Keep React as main app shell.
- Keep Canvas battle optimized before adding PixiJS/WebGL.
- Do not make gameplay correctness depend on drawing every unit.
- Add dependencies like PixiJS/Vitest only after explicit decision.
- `android-native/` is experimental; do not delete or replace without checking migration notes.
