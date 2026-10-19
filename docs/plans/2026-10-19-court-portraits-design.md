# Court faction portrait render plan

Source: `store/factionStore.ts: INITIAL_FACTIONS`, `types/factions.ts`, and `components/CourtTab.tsx`. The Court displays seven non-player factions; the player's Dark Lord is filtered out.

## Recommended format

One original faction representative per faction, using the approved army portraits' gritty Gothic rendering. These are proposed visual identities, not existing named leaders. A face communicates diplomacy more clearly than a coat of arms; retain each existing faction emblem as a small overlay. Alternative: heraldic emblems only (less personality), or multiple-person faction scenes (less readable at Court icon size).

Square opaque portrait, head and shoulders, strong face in the central 60 percent, signature garment and one symbolic prop. Check circular crops at 48 and 64 pixels and larger 256 pixel previews. No captions, baked-in frames or text. Red vampire accents, purple forbidden magic, warm ivory/gold faith; no green. Human representatives remain visibly alive.

## Complete inventory and proposed designs

| Faction ID / name | Actual source identity | Proposed portrait | Distinction |
|---|---|---|---|
| HOUSE_DRACUL / House Dracul | Ancient warmongers; strength above all; Aggressive, Martial | Ancient male vampire warlord, severe weathered face, close-cropped white hair, blood-red command mantle, obsidian ceremonial plate, sword pommel | Broad armored silhouette, crimson war banner, harsh red light |
| HOUSE_LILITU / House Lilitu | Seduction and intrigue; prefer puppets to corpses; Deceptive, Hedonistic | Adult female vampire court diplomat, calculating direct gaze, black lace and crimson velvet, refined jewelry, red-wine goblet and discreet signet | Courtly elegance and controlled smile, no armor, no weapon |
| HOUSE_NECROS / House Necros | Scholars of the Void; souls and forbidden crystals; Mystic, Cold | Androgynous ancient vampire scholar, gaunt pale living face, geometric black ceremonial robes, violet crystal in a skeletal metal cage, closed forbidden codex | Angular high collar, purple crystal light; not a repeat of the skeletal Lich |
| PEASANT_VILLAGES / Local Villages | Fearful, Numerous; vulnerable to vampire intimidation | Older human village elder, lined anxious face, simple linen coif and rough brown wool, worn household key, dark village windows behind | Unarmored, humble, tired; no blood magic or military equipment |
| CHURCH_INQUISITION / The Inquisition | Fire and faith; Fanatic, Dangerous | Severe male human cardinal-inquisitor, shaved head, ivory-and-red vestments, heavy gold seal, candle-lit judicial book | Religious authority rather than the army inquisitor's battlefield torch |
| MERCHANT_GUILD / Merchant Guild | Trade with devils for coin; Greedy, Resourceful | Prosperous older human guild matriarch, shrewd expression, dark navy velvet, gold chain, rings, sealed ledger and coin | Wealth and negotiation, no armor, no wizard staff |
| VAMPIRE_HUNTERS / Van Helsing Order | Professional slayers; scale with corruption; Deadly, Relentless | Scarred adult female human order marshal, tied-back grey hair, severe black travel coat, silver insignia, crossbow bolt and sealed hunter dossier | Disciplined commander, no broad-brim witch-hunter hat, distinct from the existing male Legendary Hunter |

## Batch order

1. Five distinct images: Dracul, Lilitu, Necros, Local Villages, Inquisition.
2. Two distinct images: Merchant Guild, Van Helsing Order.
3. Inspect every output at full size and circular Court size. Reject cloned faces, repeated army poses, weak identities or unreadable props. Keep current accepted army art unchanged.

Use the approved Blood Knight portrait as rendering reference for the vampire houses, Battle Priest for Inquisition, Sellsword for human material/skin rendering. Reference rendering and materials only, explicitly change face, pose and clothing. Do not use an existing army portrait as the faction's final image.

## Reusable prompt skeleton

Create one square original dark-fantasy diplomacy portrait for Nocturnal Dominion, matching the approved reference's gritty detailed rendering and dramatic lighting. Head and shoulders, central readable face, opaque dark background; safe circular crop at 48 pixels. Reference is rendering-only, not the same identity or pose. No text, border, UI or green. Faction: [ID and name]. Canonical source description and traits: [exact source]. Proposed representative and symbolism: [row above]. Make a faction leader/envoy, not another combat troop. One character, one clear signature prop.

## Wiring implemented

An ID-keyed portrait lookup next to faction definitions supplies the art without changing saved faction state. Existing saves gain portraits without migration. The Court header's emblem area now displays a 64px portrait plus retained emblem badge; faction names, relations, status badges, descriptions, intrigue controls and territory lists remain intact. The original icon is retained underneath as a load-error fallback.

Acceptance: seven visibly distinct faction identities; intact circular faces; no duplicated army character; readable status and action controls; all local image paths load; all diplomacy behavior unchanged.

Status: all seven portraits rendered with built-in imagegen and installed on 19 October 2026. Full outputs and actual in-game circular crops were inspected. Build passed; all seven public and production files match the originals. See art/court-portraits-v1/README.md for evidence and verification limits.
