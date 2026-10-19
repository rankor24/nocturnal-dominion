# Dominion desktop/mobile variants and dark background proposal

Five new native images were generated with built-in imagegen on 19 October 2026: desktop day/night, mobile day/night, and a near-black leather/glyph texture. Each night image is an illumination edit of its corresponding day image. The original accepted ultrawide game banners are preserved and remain installed.

## Exports

| Asset | 4K export | 2K export | Native generated image |
|---|---|---|---|
| Desktop day and night, 16:9 | 3840 x 2160 | 2048 x 1152 | 1672 x 941 |
| Mobile day and night, 9:16 | 2160 x 3840 | 1152 x 2048 | 941 x 1672 |
| Leather/glyph background | 4096 x 4096 | 2048 x 2048 | 1254 x 1254 |

The exact-size scene exports are ComfyUI model upscales, not native 4K generation. User authorization to use local processing/ComfyUI was explicit. The scene workflow uses the installed 4x-UltraSharp model followed by Lanczos sizing to an exact aspect ratio; the 2K files are derived from the 4K master. The tiny native aspect-ratio discrepancy is center-cropped during exact sizing. The texture uses a gentle bicubic resize in ComfyUI to retain its low contrast rather than amplify grain or redraw symbols.

## Preview

Open index.html through the local game server at /art/dominion-variants/index.html, or open the saved HTML locally. Day/Night switches both scene previews and all relevant download links. The background proposal includes Plain black / Dark leather + glyphs comparison and a 0–100 percent strength slider; the recommended preview starts at 55 percent.

The background sample is a static Dominion layout using existing game art, not a modified game page. It uses the already-installed ultrawide banner to show the texture behind the existing style of interface. The new 16:9 and 9:16 scenes are intended as full scene assets. No live game code, layout or theme was changed.

The dark material is nearly black worn leather, fine scratches, faint occult/alchemical etchings around the perimeter and muted oxblood traces. The center stays quieter. It is shown with cover sizing; seamless repetition has not been validated.

## Quality review and verification

- A single desktop upscale was compared against plain Lanczos resizing at matching 768 x 768 crops and at full scene scale before batching. The selected result preserves the scene layout and gives crisper masonry and spire edges. The comparison crops are saved under comparison/ and exposed in the preview.
- Every generated native image and every 4K export was visually inspected. The 2K desktop/mobile exports were inspected in the built-in browser day/night previews. The texture was inspected at native, 2K and 4K sizes. Native files remain available for comparison.
- file-checks.json records all 15 image dimensions, byte sizes and SHA-256 hashes; every export was decoded and its exact requested dimensions checked.
- Built-in browser checks cover day/night scene and download-link switching, the plain-black comparison, texture mode and strength adjustment. Console and loaded-resource checks are recorded in browser-verification.json. Screenshots record the proposal.
- The game build passed. No lint script is configured. No new implementation-mirroring tests were added for the art/preview-only change.

## Provenance

manifest.json and prompts/ preserve the exact imagegen prompts and generated source paths. records/ preserves per-generation receipts. comfyui/ contains the actual API workflows, submission IDs, success histories and model provenance including SHA-256. These were local ComfyUI executions with no new packages or models installed. ComfyUI was started headlessly with custom nodes disabled; an optional database initialization warning did not prevent any of the five successful workflows.

The Riga-inspired landscape uses compressed fictional Baltic geography, not a geographic reconstruction.
