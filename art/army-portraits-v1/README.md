# Army portraits — complete roster

All 28 unit portraits are saved: 15 undead, 10 human and 3 mercenary units. The original five portraits approved by Boris are preserved; the remaining 23 were generated with the built-in imagegen tool on 19 October 2026, using the approved art as rendering references.

- Portraits are opaque square upper-body compositions for existing object-cover unit images.
- Roles, descriptions, stats and abilities came from types/units.ts. All 28 definitions are saved in unit-inventory.json.
- Palette follows Boris's direction: red vampire/undead accents, icy-blue spirits, purple dark magic, no green.
- This pass leans toward gritty realism; it is not a pixel-art portrait pass.
- Every new output was visually inspected at generation size for unit identity, equipment, palette and framing. File checks confirm 28 distinct, decodable, square PNGs and a saved prompt for every unit. See file-checks.json for dimensions, file sizes and SHA-256 hashes.
- index.html provides all 28 full images, faction filters and 24/40/80px samples. The first-five version was browser-checked previously. Built-in browser access to the expanded gallery was rejected by its URL policy on 19 October, so the expanded gallery's runtime and game-size visual acceptance remain unverified.
- All 28 portraits are installed under public/assets/units and mapped by unit ID in types/units.ts. This includes every undead, human and mercenary definition. Existing recruitment, army and map-defense image consumers share that mapping.
- Recruitment portraits were inspected in the actual game through the built-in browser after installation; in-game-army.png records that view. All 28 installed files match the source art and the production build by hash; integration-checks.json records the checks. HTTP checks for all 28 portraits and the two Dominion panoramas returned 200 image/png. No battle was started solely to check portraits.
- manifest.json and prompts/ preserve exact prompts and generated source paths. records/ contains the 23 new per-unit generation receipts, saved individually so an interrupted batch can be recovered.
- Requested reference direction: Heroes of Might and Magic V and Total War Warhammer Vampire Counts. The official Total War roster was consulted for its undead/aristocratic atmosphere: https://wiki.totalwar.com/w/Vampire_Counts_Army_Roster . No existing game artwork was used as an image input or copied as a character.

Generated 18–19 October 2026. The game build passed after this generation pass. No lint command is configured in package.json. No gameplay or unit-stat changes were made.

