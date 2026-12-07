# Battle System Overhaul Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Project rules that override the generic skill:** no unit tests / no test runner (Boris's standing rule). Verification = typecheck + `npm run build` + Boris's own live check at the end of each phase. No Playwright or browser automation. Stage only files named in the task — the working tree has 24 uncommitted `android-native/` deletions that are **not** part of this work.

**Goal:** Make battles a real, readable fight. The outcome should depend on army composition, specials, items and deployment. The canvas should show the fight the rules actually resolved, and the player should be able to read it, pause it, speed it up and retreat from it.

**Architecture:** A pure, seeded resolver (`lib/battle/resolve.ts`) turns `(armies, deployment, seed)` into a **timeline** of short time-slices (ticks, internal only). The Zustand store *plays back* that timeline as **one continuous fight**: every 100 ms it blends counts between neighbouring ticks, so there are no visible rounds, waves or turn steps. **How fast and how bloody the fight is comes only from the armies.** Each tick plays in a fixed 100 ms with no stretching or squeezing, and stacks reach each other by distance and speed. 200 dragons against 200 peasants is over almost as soon as the dragons arrive; two evenly matched zombie hordes grind on for a long time. The canvas spawns visual representatives once, then follows the timeline: stacks seek the stack the resolver says they are fighting, and casualties fall continuously at the contact line. Rendering-side leftovers from the old optimization plan (typed grid, in-place effect compaction, corpse layer, HiDPI) land in the same pass.

**Tech Stack:** React 19, TypeScript 5.8, Vite 6, Zustand 5, Canvas 2D. No new dependencies.

> **v2 (2026-10-01):** Boris asked for one big continuous fight, not round by round. The resolver works in small internal ticks that the player never sees. Playback is continuous, with no round counter, no per-round log lines and no wave stepping. Everything else is unchanged from v1.

> **v3 (2026-10-01):** Boris: fight speed must come from the units' strengths and weaknesses, not a fixed curve ("200 dragons vs 200 peasants is obviously a fast annihilation"). Removed: the 6–30 s duration clamp, the fixed 8-tick approach, and the "no bursts" kill smoothing. Added: a fixed real-time tick (`RULES.tickMs`) and contact by distance and speed (`gapAt` / `reachOf`), so ranged units fire as soon as they're in range and melee hits only once it physically connects.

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
| `lib/battle/grid.ts` | create | Typed-array spatial grid + pressure field |
| `lib/battle/simulation.ts` | create | Per-particle step + stack centroids |
| `lib/battle/spawn.ts` | create | Particle spawning |
| `lib/battle/deaths.ts` | rewrite | Kill queue, frontline victim pick |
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
  maxTicks: 1200,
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
  /**
   * Each tick is a thin slice of one continuous fight: 1/20 of a full exchange of blows.
   * Sanity check: 1000 vs 1000 Town Guards ≈ 20 s; 200 Bone Dragons vs 200 peasants = one tick after contact.
   */
  tickDamageScale: 0.05,
  /** Higher = stacks fight what is directly opposite them on the field. */
  flankFalloff: 4,
  /** Ranged/magic weight multiplier for rear-rank targets. */
  rangedRearBias: 1.5,
  damageJitter: 0.2,
  defenseDivisor: 20,
  lifestealRatio: 0.2,
  /** Share of current max stack HP restored per tick. No resurrection. */
  regenPerTick: 0.0025,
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
```

- [ ] **Step 2: Typecheck.** Expected: no output.

### Task 2.2: Items and specials in stack stats

**Files:**
- Modify: `lib/armyUtils.ts`

- [ ] **Step 1: Imports.** Replace line 3:

```ts
import { ArmyStack, ITEM_DEFINITIONS, UNIT_DEFINITIONS, UnitSpecial } from "../types";
import { RULES } from "./battle/rules";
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
export type PlaybackSpeed = 1 | 2 | 4;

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

## Phase 4 — The canvas follows the fight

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
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 6, vy: (ty - p.y) / dist * 6, life: 60, color: '#1f2937', size: 3, explodeOnImpact: true, history: [] });
  } else if (p.role === 'RANGED') {
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 12, vy: (ty - p.y) / dist * 12, life: 40, color: '#e5e5e5', size: 0.4, explodeOnImpact: false, history: [] });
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

### Task 4.2: Typed-array grid

**Files:**
- Create: `lib/battle/grid.ts`

- [ ] **Step 1: Write the module.** It replaces the per-frame `Record<number, Particle[]>` and `Record<number, PressureCell>` objects. It also fixes negative x indices wrapping into the previous row.

```ts
import type { BattleParticle } from './types';

/** Linked-list spatial grid: head[cell] → first particle index, next[i] → following one. */
export class BattleGrid {
  cols = 0;
  rows = 0;
  head = new Int32Array(0);
  next = new Int32Array(0);
  player = new Float32Array(0);
  enemy = new Float32Array(0);
  playerVx = new Float32Array(0);
  playerVy = new Float32Array(0);
  enemyVx = new Float32Array(0);
  enemyVy = new Float32Array(0);

  constructor(readonly cellSize = 50) {}

  colOf(x: number): number { return Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cellSize))); }
  rowOf(y: number): number { return Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cellSize))); }
  /** -1 when outside the field. */
  index(gx: number, gy: number): number {
    return gx < 0 || gy < 0 || gx >= this.cols || gy >= this.rows ? -1 : gy * this.cols + gx;
  }

  rebuild(particles: BattleParticle[], width: number, height: number) {
    this.cols = Math.max(1, Math.ceil(width / this.cellSize));
    this.rows = Math.max(1, Math.ceil(height / this.cellSize));
    const cells = this.cols * this.rows;
    if (this.head.length !== cells) {
      this.head = new Int32Array(cells);
      this.player = new Float32Array(cells);
      this.enemy = new Float32Array(cells);
      this.playerVx = new Float32Array(cells);
      this.playerVy = new Float32Array(cells);
      this.enemyVx = new Float32Array(cells);
      this.enemyVy = new Float32Array(cells);
    }
    if (this.next.length < particles.length) this.next = new Int32Array(particles.length);

    this.head.fill(-1);
    this.player.fill(0); this.enemy.fill(0);
    this.playerVx.fill(0); this.playerVy.fill(0);
    this.enemyVx.fill(0); this.enemyVy.fill(0);

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.dead) continue;
      const c = this.rowOf(p.y) * this.cols + this.colOf(p.x);
      this.next[i] = this.head[c];
      this.head[c] = i;
      if (p.team === 'PLAYER') {
        this.player[c] += 1; this.playerVx[c] += p.vx; this.playerVy[c] += p.vy;
      } else {
        this.enemy[c] += 1; this.enemyVx[c] += p.vx; this.enemyVy[c] += p.vy;
      }
    }
    for (let c = 0; c < cells; c++) {
      if (this.player[c] > 0) { this.playerVx[c] /= this.player[c]; this.playerVy[c] /= this.player[c]; }
      if (this.enemy[c] > 0) { this.enemyVx[c] /= this.enemy[c]; this.enemyVy[c] /= this.enemy[c]; }
    }
  }
}
```

### Task 4.3: Particle fields for moving formations

**Files:**
- Modify: `lib/battle/types.ts` (`BattleParticle`; `PressureCell` deleted)

- [ ] **Step 1:** In `BattleParticle`, replace `slotX: number; slotY: number;` with:

```ts
  /** Index into per-stack arrays (centroids, engagements). */
  stackIndex: number;
  /** Formation slot relative to the stack's live centroid — the formation moves with the stack. */
  slotOffsetX: number;
  slotOffsetY: number;
```

- [ ] **Step 2:** Delete the `PressureCell` interface. `BattleGrid` replaces it.

### Task 4.4: Spawning

**Files:**
- Create: `lib/battle/spawn.ts`

- [ ] **Step 1: Write the module.** The logic is moved from `BattleCanvas.tsx:137-239`. Changes: `stackIndex`, relative slots, the kill-queue index from Task 4.6, and positions passed in rather than read from a ref.

```ts
import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import type { StackVisualIndex } from './deaths';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from './roles';
import type { BattleParticle, Team } from './types';

const FORMATION_GAP = 3.5;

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
  stacks: StackVisualIndex;
  stackCount: number;
}

export const spawnParticles = (input: SpawnInput): SpawnResult => {
  const particles: BattleParticle[] = [];
  const stacks: StackVisualIndex = new Map();
  let pId = 0;
  let stackIndex = 0;

  // Compress both sides by the same ratio so relative army size stays visible.
  const playerTotal = input.playerArmy.reduce((acc, s) => acc + s.count, 0);
  const enemyTotal = input.enemyArmy.reduce((acc, s) => acc + s.count, 0);
  const maxArmySize = Math.max(playerTotal, enemyTotal);
  const globalScale = maxArmySize > input.maxPerSide ? input.maxPerSide / maxArmySize : 1.0;

  const initSide = (army: ArmyStack[], team: Team) => {
    const totalUnits = army.reduce((acc, s) => acc + s.count, 0);
    const densityMod = input.quality === 'BENCHMARK' && totalUnits > 10000
      ? 0.5
      : totalUnits > 100000 ? 0.7 : totalUnits > 10000 ? 0.9 : 1.0;
    const color = team === 'PLAYER' ? input.playerColor : input.enemyColor;

    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      if (!def || stack.count <= 0) return;

      const pos = input.positions[stack.uid];
      const startX = pos ? pos.x * input.width : input.width / 2;
      const startY = pos ? pos.y * input.height : (team === 'PLAYER' ? input.height - 50 : 50);

      const visualCount = Math.ceil(stack.count * globalScale);
      const baseSize = def.baseStats.hp > 100 ? 2.5 : def.baseStats.hp > 40 ? 1.8 : 1.2;
      const size = Math.max(0.5, baseSize * densityMod);
      const role = getUnitRole(stack.defId);
      const isFlying = isUnitFlying(stack.defId);
      const discipline = getFormationDiscipline(stack.defId);

      let range = 20;
      if (role === 'RANGED') range = 300;
      if (role === 'MAGIC') range = 250;
      if (stack.defId.includes('dragon')) range = 180;

      const massDrag = def.baseStats.hp > 100 ? 0.82 : def.baseStats.hp > 40 ? 0.92 : 1.0;
      const speedFactor = (def.baseStats.speed || 5) * 0.04 * massDrag;
      const cols = Math.ceil(Math.sqrt(visualCount * 3.0));
      const rows = Math.ceil(visualCount / cols);

      const live: number[] = [];
      for (let i = 0; i < visualCount; i++) {
        const offsetX = (i % cols) * FORMATION_GAP - (cols * FORMATION_GAP) / 2;
        const offsetY = Math.floor(i / cols) * FORMATION_GAP - (rows * FORMATION_GAP) / 2;
        live.push(particles.length);
        particles.push({
          id: pId++,
          stackId: stack.uid,
          stackIndex,
          defId: stack.defId,
          x: startX + offsetX + Math.random() * 4,
          y: startY + offsetY + Math.random() * 4,
          vx: 0,
          vy: 0,
          team,
          color,
          radius: size,
          dead: false,
          maxHp: def.baseStats.hp,
          currentHp: def.baseStats.hp,
          role,
          isFlying,
          range,
          cooldown: Math.random() * 100,
          maxCooldown: 100 + Math.random() * 50,
          speedFactor,
          discipline,
          slotOffsetX: offsetX,
          slotOffsetY: offsetY,
        });
      }
      stacks.set(stack.uid, { team, stackIndex, live, total: visualCount, initialCount: stack.count });
      stackIndex++;
    });
  };

  initSide(input.playerArmy, 'PLAYER');
  initSide(input.enemyArmy, 'ENEMY');
  return { particles, stacks, stackCount: stackIndex };
};
```

Check `GraphicsQuality` is exported from the `types` barrel. `lib/battleQuality.ts` already imports it from `'../types'`, so it is.

### Task 4.5: Simulation step

**Files:**
- Create: `lib/battle/simulation.ts`

- [ ] **Step 1: Write the module.** Targeting, movement, pressure, separation and physics are moved from `BattleCanvas.tsx:465-701`, with these behaviour fixes:
  - No local enemy → seek the centroid of the stack the resolver says we're fighting. If there is no engagement, march straight ahead (was: everyone to `width / 2`).
  - Ranged/magic with no local target fire at the engaged stack if it's in range (was: archers silent until 100 px).
  - Slots follow the stack centroid (was: pulled back to spawn).

```ts
import { BattleEffects, emitAttack } from './effects';
import { BattleGrid } from './grid';
import type { BattleParticle } from './types';

const FLUID_PRESSURE = 0.6;
const MAX_NEIGHBOR_CHECKS = 12;

export interface Centroids {
  x: Float32Array;
  y: Float32Array;
  n: Float32Array;
}

export const createCentroids = (stackCount: number): Centroids => ({
  x: new Float32Array(stackCount),
  y: new Float32Array(stackCount),
  n: new Float32Array(stackCount),
});

export const computeCentroids = (particles: BattleParticle[], c: Centroids) => {
  c.x.fill(0); c.y.fill(0); c.n.fill(0);
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.dead) continue;
    c.x[p.stackIndex] += p.x;
    c.y[p.stackIndex] += p.y;
    c.n[p.stackIndex] += 1;
  }
  for (let s = 0; s < c.n.length; s++) {
    if (c.n[s] > 0) { c.x[s] /= c.n[s]; c.y[s] /= c.n[s]; }
  }
};

export interface StepContext {
  width: number;
  height: number;
  dt: number;
  timeScale: number;
  grid: BattleGrid;
  fx: BattleEffects;
  centroids: Centroids;
  /** engaged[stackIndex] = enemy stackIndex at the current tick, or -1. */
  engaged: Int32Array;
}

const countOf = (grid: BattleGrid, cell: number, player: boolean): number =>
  cell < 0 ? 0 : player ? grid.player[cell] : grid.enemy[cell];

export const stepParticles = (particles: BattleParticle[], ctx: StepContext) => {
  const { width, height, dt, timeScale, grid, fx, centroids, engaged } = ctx;
  const drag = Math.pow(0.9, dt);

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.dead) continue;
    const isPlayer = p.team === 'PLAYER';
    const gx = grid.colOf(p.x);
    const gy = grid.rowOf(p.y);
    const own = grid.index(gx, gy);
    const friendlyCount = countOf(grid, own, isPlayer);
    const enemyCount = countOf(grid, own, !isPlayer);
    const forwardDir = isPlayer ? -1 : 1;

    // A. TARGETING — nearest enemy within 2 cells.
    let target: BattleParticle | null = null;
    let minDist = 99999;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        const c = grid.index(gx + dx, gy + dy);
        if (c < 0) continue;
        for (let j = grid.head[c]; j !== -1; j = grid.next[j]) {
          const other = particles[j];
          if (other.team === p.team) continue;
          const d = Math.hypot(other.x - p.x, other.y - p.y);
          if (d < minDist) { minDist = d; target = other; }
        }
      }
    }

    const engagedIndex = engaged[p.stackIndex] ?? -1;
    const hasEngaged = engagedIndex >= 0 && centroids.n[engagedIndex] > 0;
    const engagedX = hasEngaged ? centroids.x[engagedIndex] : 0;
    const engagedY = hasEngaged ? centroids.y[engagedIndex] : 0;

    // B. MOVEMENT
    let seekX = target ? target.x : hasEngaged ? engagedX : p.x;
    let seekY = target ? target.y : hasEngaged ? engagedY : (isPlayer ? 20 : height - 20);

    if (target && (p.role === 'RANGED' || p.role === 'MAGIC' || p.defId.includes('dragon'))) {
      if (minDist < p.range * 0.4) {
        const angle = Math.atan2(target.y - p.y, target.x - p.x);
        seekX = p.x - Math.cos(angle) * 100;
        seekY = p.y - Math.sin(angle) * 100;
      } else if (minDist < p.range) {
        seekX = p.x;
        seekY = p.y;
      }
    }

    const sdx = seekX - p.x;
    const sdy = seekY - p.y;
    const distToDest = Math.sqrt(sdx * sdx + sdy * sdy);
    if (distToDest > 0) {
      p.vx += (sdx / distToDest) * p.speedFactor;
      p.vy += (sdy / distToDest) * p.speedFactor;
    }

    // Formation: pull toward slot around the stack's live centroid.
    if (centroids.n[p.stackIndex] > 0) {
      const slotX = centroids.x[p.stackIndex] + p.slotOffsetX;
      const slotY = centroids.y[p.stackIndex] + p.slotOffsetY;
      p.vx += (slotX - p.x) * 0.0025 * p.discipline * timeScale;
      p.vy += (slotY - p.y) * 0.0025 * p.discipline * timeScale;
    }

    // C. PRESSURE FIELD
    if (!p.isFlying && friendlyCount > 0) {
      const frontEnemy = countOf(grid, grid.index(gx, gy + forwardDir), !isPlayer);
      const rearFriendly = countOf(grid, grid.index(gx, gy - forwardDir), isPlayer);
      const leftEnemy = countOf(grid, grid.index(gx - 1, gy + forwardDir), !isPlayer);
      const rightEnemy = countOf(grid, grid.index(gx + 1, gy + forwardDir), !isPlayer);
      const leftFriendly = countOf(grid, grid.index(gx - 1, gy), isPlayer);
      const rightFriendly = countOf(grid, grid.index(gx + 1, gy), isPlayer);

      const localPressure = Math.min(3, (friendlyCount + rearFriendly * 0.75) / Math.max(1, frontEnemy + enemyCount * 0.35));
      const resistance = Math.min(2.4, (frontEnemy + enemyCount * 0.5) / Math.max(1, friendlyCount));
      const breakthrough = Math.max(0, localPressure - resistance);
      const lockedFront = frontEnemy > friendlyCount * 0.75;
      const flankBias = Math.max(-1.5, Math.min(1.5, (leftEnemy - rightEnemy + rightFriendly - leftFriendly) * 0.12));

      p.vy += forwardDir * (0.012 + breakthrough * 0.024) * timeScale;
      p.vy -= forwardDir * resistance * 0.012 * timeScale;
      p.vx += flankBias * p.speedFactor * 0.45 * timeScale;

      if (lockedFront && p.role === 'MELEE') {
        p.vx += (Math.random() - 0.5) * resistance * 0.08;
        p.vy *= 0.94;
      }

      const flowX = isPlayer ? grid.playerVx[own] : grid.enemyVx[own];
      const flowY = isPlayer ? grid.playerVy[own] : grid.enemyVy[own];
      p.vx += (flowX - p.vx) * 0.015 * timeScale;
      p.vy += (flowY - p.vy) * 0.015 * timeScale;
    }

    // D. SEPARATION
    let checked = 0;
    for (let j = grid.head[own]; j !== -1 && checked < MAX_NEIGHBOR_CHECKS; j = grid.next[j]) {
      const other = particles[j];
      if (other === p || other.isFlying !== p.isFlying) continue;
      checked++;
      const odx = p.x - other.x;
      const ody = p.y - other.y;
      const odistSq = odx * odx + ody * ody;
      const minSep = p.radius + other.radius + 1.2;
      if (odistSq < minSep * minSep && odistSq > 0) {
        const odist = Math.sqrt(odistSq);
        const force = (minSep - odist) * FLUID_PRESSURE;
        p.vx += (odx / odist) * force;
        p.vy += (ody / odist) * force;
      }
    }

    // E. COMBAT VISUALS — local target, else ranged/magic volley at the engaged stack.
    let aimX = 0;
    let aimY = 0;
    let aimDist = Infinity;
    if (target) {
      aimX = target.x; aimY = target.y; aimDist = minDist;
    } else if (hasEngaged && p.role !== 'MELEE') {
      aimX = engagedX; aimY = engagedY; aimDist = Math.hypot(aimX - p.x, aimY - p.y);
    }
    if (aimDist <= p.range && aimDist > 0) {
      p.cooldown -= timeScale;
      if (p.cooldown <= 0) {
        p.cooldown = p.maxCooldown;
        emitAttack(fx, p, aimX, aimY, aimDist);
      }
    }

    // F. PHYSICS
    const maxVel = Math.max(2.0, p.speedFactor * 15);
    const vel = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    if (vel > maxVel) {
      p.vx = (p.vx / vel) * maxVel;
      p.vy = (p.vy / vel) * maxVel;
    }
    p.vx *= drag;
    p.vy *= drag;
    p.x = Math.min(width - 10, Math.max(10, p.x + p.vx * timeScale));
    p.y = Math.min(height - 10, Math.max(10, p.y + p.vy * timeScale));
  }
};
```

### Task 4.6: Kill queue with frontline victims

**Files:**
- Rewrite: `lib/battle/deaths.ts`

- [ ] **Step 1: Replace the file contents.** This fixes the over-kill bug (#12). The target dead count is computed from the stack's *starting* count, so the queue is idempotent. A respawn after a quality change also lands on the right number. Victims are the most forward of 4 random living dots, so casualties fall at the contact line. Swap-remove keeps every pick O(1).

```ts
import type { ArmyStack } from '../../types';
import type { BattleParticle, Team } from './types';

export interface StackVisual {
  team: Team;
  stackIndex: number;
  /** Indices of living particles; swap-removed on death. */
  live: number[];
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
    const alreadyDead = v.total - v.live.length;
    pending.set(uid, Math.max(0, targetDead - alreadyDead));
  });
};

const takeFrontlineVictim = (particles: BattleParticle[], v: StackVisual): BattleParticle | null => {
  if (v.live.length === 0) return null;
  let bestSlot = -1;
  let bestScore = -Infinity;
  for (let t = 0; t < 4; t++) {
    const slot = Math.floor(Math.random() * v.live.length);
    const p = particles[v.live[slot]];
    // Player advances toward y=0, enemy toward y=height.
    const score = v.team === 'PLAYER' ? -p.y : p.y;
    if (score > bestScore) { bestScore = score; bestSlot = slot; }
  }
  const victim = particles[v.live[bestSlot]];
  v.live[bestSlot] = v.live[v.live.length - 1];
  v.live.pop();
  return victim;
};

/** Kill `share` of each stack's pending dots this frame (at least one). */
export const drainKills = (
  particles: BattleParticle[],
  index: StackVisualIndex,
  pending: Map<string, number>,
  share: number,
  onDeath: (victim: BattleParticle) => void,
) => {
  pending.forEach((count, uid) => {
    if (count <= 0) return;
    const v = index.get(uid);
    if (!v) return;
    const now = Math.min(count, Math.max(1, Math.ceil(count * share)));
    let done = 0;
    for (let k = 0; k < now; k++) {
      const victim = takeFrontlineVictim(particles, v);
      if (!victim) break;
      victim.dead = true;
      onDeath(victim);
      done++;
    }
    pending.set(uid, count - done);
  });
};
```

### Task 4.7: Corpse layer, renderer, orchestration component

**Files:**
- Create: `lib/battle/corpseLayer.ts`
- Create: `lib/battle/renderCanvas2d.ts`
- Rewrite: `components/BattleCanvas.tsx`
- Modify: `components/modals/BattleModal.tsx:10-15,172-188`

- [ ] **Step 1: Corpse layer.** Each corpse is stamped once, so drawing all corpses becomes a single `drawImage` per frame.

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

- [ ] **Step 2: Renderer.** `drawDeployment` is moved from `BattleCanvas.tsx:289-347`, adding a rank divider, matchup lines and selection highlight.

```ts
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { DotSpriteCache } from './dotSprites';
import { PLAYER_FRONT_MAX_Y } from './deploy';
import { likelyTarget } from './resolve';
import { getUnitRole } from './roles';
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

  // Matchup lines: who each of your stacks will most likely fight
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

  const drawSquad = (army: ArmyStack[], isPlayer: boolean) => {
    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      const pos = v.positions[stack.uid];
      if (!def || !pos) return;
      const x = pos.x * width;
      const y = pos.y * height;
      const size = 30;
      const highlighted = v.draggingId === stack.uid || v.selectedUid === stack.uid;

      ctx.fillStyle = '#111';
      ctx.fillRect(x - size / 2, y - size / 2, size, size);
      ctx.strokeStyle = isPlayer ? v.playerColor : v.enemyColor;
      ctx.lineWidth = highlighted ? 3 : 1;
      ctx.strokeRect(x - size / 2, y - size / 2, size, size);

      ctx.fillStyle = isPlayer ? '#fff' : '#aaa';
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(def.name.substring(0, 2).toUpperCase(), x, y);

      ctx.font = '10px sans-serif';
      ctx.fillStyle = isPlayer ? '#aaa' : '#666';
      ctx.fillText(stack.count.toString(), x, y + size / 2 + 10);

      const role = getUnitRole(stack.defId);
      ctx.fillText(role === 'RANGED' ? '🏹' : role === 'MAGIC' ? '✨' : '⚔️', x, y - size / 2 - 8);
    });
  };
  drawSquad(v.playerArmy, true);
  drawSquad(v.enemyArmy, false);

  ctx.fillStyle = '#666';
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DRAG SQUADS TO POSITION · TAP TO INSPECT', width * 0.5, height - 20);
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
import { BattleParticle, Engagement } from '../lib/battle/types';
import { BattlePerfTracker, drawPerfOverlay } from '../lib/battle/perf';
import { createEffects, updateAndDrawEffects } from '../lib/battle/effects';
import { DotSpriteCache } from '../lib/battle/dotSprites';
import { drainKills, queueStackLosses, StackVisualIndex } from '../lib/battle/deaths';
import { BattleGrid } from '../lib/battle/grid';
import { spawnParticles } from '../lib/battle/spawn';
import { computeCentroids, createCentroids, stepParticles } from '../lib/battle/simulation';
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
    battleStarted: boolean;
    phase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
    deploymentPositions: Record<string, {x: number, y: number}>;
    onUpdatePosition: (uid: string, x: number, y: number) => void;
    engagements: Engagement[];
    selectedUid: string | null;
    onSelectStack: (uid: string | null) => void;
}

const TIME_BASE_SPEED = 0.3;
const CORPSE_COLOR = '#1a0505';
const HIT_BOX = 40;

export const BattleCanvas = ({
    playerArmy, enemyArmy, width, height, isPaused, playerColor, enemyColor, battleStarted, phase,
    deploymentPositions, onUpdatePosition, engagements, selectedUid, onSelectStack,
}: BattleCanvasProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const quality = useGameStore(s => s.settings.graphics);
    const qualityConfig = BATTLE_QUALITY[quality];
    const showPerf = quality === 'BENCHMARK';
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    // Simulation state (refs: mutated every frame, never triggers React renders)
    const particlesRef = useRef<BattleParticle[]>([]);
    const stacksRef = useRef<StackVisualIndex>(new Map());
    const pendingKillsRef = useRef(new Map<string, number>());
    const centroidsRef = useRef(createCentroids(0));
    const engagedRef = useRef(new Int32Array(0));
    const fxRef = useRef(createEffects());
    const gridRef = useRef(new BattleGrid());
    const corpseLayerRef = useRef(new CorpseLayer());
    const perfTrackerRef = useRef(new BattlePerfTracker());
    const dotSpritesRef = useRef(new DotSpriteCache());
    const animationFrameRef = useRef(0);
    const lastTimeRef = useRef(0);
    const sizeRef = useRef({ width, height });

    // Live props for the rAF loop, so the loop doesn't restart every playback step
    const livePlayerArmy = useRef(playerArmy);
    const liveEnemyArmy = useRef(enemyArmy);
    const livePositions = useRef(deploymentPositions);
    const liveBattleStarted = useRef(battleStarted);
    const livePaused = useRef(isPaused);
    livePlayerArmy.current = playerArmy;
    liveEnemyArmy.current = enemyArmy;
    livePositions.current = deploymentPositions;
    liveBattleStarted.current = battleStarted;
    livePaused.current = isPaused;

    const [draggingId, setDraggingId] = useState<string | null>(null);
    const dragOffset = useRef({ x: 0, y: 0 });

    // --- INPUT (deployment) ---
    const hitStack = (army: ArmyStack[], x: number, y: number) => army.find(stack => {
        const pos = livePositions.current[stack.uid];
        return pos && Math.abs(x - pos.x * width) < HIT_BOX / 2 && Math.abs(y - pos.y * height) < HIT_BOX / 2;
    });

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

    // --- RESIZE: rescale the existing battle instead of respawning it ---
    useEffect(() => {
        const prev = sizeRef.current;
        sizeRef.current = { width, height };
        const corpses = corpseLayerRef.current;
        corpses.resize(width, height, dpr);
        if (!prev.width || !prev.height || particlesRef.current.length === 0) return;
        const sx = width / prev.width;
        const sy = height / prev.height;
        for (const p of particlesRef.current) {
            p.x *= sx; p.y *= sy;
            p.slotOffsetX *= sx; p.slotOffsetY *= sy;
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
        stacksRef.current = spawned.stacks;
        centroidsRef.current = createCentroids(spawned.stackCount);
        engagedRef.current = new Int32Array(spawned.stackCount).fill(-1);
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

    // --- ENGAGEMENTS: who fights whom right now ---
    useEffect(() => {
        const engaged = engagedRef.current;
        engaged.fill(-1);
        for (const e of engagements) {
            const a = stacksRef.current.get(e.attackerUid);
            const t = stacksRef.current.get(e.targetUid);
            if (a && t) engaged[a.stackIndex] = t.stackIndex;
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
            const dt = Math.min(rawDt, 64) / 16.66;
            const paused = livePaused.current;
            const timeScale = paused ? 0 : TIME_BASE_SPEED * dt;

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
                });
                animationFrameRef.current = requestAnimationFrame(loop);
                return;
            }

            const particles = particlesRef.current;
            const fx = fxRef.current;
            const sprites = dotSpritesRef.current;
            const simStart = performance.now();

            if (!paused && liveBattleStarted.current) {
                // Show each step's deaths within the ~100 ms they happened in. A one-tick slaughter looks like one.
                const share = Math.min(1, rawDt / (PLAYBACK_STEP_MS * 0.8));
                drainKills(particles, stacksRef.current, pendingKillsRef.current, share, victim => {
                    corpseLayerRef.current.stamp(sprites.get(CORPSE_COLOR, victim.radius), victim.x, victim.y);
                    for (let g = 0; g < 3; g++) {
                        fx.gore.push({ x: victim.x, y: victim.y, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3, life: 1.0, color: victim.color });
                    }
                });
            }

            ctx.save();
            if (fx.shake > 0) {
                ctx.translate((Math.random() - 0.5) * fx.shake, (Math.random() - 0.5) * fx.shake);
                if (!paused) {
                    fx.shake *= Math.pow(0.9, dt);
                    if (fx.shake < 0.5) fx.shake = 0;
                }
            }

            ctx.drawImage(corpseLayerRef.current.canvas, 0, 0, width, height);

            if (!paused) {
                gridRef.current.rebuild(particles, width, height);
                computeCentroids(particles, centroidsRef.current);
                stepParticles(particles, {
                    width, height, dt, timeScale,
                    grid: gridRef.current,
                    fx,
                    centroids: centroidsRef.current,
                    engaged: engagedRef.current,
                });
            }
            const simMs = performance.now() - simStart;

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
        engagements, isPaused,
    } = useBattleStore();
    const [selectedUid, setSelectedUid] = useState<string | null>(null);
```

Then pass the new props in the `<BattleCanvas … />` element (lines 175-187):

```tsx
                    <BattleCanvas
                        playerArmy={playerArmy}
                        enemyArmy={enemyArmy}
                        width={dimensions.width}
                        height={dimensions.height}
                        isPaused={isPaused}
                        battleStarted={isFighting}
                        playerColor={playerColor}
                        enemyColor={enemyColor}
                        phase={battlePhase}
                        deploymentPositions={deploymentPositions}
                        onUpdatePosition={updateDeploymentPosition}
                        engagements={engagements}
                        selectedUid={selectedUid}
                        onSelectStack={setSelectedUid}
                    />
```

- [ ] **Step 5: Typecheck + build.** Expected: clean. A common miss: any leftover reference to `PressureCell`, `slotX`, `trimCapped` or `applyStackLoss`. Grep for those four names and fix.

- [ ] **Step 6: Commit**

```bash
git add lib/battle/effects.ts lib/battle/grid.ts lib/battle/types.ts lib/battle/spawn.ts lib/battle/simulation.ts lib/battle/deaths.ts lib/battle/corpseLayer.ts lib/battle/renderCanvas2d.ts components/BattleCanvas.tsx components/modals/BattleModal.tsx
git commit -m "feat(battle): canvas follows resolver engagements; typed grid, corpse layer, HiDPI"
```

**Boris live check (Phase 4):** Stacks march at the stack they're fighting, not into the centre. Archers fire during the approach. Casualties fall at the contact line, and a stack at 25% strength still shows about 25% of its dots. Resizing the window mid-fight keeps corpses. Text and dots are sharp on the phone. The perf box appears only on Benchmark quality.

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

const SPEEDS: PlaybackSpeed[] = [1, 2, 4];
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

- [ ] **Step 1: Add the reason line.** Add `endReason` to the store destructure. Inside `renderResultScreen`, after the `flavor` assignments, add:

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
| Even fight (power ≈ 1×), avgFightSeconds | 15–60 s. This is the only length target: lopsided fights *should* be short. |
| stalemateRate | ≈ 0% (hitting `maxTicks` means the rules are broken) |

- [ ] **Step 2:** Adjust only `RULES` values. The knobs most likely to need moving: `moraleLossScale` (rout timing), `defenseDivisor` / `tickDamageScale` (how fast armies kill), `closingPerSpeed` (deaths start before dots visibly meet → lower it; dots meet long before deaths → raise it), `lastStandDefenseMult` (Bone Dragon after its nerf), `flankFalloff` (how much deployment matters).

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

- [ ] **Step 2:** In "Battle renderer", replace the helper list with the new module list from this plan's File map (`grid`, `simulation`, `spawn`, `deaths`, `effects`, `corpseLayer`, `renderCanvas2d`). Add one line: "Particles follow the resolver's current engagements; casualties are queued every playback step and fall continuously at the contact line."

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
- Save format: unchanged. Battle state isn't persisted, and `ArmyStack` keeps its shape.
