# Handoff: check the real-size battles on screen (for the Nocturnal Dominion Specialist)

From: Claude Code session, 2026-11-29. Asked by Boris: "hand over to OpenMausBots that can install it on their own Virtual Machine and test in own browser, they have ffmpeg that can record and get as frames grid for inspection."

## The situation in three lines

1. On 2026-11-28 a new battle mode was built on branch `feature/host-in-lines`: armies at their real size, deployment by hand, turned fronts, breathing spacing, per-regiment morale, no clock. Nobody ever saw it on screen (the Claude browser pane was hidden all session).
2. Boris saw it and said: "battle system now looks totally broken, it was much better behaving after last changes we did for balancing." It is now switched OFF for campaign battles (commit `6426164`). What exactly looked broken is NOT known.
3. Your job: record both versions in your own browser, find what looks broken, and report with frame grids. Diagnose only. Do not fix, merge or push anything.

## Get the code onto your VM

- Repo on BV24: `C:\Users\Boris\Code\Personal\nocturnal-dominion` (GitHub `rankor24/nocturnal-dominion` does NOT have this branch; it was never pushed).
- Git bundle with `main` and `feature/host-in-lines`: `C:\Users\Boris\.claude\work\nd-handoff\2026-11-29-host-in-lines.bundle` (374 MB, art history included).
  - `git clone -b feature/host-in-lines <bundle> nd-check && cd nd-check && npm install && npm run dev -- --port 3021`
  - Needs WebGL2 in the browser (the battles are drawn on a MapLibre 3D map). Map tiles come from the internet (OpenFreeMap); Riga buildings and terrain are in `public/`.
- Never use Boris's own saved game. Everything below runs without one.

## What to record

| # | Page | How | What it shows |
|---|---|---|---|
| A | `http://localhost:3021/?mapbattle=1` | Test bench. Pick army and place, graphics setting, press **Fight**, try speeds 1x to 32x. DevTools: `__hostBattle.state()`, `__hostBattle.fight()`, `__hostBattle.setQuality('MEDIUM')`, `__hostBattle.setPreset(n)`, `__hostBattle.setSpot(n)` | The real-size engine on real Riga ground, armies 25,000 to 500,000 a side. Always real size. |
| B | `http://localhost:3021/?realhost` then New Dominion, take a territory from the map | The campaign battle screen with real size switched on: choose field, confirm, then the tray (pick pieces, drag on the ground to draw a front, Split, Merge), START | What Boris most likely saw. |
| C | `http://localhost:3021/` (no flag), same campaign flow | Real size off: the old fixed-size battles Boris liked | The good reference. |

Record each with ffmpeg (deployment, the march, first contact, mid-fight, the end), then make frame grids (for example one frame every 2 s, 4x4 tiles). Use the same army and territory for B and C where you can. Do it at graphics MEDIUM (Boris's saved setting) and once at HIGH.

## Suspects (calculated or read in the code, NOT seen; confirm or rule out each)

1. Sparse dots. At real size an army covers far more ground with the same number of dots. Calculated with the game's layout code: 285,000 men on MEDIUM draws the biggest blocks with dots 6.9 m apart, each 3.8 m wide (HIGH 4.0 m / 2.2 m, ULTRA 2.2 m / 1.2 m). Old blocks: about 1 m apart. Likely reads as confetti, not a mass.
2. Empty field at deployment: the player's army is not on the field until every piece is placed by hand (by design, Boris's choice), so the screen may look like the army vanished.
3. Huge field: the suggested field for 285,000 men is 1,552 x 991 m, so soldiers are tiny on screen.
4. Turning and pushing blocks: dots re-slotting when a block turns or its files squeeze may look jittery or teleporting.
5. Per-regiment routs: single pieces running off mid-battle may look like units vanishing.
6. Anything else you see: dots off the field, blocks overlapping, dots on buildings or water, armies never meeting, frame stutter, console errors.

## Report back

One file `docs/reviews/2026-11-29-real-size-battle-check.md` in your copy (send it to Boris; do not commit into Boris's repo):
- One line first: what looks broken, in Boris's words where possible.
- Frame grids for A, B, C side by side, each labelled with army, place, setting, battle time.
- Each suspect above: confirmed / ruled out / not tested, with the frame that shows it.
- Console errors and frame time (the test bench shows "frame ms" and "battle tick ms").
- No fixes. Boris decides what happens next.

## Code map, if you need it

- Switch: `lib/battle/host.ts` `REAL_HOST_DEFAULT` (now `false`). Real-size layout: `host.ts` `realLayout`, `spacingOf`. Pieces, Split, Merge: `lib/battle/pieces.ts`. Tray: `components/battle/DeployTray.tsx`. Drawing on the map: `components/battle/MapBattleView.tsx`, `lib/battle/mapBattleLayer.ts`. Rules: `lib/battle/live.ts` (real-size parts: `fighters`, `realMoraleAndPush`, `realEnd`), `lib/battle/formations.ts` (`turnToward`, `fitRealToGround`, `breathe`, `heldBehind`).
- What was built and measured headless: `docs/perf/RESULTS-2026-11-28-host-in-lines.md`. The plan: `docs/plans/2026-11-28-show-the-whole-host_v3.md`.
