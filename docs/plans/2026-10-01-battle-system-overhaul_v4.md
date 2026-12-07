# Battle System Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Project rules that override the generic skill:** no unit tests / no test runner (Boris's standing rule). Verification = typecheck + `npm run build` + Boris's own live check at the end of each phase. No Playwright or browser automation. Stage only files named in the task — the working tree has 24 uncommitted `android-native/` deletions that are **not** part of this work.

**Goal:** Make battles a real, readable fight. The outcome should depend on army composition, specials, items and deployment. The canvas should show the fight the rules actually resolved, and the player should be able to read it, pause it, speed it up and retreat from it.

**Architecture:** A pure, seeded resolver (`lib/battle/resolve.ts`) turns `(armies, deployment, seed)` into a **timeline** of short time-slices (ticks, internal only). The Zustand store *plays back* that timeline as **one continuous fight**: every 100 ms it blends counts between neighbouring ticks, so there are no visible rounds, waves or turn steps. **How fast and how bloody the fight is comes only from the armies.** Each tick plays in a fixed 100 ms with no stretching or squeezing, and stacks reach each other by distance and speed. 200 dragons against 200 peasants is over almost as soon as the dragons arrive; two evenly matched zombie hordes grind on for a long time. The canvas draws each stack as a **regiment block** (Total War, simplified to dots): blocks march on the resolver's engagements, turn to face their target, stop face to face, and thin from the front rank. Every dot just holds its slot. Rendering-side leftovers from the old optimization plan (typed grid, in-place effect compaction, corpse layer, HiDPI) land in the same pass.

**Tech Stack:** React 19, TypeScript 5.8, Vite 6, Zustand 5, Canvas 2D. No new dependencies.

> **v2 (2026-10-01):** Boris asked for one big continuous fight, not round by round. The resolver works in small internal ticks that the player never sees. Playback is continuous, with no round counter, no per-round log lines and no wave stepping. Everything else is unchanged from v1.

> **v3 (2026-10-01):** Boris: fight speed must come from the units' strengths and weaknesses, not a fixed curve ("200 dragons vs 200 peasants is obviously a fast annihilation"). Removed: the 6–30 s duration clamp, the fixed 8-tick approach, and the "no bursts" kill smoothing. Added: a fixed real-time tick (`RULES.tickMs`) and contact by distance and speed (`gapAt` / `reachOf`), so ranged units fire as soon as they're in range and melee hits only once it physically connects.

> **v4 (2026-10-01):** North star is **Total War, simplified to dots**: huge armies that hold their shape and fight *in formation*. Phase 4 is rebuilt around **regiment blocks**. Each stack is a 3:1 rectangle that marches, turns, stops face to face with its enemy, and thins from the front rank as the men behind step up. Dots only hold their slot, so the per-dot crowd physics (pressure field, grid, nearest-enemy search) is gone, and that is also what lets armies get big. Rules side: the HoMM-style swarm penalty is replaced by **formation frontage**. A melee regiment only fights with its front ranks, so huge stacks grind along a wide line instead of hitting with every man at once.

---

## Why (audit findings this plan fixes)

All of these were confirmed by reading the source on 2026-10-01.

| # | Finding | Where |
|---|---|---|
| 1 | Garrison preview on the map ≠ the army you actually fight (`generateEnemyGarrison` uses `Math.random`, called separately for preview and battle) | `components/WorldMap.tsx:59`, `store/battleStore.ts:235` |
| 2 | Outcome precomputed, then losses shown as a **straight line** over 25 s — both sides bleed at constant rate, no swings | `store/battleStore.ts:313-350` |
| 3 | Deployment has **zero** gameplay effect; target stack is uniformly random | `store/battleStore.ts:137` |
| 4 | `effectiveHp` is computed but never used by combat → Evasion, Flying, Regeneration do nothing in battle | `lib/armyUtils.ts:121`, `store/battleStore.ts:139-146` |
| 5 | `SURVIVOR` ("one always survives"), `CANNIBALIZE`, `SWARM_TACTICS` not implemented; `LAST_STAND` is a permanent ×3 defense | `lib/armyUtils.ts:53-57`, `types/units.ts` |
| 6 | Equipped hero items never affect combat | `lib/armyUtils.ts` (no item lookup) |
| 7 | Ranged units fight exactly like melee in the resolver | `store/battleStore.ts:124-155` |
| 8 | 300-round cap with both sides alive ⇒ **player wins** | `store/battleStore.ts:160` |
| 9 | Defeat sets `army = []` even when units survive; victory writes `game.army = …` by **mutating** Zustand state outside `setState` | `store/battleStore.ts:166,195` |
| 10 | No morale — every battle is to the last man, including 300k-peasant garrisons | — |
| 11 | Retreat is disabled once the fight starts; pause exists as a prop but is hard-wired `false`; combat log never receives entries; `viewingLog` toggle has no button | `components/modals/BattleModal.tsx:180,204` |
| 12 | Visual death sync **over-kills**: kill target uses total particle count × *incremental* loss ratio, so a stack at 25% strength shows 0 dots | `components/BattleCanvas.tsx:372-388` |
| 13 | Formation slots never move → disciplined units (knights, 0.88) are pulled back toward their spawn point all battle | `components/BattleCanvas.tsx:523-526` |
| 14 | Default seek is `width / 2` → both armies funnel to the centre column | `components/BattleCanvas.tsx:497` |
| 15 | Ranged dots search only 2 grid cells (≈100 px) but have 300 px range → archers never shoot during approach | `components/BattleCanvas.tsx:478-493` |
| 16 | Window resize mid-battle respawns all dots (dead ones come back) | `components/BattleCanvas.tsx:258` |
| 17 | Canvas not DPI-aware (blurry on Android/HiDPI); perf overlay always on in normal play | `components/BattleCanvas.tsx:871-881,861` |
| 18 | Per-frame allocations remain: `Record` grid + pressure objects, `.filter()` on 5 effect arrays, per-corpse `drawImage` | `components/BattleCanvas.tsx:423-463,726-838,406-412` |

## Balance changes to be aware of

- `LAST_STAND` (Bone Dragon) loses its permanent ×3 defense; it now triggers below 25% HP. Dragons get weaker until Phase 6 tuning.
- Human/mercenary-heavy sides now **rout** at heavy losses. Undead are fearless. Big human garrisons become beatable without killing every peasant.
- Melee can't reach rear-rank stacks while a front-rank stack is alive. Deployment now matters.
- The swarm penalty (`count^0.8` above 1,000) is replaced by **formation frontage**: a melee stack of N men fights with `ceil(√(3N)) × 2` of them, its front two ranks. 1,000 men → 110 fighting; 100,000 → 1,096. Huge melee armies hit much softer per man and grind for longer. Ranged and magic still fire with every rank.

---

## File map

| File | Status | Responsibility |
|---|---|---|
| `lib/battle/rng.ts` | create | Seeded RNG + string hash |
| `lib/battle/deploy.ts` | create | Rank bands, auto-deploy |
| `lib/battle/rules.ts` | create | Every tunable combat constant in one table + fearless check |
| `lib/battle/resolve.ts` | create | Pure resolver → `BattleTimeline`; targeting helpers |
| `lib/battle/types.ts` | modify | Timeline types, log type, particle fields |
| `lib/armyUtils.ts` | modify | Item bonuses, Swarm Tactics, Last Stand label |
| `store/battleStore.ts` | modify | Seeded garrison, timeline playback, pause/speed/retreat, outcome |
| `components/WorldMap.tsx` | modify | Seeded preview |
| `lib/battle/effects.ts` | rewrite | Effects container, attack emitters, update+draw, in-place compaction |
| `lib/battle/formations.ts` | create | Regiment blocks: march, face, stop at contact/range, block, slide, rout |
| `lib/battle/simulation.ts` | create | Dots hold their slot; clash-line churn; volleys |
| `lib/battle/spawn.ts` | create | Block layout (shared with deployment) + spawning |
| `lib/battle/deaths.ts` | rewrite | Kill queue; front rank falls, rear rank steps up |
| `lib/battle/corpseLayer.ts` | create | Offscreen corpse canvas |
| `lib/battle/renderCanvas2d.ts` | create | Deployment view + particle draw |
| `components/BattleCanvas.tsx` | rewrite | Orchestration only |
| `components/battle/ArmyStrengthPanel.tsx` | create | Per-stack bars + morale |
| `components/battle/BattleControls.tsx` | create | Pause / speed / finish / retreat / log |
| `components/battle/BattleLogDrawer.tsx` | create | Combat log |
| `components/battle/StackInfoCard.tsx` | create | Tap-to-inspect stack card |
| `components/modals/BattleModal.tsx` | modify | Wire new state + components, results breakdown |
| `lib/battle/balance.ts` | create | DevTools balance sampler |
| `README.md` | modify | Battle section |

`plan.md` (old optimization plan) stays untouched as history.

## Verification commands (used by every task)

Typecheck. The 52 existing `IconBaseProps` errors are a known react-icons typing issue, so they are filtered out:

```bash
npx tsc --noEmit -p . 2>&1 | grep "error TS" | grep -v "IconBaseProps"
```

Expected: **no output**.

Build:

```bash
npm run build
```

Expected: ends with `✓ built in …`.

---

## Phase 1 — Deterministic foundations

### Task 1.1: Branch and baseline

**Files:** none

- [ ] **Step 1: Create branch**

```bash
git switch -c feature/battle-overhaul
```

- [ ] **Step 2: Record baseline** — run both verification commands. Typecheck must print nothing, build must pass. If either fails before any change, stop and report.

### Task 1.2: Seeded RNG

**Files:**
- Create: `lib/battle/rng.ts`

- [ ] **Step 1: Write the module**

```ts
export type Rng = () => number;

/** FNV-1a 32-bit hash — turns ids into stable seeds. */
export const hashString = (text: string): number => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

/** mulberry32 — small, fast, good enough for gameplay rolls. Returns [0, 1). */
export const createRng = (seed: number): Rng => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Same territory + same tier ⇒ same garrison, so the map preview matches the fight. */
export const garrisonSeed = (territoryId: string, tier: number): number =>
  hashString(`${territoryId}:${tier}`);
```

- [ ] **Step 2: Typecheck** (command above). Expected: no output.

### Task 1.3: Seeded garrison + matching preview

**Files:**
- Modify: `store/battleStore.ts:49-90` (`generateEnemyGarrison`)
- Modify: `store/battleStore.ts:235` (`initBattle`)
- Modify: `components/WorldMap.tsx:57-64` (`garrisonPreview`)

- [ ] **Step 1: Make `generateEnemyGarrison` take a seed.** Add the import at the top of `store/battleStore.ts`:

```ts
import { createRng, garrisonSeed } from '../lib/battle/rng';
```

Change the signature and the two random calls:

```ts
export const generateEnemyGarrison = (faction: FactionId, tier: TerritoryTier, seed: number): ArmyStack[] => {
    const rng = createRng(seed);
    const stacks: ArmyStack[] = [];
```

```ts
    // Random variation +/- 20%
    const scale = baseMultiplier * (0.8 + rng() * 0.4);
```

```ts
            stacks.push({
                uid: `g${seed.toString(36)}-${stacks.length}`,
```

(Index-based uid: the same `defId` can appear twice, for example `witch_hunter` for Vampire Hunters at tier 3+.)

- [ ] **Step 2: Use the seed in `initBattle`.** Replace line 235:

```ts
        const enemies = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
```

- [ ] **Step 3: Use the same seed in the map preview.** In `components/WorldMap.tsx`, add the import:

```ts
import { garrisonSeed } from '../lib/battle/rng';
```

and change line 59:

```ts
      const army = generateEnemyGarrison(selectedTerritory.defendingFaction, selectedTerritory.controlTier, garrisonSeed(selectedTerritory.id, selectedTerritory.controlTier));
```

- [ ] **Step 4: Typecheck + build.** Expected: clean.

- [ ] **Step 5: Commit**

```bash
git add lib/battle/rng.ts store/battleStore.ts components/WorldMap.tsx
git commit -m "fix(battle): seed garrisons so map preview matches the fight"
```

### Task 1.4: Shared battle types

**Files:**
- Modify: `lib/battle/types.ts`
- Modify: `store/battleStore.ts:9-13`

- [ ] **Step 1: Append timeline and log types to `lib/battle/types.ts`**

```ts
import type { ArmyStack } from '../../types';

export interface CombatLogEntry {
  /** Resolver tick the event happened on. Internal only, never shown to the player. */
  tick: number;
  message: string;
  type: 'damage' | 'death' | 'heal' | 'info';
}

export type BattleEndReason = 'ANNIHILATED' | 'ROUTED' | 'STALEMATE';

export interface StackFrame {
  uid: string;
  count: number;
  totalHp: number;
}

export interface Engagement {
  attackerUid: string;
  targetUid: string;
  damage: number;
  kills: number;
}

export interface TimelineFrame {
  tick: number;
  player: StackFrame[];
  enemy: StackFrame[];
  engagements: Engagement[];
  morale: Record<Team, number>;
  log: CombatLogEntry[];
}

export interface BattleTimeline {
  seed: number;
  /** frames[0] is the starting state, before anyone acts. */
  frames: TimelineFrame[];
  winner: Team | 'NONE';
  reason: BattleEndReason;
  finalPlayer: ArmyStack[];
  finalEnemy: ArmyStack[];
}
```

Put the `import type` line at the very top of the file.

- [ ] **Step 2: Re-export the log type from the store** so existing imports keep working. Replace `store/battleStore.ts:9-13` with:

```ts
import type { CombatLogEntry } from '../lib/battle/types';
export type { CombatLogEntry } from '../lib/battle/types';
```

Then in `initBattle` (line 266) change `round: 0` to `tick: 0`. The log type's field is now `tick`.

- [ ] **Step 3: Typecheck.** Expected: no output.

### Task 1.5: Deployment ranks and auto-deploy

**Files:**
- Create: `lib/battle/deploy.ts`
- Modify: `store/battleStore.ts:239-252` (`initBattle` default positions)

- [ ] **Step 1: Write the module**

```ts
import type { ArmyStack } from '../../types';
import { getUnitRole, isUnitFlying } from './roles';
import type { Team } from './types';

export type DeployPositions = Record<string, { x: number; y: number }>;

// Normalised battlefield. Player zone y 0.55–0.95, enemy zone y 0.05–0.45.
export const PLAYER_FRONT_MAX_Y = 0.75; // player stacks above this line are front rank
export const ENEMY_FRONT_MIN_Y = 0.25;  // enemy stacks below this line are front rank

export const isFrontRank = (side: Team, pos: { x: number; y: number } | undefined): boolean => {
  if (!pos) return true;
  return side === 'PLAYER' ? pos.y < PLAYER_FRONT_MAX_Y : pos.y > ENEMY_FRONT_MIN_Y;
};

/** Melee and flyers in front, ranged and casters behind, spread evenly left→right. */
export const autoDeploy = (army: ArmyStack[], side: Team): DeployPositions => {
  const front = army.filter(s => getUnitRole(s.defId) === 'MELEE' || isUnitFlying(s.defId));
  const rear = army.filter(s => !front.includes(s));
  const positions: DeployPositions = {};
  const place = (stacks: ArmyStack[], y: number) => {
    stacks.forEach((s, i) => {
      positions[s.uid] = { x: 0.05 + ((i + 1) / (stacks.length + 1)) * 0.9, y };
    });
  };
  place(front, side === 'PLAYER' ? 0.62 : 0.35);
  place(rear, side === 'PLAYER' ? 0.85 : 0.15);
  return positions;
};
```

- [ ] **Step 2: Use it in `initBattle`.** Import:

```ts
import { autoDeploy } from '../lib/battle/deploy';
```

Replace the whole "Generate Default Positions" block (lines 239-252) with:

```ts
        const positions = { ...autoDeploy(playerClones, 'PLAYER'), ...autoDeploy(enemies, 'ENEMY') };
```

- [ ] **Step 3: Typecheck + build.** Expected: clean.

- [ ] **Step 4: Commit**

```bash
git add lib/battle/types.ts lib/battle/deploy.ts store/battleStore.ts
git commit -m "feat(battle): timeline types, deployment ranks, auto-deploy"
```

**Boris live check (Phase 1):** Open the same territory twice. The preview unit counts match each time and match the battle's enemy total. Squads start in two neat rows: melee in front, archers behind.

---

## Phase 2 — Combat rules resolver

### Task 2.1: Rules table

**Files:**
- Create: `lib/battle/rules.ts`

- [ ] **Step 1: Write the module.** Every balance number lives here, so Phase 6 tuning touches one file.

```ts
import { ArmyStack, UNIT_DEFINITIONS, UnitKind } from '../../types';

export const RULES = {
  /** 5 min at 1×. Only 100k-scale grinds come near it. */
  maxTicks: 3000,
  /** Real time per tick. Fixed: the armies decide fight length, playback never stretches or squeezes it. */
  tickMs: 100,
  /** Normalised field distance closed per tick per point of unit speed (≈ canvas march speed on a 600 px tall field). */
  closingPerSpeed: 0.0012,
  /** Flyers close the distance this much faster. */
  flyingSpeedMult: 1.5,
  /** Normalised reach. Melee must touch; ranged and magic fire from distance. */
  meleeReach: 0.03,
  rangedReach: 0.5,
  magicReach: 0.42,
  /** Regiment block shape, wide:deep. */
  formationAspect: 3,
  /** Ranks of a melee block that actually fight. */
  fightingRanks: 2,
  /**
   * Share of a full exchange of blows dealt per tick (melee counts only the men at the front, see fightingMen).
   * Sanity check: 1000 vs 1000 Town Guards ≈ 30 s; 200 Bone Dragons vs 200 peasants = one tick after contact.
   */
  tickDamageScale: 0.15,
  /** Higher = stacks fight what is directly opposite them on the field. */
  flankFalloff: 4,
  /** Ranged/magic weight multiplier for rear-rank targets. */
  rangedRearBias: 1.5,
  damageJitter: 0.2,
  defenseDivisor: 20,
  lifestealRatio: 0.2,
  /** Share of current max stack HP restored per tick. No resurrection. */
  regenPerTick: 0.0075,
  evasion: 0.33,
  evasionByUnit: { banshee: 0.45, vampire_hunter: 0.25 } as Record<string, number>,
  /** Ground melee hitting a flyer deals this share of damage. */
  flyingVsMelee: 0.8,
  lastStandThreshold: 0.25,
  lastStandDefenseMult: 3,
  swarmBonusPer: 5000,
  swarmBonusStep: 0.1,
  swarmBonusCap: 0.5,
  /** Morale lost per tick = (units lost / starting units) × this. */
  moraleLossScale: 150,
  moraleStackDestroyed: 10,
  /** Morale loss multiplier while a LEADER stack lives. */
  leaderMoraleShield: 0.5,
  /** A side at 0 morale holds if at least this share of its living units is fearless. */
  fearlessShareToHold: 0.5,
  /** Extra losses on the routing side while fleeing. */
  routPursuitLoss: 0.2,
  /** Player losses when retreating mid-battle. */
  retreatRearGuardLoss: 0.1,
  /** Share of a CANNIBALIZE stack's losses recovered after a won battle. */
  cannibalizeRecovery: 0.15,
} as const;

/** Undead don't feel fear. Humans and mercenaries do. */
export const isFearless = (stack: ArmyStack): boolean =>
  UNIT_DEFINITIONS[stack.defId]?.kind === UnitKind.UNDEAD;

/** Men of a melee regiment in contact: its front ranks. Same 3:1 block shape the canvas draws. */
export const fightingMen = (count: number): number =>
  Math.min(count, Math.ceil(Math.sqrt(count * RULES.formationAspect)) * RULES.fightingRanks);
```

- [ ] **Step 2: Typecheck.** Expected: no output.

### Task 2.2: Items and specials in stack stats

**Files:**
- Modify: `lib/armyUtils.ts`

- [ ] **Step 1: Imports.** Replace line 3:

```ts
import { ArmyStack, ITEM_DEFINITIONS, UNIT_DEFINITIONS, UnitSpecial } from "../types";
import { fightingMen, RULES } from "./battle/rules";
import { getUnitRole } from "./battle/roles";
```

- [ ] **Step 2: Add `itemBonus` above `calculateStackStats`**

```ts
/** Flat per-unit bonuses from equipped items (heroes are the only holders today). */
export const itemBonus = (stack: ArmyStack) => {
  const bonus = { damage: 0, defense: 0, hp: 0, speed: 0 };
  for (const itemId of stack.equippedItems ?? []) {
    const stats = ITEM_DEFINITIONS[itemId]?.stats;
    if (!stats) continue;
    bonus.damage += stats.damage ?? 0;
    bonus.defense += stats.defense ?? 0;
    bonus.hp += stats.hp ?? 0;
    bonus.speed += stats.speed ?? 0;
  }
  return bonus;
};
```

- [ ] **Step 3: Make Last Stand conditional.** The resolver applies it only below 25% HP. Replace lines 53-57:

```ts
  if (def.special === UnitSpecial.SURVIVOR) {
      defenseMod += 2.0;
      activeSynergies.push("Undying");
  }

  if (def.special === UnitSpecial.LAST_STAND) {
      // Applied by the resolver only below RULES.lastStandThreshold HP.
      activeSynergies.push("Last Stand");
  }

  if (def.special === UnitSpecial.SWARM_TACTICS) {
      const swarmBonus = Math.min(RULES.swarmBonusCap, Math.floor(stack.count / RULES.swarmBonusPer) * RULES.swarmBonusStep);
      if (swarmBonus > 0) {
          damageMod += swarmBonus;
          activeSynergies.push(`Swarm Tactics (+${Math.round(swarmBonus * 100)}%)`);
      }
  }
```

- [ ] **Step 3b: Formation frontage replaces the swarm penalty.** Replace lines 103-112 (from `// --- DIMINISHING RETURNS` to the closing `}` of `if (stack.count > SWARM_CAP)`) with:

```ts
  // --- FORMATION FRONTAGE (Total War-style) ---
  // A melee regiment fights only at its face: the front ranks of its block.
  // Huge stacks get a wider front, not proportionally more fighters. Ranged and magic shoot with every rank.
  const effectiveCountForDamage = getUnitRole(def.id) === 'MELEE' ? fightingMen(stack.count) : stack.count;
```

- [ ] **Step 4: Fold items into the final numbers.** Replace lines 114-127 (from `// --- FINAL CALCULATIONS ---` to `const totalDefense = …`):

```ts
  // --- FINAL CALCULATIONS ---
  const items = itemBonus(stack);

  const effectiveDamage = (def.baseStats.damage + items.damage) * effectiveCountForDamage * damageMod;
  const effectiveHp = stack.totalHp * effectiveHpMod + items.hp * stack.count;
  const effectiveSpeed = (def.baseStats.speed + items.speed) * speedMod;
  const totalDefense = (def.baseStats.defense + items.defense) * defenseMod;
```

- [ ] **Step 5: Typecheck + build.** Expected: clean.

- [ ] **Step 6: Commit**

```bash
git add lib/battle/rules.ts lib/armyUtils.ts
git commit -m "feat(battle): rules table, item bonuses, swarm tactics"
```

### Task 2.3: The resolver

**Files:**
- Create: `lib/battle/resolve.ts`

- [ ] **Step 1: Write the module.**

```ts
import { ArmyStack, UNIT_DEFINITIONS, UnitSpecial } from '../../types';
import { calculateStackStats, itemBonus } from '../armyUtils';
import { DeployPositions, isFrontRank } from './deploy';
import { createRng, Rng } from './rng';
import { getUnitRole, isUnitFlying } from './roles';
import { isFearless, RULES } from './rules';
import type { BattleEndReason, BattleTimeline, CombatLogEntry, Engagement, StackFrame, Team, TimelineFrame } from './types';

export interface ResolveInput {
  player: ArmyStack[];
  enemy: ArmyStack[];
  positions: DeployPositions;
  seed: number;
  maxTicks?: number;
}

const SIDES: Team[] = ['PLAYER', 'ENEMY'];
const foe = (side: Team): Team => (side === 'PLAYER' ? 'ENEMY' : 'PLAYER');

export const unitHp = (s: ArmyStack): number => UNIT_DEFINITIONS[s.defId]?.baseStats.hp ?? 1;
const unitName = (s: ArmyStack): string => UNIT_DEFINITIONS[s.defId]?.name ?? s.defId;
const living = (army: ArmyStack[]): ArmyStack[] => army.filter(s => s.count > 0);
const totalCount = (army: ArmyStack[]): number => army.reduce((a, s) => a + Math.max(0, s.count), 0);
const snapshot = (army: ArmyStack[]): StackFrame[] => army.map(s => ({ uid: s.uid, count: s.count, totalHp: s.totalHp }));
const cloneArmy = (army: ArmyStack[]): ArmyStack[] =>
  army.map(s => ({ ...s, upgrades: [...s.upgrades], equippedItems: [...s.equippedItems] }));
const isGroundMelee = (s: ArmyStack): boolean => getUnitRole(s.defId) === 'MELEE' && !isUnitFlying(s.defId);

/** How strongly `attacker` is drawn to `target`: nearby on the x axis = likely opponent. */
export const engagementWeight = (attacker: ArmyStack, side: Team, target: ArmyStack, positions: DeployPositions): number => {
  const a = positions[attacker.uid];
  const t = positions[target.uid];
  const dx = a && t ? Math.abs(a.x - t.x) : 0.5;
  let weight = 1 / (1 + dx * RULES.flankFalloff);
  if (getUnitRole(attacker.defId) !== 'MELEE' && !isFrontRank(foe(side), t)) weight *= RULES.rangedRearBias;
  return weight;
};

/** Ground melee can only reach the enemy front rank while any front-rank stack lives. */
export const targetCandidates = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions) => {
  let candidates = living(enemies);
  if (isGroundMelee(attacker)) {
    const screen = candidates.filter(s => isFrontRank(foe(side), positions[s.uid]));
    if (screen.length > 0) candidates = screen;
  }
  const weights = candidates.map(t => engagementWeight(attacker, side, t, positions));
  return { candidates, weights };
};

export const pickTarget = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions, rng: Rng): ArmyStack | null => {
  const { candidates, weights } = targetCandidates(attacker, side, enemies, positions);
  if (candidates.length === 0) return null;
  const sum = weights.reduce((a, w) => a + w, 0);
  let roll = rng() * sum;
  for (let i = 0; i < candidates.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return candidates[i];
  }
  return candidates[candidates.length - 1];
};

/** Deterministic "most likely opponent" — used by the deployment matchup lines. */
export const likelyTarget = (attacker: ArmyStack, side: Team, enemies: ArmyStack[], positions: DeployPositions): ArmyStack | null => {
  const { candidates, weights } = targetCandidates(attacker, side, enemies, positions);
  let best: ArmyStack | null = null;
  let bestWeight = -1;
  candidates.forEach((c, i) => {
    if (weights[i] > bestWeight) { bestWeight = weights[i]; best = c; }
  });
  return best;
};

const unitSpeed = (s: ArmyStack): number =>
  (UNIT_DEFINITIONS[s.defId]?.baseStats.speed ?? 5) * (isUnitFlying(s.defId) ? RULES.flyingSpeedMult : 1);

const reachOf = (s: ArmyStack): number => {
  const role = getUnitRole(s.defId);
  return role === 'RANGED' ? RULES.rangedReach : role === 'MAGIC' ? RULES.magicReach : RULES.meleeReach;
};

/**
 * Distance still between two stacks after `tick` ticks of both sides advancing.
 * Starts from their deployment positions, so rear ranks and slow units arrive later.
 */
const gapAt = (a: ArmyStack, t: ArmyStack, positions: DeployPositions, tick: number): number => {
  const pa = positions[a.uid];
  const pt = positions[t.uid];
  const start = pa && pt ? Math.hypot(pa.x - pt.x, pa.y - pt.y) : 0.3;
  return Math.max(0, start - (unitSpeed(a) + unitSpeed(t)) * RULES.closingPerSpeed * tick);
};

const damageMultiplierAgainst = (attacker: ArmyStack, target: ArmyStack): number => {
  const targetDef = UNIT_DEFINITIONS[target.defId];
  let mult = 1;
  if (targetDef.special === UnitSpecial.EVASION) mult *= 1 - (RULES.evasionByUnit[target.defId] ?? RULES.evasion);
  if (isUnitFlying(target.defId) && isGroundMelee(attacker)) mult *= RULES.flyingVsMelee;
  const itemHp = itemBonus(target).hp;
  if (itemHp > 0) mult *= targetDef.baseStats.hp / (targetDef.baseStats.hp + itemHp);
  return mult;
};

const effectiveDefense = (target: ArmyStack, baseDefense: number, initialHp: number): number => {
  const isLastStand = UNIT_DEFINITIONS[target.defId].special === UnitSpecial.LAST_STAND;
  if (isLastStand && initialHp > 0 && target.totalHp / initialHp < RULES.lastStandThreshold) {
    return baseDefense * RULES.lastStandDefenseMult;
  }
  return baseDefense;
};

/**
 * BORIS CONTRIBUTION POINT — the rout rule.
 * Called only when a side's morale has hit 0. Return true if the side breaks and flees.
 * Reference version: a living LEADER holds the line; otherwise the side holds only if
 * at least half its living units are fearless (undead).
 */
export const shouldRout = (army: ArmyStack[]): boolean => {
  const alive = living(army);
  const total = totalCount(alive);
  if (total === 0) return false;
  if (alive.some(s => UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER)) return false;
  const fearless = totalCount(alive.filter(isFearless));
  return fearless / total < RULES.fearlessShareToHold;
};

export const resolveBattle = (input: ResolveInput): BattleTimeline => {
  const rng = createRng(input.seed);
  const maxTicks = input.maxTicks ?? RULES.maxTicks;
  const armies: Record<Team, ArmyStack[]> = { PLAYER: cloneArmy(input.player), ENEMY: cloneArmy(input.enemy) };
  const initialHp = new Map<string, number>();
  [...armies.PLAYER, ...armies.ENEMY].forEach(s => initialHp.set(s.uid, s.totalHp));
  const initialUnits: Record<Team, number> = { PLAYER: totalCount(armies.PLAYER), ENEMY: totalCount(armies.ENEMY) };
  const morale: Record<Team, number> = { PLAYER: 100, ENEMY: 100 };

  const frames: TimelineFrame[] = [{
    tick: 0,
    player: snapshot(armies.PLAYER),
    enemy: snapshot(armies.ENEMY),
    engagements: [],
    morale: { ...morale },
    log: [],
  }];
  let winner: Team | 'NONE' = 'NONE';
  let reason: BattleEndReason = 'STALEMATE';

  for (let tick = 1; tick <= maxTicks; tick++) {
    const log: CombatLogEntry[] = [];
    const engagements: Engagement[] = [];
    const lost: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };
    const destroyed: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };

    // Initiative: speed + a fractional roll to break ties fairly.
    const order = SIDES.flatMap(side => living(armies[side]).map(stack => ({
      stack,
      side,
      initiative: calculateStackStats(stack, armies[side]).effectiveSpeed + rng(),
    })));
    order.sort((a, b) => b.initiative - a.initiative);

    for (const { stack: attacker, side } of order) {
      if (attacker.count <= 0) continue;
      const foeSide = foe(side);
      const reach = reachOf(attacker);
      const inReach = armies[foeSide].filter(t => t.count > 0 && gapAt(attacker, t, input.positions, tick) <= reach);
      if (inReach.length === 0) {
        // Still closing in: record where we're heading so the canvas marches the right way.
        const heading = likelyTarget(attacker, side, armies[foeSide], input.positions);
        if (heading) engagements.push({ attackerUid: attacker.uid, targetUid: heading.uid, damage: 0, kills: 0 });
        continue;
      }
      const target = pickTarget(attacker, side, inReach, input.positions, rng);
      if (!target) continue;

      const atk = calculateStackStats(attacker, armies[side]);
      const defStats = calculateStackStats(target, armies[foeSide]);
      const defense = effectiveDefense(target, defStats.defense, initialHp.get(target.uid) ?? target.totalHp);
      const jitter = 1 - RULES.damageJitter / 2 + rng() * RULES.damageJitter;
      // Fractional HP on purpose: small stacks still chip away inside short ticks.
      const damage =
        (atk.effectiveDamage * jitter * damageMultiplierAgainst(attacker, target) * RULES.tickDamageScale) /
        (1 + defense / RULES.defenseDivisor);

      const before = target.count;
      target.totalHp = Math.max(0, target.totalHp - damage);
      target.count = Math.ceil(target.totalHp / unitHp(target));
      const kills = before - target.count;
      lost[foeSide] += kills;
      engagements.push({ attackerUid: attacker.uid, targetUid: target.uid, damage, kills });

      if (before > 0 && target.count === 0) {
        destroyed[foeSide]++;
        log.push({
          tick,
          type: 'death',
          message: side === 'PLAYER'
            ? `Your ${unitName(attacker)} destroyed the enemy ${unitName(target)}.`
            : `Enemy ${unitName(attacker)} destroyed your ${unitName(target)}.`,
        });
      }

      if (UNIT_DEFINITIONS[attacker.defId].special === UnitSpecial.LIFESTEAL && damage > 0) {
        const cap = attacker.count * unitHp(attacker);
        attacker.totalHp = Math.min(cap, attacker.totalHp + damage * RULES.lifestealRatio);
      }
    }

    // End of tick: regeneration (heals wounded, never revives).
    SIDES.forEach(side => living(armies[side]).forEach(s => {
      if (UNIT_DEFINITIONS[s.defId].special !== UnitSpecial.REGENERATION) return;
      const cap = s.count * unitHp(s);
      s.totalHp = Math.min(cap, s.totalHp + cap * RULES.regenPerTick);
    }));

    // Morale.
    SIDES.forEach(side => {
      const leaderAlive = living(armies[side]).some(s => UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER);
      let loss = (lost[side] / Math.max(1, initialUnits[side])) * RULES.moraleLossScale + destroyed[side] * RULES.moraleStackDestroyed;
      if (leaderAlive) loss *= RULES.leaderMoraleShield;
      morale[side] = Math.max(0, morale[side] - loss);
    });

    const playerAlive = living(armies.PLAYER).length > 0;
    const enemyAlive = living(armies.ENEMY).length > 0;
    let ended = false;

    if (!playerAlive || !enemyAlive) {
      winner = playerAlive ? 'PLAYER' : enemyAlive ? 'ENEMY' : 'NONE';
      reason = 'ANNIHILATED';
      ended = true;
    } else {
      // Enemy checked first: if both break on the same tick, the defender breaks first.
      const routing = (['ENEMY', 'PLAYER'] as Team[]).find(side => morale[side] <= 0 && shouldRout(armies[side]));
      if (routing) {
        living(armies[routing]).forEach(s => {
          s.count -= Math.floor(s.count * RULES.routPursuitLoss);
          s.totalHp = Math.min(s.totalHp, s.count * unitHp(s));
        });
        winner = foe(routing);
        reason = 'ROUTED';
        ended = true;
        log.push({
          tick,
          type: 'info',
          message: routing === 'ENEMY' ? 'The enemy line breaks — they flee into the night!' : 'Your living soldiers break and flee!',
        });
      }
    }

    if (!ended && tick === maxTicks) {
      log.push({ tick, type: 'info', message: 'Dawn approaches. Neither host yields — you withdraw.' });
    }

    frames.push({
      tick,
      player: snapshot(armies.PLAYER),
      enemy: snapshot(armies.ENEMY),
      engagements,
      morale: { ...morale },
      log,
    });
    if (ended) break;
  }

  const finalize = (side: Team): ArmyStack[] => {
    const original = side === 'PLAYER' ? input.player : input.enemy;
    return armies[side].flatMap(s => {
      const special = UNIT_DEFINITIONS[s.defId].special;
      const initialCount = original.find(o => o.uid === s.uid)?.count ?? s.count;
      if (winner === side && special === UnitSpecial.CANNIBALIZE) {
        const regained = Math.floor((initialCount - s.count) * RULES.cannibalizeRecovery);
        s.count += regained;
        s.totalHp += regained * unitHp(s);
      }
      if (s.count <= 0 && special === UnitSpecial.SURVIVOR) {
        s.count = 1;
        s.totalHp = unitHp(s);
      }
      s.totalHp = Math.round(s.totalHp);
      return s.count > 0 ? [s] : [];
    });
  };

  return { seed: input.seed, frames, winner, reason, finalPlayer: finalize('PLAYER'), finalEnemy: finalize('ENEMY') };
};
```

- [ ] **Step 2: Boris contribution (optional).** `shouldRout` is the one rule worth writing yourself. It decides which armies can be broken without killing every soldier. The reference version above is complete; replace it if you want a different feel. Ideas: priests steady the line, or mercenaries rout before humans.

- [ ] **Step 3: Typecheck + build.** Expected: clean. The resolver isn't wired yet, so the game behaves as before.

- [ ] **Step 4: Commit**

```bash
git add lib/battle/resolve.ts
git commit -m "feat(battle): deterministic tick resolver with ranks, specials, morale"
```

---

## Phase 3 — Store plays back the timeline

### Task 3.1: Replace precompute + interpolation with timeline playback

**Files:**
- Modify: `store/battleStore.ts` (state interface, `startBattle`, `skipBattle`, `retreat`, `closeBattle`, outcome; delete `simulateRound`)

- [ ] **Step 1: Imports.** The top of the file becomes:

```ts
import { create } from 'zustand';
import { ArmyStack, UNIT_DEFINITIONS, FactionId, TerritoryTier, TerritoryAction, ITEM_DEFINITIONS } from '../types';
import { useGameStore } from './gameStore';
import { useTerritoryStore } from './territoryStore';
import { createRng, garrisonSeed, hashString } from '../lib/battle/rng';
import { autoDeploy } from '../lib/battle/deploy';
import { resolveBattle, unitHp } from '../lib/battle/resolve';
import { RULES } from '../lib/battle/rules';
import type { BattleEndReason, BattleTimeline, CombatLogEntry, Engagement, StackFrame, Team } from '../lib/battle/types';
export type { CombatLogEntry } from '../lib/battle/types';
```

(`calculateStackStats`, `UnitSpecial` and `useFactionStore` were only used by the deleted `simulateRound` or not at all. Remove them.)

- [ ] **Step 2: State interface.** Replace the `BattleState` interface with:

```ts
export type PlaybackSpeed = 1 | 2 | 4 | 8;

interface BattleState {
    isActive: boolean;
    territoryId: string | null;
    battleType: 'RAID' | 'CONQUER';
    battlePhase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';

    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    initialPlayerArmy: ArmyStack[];
    initialEnemyArmy: ArmyStack[];

    // Normalized coordinates (0-1) for deployment
    deploymentPositions: Record<string, {x: number, y: number}>;

    battleSeed: number;
    timeline: BattleTimeline | null;
    /** Last timeline frame reached by playback. */
    frameIndex: number;
    /** Playback clock in battle-ms. Advances PLAYBACK_STEP_MS × speed per step. */
    elapsedMs: number;
    engagements: Engagement[];
    morale: Record<Team, number>;
    playbackSpeed: PlaybackSpeed;
    isPaused: boolean;
    playbackTimer: ReturnType<typeof setTimeout> | null;

    battleOutcome: 'NONE' | 'VICTORY' | 'DEFEAT' | 'RETREAT';
    endReason: BattleEndReason | null;
    loot: string[] | null;

    logs: CombatLogEntry[];
    isFighting: boolean;

    // Actions
    initBattle: (territoryId: string, type: 'RAID' | 'CONQUER') => void;
    updateDeploymentPosition: (uid: string, x: number, y: number) => void;
    autoDeployPlayer: () => void;
    startBattle: () => void;
    pauseBattle: () => void;
    resumeBattle: () => void;
    setPlaybackSpeed: (speed: PlaybackSpeed) => void;
    skipBattle: () => void;
    retreat: () => void;
    closeBattle: () => void;
}

type SetFn = (partial: Partial<BattleState>) => void;
type GetFn = () => BattleState;
```

- [ ] **Step 3: Delete `simulateRound` and `resolveBattleOutcome`** (old lines 124-210). Put these helpers in their place:

```ts
/** How often playback updates the store, in real ms. */
export const PLAYBACK_STEP_MS = RULES.tickMs;

/**
 * Whole fight at 1×: a fixed RULES.tickMs per tick, no clamp. An overwhelming army
 * finishes in a blink; an even grind takes as long as it really takes.
 */
export const battleDuration = (timeline: BattleTimeline): number =>
    Math.max(RULES.tickMs, (timeline.frames.length - 1) * RULES.tickMs);

/** Blend two tick snapshots so counts fall smoothly — one continuous fight, no steps. */
const blendArmy = (initial: ArmyStack[], a: StackFrame[], b: StackFrame[], t: number): ArmyStack[] =>
    initial.map(s => {
        const fa = a.find(fr => fr.uid === s.uid);
        const fb = b.find(fr => fr.uid === s.uid) ?? fa;
        if (!fa || !fb) return s;
        return {
            ...s,
            count: Math.round(fa.count + (fb.count - fa.count) * t),
            totalHp: fa.totalHp + (fb.totalHp - fa.totalHp) * t,
        };
    });

const LOG_CAP = 200;

const finishBattle = (set: SetFn, get: GetFn) => {
    const s = get();
    if (!s.timeline) return;
    if (s.playbackTimer) clearTimeout(s.playbackTimer);
    const { winner, reason, finalPlayer, finalEnemy, frames } = s.timeline;
    const game = useGameStore.getState();
    const tStore = useTerritoryStore.getState();
    const loot: string[] = [];

    const outcome: BattleState['battleOutcome'] =
        winner === 'PLAYER' ? 'VICTORY'
        : winner === 'ENEMY' ? 'DEFEAT'
        : finalPlayer.length > 0 ? 'RETREAT' : 'DEFEAT';

    // Survivors always come home (SURVIVOR stacks, routed remnants, stalemate withdrawals).
    useGameStore.setState({ army: finalPlayer });

    if (outcome === 'VICTORY' && s.territoryId) {
        const res = s.battleType === 'CONQUER'
            ? tStore.claimTerritory(s.territoryId, true)
            : tStore.performTerritoryAction(s.territoryId, TerritoryAction.RAID, true);
        loot.push(res.message);

        const lootRng = createRng(s.battleSeed ^ 0x5bd1e995);
        if (lootRng() < 0.4) {
            const possibleItems = Object.keys(ITEM_DEFINITIONS);
            const itemId = possibleItems[Math.floor(lootRng() * possibleItems.length)];
            const itemDef = ITEM_DEFINITIONS[itemId];
            if (itemDef) {
                loot.push(`Looted Item: ${itemDef.name}`);
                useGameStore.setState(gs => ({
                    inventory: [...gs.inventory, { id: Math.random().toString(36).substr(2, 9), ...itemDef }],
                }));
            }
        }
    }
    if (outcome === 'DEFEAT') {
        game.addLog({ type: 'Error', action: 'Defeat', data: finalPlayer.length > 0 ? 'Army broken. Survivors crawl home.' : 'Army annihilated.' });
    }
    useGameStore.getState().saveState();

    const last = frames[frames.length - 1];
    // FINISH can skip ahead — keep the events the player didn't watch.
    const unseenLogs = frames.slice(s.frameIndex + 1).flatMap(f => f.log);
    set({
        playerArmy: finalPlayer,
        enemyArmy: finalEnemy,
        frameIndex: frames.length - 1,
        elapsedMs: battleDuration(s.timeline),
        morale: last.morale,
        engagements: [],
        logs: [...s.logs, ...unseenLogs].slice(-LOG_CAP),
        battleOutcome: outcome,
        endReason: reason,
        loot,
        battlePhase: 'RESULTS',
        isFighting: false,
        isPaused: false,
        playbackTimer: null,
    });
};

const scheduleNextStep = (set: SetFn, get: GetFn) => {
    const s = get();
    if (!s.timeline || !s.isFighting || s.isPaused) return;
    const timer = setTimeout(() => {
        const st = get();
        if (!st.timeline || !st.isFighting || st.isPaused) return;
        const { frames } = st.timeline;
        const elapsedMs = st.elapsedMs + PLAYBACK_STEP_MS * st.playbackSpeed;
        const position = (elapsedMs / battleDuration(st.timeline)) * (frames.length - 1);
        if (position >= frames.length - 1) {
            finishBattle(set, get);
            return;
        }
        const i = Math.floor(position);
        const t = position - i;
        const a = frames[i];
        const b = frames[i + 1];
        // Events from every tick passed since the last step (several at 4×).
        const newLogs = frames.slice(st.frameIndex + 1, i + 1).flatMap(f => f.log);
        set({
            elapsedMs,
            frameIndex: i,
            playerArmy: blendArmy(st.initialPlayerArmy, a.player, b.player, t),
            enemyArmy: blendArmy(st.initialEnemyArmy, a.enemy, b.enemy, t),
            engagements: a.engagements,
            morale: {
                PLAYER: a.morale.PLAYER + (b.morale.PLAYER - a.morale.PLAYER) * t,
                ENEMY: a.morale.ENEMY + (b.morale.ENEMY - a.morale.ENEMY) * t,
            },
            logs: newLogs.length > 0 ? [...st.logs, ...newLogs].slice(-LOG_CAP) : st.logs,
            playbackTimer: null,
        });
        scheduleNextStep(set, get);
    }, PLAYBACK_STEP_MS);
    set({ playbackTimer: timer });
};
```

(The old `simulationInterval` replayed a straight line between start and end counts. `blendArmy` replays the resolver's real curve, smoothly.)

(The original inventory push spread `defId: itemId, ...itemDef`. `itemDef` already contains `defId`, so the spread alone is equivalent.)

- [ ] **Step 4: Initial state and actions.** Replace the body of `create<BattleState>(...)` with:

```ts
export const useBattleStore = create<BattleState>((set, get) => ({
    isActive: false,
    territoryId: null,
    battleType: 'RAID',
    battlePhase: 'DEPLOYMENT',
    playerArmy: [],
    enemyArmy: [],
    initialPlayerArmy: [],
    initialEnemyArmy: [],
    deploymentPositions: {},
    battleSeed: 0,
    timeline: null,
    frameIndex: 0,
    elapsedMs: 0,
    engagements: [],
    morale: { PLAYER: 100, ENEMY: 100 },
    playbackSpeed: 1,
    isPaused: false,
    playbackTimer: null,
    battleOutcome: 'NONE',
    endReason: null,
    loot: null,
    logs: [],
    isFighting: false,

    initBattle: (territoryId, type) => {
        const game = useGameStore.getState();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
        if (!territory) return;
        if (game.army.length === 0) { game.addLog({ type: 'Error', action: 'Battle', data: "No army to command." }); return; }
        const enemies = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
        const playerClones: ArmyStack[] = JSON.parse(JSON.stringify(game.army));
        const positions = { ...autoDeploy(playerClones, 'PLAYER'), ...autoDeploy(enemies, 'ENEMY') };

        set({
            isActive: true,
            territoryId,
            battleType: type,
            battlePhase: 'DEPLOYMENT',
            playerArmy: playerClones,
            enemyArmy: enemies,
            initialPlayerArmy: JSON.parse(JSON.stringify(playerClones)),
            initialEnemyArmy: JSON.parse(JSON.stringify(enemies)),
            deploymentPositions: positions,
            battleSeed: hashString(`${territoryId}:${Date.now()}`),
            timeline: null,
            frameIndex: 0,
            elapsedMs: 0,
            engagements: [],
            morale: { PLAYER: 100, ENEMY: 100 },
            isPaused: false,
            playbackTimer: null,
            battleOutcome: 'NONE',
            endReason: null,
            loot: null,
            logs: [{ tick: 0, message: `Battle started at ${territory.name}! Deploy your forces.`, type: 'info' }],
            isFighting: false,
        });
    },

    updateDeploymentPosition: (uid, x, y) => {
        set({ deploymentPositions: { ...get().deploymentPositions, [uid]: { x, y } } });
    },

    autoDeployPlayer: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        set({ deploymentPositions: { ...s.deploymentPositions, ...autoDeploy(s.playerArmy, 'PLAYER') } });
    },

    startBattle: () => {
        const s = get();
        if (s.isFighting || s.battleOutcome !== 'NONE') return;
        const timeline = resolveBattle({
            player: s.playerArmy,
            enemy: s.enemyArmy,
            positions: s.deploymentPositions,
            seed: s.battleSeed,
        });
        set({
            timeline,
            frameIndex: 0,
            elapsedMs: 0,
            isFighting: true,
            isPaused: false,
            battlePhase: 'COMBAT',
            logs: [...s.logs, { tick: 0, message: 'The hosts close…', type: 'info' as const }],
        });
        scheduleNextStep(set, get);
    },

    pauseBattle: () => {
        const s = get();
        if (!s.isFighting || s.isPaused) return;
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        set({ isPaused: true, playbackTimer: null });
    },

    resumeBattle: () => {
        if (!get().isPaused) return;
        set({ isPaused: false });
        scheduleNextStep(set, get);
    },

    // The next playback step reads the new speed; no rescheduling needed.
    setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

    skipBattle: () => finishBattle(set, get),

    retreat: () => {
        const s = get();
        if (s.battleOutcome !== 'NONE') return;
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        // Retreating mid-fight costs a rear guard. Retreating from deployment is free.
        const survivors = s.isFighting
            ? s.playerArmy
                .filter(st => st.count > 0)
                .map(st => {
                    const count = st.count - Math.floor(st.count * RULES.retreatRearGuardLoss);
                    return { ...st, count, totalHp: Math.round(Math.min(st.totalHp, count * unitHp(st))) };
                })
                .filter(st => st.count > 0)
            : s.playerArmy;
        useGameStore.setState({ army: survivors });
        useGameStore.getState().addLog({ type: 'Response', action: 'Retreat', data: "You fled the battlefield." });
        useGameStore.getState().saveState();
        set({
            playerArmy: survivors,
            battleOutcome: 'RETREAT',
            endReason: null,
            isFighting: false,
            isPaused: false,
            battlePhase: 'RESULTS',
            playbackTimer: null,
        });
    },

    closeBattle: () => {
        const s = get();
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        set({
            isActive: false,
            isFighting: false,
            isPaused: false,
            battleOutcome: 'NONE',
            endReason: null,
            loot: null,
            logs: [],
            timeline: null,
            engagements: [],
            initialPlayerArmy: [],
            initialEnemyArmy: [],
            playbackTimer: null,
        });
    },
}));
```

- [ ] **Step 5: Unblock retreat in the modal** so the new mid-battle retreat is reachable. In `components/modals/BattleModal.tsx:204` change:

```tsx
                    disabled={battleOutcome !== 'NONE'}
```

- [ ] **Step 6: Typecheck + build.** Expected: clean. If `WorldMap.tsx` or anything else referenced `simulationInterval` / `pendingFinal*`, the typecheck lists it. Nothing does as of 2026-10-01.

- [ ] **Step 7: Commit**

```bash
git add store/battleStore.ts components/modals/BattleModal.tsx
git commit -m "feat(battle): play back resolver timeline; fix draw-win, defeat wipe, state mutation"
```

**Boris live check (Phase 3):** One continuous fight with no steps or counters, and its speed comes from the armies. An overwhelming army (e.g. dragons vs peasants) wipes the enemy almost on contact. Even hordes grind for a long time. Slow units take longer to arrive, and archers and casters start killing before the lines meet. Human garrisons sometimes break before dying out. Retreat works mid-fight, and costs about 10%. FINISH jumps straight to the result. Defeat with a Lich in the army brings one Lich home.

---

## Phase 4 — Regiments on the field (Total War-style formations)

### Task 4.1: Effects module (container, emitters, compaction)

**Files:**
- Rewrite: `lib/battle/effects.ts`

- [ ] **Step 1: Replace the file contents.** `pushCapped` and `trimCapped` are removed. Only `BattleCanvas.tsx` used them, and it is rewritten in Task 4.7.

```ts
import type { BattleParticle, Beam, BreathParticle, Explosion, GoreParticle, Projectile } from './types';

export interface BattleEffects {
  gore: GoreParticle[];
  projectiles: Projectile[];
  beams: Beam[];
  explosions: Explosion[];
  breath: BreathParticle[];
  shake: number;
}

export const createEffects = (): BattleEffects => ({
  gore: [], projectiles: [], beams: [], explosions: [], breath: [], shake: 0,
});

const hasLife = (e: { life: number }) => e.life > 0;

/** Remove dead entries without allocating a new array; keep only the newest `max`. */
export const compactInPlace = <T>(items: T[], keep: (item: T) => boolean, max: number) => {
  let w = 0;
  for (let r = 0; r < items.length; r++) {
    const item = items[r];
    if (keep(item)) items[w++] = item;
  }
  items.length = w;
  if (items.length > max) items.splice(0, items.length - max);
};

/** One attack's visual. Moved verbatim from BattleCanvas "E. COMBAT ACTIONS". */
export const emitAttack = (fx: BattleEffects, p: BattleParticle, tx: number, ty: number, dist: number) => {
  if (p.defId.includes('dragon')) {
    const angle = Math.atan2(ty - p.y, tx - p.x);
    const breathColor = p.defId.includes('dracolich') ? '#7e22ce' : '#84cc16';
    fx.shake += 1.5;
    for (let i = 0; i < 12; i++) {
      const spread = (Math.random() - 0.5) * 0.5;
      const speed = 3 + Math.random() * 2;
      fx.breath.push({
        x: p.x, y: p.y,
        vx: Math.cos(angle + spread) * speed,
        vy: Math.sin(angle + spread) * speed,
        life: 1.0, maxLife: 1.0, color: breathColor, size: 3 + Math.random() * 4,
      });
    }
  } else if (p.defId.includes('seraphim') && dist < 30) {
    fx.shake += 2;
    fx.explosions.push({ x: (p.x + tx) / 2, y: (p.y + ty) / 2, radius: 5, maxRadius: 40, color: '#fbbf24', life: 1.0, type: 'FLASH' });
  } else if (p.defId.includes('bombard')) {
    fx.shake += 0.5;
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 6, vy: (ty - p.y) / dist * 6, life: Math.max(6, dist / 6), color: '#1f2937', size: 3, explodeOnImpact: true, history: [] });
  } else if (p.role === 'RANGED') {
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 12, vy: (ty - p.y) / dist * 12, life: Math.max(4, dist / 12), color: '#e5e5e5', size: 0.4, explodeOnImpact: false, history: [] });
  } else if (p.role === 'MAGIC') {
    fx.beams.push({ x1: p.x, y1: p.y, x2: tx, y2: ty, color: p.team === 'PLAYER' ? '#a855f7' : '#fbbf24', life: 1.0, width: 1.5 });
    fx.explosions.push({ x: tx, y: ty, radius: 2, maxRadius: 15, color: p.team === 'PLAYER' ? '#d8b4fe' : '#fcd34d', life: 1.0, type: 'RING' });
  }
};

/** Advance and draw all effects. timeScale 0 = paused (draw frozen). */
export const updateAndDrawEffects = (ctx: CanvasRenderingContext2D, fx: BattleEffects, timeScale: number, maxEffects: number) => {
  for (const b of fx.breath) {
    b.x += b.vx * timeScale;
    b.y += b.vy * timeScale;
    b.life -= 0.04 * timeScale;
    b.size += 0.1 * timeScale;
    ctx.globalAlpha = Math.max(0, b.life * 0.6);
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.breath, hasLife, maxEffects);

  for (const ex of fx.explosions) {
    ex.life -= 0.05 * timeScale;
    ex.radius = ex.maxRadius * (1 - ex.life);
    ctx.globalAlpha = Math.max(0, ex.life);
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, Math.max(0, ex.radius), 0, Math.PI * 2);
    if (ex.type === 'RING') {
      ctx.strokeStyle = ex.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = ex.color;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.explosions, hasLife, maxEffects);

  for (const proj of fx.projectiles) {
    proj.x += proj.vx * timeScale;
    proj.y += proj.vy * timeScale;
    proj.life -= timeScale;
    if (timeScale > 0) {
      proj.history.push({ x: proj.x, y: proj.y });
      if (proj.history.length > 5) proj.history.shift();
    }
    if (proj.life <= 0 && proj.explodeOnImpact) {
      fx.shake += 3;
      fx.explosions.push({ x: proj.x, y: proj.y, radius: 5, maxRadius: 30, color: '#ea580c', life: 1.0, type: 'CLOUD' });
      fx.explosions.push({ x: proj.x, y: proj.y, radius: 5, maxRadius: 20, color: '#4b5563', life: 0.8, type: 'CLOUD' });
    }
    if (proj.history.length > 1) {
      ctx.beginPath();
      ctx.moveTo(proj.history[0].x, proj.history[0].y);
      for (let i = 1; i < proj.history.length; i++) ctx.lineTo(proj.history[i].x, proj.history[i].y);
      ctx.strokeStyle = proj.color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = proj.color;
    ctx.beginPath();
    ctx.arc(proj.x, proj.y, proj.size, 0, Math.PI * 2);
    ctx.fill();
  }
  compactInPlace(fx.projectiles, hasLife, maxEffects);

  for (const beam of fx.beams) {
    beam.life -= 0.05 * timeScale;
    ctx.beginPath();
    ctx.moveTo(beam.x1, beam.y1);
    ctx.lineTo(beam.x2, beam.y2);
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = Math.max(0, beam.width * beam.life);
    ctx.globalAlpha = Math.max(0, beam.life);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.beams, hasLife, maxEffects);

  for (const g of fx.gore) {
    g.x += g.vx * timeScale;
    g.y += g.vy * timeScale;
    g.life -= 0.02 * timeScale;
    ctx.fillStyle = g.color;
    ctx.globalAlpha = Math.max(0, g.life);
    ctx.fillRect(g.x, g.y, 2, 2);
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.gore, hasLife, maxEffects);
};
```

The typecheck now fails in `BattleCanvas.tsx` (missing `trimCapped`). That is expected until Task 4.7. Don't commit until 4.7.

### Task 4.2: Particle fields for regiment slots

**Files:**
- Modify: `lib/battle/types.ts` (`BattleParticle`; `PressureCell` deleted)

Dots no longer think for themselves. Each dot owns one **slot** in its regiment's block and walks to it. The regiment (Task 4.3) does the marching, facing and stopping. Per-dot targeting, the pressure field and the grid are gone. That is what keeps the shape, and it makes each dot O(1) per frame, which is what lets huge armies run.

- [ ] **Step 1:** Replace the whole `BattleParticle` interface with:

```ts
export interface BattleParticle {
  id: number;
  stackId: string;
  /** Index into formations / per-stack arrays. */
  stackIndex: number;
  /** Place in the regiment block: file = slot % files, rank = floor(slot / files). Rank 0 is the front line. */
  slot: number;
  defId: string;
  x: number;
  y: number;
  /** Only used while routing, when ranks dissolve. */
  vx: number;
  vy: number;
  team: Team;
  color: string;
  radius: number;
  dead: boolean;
  role: CombatRole;
  isFlying: boolean;
}
```

- [ ] **Step 2:** Delete the `PressureCell` interface.

### Task 4.3: Regiments (formations)

**Files:**
- Create: `lib/battle/formations.ts`

- [ ] **Step 1: Write the module.** A regiment is a 3:1 block anchored at its **front-centre**. It turns toward the stack the resolver says it is fighting and marches at the resolver's closing speed. It stops at contact (melee) or at range (ranged/magic), can't walk through enemy blocks, and slides sideways to avoid stacking on a friendly block. On rout it turns and runs.

```ts
import type { CombatRole, Team } from './types';

export type FormationState = 'ADVANCING' | 'HOLDING' | 'ENGAGED' | 'ROUTING';

export interface Formation {
  uid: string;
  index: number;
  team: Team;
  defId: string;
  role: CombatRole;
  isFlying: boolean;
  /** Front-centre of the block, px. */
  x: number;
  y: number;
  /** Unit vector the block faces. */
  fx: number;
  fy: number;
  /** Dots per rank (frontage). Fixed: losses thin the block from the back, the front keeps its width. */
  files: number;
  /** px between neighbouring dots. */
  gap: number;
  /** px per battle-ms, same closing speed the resolver uses. */
  speed: number;
  /** px. Ranged/magic stop and shoot inside this distance. */
  range: number;
  /** 0..1, how tightly dots hold their slot. Mobs straggle, knights stay crisp. */
  discipline: number;
  /** Living dots. */
  live: number;
  state: FormationState;
  volleyCooldown: number;
}

const TURN_RATE = 0.003;   // radians per battle-ms
const CONTACT_SLOTS = 1.5; // melee lines stop this many dot-gaps apart

export const widthOf = (f: Formation): number => f.files * f.gap;
export const depthOf = (f: Formation): number => Math.max(1, Math.ceil(f.live / f.files)) * f.gap;

/** World position of a slot. Right-hand vector is (-fy, fx); ranks extend behind the front. */
export const slotPosition = (f: Formation, slot: number, out: { x: number; y: number }) => {
  const lateral = ((slot % f.files) - (f.files - 1) / 2) * f.gap;
  const back = Math.floor(slot / f.files) * f.gap;
  out.x = f.x - f.fy * lateral - f.fx * back;
  out.y = f.y + f.fx * lateral - f.fy * back;
};

const turnToward = (f: Formation, tx: number, ty: number, ms: number) => {
  const current = Math.atan2(f.fy, f.fx);
  let delta = Math.atan2(ty, tx) - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const maxTurn = TURN_RATE * ms;
  const angle = current + Math.max(-maxTurn, Math.min(maxTurn, delta));
  f.fx = Math.cos(angle);
  f.fy = Math.sin(angle);
};

/** Would `f` with its front at (x, y) run into a ground enemy block other than `skip`? */
const blockedAt = (f: Formation, x: number, y: number, formations: Formation[], skip: number): boolean => {
  if (f.isFlying) return false;
  for (const o of formations) {
    if (o.team === f.team || o.index === skip || o.live <= 0 || o.isFlying || o.state === 'ROUTING') continue;
    const dx = o.x - x;
    const dy = o.y - y;
    const along = dx * f.fx + dy * f.fy;
    const alongBack = along - (o.fx * f.fx + o.fy * f.fy) * depthOf(o);
    const nearAlong = Math.min(along, alongBack);
    const lateral = -dx * f.fy + dy * f.fx;
    if (nearAlong > -f.gap && nearAlong < f.gap * CONTACT_SLOTS && Math.abs(lateral) < (widthOf(f) + widthOf(o)) / 2) {
      return true;
    }
  }
  return false;
};

/** Friendly ground blocks that overlap slide apart sideways, so a second line flows around the first. */
const separateFriendly = (formations: Formation[]) => {
  for (let i = 0; i < formations.length; i++) {
    const a = formations[i];
    if (a.live <= 0 || a.isFlying) continue;
    for (let j = i + 1; j < formations.length; j++) {
      const b = formations[j];
      if (b.live <= 0 || b.isFlying || b.team !== a.team) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const along = dx * a.fx + dy * a.fy;
      const lateral = -dx * a.fy + dy * a.fx;
      const overlapLat = (widthOf(a) + widthOf(b)) / 2 - Math.abs(lateral);
      const overlapAlong = (depthOf(a) + depthOf(b)) / 2 + a.gap - Math.abs(along);
      if (overlapLat <= 0 || overlapAlong <= 0) continue;
      const push = overlapLat * 0.1 * (lateral >= 0 ? 1 : -1);
      a.x += a.fy * push; a.y -= a.fx * push;
      b.x -= a.fy * push; b.y += a.fx * push;
    }
  }
};

export const stepFormations = (formations: Formation[], engaged: Int32Array, routingTeam: Team | null, ms: number) => {
  if (ms <= 0) return;
  for (const f of formations) {
    if (f.live <= 0) continue;

    if (f.team === routingTeam) {
      f.state = 'ROUTING';
      turnToward(f, 0, f.team === 'PLAYER' ? 1 : -1, ms);
      f.x += f.fx * f.speed * 1.3 * ms;
      f.y += f.fy * f.speed * 1.3 * ms;
      continue;
    }

    const ti = engaged[f.index];
    const target = ti >= 0 ? formations[ti] : null;
    if (!target || target.live <= 0) {
      f.state = 'HOLDING';
      continue;
    }

    const dx = target.x - f.x;
    const dy = target.y - f.y;
    const dist = Math.hypot(dx, dy) || 1;
    turnToward(f, dx / dist, dy / dist, ms);

    const isShooter = f.role !== 'MELEE';
    const stopAt = isShooter ? f.range : f.gap * CONTACT_SLOTS;
    if (dist <= stopAt) {
      f.state = isShooter ? 'HOLDING' : 'ENGAGED';
      continue;
    }

    const step = Math.min(dist - stopAt, f.speed * ms);
    const nx = f.x + (dx / dist) * step;
    const ny = f.y + (dy / dist) * step;
    if (blockedAt(f, nx, ny, formations, ti)) {
      f.state = 'ENGAGED';
      continue;
    }
    f.x = nx;
    f.y = ny;
    f.state = 'ADVANCING';
  }
  separateFriendly(formations);
};
```

### Task 4.4: Spawning regiments

**Files:**
- Create: `lib/battle/spawn.ts`

- [ ] **Step 1: Write the module.** `stackLayout` is shared with the deployment view, so the block you place is exactly the block that fights.

```ts
import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import type { StackVisual, StackVisualIndex } from './deaths';
import { Formation, slotPosition } from './formations';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from './roles';
import { RULES } from './rules';
import type { BattleParticle, Team } from './types';

export interface StackLayout {
  visualCount: number;
  radius: number;
  files: number;
  gap: number;
  width: number;
  depth: number;
}

const sideTotal = (army: ArmyStack[]) => army.reduce((acc, s) => acc + Math.max(0, s.count), 0);

/** One compression ratio for both sides so relative army size stays visible. */
export const globalVisualScale = (playerArmy: ArmyStack[], enemyArmy: ArmyStack[], maxPerSide: number): number => {
  const largest = Math.max(sideTotal(playerArmy), sideTotal(enemyArmy));
  return largest > maxPerSide ? maxPerSide / largest : 1;
};

/** On-screen block of one regiment: a RULES.formationAspect (wide:deep) rectangle of dots. */
export const stackLayout = (stack: ArmyStack, sideArmy: ArmyStack[], globalScale: number, quality: GraphicsQuality): StackLayout => {
  const total = sideTotal(sideArmy);
  const densityMod = quality === 'BENCHMARK' && total > 10000 ? 0.5 : total > 100000 ? 0.7 : total > 10000 ? 0.9 : 1.0;
  const hp = UNIT_DEFINITIONS[stack.defId]?.baseStats.hp ?? 10;
  const radius = Math.max(0.5, (hp > 100 ? 2.5 : hp > 40 ? 1.8 : 1.2) * densityMod);
  const visualCount = stack.count > 0 ? Math.max(1, Math.ceil(stack.count * globalScale)) : 0;
  const files = Math.max(1, Math.ceil(Math.sqrt(visualCount * RULES.formationAspect)));
  const gap = Math.max(2.5, radius * 2 + 1.2);
  return { visualCount, radius, files, gap, width: files * gap, depth: Math.ceil(visualCount / files) * gap };
};

export interface SpawnInput {
  playerArmy: ArmyStack[];
  enemyArmy: ArmyStack[];
  positions: Record<string, { x: number; y: number }>;
  width: number;
  height: number;
  maxPerSide: number;
  quality: GraphicsQuality;
  playerColor: string;
  enemyColor: string;
}

export interface SpawnResult {
  particles: BattleParticle[];
  formations: Formation[];
  /** Same objects twice: by stack uid (store sync) and by formation index (volleys). */
  stacks: StackVisualIndex;
  visuals: StackVisual[];
}

export const spawnParticles = (input: SpawnInput): SpawnResult => {
  const particles: BattleParticle[] = [];
  const formations: Formation[] = [];
  const stacks: StackVisualIndex = new Map();
  const visuals: StackVisual[] = [];
  const globalScale = globalVisualScale(input.playerArmy, input.enemyArmy, input.maxPerSide);
  const pos = { x: 0, y: 0 };

  const initSide = (army: ArmyStack[], team: Team) => {
    const color = team === 'PLAYER' ? input.playerColor : input.enemyColor;
    const forwardY = team === 'PLAYER' ? -1 : 1;

    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      if (!def || stack.count <= 0) return;
      const layout = stackLayout(stack, army, globalScale, input.quality);
      const deploy = input.positions[stack.uid];
      const cx = deploy ? deploy.x * input.width : input.width / 2;
      const cy = deploy ? deploy.y * input.height : (team === 'PLAYER' ? input.height - 50 : 50);
      const role = getUnitRole(stack.defId);
      const isFlying = isUnitFlying(stack.defId);
      const reach = role === 'RANGED' ? RULES.rangedReach : role === 'MAGIC' ? RULES.magicReach : RULES.meleeReach;
      const index = formations.length;

      const formation: Formation = {
        uid: stack.uid,
        index,
        team,
        defId: stack.defId,
        role,
        isFlying,
        x: cx,
        y: cy + (forwardY * layout.depth) / 2, // deploy point is the block centre; anchor is its front edge
        fx: 0,
        fy: forwardY,
        files: layout.files,
        gap: layout.gap,
        speed: (RULES.closingPerSpeed * (def.baseStats.speed || 5) * (isFlying ? RULES.flyingSpeedMult : 1) * input.height) / RULES.tickMs,
        range: reach * input.height,
        discipline: getFormationDiscipline(stack.defId),
        live: layout.visualCount,
        state: 'HOLDING',
        volleyCooldown: Math.random() * 1000,
      };
      formations.push(formation);

      const slotOwner = new Int32Array(layout.visualCount).fill(-1);
      for (let slot = 0; slot < layout.visualCount; slot++) {
        slotPosition(formation, slot, pos);
        slotOwner[slot] = particles.length;
        particles.push({
          id: particles.length,
          stackId: stack.uid,
          stackIndex: index,
          slot,
          defId: stack.defId,
          x: pos.x + (Math.random() - 0.5) * 2,
          y: pos.y + (Math.random() - 0.5) * 2,
          vx: 0,
          vy: 0,
          team,
          color,
          radius: layout.radius,
          dead: false,
          role,
          isFlying,
        });
      }

      const visual: StackVisual = { team, stackIndex: index, slotOwner, alive: layout.visualCount, total: layout.visualCount, initialCount: stack.count };
      stacks.set(stack.uid, visual);
      visuals.push(visual);
    });
  };

  initSide(input.playerArmy, 'PLAYER');
  initSide(input.enemyArmy, 'ENEMY');
  return { particles, formations, stacks, visuals };
};
```

### Task 4.5: Casualties: front rank falls, rear rank steps up

**Files:**
- Rewrite: `lib/battle/deaths.ts`

- [ ] **Step 1: Replace the file contents.** This fixes the over-kill bug (#12): the kill target is computed against the stack's *starting* count, so the queue is idempotent and a respawn after a quality change lands on the right number. Melee kills take the front-most dot of a random file. Arrows and spells kill anywhere in the block. Every death pulls the column forward one slot, so holes walk to the back: the line keeps its frontage and gets shallower, as in Total War.

```ts
import type { ArmyStack } from '../../types';
import type { Formation } from './formations';
import type { BattleParticle, Team } from './types';

export interface StackVisual {
  team: Team;
  stackIndex: number;
  /** slotOwner[slot] = particle index, or -1 for an empty slot. */
  slotOwner: Int32Array;
  alive: number;
  total: number;
  initialCount: number;
}

export type StackVisualIndex = Map<string, StackVisual>;

/** Work out how many more dots each stack of `team` must lose to match `army`. */
export const queueStackLosses = (army: ArmyStack[], team: Team, index: StackVisualIndex, pending: Map<string, number>) => {
  const counts = new Map(army.map(s => [s.uid, s.count] as const));
  index.forEach((v, uid) => {
    if (v.team !== team || v.initialCount <= 0) return;
    const count = Math.max(0, counts.get(uid) ?? 0);
    let targetDead = Math.round(v.total * (1 - Math.min(1, count / v.initialCount)));
    if (count > 0) targetDead = Math.min(targetDead, v.total - 1); // a living stack keeps ≥1 dot
    pending.set(uid, Math.max(0, targetDead - (v.total - v.alive)));
  });
};

/** A random living dot. Holes collect at the back, so the occupied slots sit at the front. */
export const randomLiveDot = (v: StackVisual, files: number): number => {
  if (v.alive <= 0) return -1;
  const span = Math.min(v.slotOwner.length, v.alive + files);
  for (let t = 0; t < 8; t++) {
    const owner = v.slotOwner[Math.floor(Math.random() * span)];
    if (owner >= 0) return owner;
  }
  for (let s = 0; s < v.slotOwner.length; s++) if (v.slotOwner[s] >= 0) return v.slotOwner[s];
  return -1;
};

/** Front-most occupied slot of a random file. */
const frontSlot = (v: StackVisual, files: number): number => {
  for (let t = 0; t < 4; t++) {
    const file = Math.floor(Math.random() * files);
    for (let s = file; s < v.slotOwner.length; s += files) if (v.slotOwner[s] >= 0) return s;
  }
  return -1;
};

/** The dot behind steps into the gap; the hole walks to the back of the column. */
const closeRanks = (particles: BattleParticle[], v: StackVisual, files: number, slot: number) => {
  let s = slot;
  for (let behind = s + files; behind < v.slotOwner.length; behind += files) {
    const owner = v.slotOwner[behind];
    if (owner < 0) break;
    v.slotOwner[s] = owner;
    particles[owner].slot = s;
    v.slotOwner[behind] = -1;
    s = behind;
  }
};

/** Kill `share` of each stack's pending dots this frame (at least one). */
export const drainKills = (
  particles: BattleParticle[],
  index: StackVisualIndex,
  formations: Formation[],
  pending: Map<string, number>,
  meleeHit: Uint8Array,
  share: number,
  onDeath: (victim: BattleParticle) => void,
) => {
  pending.forEach((count, uid) => {
    if (count <= 0) return;
    const v = index.get(uid);
    if (!v) return;
    const f = formations[v.stackIndex];
    const now = Math.min(count, Math.max(1, Math.ceil(count * share)));
    let done = 0;
    for (let k = 0; k < now && v.alive > 0; k++) {
      // Melee eats the front rank; arrows and spells land anywhere in the block.
      let slot = meleeHit[v.stackIndex] ? frontSlot(v, f.files) : -1;
      if (slot < 0) {
        const owner = randomLiveDot(v, f.files);
        if (owner < 0) break;
        slot = particles[owner].slot;
      }
      const victim = particles[v.slotOwner[slot]];
      v.slotOwner[slot] = -1;
      victim.dead = true;
      v.alive--;
      done++;
      onDeath(victim);
      closeRanks(particles, v, f.files, slot);
    }
    f.live = v.alive;
    pending.set(uid, count - done);
  });
};
```

### Task 4.6: Dots and volleys

**Files:**
- Create: `lib/battle/simulation.ts`

- [ ] **Step 1: Write the module.** Each dot springs to its slot, and `discipline` sets the spring strength. The front two ranks of an engaged melee block churn and lean forward, which draws the clash line. A routing block breaks ranks. Shooters fire volleys (up to 24 shots per volley) from random dots into random dots of their target block.

```ts
import { BattleEffects, emitAttack } from './effects';
import { Formation, slotPosition } from './formations';
import { randomLiveDot, StackVisual } from './deaths';
import type { BattleParticle } from './types';

const slot = { x: 0, y: 0 };

export const stepDots = (particles: BattleParticle[], formations: Formation[], ms: number) => {
  if (ms <= 0) return;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.dead) continue;
    const f = formations[p.stackIndex];
    slotPosition(f, p.slot, slot);

    if (f.state === 'ROUTING') {
      // Ranks dissolve: every dot runs on its own after the fleeing block.
      p.vx = (p.vx + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
      p.vy = (p.vy + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
      p.x += (slot.x - p.x) * 0.002 * ms + p.vx;
      p.y += (slot.y - p.y) * 0.002 * ms + p.vy;
      continue;
    }

    let tx = slot.x;
    let ty = slot.y;
    // The front two ranks of an engaged melee block churn at the face: the clash line.
    if (f.state === 'ENGAGED' && p.slot < f.files * 2) {
      tx += (Math.random() - 0.5) * f.gap * 0.9 + f.fx * f.gap * 0.4;
      ty += (Math.random() - 0.5) * f.gap * 0.9 + f.fy * f.gap * 0.4;
    }
    const k = Math.min(1, (0.004 + 0.012 * f.discipline) * ms);
    p.x += (tx - p.x) * k;
    p.y += (ty - p.y) * k;
  }
};

export const emitVolleys = (
  formations: Formation[],
  particles: BattleParticle[],
  visuals: StackVisual[],
  engaged: Int32Array,
  fx: BattleEffects,
  ms: number,
) => {
  if (ms <= 0) return;
  for (const f of formations) {
    if (f.live <= 0 || f.state === 'ROUTING') continue;
    const ti = engaged[f.index];
    if (ti < 0 || formations[ti].live <= 0) continue;
    const shooter = f.role !== 'MELEE' && f.state === 'HOLDING';
    const monster = f.state === 'ENGAGED' && (f.defId.includes('dragon') || f.defId.includes('seraphim'));
    if (!shooter && !monster) continue;
    f.volleyCooldown -= ms;
    if (f.volleyCooldown > 0) continue;
    f.volleyCooldown = 1200 + Math.random() * 600;

    const shots = Math.min(24, Math.max(1, Math.ceil(f.live / 8)));
    for (let s = 0; s < shots; s++) {
      const from = randomLiveDot(visuals[f.index], f.files);
      const to = randomLiveDot(visuals[ti], formations[ti].files);
      if (from < 0 || to < 0) break;
      const a = particles[from];
      const b = particles[to];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (dist > 0) emitAttack(fx, a, b.x, b.y, dist);
    }
  }
};
```

### Task 4.7: Corpse layer, renderer, orchestration component

**Files:**
- Create: `lib/battle/corpseLayer.ts`
- Create: `lib/battle/renderCanvas2d.ts`
- Rewrite: `components/BattleCanvas.tsx`
- Modify: `components/modals/BattleModal.tsx`

- [ ] **Step 1: Corpse layer.** Each corpse is stamped once, so drawing all corpses becomes one `drawImage` per frame.

```ts
/** Offscreen canvas holding every corpse. One drawImage per frame instead of one per corpse. */
export class CorpseLayer {
  readonly canvas: HTMLCanvasElement = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D | null = this.canvas.getContext('2d');

  resize(width: number, height: number, dpr: number) {
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  clear() {
    if (!this.ctx) return;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  stamp(sprite: HTMLCanvasElement, x: number, y: number) {
    this.ctx?.drawImage(sprite, x - sprite.width / 2, y - sprite.height / 2);
  }
}
```

- [ ] **Step 2: Renderer.** Deployment now draws each stack as its **real block footprint** (same `stackLayout` as the battle), with a thick line on the edge that faces the enemy. It also draws the rank divider, matchup lines and selection highlight.

```ts
import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import { DotSpriteCache } from './dotSprites';
import { PLAYER_FRONT_MAX_Y } from './deploy';
import { likelyTarget } from './resolve';
import { getUnitRole } from './roles';
import { globalVisualScale, stackLayout } from './spawn';
import type { BattleParticle } from './types';

export interface DeploymentView {
  width: number;
  height: number;
  playerArmy: ArmyStack[];
  enemyArmy: ArmyStack[];
  positions: Record<string, { x: number; y: number }>;
  playerColor: string;
  enemyColor: string;
  draggingId: string | null;
  selectedUid: string | null;
  maxPerSide: number;
  quality: GraphicsQuality;
}

export const drawDeployment = (ctx: CanvasRenderingContext2D, v: DeploymentView) => {
  const { width, height } = v;

  // Player zone
  ctx.fillStyle = 'rgba(255, 0, 0, 0.05)';
  ctx.fillRect(0, height * 0.55, width, height * 0.45);
  ctx.strokeStyle = '#331111';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(0, height * 0.55);
  ctx.lineTo(width, height * 0.55);
  ctx.stroke();

  // Front / rear rank divider
  ctx.strokeStyle = '#262626';
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 6]);
  ctx.beginPath();
  ctx.moveTo(0, height * PLAYER_FRONT_MAX_Y);
  ctx.lineTo(width, height * PLAYER_FRONT_MAX_Y);
  ctx.stroke();
  ctx.fillStyle = '#555';
  ctx.font = '10px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('FRONT RANK', 8, height * 0.55 + 14);
  ctx.fillText('REAR RANK', 8, height * PLAYER_FRONT_MAX_Y + 14);

  // Matchup lines: who each of your regiments will most likely fight
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.35)';
  ctx.setLineDash([4, 4]);
  for (const stack of v.playerArmy) {
    const from = v.positions[stack.uid];
    const foe = likelyTarget(stack, 'PLAYER', v.enemyArmy, v.positions);
    const to = foe ? v.positions[foe.uid] : undefined;
    if (!from || !to) continue;
    ctx.beginPath();
    ctx.moveTo(from.x * width, from.y * height);
    ctx.lineTo(to.x * width, to.y * height);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const scale = globalVisualScale(v.playerArmy, v.enemyArmy, v.maxPerSide);
  const drawBlocks = (army: ArmyStack[], isPlayer: boolean) => {
    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      const pos = v.positions[stack.uid];
      if (!def || !pos) return;
      const layout = stackLayout(stack, army, scale, v.quality);
      const x = pos.x * width;
      const y = pos.y * height;
      const w = Math.max(12, layout.width);
      const h = Math.max(6, layout.depth);
      const color = isPlayer ? v.playerColor : v.enemyColor;
      const highlighted = v.draggingId === stack.uid || v.selectedUid === stack.uid;

      ctx.globalAlpha = 0.25;
      ctx.fillStyle = color;
      ctx.fillRect(x - w / 2, y - h / 2, w, h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.lineWidth = highlighted ? 2.5 : 1;
      ctx.strokeRect(x - w / 2, y - h / 2, w, h);

      // Front edge: the side that faces the enemy
      const frontY = isPlayer ? y - h / 2 : y + h / 2;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - w / 2, frontY);
      ctx.lineTo(x + w / 2, frontY);
      ctx.stroke();

      const role = getUnitRole(stack.defId);
      ctx.fillStyle = isPlayer ? '#fff' : '#aaa';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${role === 'RANGED' ? '🏹' : role === 'MAGIC' ? '✨' : '⚔️'} ${def.name.substring(0, 2).toUpperCase()}`, x, y);
      ctx.font = '10px sans-serif';
      ctx.fillStyle = isPlayer ? '#aaa' : '#666';
      ctx.fillText(stack.count.toLocaleString(), x, isPlayer ? y + h / 2 + 10 : y - h / 2 - 10);
    });
  };
  drawBlocks(v.playerArmy, true);
  drawBlocks(v.enemyArmy, false);

  ctx.fillStyle = '#666';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DRAG REGIMENTS TO POSITION · TAP TO INSPECT', width * 0.5, height - 20);
};

export const drawParticles = (ctx: CanvasRenderingContext2D, particles: BattleParticle[], sprites: DotSpriteCache) => {
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.dead) continue;
    const sprite = sprites.get(p.color, p.radius, p.isFlying);
    ctx.drawImage(sprite, p.x - sprite.width / 2, p.y - sprite.height / 2);
  }
};
```

- [ ] **Step 3: Replace `components/BattleCanvas.tsx` entirely**

```tsx
import React, { useEffect, useRef, useState } from 'react';
import { ArmyStack } from '../types';
import { useGameStore } from '../store/gameStore';
import { PLAYBACK_STEP_MS } from '../store/battleStore';
import { BATTLE_QUALITY } from '../lib/battleQuality';
import { BattleParticle, Engagement, Team } from '../lib/battle/types';
import { BattlePerfTracker, drawPerfOverlay } from '../lib/battle/perf';
import { createEffects, updateAndDrawEffects } from '../lib/battle/effects';
import { DotSpriteCache } from '../lib/battle/dotSprites';
import { drainKills, queueStackLosses, StackVisual, StackVisualIndex } from '../lib/battle/deaths';
import { Formation, stepFormations } from '../lib/battle/formations';
import { globalVisualScale, spawnParticles, stackLayout } from '../lib/battle/spawn';
import { emitVolleys, stepDots } from '../lib/battle/simulation';
import { CorpseLayer } from '../lib/battle/corpseLayer';
import { drawDeployment, drawParticles } from '../lib/battle/renderCanvas2d';

interface BattleCanvasProps {
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    width: number;
    height: number;
    isPaused: boolean;
    playerColor: string;
    enemyColor: string;
    phase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
    deploymentPositions: Record<string, {x: number, y: number}>;
    onUpdatePosition: (uid: string, x: number, y: number) => void;
    engagements: Engagement[];
    /** 1/2/4/8 — regiments march and effects play at the same speed as the fight. */
    playbackSpeed: number;
    /** Side that broke and is fleeing (only after a ROUTED ending). */
    routingTeam: Team | null;
    selectedUid: string | null;
    onSelectStack: (uid: string | null) => void;
}

const TIME_BASE_SPEED = 0.3;
const CORPSE_COLOR = '#1a0505';
const MIN_HIT = 30;

export const BattleCanvas = ({
    playerArmy, enemyArmy, width, height, isPaused, playerColor, enemyColor, phase,
    deploymentPositions, onUpdatePosition, engagements, playbackSpeed, routingTeam, selectedUid, onSelectStack,
}: BattleCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const quality = useGameStore(s => s.settings.graphics);
    const qualityConfig = BATTLE_QUALITY[quality];
    const showPerf = quality === 'BENCHMARK';
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    // Battle state lives in refs: mutated every frame, never triggers React renders
    const particlesRef = useRef<BattleParticle[]>([]);
    const formationsRef = useRef<Formation[]>([]);
    const stacksRef = useRef<StackVisualIndex>(new Map());
    const visualsRef = useRef<StackVisual[]>([]);
    const pendingKillsRef = useRef(new Map<string, number>());
    const engagedRef = useRef(new Int32Array(0));
    const meleeHitRef = useRef(new Uint8Array(0));
    const fxRef = useRef(createEffects());
    const corpseLayerRef = useRef(new CorpseLayer());
    const perfTrackerRef = useRef(new BattlePerfTracker());
    const dotSpritesRef = useRef(new DotSpriteCache());
    const animationFrameRef = useRef(0);
    const lastTimeRef = useRef(0);
    const sizeRef = useRef({ width, height });

    // Live props for the rAF loop, so it doesn't restart on every playback step
    const livePlayerArmy = useRef(playerArmy);
    const liveEnemyArmy = useRef(enemyArmy);
    const livePositions = useRef(deploymentPositions);
    const livePaused = useRef(isPaused);
    const liveSpeed = useRef(playbackSpeed);
    const liveRouting = useRef(routingTeam);
    livePlayerArmy.current = playerArmy;
    liveEnemyArmy.current = enemyArmy;
    livePositions.current = deploymentPositions;
    livePaused.current = isPaused;
    liveSpeed.current = playbackSpeed;
    liveRouting.current = routingTeam;

    const [draggingId, setDraggingId] = useState<string | null>(null);
    const dragOffset = useRef({ x: 0, y: 0 });

    // --- INPUT (deployment): hit-test the real block footprint ---
    const hitStack = (army: ArmyStack[], x: number, y: number) => {
        const scale = globalVisualScale(livePlayerArmy.current, liveEnemyArmy.current, qualityConfig.maxVisiblePerSide);
        return army.find(stack => {
            const pos = livePositions.current[stack.uid];
            if (!pos) return false;
            const layout = stackLayout(stack, army, scale, quality);
            return Math.abs(x - pos.x * width) < Math.max(MIN_HIT, layout.width) / 2
                && Math.abs(y - pos.y * height) < Math.max(MIN_HIT, layout.depth) / 2;
        });
    };

    const handlePointerDown = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT') return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;

        const own = hitStack(livePlayerArmy.current, x, y);
        if (own) {
            const pos = livePositions.current[own.uid];
            setDraggingId(own.uid);
            onSelectStack(own.uid);
            dragOffset.current = { x: x - pos.x * width, y: y - pos.y * height };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
            return;
        }
        const foe = hitStack(liveEnemyArmy.current, x, y);
        onSelectStack(foe ? foe.uid : null);
    };

    const handlePointerMove = (e: React.PointerEvent) => {
        if (phase !== 'DEPLOYMENT' || !draggingId) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        const newX = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left - dragOffset.current.x) / width));
        const newY = Math.max(0.55, Math.min(0.95, (e.clientY - rect.top - dragOffset.current.y) / height));
        onUpdatePosition(draggingId, newX, newY);
    };

    const handlePointerUp = (e: React.PointerEvent) => {
        if (!draggingId) return;
        setDraggingId(null);
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
    };

    // --- RESIZE: rescale the running battle instead of respawning it ---
    useEffect(() => {
        const prev = sizeRef.current;
        sizeRef.current = { width, height };
        const corpses = corpseLayerRef.current;
        corpses.resize(width, height, dpr);
        if (!prev.width || !prev.height || particlesRef.current.length === 0) return;
        const sx = width / prev.width;
        const sy = height / prev.height;
        for (const f of formationsRef.current) {
            f.x *= sx; f.y *= sy;
            f.speed *= sy; f.range *= sy;
        }
        for (const p of particlesRef.current) {
            p.x *= sx; p.y *= sy;
            if (p.dead) corpses.stamp(dotSpritesRef.current.get(CORPSE_COLOR, p.radius), p.x, p.y);
        }
    }, [width, height, dpr]);

    // --- SPAWN when combat begins or quality changes ---
    useEffect(() => {
        if (phase !== 'COMBAT') return;
        const spawned = spawnParticles({
            playerArmy: livePlayerArmy.current,
            enemyArmy: liveEnemyArmy.current,
            positions: livePositions.current,
            width: sizeRef.current.width,
            height: sizeRef.current.height,
            maxPerSide: qualityConfig.maxVisiblePerSide,
            quality,
            playerColor,
            enemyColor,
        });
        particlesRef.current = spawned.particles;
        formationsRef.current = spawned.formations;
        stacksRef.current = spawned.stacks;
        visualsRef.current = spawned.visuals;
        engagedRef.current = new Int32Array(spawned.formations.length).fill(-1);
        meleeHitRef.current = new Uint8Array(spawned.formations.length);
        pendingKillsRef.current.clear();
        fxRef.current = createEffects();
        corpseLayerRef.current.clear();
        lastTimeRef.current = 0;
    }, [phase, quality, playerColor, enemyColor]);

    // --- LOSSES: each playback step's counts top up the kill queue ---
    useEffect(() => {
        if (phase === 'DEPLOYMENT') return;
        queueStackLosses(playerArmy, 'PLAYER', stacksRef.current, pendingKillsRef.current);
        queueStackLosses(enemyArmy, 'ENEMY', stacksRef.current, pendingKillsRef.current);
    }, [playerArmy, enemyArmy, phase]);

    // --- ENGAGEMENTS: which regiment marches on which, and who is taking melee hits ---
    useEffect(() => {
        const engaged = engagedRef.current;
        const meleeHit = meleeHitRef.current;
        engaged.fill(-1);
        meleeHit.fill(0);
        for (const e of engagements) {
            const a = stacksRef.current.get(e.attackerUid);
            const t = stacksRef.current.get(e.targetUid);
            if (!a || !t) continue;
            engaged[a.stackIndex] = t.stackIndex;
            if (e.kills > 0 && formationsRef.current[a.stackIndex]?.role === 'MELEE') meleeHit[t.stackIndex] = 1;
        }
    }, [engagements, phase]);

    // --- MAIN LOOP ---
    useEffect(() => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;

        const loop = (timestamp: number) => {
            const frameStart = performance.now();
            if (!lastTimeRef.current) lastTimeRef.current = timestamp;
            const rawDt = timestamp - lastTimeRef.current;
            lastTimeRef.current = timestamp;
            const paused = livePaused.current;
            const speed = liveSpeed.current;
            const battleMs = paused ? 0 : Math.min(rawDt, 64) * speed;
            const dt = Math.min(rawDt, 64) / 16.66;
            const timeScale = paused ? 0 : TIME_BASE_SPEED * dt * speed;

            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.fillStyle = '#050505';
            ctx.fillRect(0, 0, width, height);

            if (phase === 'DEPLOYMENT') {
                drawDeployment(ctx, {
                    width, height,
                    playerArmy: livePlayerArmy.current,
                    enemyArmy: liveEnemyArmy.current,
                    positions: livePositions.current,
                    playerColor, enemyColor, draggingId, selectedUid,
                    maxPerSide: qualityConfig.maxVisiblePerSide,
                    quality,
                });
                animationFrameRef.current = requestAnimationFrame(loop);
                return;
            }

            const particles = particlesRef.current;
            const formations = formationsRef.current;
            const fx = fxRef.current;
            const sprites = dotSpritesRef.current;
            const simStart = performance.now();

            if (!paused) {
                // Show each step's deaths within the ~100 ms they happened in. A one-tick slaughter looks like one.
                const share = Math.min(1, rawDt / (PLAYBACK_STEP_MS * 0.8));
                drainKills(particles, stacksRef.current, formations, pendingKillsRef.current, meleeHitRef.current, share, victim => {
                    corpseLayerRef.current.stamp(sprites.get(CORPSE_COLOR, victim.radius), victim.x, victim.y);
                    for (let g = 0; g < 3; g++) {
                        fx.gore.push({ x: victim.x, y: victim.y, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, life: 1.0, color: victim.color });
                    }
                });
                stepFormations(formations, engagedRef.current, liveRouting.current, battleMs);
                stepDots(particles, formations, battleMs);
                emitVolleys(formations, particles, visualsRef.current, engagedRef.current, fx, battleMs);
            }
            const simMs = performance.now() - simStart;

            ctx.save();
            if (fx.shake > 0) {
                ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
                if (!paused) {
                    fx.shake *= Math.pow(0.9, dt);
                    if (fx.shake < 0.5) fx.shake = 0;
                }
            }

            ctx.drawImage(corpseLayerRef.current.canvas, 0, 0, width, height);
            drawParticles(ctx, particles, sprites);

            const effectsStart = performance.now();
            updateAndDrawEffects(ctx, fx, timeScale, qualityConfig.maxEffects);
            const effectsMs = performance.now() - effectsStart;
            ctx.restore();

            if (showPerf) {
                let alive = 0;
                for (let i = 0; i < particles.length; i++) if (!particles[i].dead) alive++;
                const frameMs = performance.now() - frameStart;
                perfTrackerRef.current.push({
                    frameMs, simMs, effectsMs,
                    renderMs: Math.max(0, frameMs - simMs - effectsMs),
                    activeParticles: alive,
                    deadParticles: particles.length - alive,
                    effects: fx.gore.length + fx.projectiles.length + fx.beams.length + fx.explosions.length + fx.breath.length,
                });
                drawPerfOverlay(ctx, perfTrackerRef.current.average());
            }

            animationFrameRef.current = requestAnimationFrame(loop);
        };

        animationFrameRef.current = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(animationFrameRef.current);
    }, [width, height, dpr, phase, quality, playerColor, enemyColor, draggingId, selectedUid, showPerf]);

    return (
        <canvas
            ref={canvasRef}
            width={Math.round(width * dpr)}
            height={Math.round(height * dpr)}
            style={{ width, height }}
            className="bg-black touch-none"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
        />
    );
};
```

- [ ] **Step 4: Wire the modal.** In `components/modals/BattleModal.tsx`, extend the store destructure (lines 10-15):

```tsx
    const {
        isActive, playerArmy, enemyArmy, logs,
        startBattle, retreat, battleType, skipBattle,
        battleOutcome, loot, closeBattle, initialPlayerArmy, initialEnemyArmy,
        territoryId, isFighting, battlePhase, deploymentPositions, updateDeploymentPosition,
        engagements, isPaused, playbackSpeed, endReason,
    } = useBattleStore();
    const [selectedUid, setSelectedUid] = useState<string | null>(null);

    // A broken army runs off the field before the results card covers it.
    const routingTeam = endReason === 'ROUTED' ? (battleOutcome === 'VICTORY' ? 'ENEMY' : 'PLAYER') : null;
    const [resultsVisible, setResultsVisible] = useState(false);
    useEffect(() => {
        if (battleOutcome === 'NONE') { setResultsVisible(false); return; }
        const timer = setTimeout(() => setResultsVisible(true), endReason === 'ROUTED' ? 2500 : 600);
        return () => clearTimeout(timer);
    }, [battleOutcome, endReason]);
```

At the top of `renderResultScreen`, change `if (battleOutcome === 'NONE') return null;` to:

```tsx
        if (battleOutcome === 'NONE' || !resultsVisible) return null;
```

Replace the `<BattleCanvas … />` element (lines 175-187) with:

```tsx
                    <BattleCanvas
                        playerArmy={playerArmy}
                        enemyArmy={enemyArmy}
                        width={dimensions.width}
                        height={dimensions.height}
                        isPaused={isPaused}
                        playerColor={playerColor}
                        enemyColor={enemyColor}
                        phase={battlePhase}
                        deploymentPositions={deploymentPositions}
                        onUpdatePosition={updateDeploymentPosition}
                        engagements={engagements}
                        playbackSpeed={playbackSpeed}
                        routingTeam={routingTeam}
                        selectedUid={selectedUid}
                        onSelectStack={setSelectedUid}
                    />
```

(`battleStarted` is gone. The kill queue only fills when counts change, so the canvas no longer needs it.)

- [ ] **Step 5: Typecheck + build.** Expected: clean. A common miss: leftover references to `PressureCell`, `slotX`, `slotOffsetX`, `trimCapped`, `applyStackLoss` or `battleStarted`. Grep for those names and fix.

- [ ] **Step 6: Commit**

```bash
git add lib/battle/effects.ts lib/battle/types.ts lib/battle/formations.ts lib/battle/spawn.ts lib/battle/deaths.ts lib/battle/simulation.ts lib/battle/corpseLayer.ts lib/battle/renderCanvas2d.ts components/BattleCanvas.tsx components/modals/BattleModal.tsx
git commit -m "feat(battle): regiment formations — blocks march, meet face to face, thin from the front"
```

**Boris live check (Phase 4):**
- **Deployment:** you drag real blocks sized by army strength.
- **Battle:** regiments march as rectangles and turn to face their target. Melee blocks stop face to face, and their front two ranks churn along a clash line.
- **Casualties:** when the front rank dies, the rank behind steps up. Blocks keep their width and get shallower. Arrows and spells thin the whole block.
- **Discipline:** zombie hordes straggle loosely; knights stay crisp.
- **Movement:** a second-line regiment slides around the first instead of walking through it, and a 4× fight marches 4× faster.
- **Rout:** a broken army dissolves and runs before the results card appears.
- **Display:** the window resize, HiDPI and perf-box checks from v3 still apply.

---

## Phase 5 — Battle UI

### Task 5.1: Controls (pause, speed, finish, retreat, log)

**Files:**
- Create: `components/battle/BattleControls.tsx`
- Modify: `components/modals/BattleModal.tsx:200-235` (controls bar)

- [ ] **Step 1: Write the component**

```tsx
import React from 'react';
import { PlaybackSpeed, useBattleStore } from '../../store/battleStore';
import { GiCheckMark, GiPauseButton, GiPlayButton, GiRunningNinja, GiSwordsEmblem } from '../../lib/icons';

const SPEEDS: PlaybackSpeed[] = [1, 2, 4, 8];
const pill = 'px-4 py-3 rounded-full border backdrop-blur-md flex items-center gap-2 transition-all disabled:opacity-30';

export const BattleControls = ({ onToggleLog, logOpen }: { onToggleLog: () => void; logOpen: boolean }) => {
    const {
        battlePhase, isFighting, isPaused, playbackSpeed, battleOutcome,
        startBattle, pauseBattle, resumeBattle, setPlaybackSpeed, skipBattle, retreat, autoDeployPlayer,
    } = useBattleStore();

    return (
        <div className="flex flex-wrap justify-center gap-2">
            <button onClick={retreat} disabled={battleOutcome !== 'NONE'} className={`${pill} bg-black/80 border-gray-600 text-gray-400 hover:text-white`}>
                <GiRunningNinja /> Retreat
            </button>

            {battlePhase === 'DEPLOYMENT' && (
                <>
                    <button onClick={autoDeployPlayer} className={`${pill} bg-black/80 border-gray-600 text-gray-300 hover:text-white`}>
                        Auto-deploy
                    </button>
                    <button onClick={startBattle} className={`${pill} px-10 bg-yellow-900 text-white border-yellow-600 hover:bg-yellow-800 font-bold`}>
                        <GiSwordsEmblem /> START BATTLE
                    </button>
                </>
            )}

            {isFighting && (
                <>
                    <button onClick={isPaused ? resumeBattle : pauseBattle} className={`${pill} bg-black/80 border-red-700 text-red-400`}>
                        {isPaused ? <GiPlayButton /> : <GiPauseButton />} {isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <div className="flex rounded-full border border-gray-700 overflow-hidden backdrop-blur-md">
                        {SPEEDS.map(speed => (
                            <button
                                key={speed}
                                onClick={() => setPlaybackSpeed(speed)}
                                className={`px-3 py-3 text-sm font-mono ${playbackSpeed === speed ? 'bg-red-900 text-white' : 'bg-black/80 text-gray-400'}`}
                            >
                                {speed}×
                            </button>
                        ))}
                    </div>
                    <button onClick={skipBattle} className={`${pill} border-yellow-600 bg-yellow-900/20 text-yellow-500 font-bold`}>
                        <GiCheckMark /> FINISH
                    </button>
                </>
            )}

            <button onClick={onToggleLog} className={`${pill} bg-black/80 ${logOpen ? 'border-red-600 text-red-400' : 'border-gray-600 text-gray-400'}`}>
                Log
            </button>
        </div>
    );
};
```

`GiPlayButton` and `GiPauseButton` are already imported by `BattleModal.tsx` from `lib/icons`, so they are exported.

- [ ] **Step 2: Replace the controls bar** in `BattleModal.tsx` (the `{/* Controls Bar */}` div, lines 200-235):

```tsx
            {/* Controls Bar */}
            <div className={`absolute bottom-0 left-0 right-0 z-20 p-4 bg-gradient-to-t from-black to-transparent flex justify-center ${battleOutcome !== 'NONE' ? 'hidden' : ''}`}>
                <BattleControls onToggleLog={() => setViewingLog(v => !v)} logOpen={viewingLog} />
            </div>
```

Import: `import { BattleControls } from '../battle/BattleControls';`.

### Task 5.2: Army strength panels with morale

**Files:**
- Create: `components/battle/ArmyStrengthPanel.tsx`
- Modify: `components/modals/BattleModal.tsx:155-169` (Army Strength HUD)

- [ ] **Step 1: Write the component**

```tsx
import React from 'react';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { isFearless } from '../../lib/battle/rules';

interface Props {
    title: string;
    color: string;
    initial: ArmyStack[];
    current: ArmyStack[];
    morale: number;
    align: 'left' | 'right';
}

export const ArmyStrengthPanel = ({ title, color, initial, current, morale, align }: Props) => {
    const total = current.reduce((a, s) => a + Math.max(0, s.count), 0);
    const fearless = initial.length > 0 && initial.every(isFearless);

    return (
        <div className={`w-56 max-w-[45vw] pointer-events-auto ${align === 'right' ? 'text-right' : ''}`}>
            <div className="text-xs font-bold uppercase" style={{ color }}>{title}</div>
            <div className="text-xl font-gothic text-white">{total.toLocaleString()} Units</div>
            <div className="mt-1 text-[10px] uppercase tracking-widest text-gray-500">
                {fearless ? 'Fearless' : `Morale ${Math.round(morale)}%`}
            </div>
            {!fearless && (
                <div className="h-1 bg-gray-800 rounded mt-0.5">
                    <div className="h-1 rounded transition-all duration-300" style={{ width: `${Math.max(0, Math.min(100, morale))}%`, background: color }} />
                </div>
            )}
            <div className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                {initial.map(start => {
                    const now = current.find(s => s.uid === start.uid)?.count ?? 0;
                    const share = start.count > 0 ? Math.max(0, now) / start.count : 0;
                    return (
                        <div key={start.uid} className={`text-[10px] ${now <= 0 ? 'opacity-40 line-through' : ''}`}>
                            <div className="flex justify-between gap-2 text-gray-300">
                                <span className="truncate">{UNIT_DEFINITIONS[start.defId]?.name ?? start.defId}</span>
                                <span className="font-mono">{Math.max(0, now).toLocaleString()}</span>
                            </div>
                            <div className="h-0.5 bg-gray-800">
                                <div className="h-0.5 transition-all duration-300" style={{ width: `${share * 100}%`, background: color }} />
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
```

- [ ] **Step 2: Replace the "Army Strength HUD"** block (lines 155-169) with:

```tsx
                <div className="flex gap-4">
                    <ArmyStrengthPanel title="Your Army" color={playerColor} initial={initialPlayerArmy} current={playerArmy} morale={morale.PLAYER} align="left" />
                    <ArmyStrengthPanel title="Enemy Army" color={enemyColor} initial={initialEnemyArmy} current={enemyArmy} morale={morale.ENEMY} align="right" />
                </div>
```

Add `morale` to the store destructure and import `ArmyStrengthPanel` from `'../battle/ArmyStrengthPanel'`.

### Task 5.3: Combat log drawer

**Files:**
- Create: `components/battle/BattleLogDrawer.tsx`
- Modify: `components/modals/BattleModal.tsx` (render drawer; `logsEndRef` moves into the drawer)

- [ ] **Step 1: Write the component**

```tsx
import React, { useEffect, useRef } from 'react';
import type { CombatLogEntry } from '../../lib/battle/types';

const TONE: Record<CombatLogEntry['type'], string> = {
    damage: 'text-gray-400',
    death: 'text-red-400',
    heal: 'text-green-400',
    info: 'text-yellow-500',
};

export const BattleLogDrawer = ({ logs, onClose }: { logs: CombatLogEntry[]; onClose: () => void }) => {
    const endRef = useRef<HTMLDivElement>(null);
    useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [logs]);

    return (
        <div className="absolute top-24 bottom-24 right-2 z-30 w-80 max-w-[calc(100vw-1rem)] bg-black/85 border border-void-700 rounded backdrop-blur-md flex flex-col">
            <div className="flex justify-between items-center px-3 py-2 border-b border-void-700">
                <span className="text-xs uppercase tracking-widest text-gray-400">War Chronicle</span>
                <button onClick={onClose} className="text-gray-500 hover:text-white text-sm">✕</button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 font-mono text-[11px]">
                {logs.map((l, i) => (
                    <div key={i} className={TONE[l.type]}>{l.message}</div>
                ))}
                <div ref={endRef} />
            </div>
        </div>
    );
};
```

- [ ] **Step 2: Render it in the modal** just before `{/* Result Overlay */}`:

```tsx
            {viewingLog && <BattleLogDrawer logs={logs} onClose={() => setViewingLog(false)} />}
```

Delete the now-unused `logsEndRef` and its scroll `useEffect` from `BattleModal.tsx` (lines 23, 28-33). Import `BattleLogDrawer` from `'../battle/BattleLogDrawer'`.

### Task 5.4: Tap-to-inspect stack card

**Files:**
- Create: `components/battle/StackInfoCard.tsx`
- Modify: `components/modals/BattleModal.tsx`

- [ ] **Step 1: Write the component**

```tsx
import React from 'react';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { calculateStackStats } from '../../lib/armyUtils';
import { isFrontRank } from '../../lib/battle/deploy';
import { likelyTarget } from '../../lib/battle/resolve';
import { getUnitRole } from '../../lib/battle/roles';

interface Props {
    uid: string;
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    positions: Record<string, { x: number; y: number }>;
    onClose: () => void;
}

export const StackInfoCard = ({ uid, playerArmy, enemyArmy, positions, onClose }: Props) => {
    const isPlayer = playerArmy.some(s => s.uid === uid);
    const army = isPlayer ? playerArmy : enemyArmy;
    const stack = army.find(s => s.uid === uid);
    const def = stack ? UNIT_DEFINITIONS[stack.defId] : undefined;
    if (!stack || !def) return null;

    const side = isPlayer ? 'PLAYER' : 'ENEMY';
    const stats = calculateStackStats(stack, army);
    const foe = likelyTarget(stack, side, isPlayer ? enemyArmy : playerArmy, positions);
    const foeName = foe ? UNIT_DEFINITIONS[foe.defId]?.name : null;

    return (
        <div className="absolute left-2 bottom-24 z-30 w-72 max-w-[calc(100vw-1rem)] bg-black/90 border border-void-700 rounded p-3 text-xs text-gray-300 pointer-events-auto">
            <div className="flex justify-between items-start">
                <div>
                    <div className="font-gothic text-base text-white">{def.name}</div>
                    <div className="text-gray-500">{stack.count.toLocaleString()} · {getUnitRole(stack.defId)} · {isFrontRank(side, positions[uid]) ? 'Front rank' : 'Rear rank'}</div>
                </div>
                <button onClick={onClose} className="text-gray-500 hover:text-white">✕</button>
            </div>
            <div className="grid grid-cols-3 gap-1 mt-2 font-mono text-center">
                <div>DMG<br /><span className="text-white">{def.baseStats.damage}</span></div>
                <div>HP<br /><span className="text-white">{def.baseStats.hp}</span></div>
                <div>DEF<br /><span className="text-white">{Math.round(stats.defense)}</span></div>
            </div>
            {stats.activeSynergies.length > 0 && (
                <div className="mt-2 text-purple-300">{stats.activeSynergies.join(' · ')}</div>
            )}
            {foeName && <div className="mt-2 text-red-400">Likely opponent: {foeName}</div>}
            <div className="mt-2 text-gray-500 italic">{def.description}</div>
        </div>
    );
};
```

- [ ] **Step 2: Render it in the modal** next to the log drawer:

```tsx
            {selectedUid && battleOutcome === 'NONE' && (
                <StackInfoCard uid={selectedUid} playerArmy={playerArmy} enemyArmy={enemyArmy} positions={deploymentPositions} onClose={() => setSelectedUid(null)} />
            )}
```

Import `StackInfoCard` from `'../battle/StackInfoCard'`.

### Task 5.5: Results breakdown with reason

**Files:**
- Modify: `components/modals/BattleModal.tsx` (`renderResultScreen`)

- [ ] **Step 1: Add the reason line.** (`endReason` is already in the destructure since Task 4.7.) Inside `renderResultScreen`, after the `flavor` assignments, add:

```tsx
        const reasonText =
            battleOutcome === 'RETREAT' && !endReason ? 'You sounded the retreat. The rear guard bought your escape.'
            : endReason === 'ROUTED' ? (battleOutcome === 'VICTORY' ? 'Their line broke and they fled into the dark.' : 'Your living soldiers broke and ran.')
            : endReason === 'STALEMATE' ? 'Dawn came before either host yielded.'
            : endReason === 'ANNIHILATED' ? (battleOutcome === 'VICTORY' ? 'Not one defender remains standing.' : 'Your host was destroyed to the last.')
            : '';
```

Render it under the flavor `<p>`:

```tsx
                {reasonText && <p className="text-gray-500 text-xs uppercase tracking-widest mb-6 text-center">{reasonText}</p>}
```

- [ ] **Step 2: Add the per-stack casualty table** after the two summary boxes:

```tsx
                <div className="w-full max-w-lg mb-8 max-h-48 overflow-y-auto text-xs">
                    {initialPlayerArmy.map(start => {
                        const end = playerArmy.find(s => s.uid === start.uid)?.count ?? 0;
                        return (
                            <div key={start.uid} className="flex justify-between border-b border-void-800 py-1 text-gray-300">
                                <span>{UNIT_DEFINITIONS[start.defId]?.name ?? start.defId}</span>
                                <span className="font-mono">
                                    {end.toLocaleString()} / {start.count.toLocaleString()}
                                    <span className="text-red-500 ml-2">−{(start.count - end).toLocaleString()}</span>
                                </span>
                            </div>
                        );
                    })}
                </div>
```

- [ ] **Step 3: Typecheck + build.** Expected: clean. Remove any icon imports in `BattleModal.tsx` that are now unused (`GiPlayButton`, `GiPauseButton`, `GiCheckMark`, `GiRunningNinja`, `GiBrokenBone` moved or were never used). Unused imports are not a compile error here, but keep the file clean.

- [ ] **Step 4: Commit**

```bash
git add components/battle components/modals/BattleModal.tsx
git commit -m "feat(battle): controls, strength/morale panels, log drawer, stack inspect, results breakdown"
```

**Boris live check (Phase 5):** On a phone-width window nothing overflows sideways. The panels stack and the log drawer fits. Pause freezes dots and effects. 4× plays about 4× faster. Tapping an enemy stack in deployment shows its card. Auto-deploy snaps your stacks into two rows. The results screen says *why* you won or lost.

---

## Phase 6 — Balance pass and docs

### Task 6.1: DevTools balance sampler

**Files:**
- Create: `lib/battle/balance.ts`
- Modify: `store/battleStore.ts` (register at module end)

- [ ] **Step 1: Write the module.** It runs the real resolver over many seeds against a territory's garrison using your current army and auto-deploy. It changes no game state.

```ts
import { calculateArmyPower } from '../armyUtils';
import { useGameStore } from '../../store/gameStore';
import { useTerritoryStore } from '../../store/territoryStore';
import { battleDuration, generateEnemyGarrison } from '../../store/battleStore';
import { autoDeploy } from './deploy';
import { resolveBattle } from './resolve';
import { garrisonSeed } from './rng';

/** DevTools: __ndBattle.sample('<territoryId>', 100) */
export const sampleBattle = (territoryId: string, samples = 100) => {
  const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
  const army = useGameStore.getState().army;
  if (!territory || army.length === 0) {
    console.warn('sampleBattle: unknown territory or empty army');
    return;
  }
  const enemy = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
  const positions = { ...autoDeploy(army, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
  const startUnits = army.reduce((a, s) => a + s.count, 0);
  const tally = { wins: 0, losses: 0, stalemates: 0, routs: 0, ticks: 0, seconds: 0, lossShare: 0 };

  for (let seed = 1; seed <= samples; seed++) {
    const t = resolveBattle({ player: army, enemy, positions, seed });
    if (t.winner === 'PLAYER') tally.wins++;
    else if (t.winner === 'ENEMY') tally.losses++;
    else tally.stalemates++;
    if (t.reason === 'ROUTED') tally.routs++;
    tally.ticks += t.frames.length - 1;
    tally.seconds += battleDuration(t) / 1000;
    tally.lossShare += 1 - t.finalPlayer.reduce((a, s) => a + s.count, 0) / Math.max(1, startUnits);
  }

  console.table({
    territory: territory.name,
    playerPower: calculateArmyPower(army),
    enemyPower: calculateArmyPower(enemy),
    winRate: `${Math.round((tally.wins / samples) * 100)}%`,
    lossRate: `${Math.round((tally.losses / samples) * 100)}%`,
    stalemateRate: `${Math.round((tally.stalemates / samples) * 100)}%`,
    routRate: `${Math.round((tally.routs / samples) * 100)}%`,
    avgTicks: Math.round(tally.ticks / samples),
    avgFightSeconds: Math.round(tally.seconds / samples),
    avgPlayerLoss: `${Math.round((tally.lossShare / samples) * 100)}%`,
  });
};
```

- [ ] **Step 2: Register it** at the very end of `store/battleStore.ts`:

```ts
// DevTools balance helper: __ndBattle.sample('<territoryId>', 100)
if (typeof window !== 'undefined') {
    import('../lib/battle/balance').then(m => {
        (window as unknown as { __ndBattle: unknown }).__ndBattle = { sample: m.sampleBattle };
    });
}
```

(A dynamic import avoids a static circular import between `battleStore` and `balance`.)

- [ ] **Step 3: Typecheck + build.** Expected: clean.

### Task 6.2: Tuning targets (Boris-led)

**Files:**
- Modify: `lib/battle/rules.ts` (constants only)

- [ ] **Step 1:** In DevTools, run `__ndBattle.sample(id, 100)` against one territory of each tier (Outpost → Dominion) with a typical army for that stage. Aim for these numbers:

| Situation | Target |
|---|---|
| Army power ≈ 1.5× garrison power | winRate 80–95% |
| Power ≈ 1× | winRate 40–60% |
| Human garrison, you win | routRate ≥ 50% (they break before dying out) |
| Even fight, ~1k vs ~1k (power ≈ 1×), avgFightSeconds | 15–60 s. Lopsided fights *should* be short. 100k-scale battles may grind for minutes at 1×; that's intended (4×/8× or Finish). |
| stalemateRate | ≈ 0% (hitting `maxTicks` means the rules are broken) |

- [ ] **Step 2:** Adjust only `RULES` values. The knobs most likely to need moving: `moraleLossScale` (rout timing), `defenseDivisor` / `tickDamageScale` (how fast armies kill), `closingPerSpeed` (deaths start before dots visibly meet → lower it; dots meet long before deaths → raise it), `fightingRanks` / `formationAspect` (how much of a huge stack fights at once), `lastStandDefenseMult` (Bone Dragon after its nerf), `flankFalloff` (how much deployment matters).

- [ ] **Step 3: Commit**

```bash
git add lib/battle/balance.ts lib/battle/rules.ts store/battleStore.ts
git commit -m "feat(battle): devtools balance sampler + tuned rules"
```

### Task 6.3: README

**Files:**
- Modify: `README.md` ("Battle state" and "Battle renderer" sections)

- [ ] **Step 1:** Replace the "Battle state" bullet list with:

```markdown
`store/battleStore.ts` handles battle lifecycle and gameplay results:

- seeded garrisons (`lib/battle/rng.ts`) — the map preview is the army you fight
- `lib/battle/resolve.ts` resolves the whole fight up front into a timeline of short internal ticks (ranks, specials, items, morale, rout)
- the store plays the timeline back as one continuous fight, blending between ticks every 100 ms (pause, 1×/2×/4×, finish, mid-battle retreat)
- all balance constants live in `lib/battle/rules.ts`; DevTools `__ndBattle.sample(territoryId, n)` reports win/rout rates
```

- [ ] **Step 2:** In "Battle renderer", replace the helper list with the new module list from this plan's File map (`formations`, `simulation`, `spawn`, `deaths`, `effects`, `corpseLayer`, `renderCanvas2d`). Add one line: "Each stack is a regiment block: blocks march on the resolver's engagements, stop face to face, and thin from the front rank as the rear steps up. Dots only hold their slot."

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: battle system overview"
```

---

## Out of scope (deliberately)

- Raid-specific rules (shorter fights, loot by damage dealt). `RAID` vs `CONQUER` still differ only in the reward call.
- `NECROMANCY` / `DRAGON_FEAR` specials. No unit uses them yet.
- Web Worker simulation and the PixiJS renderer from the old `plan.md`. Revisit only if Benchmark-tier perf numbers demand it after Phase 4.
- Player-set formation width/depth (Total War drag-to-widen). Blocks are a fixed 3:1 for now.
- Per-regiment morale + chain rout, charge bonus, flanking/encirclement, undead crumbling. Offered on 2026-10-01; Boris chose formations first.
- Save format: unchanged. Battle state isn't persisted, and `ArmyStack` keeps its shape.
