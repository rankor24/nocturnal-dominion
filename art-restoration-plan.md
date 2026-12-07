# Nocturnal Dominion — art restoration plan

Prepared 2026-10-01. Planning only; no generated images or gameplay changes.

## Verified inventory

- `types/buildings.ts`: 41 buildings; 20 original Google Cloud image references and 21 text placeholders.
- `types/units.ts`: 28 units, all currently using text placeholders.
- `components/LairTab.tsx`: two original images, Day.png and Night.png.
- Total primary scope: 71 assets. Of these, 22 are replacements for original referenced art; 49 fill existing placeholders.
- No PNG/JPG/WebP/SVG assets found in the source tree outside dependencies/build output, or in the current Git HEAD tree. Older history, browser caches and storage backups have not been exhaustively audited.
- HEAD requests to Dark citadel.png, Night.png and blood font2.png returned HTTP 404. Other original URLs have not yet been checked.
- Existing building art is reused in lair thumbnails (24–40 px), map markers (64 px), and inspector images (96 px). Units appear as square images, including 24–80 px army thumbnails and 64 px mercenary portraits.
- The lair header uses a centered, cover-cropped image in a full-width 25vh area. Both wide and narrow crops matter.
- Battle currently uses generated Canvas dot sprites and procedural effects/background. Animated pixel characters would require separate renderer work.

## Art direction

Confirmed by Boris: pixel art, gore/vampire theme, isometric / three-quarter buildings.

Proposed consistent treatment: crisp pixel clusters, gothic architecture, obsidian stone, aged bone, iron and dark crimson blood. Keep supernatural glow restrained so silhouettes remain readable. Gore details should reinforce blood production, death and necromancy without obscuring the building's purpose.

Before expanding the set, choose the pixel density, outline weight, light direction, building scale and gore intensity from two anchor assets. The palette above is a proposal, not a recovered historical palette.

- Buildings: one isolated structure and compact ground footprint; genuine transparent background; same camera, ground plane and lighting across the collection. No labels or UI frames.
- Portraits: square composition with a clear face/weapon silhouette and dark background; camera framing must survive the existing object-cover crops. These are portraits, not battle animation sprites.
- Backgrounds: full scenic images; place the key citadel near the crop-safe center and reserve readable space around existing overlays. Day is the same location under daylight, not a separately redesigned fortress.
- Suggested production exports: 256×256 building PNGs, 128×128 portrait PNGs, and a wide background master with separately checked narrow crops. These are proposed targets, not original recovered dimensions or guaranteed imagegen output sizes.
- Generated pixel-looking images still need inspection for coherent pixel grid, stray soft edges, transparency and small-size readability. Exact sprite grids and tile seams must not be assumed.

## Restoration order

| Wave | Assets | Purpose |
|---|---|---|
| 0 — recover evidence | Check remaining original URLs; look for surviving screenshots, exports or backups if available | Recover originals or reference material before spending generation on replacements |
| 1 — establish style | Black Citadel (`dark_citadel`), Blood Font (`blood_font`) | Two reusable anchors: monumental architecture and blood/gore detail |
| 2 — restore core lair | Night background, matched Day background; Human Pen, Feeding Pit, Graveyard, Obsidian Quarry | Restore the dominant screen image and the early economy/resource chain |
| 3 — readable early armies | Rotting Zombie, Skeleton Warrior, Skeleton Archer; Peasant Militia, Town Guard, Crossbowman | Make common player/enemy compositions visually distinguishable |
| 4 — signature vampire identity | Vampire Manor, Blood Knight, Minor Lord; then Arch Lich and Wailing Spectre | Restore the game's defining vampire/necromancer roster, following the early loop |
| 5 — finish originally referenced buildings | Remaining original building art listed below | Complete recovery of the original referenced collection |
| 6 — complete placeholder content | Remaining building and unit placeholders | Expand to full catalog coverage after restoration is coherent |
| 7 — optional future work | Battle sprites, animations, terrain, custom resource/research icons | Separate scope: these are not required by the current image references |

First playable visual slice: eight images — Black Citadel, Blood Font, Night, Day, Human Pen, Feeding Pit, Graveyard, Obsidian Quarry. First generation should be Black Citadel alone, then Blood Font using the selected Citadel as a style reference.

The priority follows visibility and reuse, not a claim that all these buildings/units are available at game start. Skeleton units and several later buildings have research gates.

## Imagegen workflow

Use the built-in image generation tool from the imagegen skill. No API key or CLI fallback is needed for the proposed workflow.

1. Generate one Black Citadel candidate with real transparency.
2. Inspect it on dark and light backgrounds and at 24, 40, 64 and 96 px. Settle camera angle, pixel density, silhouette, lighting and palette before continuing.
3. Generate Blood Font with the selected Citadel as an explicit style reference, preserving the camera, scale and pixel treatment. Review whether its blood motif remains recognizable at 40–64 px.
4. Use selected anchor images as references for subsequent assets; supply references explicitly rather than relying on the generator remembering prior work.
5. Generate one distinct asset per tool call. Do not generate the whole catalog on one contact sheet; slicing and maintaining consistent footprints would add avoidable rework.
6. Generate Night first; derive Day by editing the same scene with architecture, framing and terrain preserved.
7. Review each wave before moving on. Iterate on one specific problem at a time.
8. Preserve the raw outputs and prompts; copy selected final assets into the project. Keep old variants rather than overwriting them silently.

Suggested project locations when generation begins:

```text
art/source/                 # original generated candidates and reference masters
art/prompts/                # exact prompt per asset and iteration notes
public/assets/buildings/   # dark_citadel.png, blood_font.png, etc.
public/assets/units/       # zombie.png, skeleton_warrior.png, etc.
public/assets/backgrounds/ # lair-night.png, lair-day.png
```

Use definition IDs for final filenames. Replace image references only after selected outputs are ready. Local project assets avoid depending on the old bucket. Preserve current component sizes, navigation and layouts.

## First prompt — Black Citadel

```text
Use case: stylized-concept
Asset type: transparent building illustration for Nocturnal Dominion
Primary request: Black Citadel, the seat of a vampire ruler's power, a monolith of obsidian and bone.
Style/medium: crisp gothic pixel art with clearly defined pixel clusters.
Composition/framing: isolated complete building in isometric three-quarter view, centered on a compact ground footprint, clear silhouette, generous transparent margin; readable as a 64-pixel map marker.
Materials/textures: obsidian masonry, bone architectural details, iron and restrained blood-red accents.
Constraints: genuine transparent background; no text, border, UI frame or watermark; no cropped towers; avoid painterly blur and smooth photorealistic rendering.
```

Lighting and palette must be fixed after this first candidate is selected. Do not describe the result as an exact reconstruction without original reference art.

## Second prompt — Blood Font

```text
Use case: stylized-concept
Asset type: transparent building illustration for Nocturnal Dominion
Input images: Image 1 is the selected Black Citadel, used only as the style, camera and palette reference.
Primary request: Blood Font, a gothic structure drawing blood from a bleeding fissure in the earth into a stone reservoir, matching the game's lore: "The earth bleeds for those who know where to cut."
Style/medium: match Image 1's pixel clusters, outline weight, materials and lighting.
Composition/framing: same isometric three-quarter view and ground plane; one isolated structure, centered, complete, compact footprint and transparent margin; recognizable at 40–64 pixels.
Constraints: genuine transparent background; blood and bone details remain subordinate to the readable silhouette; no text, UI frame, watermark or cropped structure; do not copy the Citadel's shape.
```

## Complete asset queue

### Originally referenced buildings — 20

`dark_citadel`, `blood_font`, `human_pen`, `feeding_pit`, `slave_quarters`, `crimson_reservoir`, `soul_conduit`, `graveyard`, `quarry`, `bone_carver`, `catacomb_complex`, `blood_forge`, `obsidian_smelter`, `necrotic_armory`, `vampire_manor`, `spire_of_wailing`, `dueling_grounds`, `blood_altar`, `alchemy_wing`, `void_rift`.

### Building placeholders — 21

`blood_silo`, `ossuary`, `soul_cairn`, `treasury`, `warehouse`, `armory_storage`, `crimson_vault`, `spirit_tower`, `fortified_depot`, `dimensional_pocket`, `throne_of_night`, `bone_bowyer`, `sanguine_fletcher`, `cursed_library`, `hall_of_lords`, `necromancy_sanctum`, `whispering_totem`, `shadow_siphon`, `blood_tax_office`, `cultist_lodge`, `shadow_market`.

### Unit portraits — 28

- Undead/vampire: `zombie`, `rotting_hulk`, `skeleton_warrior`, `skeleton_archer`, `skeleton_champion`, `spectre`, `banshee`, `blood_knight`, `vampire_marksman`, `sanguine_lord`, `lich`, `ancient_lich`, `bone_dragon`, `dracolich`, `vampire_lord_hero`.
- Mercenaries: `sellsword`, `heavy_arbalest`, `cultist_warlock`.
- Human opponents: `peasant_militia`, `town_guard`, `crossbowman`, `battle_priest`, `crusader`, `inquisitor`, `witch_hunter`, `bombard_cannon`, `vampire_hunter`, `seraphim`.

### Lair backgrounds — 2

Night and Day, matching the same citadel scene.

## Completion criteria

- Every selected image has a preserved source, exact prompt and stable project path.
- Buildings share an isometric camera and read at existing thumbnail/map sizes.
- Backgrounds preserve the same scene and remain useful under cover-cropping and overlays.
- Portraits remain distinct at existing square display sizes.
- Local references replace missing originals without changing the UI layout.
- Browser automation and test suites require Boris's specific approval. No such runs were performed for this plan.
