# Nocturnal Dominion — complete building preview set

41 PNG previews, one per building ID in types/buildings.ts. Generated 18 October 2026 using the built-in imagegen tool.

## Contents
- index.html: local gallery with name search, palette filter, compact overview, light/dark image backdrops, and 40/64/96px samples.
- manifest.json: all 41 building IDs, source output paths, and the game's definitions. New generation prompts are included and also saved under prompts/.
- file-checks.json: decoded PNG dimensions and four-corner alpha values.
- prompts/: 34 exact new generation prompts. Seven earlier previews are retained; their original source paths are preserved in the manifest.

## Scope and review
- Covers buildings only. No unit portraits or day/night backgrounds were generated in this pass.
- Seven existing previews retained: Black Citadel, Blood Font, Human Pen, Feeding Pit, Graveyard, Obsidian Quarry, Blood Silo.
- Remaining 34 buildings generated individually. Later batches submitted five distinct requests together.
- The newer prompts include source descriptions, inputs, outputs, unit production, and storage roles.
- Main materials: black obsidian and dark iron, strong blood red; blue ghosts for spirit buildings and purple for advanced magic. Bone storage/crafting and skeleton raising retain functional bone details.
- Every delivered image was inspected in its generation output for subject, function, silhouette, palette and framing. These remain candidates for Boris's visual review.
- 41 files decoded successfully; 41 unique IDs match all 41 source definitions. All four corners of every file have alpha <= 1/255. Six files have faint 1/255 alpha at one or two corners.
- Pixel density, padding and apparent scale vary among generated masters; exact source pixel grids are not guaranteed. The gallery provides small-size comparisons; actual in-game readability is not yet verified.
- Browser security policy prevented automated inspection of the local gallery. The HTML is saved and can be opened manually.
- Building art is now installed under public/assets/buildings/ and all 41 definitions in types/buildings.ts use those local images. Earlier/rejected generations remain separate.
- Integration check: all 41 public PNGs match their selected source hashes, are included in the production build, and return HTTP 200 with image/png from the live game server. Build passed. The live Blood Font inspector was visually inspected; its image decoded successfully and the browser console had no errors. Other building screens were not exhaustively clicked through. Type-checking reports icon-prop errors in untouched files; there is no lint script.

