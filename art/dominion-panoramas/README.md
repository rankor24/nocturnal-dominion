# Dominion panoramas

The Dark Citadel's day/night header now uses two local 2172 x 724 PNGs in public/assets/dominion. Both were created with built-in imagegen; exact prompts and original generated file paths are preserved in prompts/ and manifest.json.

- Day: high aerial view of the obsidian Gothic citadel, crimson waterways and surrounding dominion, nearby forest, a distant Riga-inspired skyline and river, with a thin Baltic sea on the horizon.
- Night: an illumination edit of the day image, preserving the camera, layout and architecture, with blue moonlight and crimson windows, waterfalls and reflections.
- This is compressed fictional Baltic geography, not a map or a literal recreation of Riga.
- Existing header size, title shortcut, building status strip, category tabs and local-clock cycle are retained. Night remains 18:00–06:00. The image is anchored at 65% horizontally and at the top to retain the spires in the shallow banner crop.

Verification: both PNGs decode at matching dimensions, appear in the production build and return HTTP 200 image/png. The night header was visually checked in the actual game at two available window widths, as was the title's legibility. in-game-header.png and in-game-night.png record the final game view. The full day image was visually inspected; the live clock was not changed to force daytime. A fresh game reload produced no new console errors. The earlier development session had a React duplicate-createRoot warning; it did not recur after the reload.

Court portraits are planned separately in docs/plans/2026-10-19-court-portraits-design.md. No Court portraits have been generated in this pass.
