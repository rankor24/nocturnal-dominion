# Court faction portraits

Seven original faction representatives generated with built-in imagegen on 19 October 2026, following the approved army rendering and docs/plans/2026-10-19-court-portraits-design.md.

All seven are installed in public/assets/factions and mapped by faction ID in types/factions.ts. CourtTab displays circular 64px portraits with the existing faction emblem retained as a small badge. The original icon remains underneath as a load-error fallback. Artwork is separate from saved faction data, so existing saves gain the portraits without migration.

## Inventory

| File | Faction identity |
|---|---|
| house_dracul.png | White-haired martial vampire patriarch, obsidian plate and red command mantle |
| house_lilitu.png | Vampire court diplomat in crimson velvet and lace, wine goblet and ruby jewelry |
| house_necros.png | Bald vampire void scholar, geometric robes, forbidden codex and violet crystal |
| peasant_villages.png | Anxious human village elder in rough wool with household key |
| church_inquisition.png | Bald human cardinal-inquisitor in ivory and red, judicial book and candlelight |
| merchant_guild.png | Prosperous human guild matriarch, navy velvet, gold coin and ledger |
| vampire_hunters.png | Scarred human order marshal, tied-back grey hair, silver insignia and crossbow bolt |

These are visual faction representatives, not newly added named characters or game mechanics. The player faction remains excluded from Court as before.

## Review and evidence

- Every full-size output was visually inspected for identity, anatomy, clothing, props, framing and palette. The originals are square 1254 x 1254 PNGs with seven distinct hashes.
- All seven circular portraits were visually inspected in the actual Court page through the built-in browser, including the lower Merchant Guild and Van Helsing Order rows. Portraits retain readable faces and clear faction differences at the actual 64px size.
- The Merchant Guild card was expanded and collapsed; diplomatic channels and local-domain controls remain present. No intrigue actions were submitted.
- The built-in browser observed all seven faction image resources. A fresh reload and Court visit produced no new console errors. All seven URLs returned HTTP 200 image/png.
- The build passed. Source, public and production-build files match by SHA-256. No lint script is configured. No new tests were added for this art-only wiring change. The icon fallback is implemented but was not deliberately forced during browser verification.
- in-game-court-top.png and in-game-court-bottom.png show the installed portraits. index.html provides full portraits and circular samples at 48, 64 and 128 pixels; the 48 and 128 samples are provided for review, while runtime acceptance was checked at 64px.

manifest.json preserves exact prompts, original generated paths and faction source descriptions. prompts/ contains readable prompt files; records/ contains per-image generation receipts. file-checks.json and http-checks.json preserve validation results.
