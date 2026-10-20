# UI polish proposal — Nocturnal Dominion

Date: 2026-10-19. Status: proposal only, nothing implemented. Screenshots in `docs/ui/`.

Brief from Boris: "Propose a UI update, like the current theme, we just need polishing." The dark vampire look, the fonts, the layout and every panel, button and setting stay. This is a polish pass: spacing, alignment, legibility, consistent components, number formatting, states, phone width.

## Verdict in three lines

1. The theme is right and most screens already look the part. The biggest polish gains are not taste calls but **five mechanical defects** that make the game look rougher than it is: light-grey borders on every card, red scrollbar bars under strips, a research panel that pushes its own Start button off the screen, floating buttons that cover the resource numbers, and modals clipped by the bottom nav.
2. Most of those come from **one root cause**: colour tokens and helper classes that the code uses but the theme never defines (Tailwind is loaded from a CDN with an inline config, so a missing class fails silently).
3. After the defects, the remaining work is consistency: one number format, one modal recipe, one button recipe, readable text sizes on a phone, and a battle HUD that fits a phone screen.

## How I checked

- Read `index.html` (theme config), `App.tsx`, every tab, every modal and the battle HUD components.
- Ran the dev server, seeded a mid-game save (citadel, two outposts, 195k army, 59 territories), and screenshotted every main screen at **1024×768** and at **375×812 (Android phone)**.
- Probed computed styles in the browser to confirm which classes render and which do nothing.
- Console: only the known noise (Tailwind CDN warning, React DevTools hint). No runtime errors on any screen.

Scale note for the screenshots: desktop images are 800×600 views of a 1024×768 window; phone images are scaled views of a 375×812 window.

## Findings, ranked by effect on play

Severity: **D** = defect (wrong, not a matter of taste), **C** = consistency, **T** = taste.

### D1. Two border colours used 93 times do not exist → light grey outlines everywhere

- Evidence: computed style of any `border-void-700` element is `rgb(229,231,235)` (Tailwind's default light grey). `border-void-600` same. The theme only defines `void-800/900/950` ([index.html:21](../../index.html)).
- Usage: `void-700` 78 times, `void-600` 15 times across all components (cards, modal frames, +/- buttons, Cancel button, battle log drawer, stack card).
- Visible in: [02-desktop-lair.jpg](../ui/02-desktop-lair.jpg) (Black Citadel card), [09-desktop-court.jpg](../ui/09-desktop-court.jpg) (every faction card), [11-desktop-settings.jpg](../ui/11-desktop-settings.jpg) (modal frame, Close), [13-desktop-reset.jpg](../ui/13-desktop-reset.jpg) (Cancel).
- Effect: the "dark gothic" surfaces get a bright office-UI outline. Fixing the two tokens changes 93 places at once with zero component edits.

### D2. Helper classes that do nothing: `no-scrollbar`, `animate-in`/`fade-in`/`slide-in-*`, `pb-safe`, `drop-shadow-red`, `mask-fade-sides`, `scrollbar-thin`

- Evidence: none of these has a CSS rule (probed in the browser). The global scrollbar style in `index.html` (8 px, blood-red thumb) therefore paints a **red bar under every horizontal strip**: secondary resources, Lair category tabs, Army recruit cards. See [02-desktop-lair.jpg](../ui/02-desktop-lair.jpg), [06-desktop-army.jpg](../ui/06-desktop-army.jpg), [30-phone-lair.jpg](../ui/30-phone-lair.jpg).
- `animate-in fade-in` is on 11 panels and modals (reset dialog, settings, log, research detail, court expand, build drawer detail) and none of them animates. `pb-safe` on the nav means no safe-area padding on Android gesture bars. `drop-shadow-red` on the NOCTURNAL title does nothing.

### D3. Research detail panel pushes the tree and its own button off screen

- Evidence: select "Basic Logistics" (6 unlock cards). Measured: tree area height **0 px**, "START RESEARCH / INSUFFICIENT RESOURCES" button at y 744–785 in a 768 px window, i.e. hidden under the nav. [05-desktop-library-selected.jpg](../ui/05-desktop-library-selected.jpg), [32-phone-library-selected.jpg](../ui/32-phone-library-selected.jpg).
- Cause: the panel has `min-h-[240px]` and no max height or inner scroll ([ResearchTab.tsx:173](../../components/ResearchTab.tsx)), inside a column that is `overflow-hidden`.
- Effect: on a phone, any tech with 3+ grants cannot be started without zooming out. This is the one finding that blocks play.

### D4. Floating gear / grimoire / skull buttons cover the resource numbers

- `fixed top-[70px] right-2 z-[1000]` ([App.tsx:60](../../App.tsx)) sits on the Influence column and on the secondary strip. On the phone they hide the Influence value and the Essence chip entirely: [30-phone-lair.jpg](../ui/30-phone-lair.jpg). They also ride on top of the building inspector modal: [03-desktop-inspector.jpg](../ui/03-desktop-inspector.jpg).

### D5. Modals clipped by the bottom nav

- The building inspector is `absolute inset-0` inside the tab area, but sized `max-h-[90vh]` against the whole viewport ([BuildingInspector.tsx:579–580](../../components/BuildingInspector.tsx)). Its footer (Upgrade Citadel, Pause, Relocate, Destroy) is cut off at 768 px and on the phone: [03-desktop-inspector.jpg](../ui/03-desktop-inspector.jpg), [31-phone-inspector.jpg](../ui/31-phone-inspector.jpg).
- Settings: the footnote under Graphics Quality is truncated at desktop height ([11-desktop-settings.jpg](../ui/11-desktop-settings.jpg)); the content scrollbar renders as a solid red stripe the full height of the modal.

### D6. Header takes a quarter of the desktop screen and half of the phone screen

- Title row + 5 primary resources + secondary strip = **190 px** at 1024×768; add the 25 vh citadel picture and the Lair building grid starts at 56 % of the screen height. On the phone the grid starts at 57 % and shows one row. [30-phone-lair.jpg](../ui/30-phone-lair.jpg).
- Not a bug, but the single biggest legibility lever on a phone, and most of it is padding and the redundant per-cell cap bar + rate line.

### C1. Numbers are formatted four different ways

| Where | Example | Code |
|---|---|---|
| Resource header, army cards | `6.0k`, `6.00M`, and `0.00` for blood | `formatResource` (2 decimals under 10) |
| Battle HUD + results | `195,000 Units`, `−9,961` | `toLocaleString` |
| Mercs gold, citadel upgrade, Expand Dominion, Court costs | `6000`, `8000`, `20000`, `1000` | raw numbers |
| Recruit buttons | `x1k`, `x10k`, `x100k` | ad-hoc in `ArmyTab.tsx` |

- A blood stock of `0.00` in the header reads like a bug ([05-desktop-library-selected.jpg](../ui/05-desktop-library-selected.jpg)).
- Results card showed **negative casualties** (`−9,961 / 195,000`, Rotting Zombie `130,000 / 120,000`) because a recruitment order finished mid-battle and joined the stack ([20-desktop-battle-victory.jpg](../ui/20-desktop-battle-victory.jpg)). The cause is in the store (out of scope here); the card should still clamp at zero.

### C2. Three-letter resource codes

- `BLO`, `INF`, `GOL`, `Conc. Ess.` in the build drawer and on the phone research cost chips ([16-desktop-build-drawer-expanded.jpg](../ui/16-desktop-build-drawer-expanded.jpg)); the icon is right there, the code adds nothing.

### C3. Two building lists, two looks, two orders

- Lair grid shows building art; the map build drawer shows the same generic castle icon for every building ([15-desktop-build-drawer.jpg](../ui/15-desktop-build-drawer.jpg) vs [02-desktop-lair.jpg](../ui/02-desktop-lair.jpg)). Category order differs: Lair puts Storage second, the drawer puts it last ([LairTab.tsx:27](../../components/LairTab.tsx), [MapTab.tsx:20](../../components/MapTab.tsx)).

### C4. Six modal headers, six styles

- Settings: Roboto bold uppercase grey. Log: mono uppercase red. Reset / Offline: gothic red. Inspector: gothic white. Build drawer: gothic red 2xl. Territory drawer: gothic grey. Close buttons are a text `✕` in five sizes and colours, some with a 20 px tap area (Army equip modal). No modal closes on Escape or on backdrop tap.

### C5. Text below 11 px on a phone

- `text-[9px]` is used 59 times and `text-[8px]` 5 times, mostly for costs and labels that the player needs to read: Court action buttons, raid costs, stat labels ([35-phone-court-expanded.jpg](../ui/35-phone-court-expanded.jpg)). Category tabs are 29 px tall; inspector quick buttons about 22 px. Android guidance is 48 dp targets and 12 sp minimum text.

### C6. Interaction states

- No `focus-visible` style anywhere; pressed feedback (`active:scale-95`) on 13 of roughly 120 buttons; `transition-all` on 35 elements (animates everything, including layout). Disabled buttons use four different recipes (opacity-50, opacity-30, grey text, red text).
- The toast ([App.tsx:113](../../App.tsx)) blinks (`animate-pulse`), sits over the resource strip at `top-36`, and a new message replaces the previous one mid-read ("GPS Access Denied" over the Void Crystals cell in [14-desktop-map.jpg](../ui/14-desktop-map.jpg)).

### C7. Battle HUD on a phone

- Control pills wrap to three rows and the Log pill sits on the map attribution line ([39-phone-battle-deployment.jpg](../ui/39-phone-battle-deployment.jpg)). The log drawer is 320 px wide on a 375 px screen and hides the whole battlefield ([40-phone-battle-log-drawer.jpg](../ui/40-phone-battle-log-drawer.jpg)); it also stays open behind the results. On desktop the attribution text shows through between the pills ([18-desktop-battle-deployment.jpg](../ui/18-desktop-battle-deployment.jpg)). Results card numbers wrap on the phone ([41-phone-battle-victory.jpg](../ui/41-phone-battle-victory.jpg)).

### T1. Taste items (only if Boris wants them)

- Tech tree nodes are icon-only; names appear only after a click. A name under each node at desktop width, or a hover tooltip, would help, but it changes the tree's look.
- Player red (#ef4444) and House Dracul red (#7f1d1d) are near-identical in the battle HUD ([18-desktop-battle-deployment.jpg](../ui/18-desktop-battle-deployment.jpg)). Changing a faction colour is a data edit in `types/factions.ts`, so it is Boris's call.
- The research background texture is fetched from transparenttextures.com; offline on Android it silently disappears. A local copy or a CSS pattern keeps the look.

## Proposal: five polish packages

Each package is independent, keeps every feature, and can be verified on its own. Sizes are files and rough line counts, not time.

### 1. Theme tokens and helper classes (the root-cause fix)

What changes: add the missing colours (`void-600`, `void-700`, plus `void-500` for hover) to the inline Tailwind config; define `no-scrollbar`, `pb-safe` (env(safe-area-inset-bottom)), `animate-in` with `fade-in` / `slide-in-from-top-*` / `slide-in-from-bottom-*` keyframes, `drop-shadow-red`, `mask-fade-sides`; make the global red scrollbar apply only to vertical lists and give horizontal strips an invisible one.

- Files: `index.html` (config + about 40 lines of CSS), `App.tsx` style block (move its scrollbar rules into index.html).
- Effect: 93 borders go dark, the red bars under strips vanish, 11 panels start fading in, Android gesture bar stops covering the nav. No component edits.
- Why this first: every later package is judged against how the surfaces look, and today they look wrong for a reason that is not design.

### 2. Header space and the floating buttons

What changes: move the gear / grimoire / skull into the title row, right of "Vampire Lord Lv.1" (same round style, same order); tighten the primary resource cells (label 10 px, value 14 px, rate 10 px, cap bar 2 px) so the row drops from 72 px to about 56 px; secondary strip keeps every chip but loses its scrollbar and gets the side fade; citadel picture 25 vh → 22 vh on phones only.

- Files: `App.tsx` header (about 30 lines), `ResourceDisplay.tsx` (about 25 lines), `LairTab.tsx` (2 lines).
- Effect: nothing covers a number any more; the Lair grid gains roughly one card row on the phone; the inspector is no longer overlaid by the floating buttons.
- Option for Boris (product call): on phones, let the secondary strip collapse to one line with a "more" chevron that expands it. All chips stay; default open or closed is the only choice.

### 3. Panels that clip, and one modal recipe

What changes:
- Building inspector becomes `fixed inset-0` against the viewport with `max-h-[90dvh]` and a z-index above the floating buttons; footer always visible.
- Research detail panel gets `max-h-[45%]` with its own scroll, so the tree keeps at least 55 % of the height and the Start button is always reachable; the empty state shrinks to one line.
- Settings content scrolls inside, footnote visible, scrollbar thin and dark.
- One shared modal shell for Settings, Log, Reset, Offline, Inspector, Equip, Build drawer, Scout drawer, Territory drawer: gothic title (red for danger, white otherwise), 40×40 px close button with the same icon, same border and glow, Escape and backdrop tap close it.

- Files: `BuildingInspector.tsx`, `ResearchTab.tsx`, `SettingsModal.tsx`, `LogModal.tsx`, `OfflineModal.tsx`, `App.tsx` (reset dialog), `ArmyTab.tsx` (equip modal), `MapTab.tsx` (two drawers), `WorldMap.tsx` (territory drawer). One new small component `components/ui/ModalShell.tsx`. About 120 lines changed, mostly class strings.

### 4. Numbers and labels

What changes: one `formatCount` helper (integers below 1 000, `12.5k`, `1.20M`; never two decimals in the header) used by the resource header, army cards, Mercs gold, citadel upgrade cost, Expand Dominion, Court costs and recruit buttons; battle HUD uses the compact form (`195k`), results list keeps exact thousands separators; casualties clamped at zero; three-letter codes replaced by icon + full name (abbreviate only below 360 px); "Conc. Essence" spelled out.

- Files: `lib/resourceUtils.ts` (+12 lines), about 12 call sites across `ResourceDisplay`, `ArmyTab`, `MercenaryTab`, `BuildingInspector`, `WorldMap`, `CourtTab`, `MapTab`, `ResearchTab`, `BattleModal`, `ArmyStrengthPanel` (about 40 lines).
- Effect: a 100k+ army reads the same everywhere, and the header never says a stock is `0.00`.

### 5. Phone battle HUD, touch sizes and states

What changes:
- Battle controls: at most two rows on phones (Retreat + Log on the first, the primary action on the second); map attribution moved above the control bar so the credit stays visible and no pill covers it; log drawer becomes a bottom sheet at 40 % height on phones (desktop unchanged) and closes when the results appear; the two army panels get `max-w-[48vw]` and a 2-line cap on phones.
- Touch and text: minimum 11 px for any text the player reads (Court actions, raid costs, chip labels), 40 px tall category tabs and quick buttons, 44 px close buttons.
- States: one button recipe in three tones (blood primary, gold, ghost) with hover, pressed (`active:scale-95` + brightness) and a red `focus-visible` ring; one disabled look (opacity-40 + no hover); `transition-colors`/`transform` instead of `transition-all`.
- Toast: slides down from the header, no blink, up to two stacked, icon by kind (info, warning, loot), 3 s each.

- Files: `BattleControls.tsx`, `BattleLogDrawer.tsx`, `ArmyStrengthPanel.tsx`, `BattleModal.tsx`, `App.tsx` (toast), `CourtTab.tsx`, `LairTab.tsx`, `BuildingInspector.tsx`; new `components/ui/Button.tsx`. About 150 lines.

### Small delights that fit the theme (optional, pick any)

- Active nav tab: thin red underline that glows, icon lifts 1 px. (`App.tsx`, 6 lines)
- Library tab shows a tiny pulsing ember while research runs; Army tab shows one while a ritual is in the queue. (`App.tsx`, 10 lines)
- Victory crown and Defeat skull get a slow 2 s glow pulse; the results card slides up after the rout animation instead of appearing. (`BattleModal.tsx`, 6 lines)
- Night / Day badge on the citadel gets a soft moon or sun glow matching its colour. (`LairTab.tsx`, 2 lines)

## Suggested order

1. Package 1 (tokens) → re-screenshot the same 9 screens, compare borders and strips.
2. Package 3 (clipping) → verify Start Research reachable on 375×812 for Basic Logistics; inspector footer visible.
3. Package 2 (header) → measure header height desktop and phone; confirm no overlap.
4. Package 4 (numbers) → grep for `toLocaleString`, raw costs; check header shows no two-decimal values.
5. Package 5 (phone battle + states) → run one raid at 375×812 and one at 1024×768; screenshot deployment, live, log, results.

Verification for every package: build + screenshots at both widths + console/network check, per the house ladder.

## Decisions for Boris (product / taste)

1. Secondary resources on phone: keep the scrolling strip as is (polished), or collapsible with all chips kept? My pick: collapsible, default open.
2. Battle numbers: compact (`195k`) in the live HUD and exact (`195,000`) in results, or exact everywhere? My pick: compact live, exact in results.
3. Tech tree names under the nodes on desktop widths? My pick: yes, 10 px grey labels, hidden below 640 px.
4. Faction colour for House Dracul (currently almost the player's red). Keep, or move to a darker crimson-brown? My pick: change; it is one line of data, but it is data, so your call.

## Noticed outside this task (not fixed, not proposed here)

- Negative casualties in results when a recruitment order completes during a battle (store sync, `battleStore` / `gameStore`).
- Stack labels overlap on the battlefield when enemy stacks are adjacent (`lib/battle/mapBattleLayer.ts`, out of scope by brief).
- Map building labels overlap when two lairs share a block (my seed placed them 60 m apart; real play is likelier to spread them).
- Tailwind from CDN in production: no purge, a 300 KB script on every load, and silent failures like D1/D2. Installing it as a PostCSS plugin would catch missing tokens at build time. Separate decision, not polish.
- Research background texture is loaded from a third-party site.

## Screenshot index

Desktop (1024×768): 01 lair fresh, 02 lair, 03 inspector, 04 library tree, 05 library selected, 06 army, 07 army hordes, 08 mercs, 09 court, 10 court expanded, 11 settings, 12 log, 13 reset, 14 map, 15 build drawer, 16 build drawer expanded, 17 territory drawer, 18 battle deployment, 19 battle live, 20 battle victory, 21 battle defeat (seed artifact, kept for the results-card layout).

Phone (375×812): 30 lair, 31 inspector, 32 library selected, 33 army, 34 army hordes, 35 court expanded, 36 court domains, 37 settings, 38 map, 39 battle deployment, 40 battle log drawer, 41 battle victory.
