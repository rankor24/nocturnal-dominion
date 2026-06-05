# React Battle Optimization Implementation Plan

> **For Codex / junior developer:** Implement this plan task-by-task. Do not skip measurements. Do not run browser automation or Playwright unless Boris explicitly approves that specific run.

**Goal:** Keep Nocturnal Dominion in React/Vite for now and refactor the battle screen to support the highest practical number of visible 2D top-down units with believable tiered formation behavior.

**Architecture:** React remains the app shell for Dominion management, map, economy, army, settings, and battle modal flow. Battle simulation/rendering is extracted out of `components/BattleCanvas.tsx` into a small battle engine with clear modules: data, spawning, simulation, rendering, effects, and benchmarks. Start with optimized Canvas 2D, then upgrade only the battle renderer to PixiJS/WebGL if Canvas still blocks target unit counts.

**Tech Stack:** React 19, TypeScript, Vite, Zustand, Canvas 2D first, optional Web Worker, optional PixiJS/WebGL later.

---

## Current Status and Constraints

Project path:

`C:\Users\Boris\Code\Personal\nocturnal-dominion`

Current key files:

- `components/BattleCanvas.tsx` - current battle renderer and simulation are mixed in one component.
- `store/battleStore.ts` - battle truth, battle lifecycle, round simulation, interpolated losses.
- `store/gameStore.ts` - graphics settings and global army cap.
- `types/state.ts` - `GraphicsQuality` type.
- `components/modals/SettingsModal.tsx` - graphics quality UI.
- `TRUE_SCALE_BATTLE_NOTES.md` - older true-scale notes.

Git status:

- This folder is currently **not a Git repository**.
- `git rev-parse --show-toplevel` fails with `fatal: not a git repository`.
- A branch cannot be created until Git is initialized or the project is moved back into a repo.
- Do not silently run `git init`; Boris should explicitly approve that because it changes project metadata.

If Boris approves Git initialization later:

```powershell
cd "C:\Users\Boris\Code\Personal\nocturnal-dominion"
git init
git switch -c feature/react-battle-optimization
git add .gitignore plan.md
git commit -m "docs: add react battle optimization plan"
```

Until then, treat this as a local implementation plan without branch commits.

---

## Success Targets

Do not optimize blindly. Use visible-unit tiers and measure frame time.

Target tiers:

| Tier | Visible units per side | Purpose |
|---|---:|---|
| Low | 1,000 | Slow laptops and debugging |
| Medium | 5,000 | Default playable web target |
| High | 15,000 | Good desktop target |
| Ultra | 50,000 | Optimized Canvas/Pixi target |
| Benchmark | 100,000+ | Stress mode, not normal gameplay |

Important distinction:

- **Real units** are gameplay truth: army count, HP, losses, morale, rewards.
- **Visible units** are dots/ellipses/sprites representing real units.
- Never make gameplay correctness depend on drawing every real unit.

Behavior target:

- Zombies, skeleton mobs, and peasants: loose discipline, blob-like motion inside a formation area.
- Guards and trained infantry: medium discipline, rough block shape.
- Knights, vampires, elite undead, priests: high discipline, maintain ranks and facing.
- Heroes, monsters, flyers, artillery: individual tactical agents.

---

## Performance Problems in Current `BattleCanvas.tsx`

These are the problems the plan fixes.

1. Simulation and rendering are mixed in one React component.
2. All work runs on the main UI thread.
3. `particlesRef.current.filter(...)` creates large arrays every frame.
4. Death sync repeatedly scans the whole particle list and builds `livePool` inside a loop.
5. Grid keys are strings like `"12,7"`, creating many temporary strings.
6. `Record<string, Particle[]>` and `Record<string, PressureCell>` allocate many objects.
7. Every visible unit is drawn with `ctx.beginPath()`, `ctx.arc()`, `ctx.fill()`.
8. `EXTREME` currently means `500000`, which is not a safe Canvas 2D target.
9. Effects arrays are filtered and allocated each frame.
10. There is no benchmark overlay showing frame time, simulation cost, render cost, visible count, or grid cost.

---

## Phase 0: Guardrails and Baseline

### Task 0.1: Add a local implementation branch only if Git exists

**Objective:** Avoid pretending branch work exists when the project is not a repo.

**Files:**

- No file changes.

**Steps:**

1. Run:

```powershell
git -C "C:\Users\Boris\Code\Personal\nocturnal-dominion" rev-parse --show-toplevel
```

2. If it succeeds, create branch:

```powershell
git -C "C:\Users\Boris\Code\Personal\nocturnal-dominion" switch -c feature/react-battle-optimization
```

3. If it fails, stop branch work and continue local-only.

Expected current result:

```text
fatal: not a git repository
```

### Task 0.2: Add a benchmark settings model

**Objective:** Replace vague graphics settings with explicit visible-unit caps.

**Files:**

- Modify: `types/state.ts`
- Modify: `store/gameStore.ts`
- Modify: `components/modals/SettingsModal.tsx`

**Implementation idea:**

Change:

```ts
export type GraphicsQuality = 'LOW' | 'MEDIUM' | 'ULTRA' | 'EXTREME';
```

To:

```ts
export type GraphicsQuality = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA' | 'BENCHMARK';
```

Add a helper in a new file:

- Create: `lib/battleQuality.ts`

```ts
import { GraphicsQuality } from '../types';

export interface BattleQualityConfig {
  label: string;
  maxVisiblePerSide: number;
  maxEffects: number;
  targetFps: number;
}

export const BATTLE_QUALITY: Record<GraphicsQuality, BattleQualityConfig> = {
  LOW: { label: 'Low', maxVisiblePerSide: 1000, maxEffects: 300, targetFps: 60 },
  MEDIUM: { label: 'Medium', maxVisiblePerSide: 5000, maxEffects: 700, targetFps: 60 },
  HIGH: { label: 'High', maxVisiblePerSide: 15000, maxEffects: 1200, targetFps: 60 },
  ULTRA: { label: 'Ultra', maxVisiblePerSide: 50000, maxEffects: 2000, targetFps: 45 },
  BENCHMARK: { label: 'Benchmark', maxVisiblePerSide: 100000, maxEffects: 2500, targetFps: 30 },
};
```

**Verification:**

Run TypeScript build only after Boris approves command execution:

```powershell
npm run build
```

Expected:

```text
vite build completed without TypeScript errors
```

### Task 0.3: Add battle performance counters

**Objective:** Show whether bottleneck is simulation, rendering, effects, or death sync.

**Files:**

- Create: `lib/battle/perf.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation example:**

```ts
export interface BattlePerfFrame {
  frameMs: number;
  simMs: number;
  renderMs: number;
  effectsMs: number;
  activeParticles: number;
  deadParticles: number;
  effects: number;
}

export class BattlePerfTracker {
  private frames: BattlePerfFrame[] = [];
  private readonly maxFrames = 90;

  push(frame: BattlePerfFrame) {
    this.frames.push(frame);
    if (this.frames.length > this.maxFrames) this.frames.shift();
  }

  average(): BattlePerfFrame {
    if (this.frames.length === 0) {
      return { frameMs: 0, simMs: 0, renderMs: 0, effectsMs: 0, activeParticles: 0, deadParticles: 0, effects: 0 };
    }

    const total = this.frames.reduce((acc, frame) => ({
      frameMs: acc.frameMs + frame.frameMs,
      simMs: acc.simMs + frame.simMs,
      renderMs: acc.renderMs + frame.renderMs,
      effectsMs: acc.effectsMs + frame.effectsMs,
      activeParticles: acc.activeParticles + frame.activeParticles,
      deadParticles: acc.deadParticles + frame.deadParticles,
      effects: acc.effects + frame.effects,
    }));

    const count = this.frames.length;
    return {
      frameMs: total.frameMs / count,
      simMs: total.simMs / count,
      renderMs: total.renderMs / count,
      effectsMs: total.effectsMs / count,
      activeParticles: Math.round(total.activeParticles / count),
      deadParticles: Math.round(total.deadParticles / count),
      effects: Math.round(total.effects / count),
    };
  }
}
```

Add a small overlay in battle canvas:

```ts
const drawPerfOverlay = (ctx: CanvasRenderingContext2D, perf: BattlePerfFrame) => {
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(8, 8, 190, 92);
  ctx.fillStyle = '#d1d5db';
  ctx.font = '11px monospace';
  ctx.fillText(`Frame: ${perf.frameMs.toFixed(1)}ms`, 16, 28);
  ctx.fillText(`Sim: ${perf.simMs.toFixed(1)}ms`, 16, 44);
  ctx.fillText(`Render: ${perf.renderMs.toFixed(1)}ms`, 16, 60);
  ctx.fillText(`Active: ${perf.activeParticles}`, 16, 76);
  ctx.fillText(`Effects: ${perf.effects}`, 16, 92);
};
```

---

## Phase 1: Extract Battle Engine from React Component

### Task 1.1: Create battle module folders

**Objective:** Separate battle code from the React component.

**Files:**

- Create: `lib/battle/types.ts`
- Create: `lib/battle/roles.ts`
- Create: `lib/battle/spawn.ts`
- Create: `lib/battle/simulation.ts`
- Create: `lib/battle/renderCanvas2d.ts`
- Create: `lib/battle/effects.ts`
- Modify: `components/BattleCanvas.tsx`

**Folder shape:**

```text
lib/
  battle/
    effects.ts
    perf.ts
    renderCanvas2d.ts
    roles.ts
    simulation.ts
    spawn.ts
    types.ts
```

### Task 1.2: Move particle and effect types

**Objective:** `BattleCanvas.tsx` should not define simulation data structures.

**Files:**

- Create: `lib/battle/types.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation:**

Move these interfaces into `lib/battle/types.ts`:

```ts
export type CombatRole = 'MELEE' | 'RANGED' | 'MAGIC';
export type Team = 'PLAYER' | 'ENEMY';

export interface BattleParticle {
  id: number;
  stackId: string;
  defId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  team: Team;
  color: string;
  radius: number;
  dead: boolean;
  maxHp: number;
  currentHp: number;
  role: CombatRole;
  isFlying: boolean;
  range: number;
  cooldown: number;
  maxCooldown: number;
  speedFactor: number;
  discipline: number;
  slotX: number;
  slotY: number;
}

export interface PressureCell {
  player: number;
  enemy: number;
  playerVx: number;
  playerVy: number;
  enemyVx: number;
  enemyVy: number;
}

export interface GoreParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export interface Projectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
  size: number;
  explodeOnImpact: boolean;
  history: { x: number; y: number }[];
}

export interface Beam {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  life: number;
  width: number;
}

export interface Explosion {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  color: string;
  life: number;
  type: 'RING' | 'CLOUD' | 'FLASH';
}

export interface BreathParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
}
```

### Task 1.3: Move unit role helpers

**Objective:** Keep unit-class logic reusable by simulation, spawning, and future Web Worker.

**Files:**

- Create: `lib/battle/roles.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation:**

```ts
import { CombatRole } from './types';

export const getUnitRole = (defId: string): CombatRole => {
  const rangedIds = ['crossbowman', 'heavy_arbalest', 'bombard_cannon', 'vampire_hunter', 'skeleton_archer', 'marksman'];
  const magicIds = ['lich', 'ancient_lich', 'cultist_warlock', 'battle_priest', 'witch_hunter', 'seraphim'];
  if (rangedIds.some(id => defId.includes(id))) return 'RANGED';
  if (magicIds.some(id => defId.includes(id))) return 'MAGIC';
  return 'MELEE';
};

export const isUnitFlying = (defId: string): boolean => {
  const flyingIds = ['spectre', 'banshee', 'bone_dragon', 'dracolich', 'seraphim', 'bat'];
  return flyingIds.some(id => defId.includes(id));
};

export const getFormationDiscipline = (defId: string): number => {
  if (defId.includes('zombie') || defId.includes('skeleton') || defId.includes('peasant')) return 0.15;
  if (defId.includes('town_guard') || defId.includes('crossbowman') || defId.includes('hunter')) return 0.55;
  if (defId.includes('knight') || defId.includes('vampire') || defId.includes('crusader') || defId.includes('seraphim')) return 0.88;
  if (defId.includes('dragon') || defId.includes('hero')) return 0.35;
  return 0.45;
};
```

Teaching note:

`discipline` is a value from `0` to `1`.

- `0.15` means loose crowd.
- `0.55` means rough trained block.
- `0.88` means disciplined formation.

---

## Phase 2: Make Canvas 2D Less Wasteful

### Task 2.1: Replace `ctx.arc()` per unit with pre-rendered dot sprites

**Objective:** Drawing thousands of arcs is expensive. Stamping tiny cached canvases is usually faster.

**Files:**

- Create: `lib/battle/dotSprites.ts`
- Modify: `lib/battle/renderCanvas2d.ts`

**Implementation:**

```ts
export type DotSpriteKey = string;

export class DotSpriteCache {
  private cache = new Map<DotSpriteKey, HTMLCanvasElement>();

  get(color: string, radius: number, outline = false): HTMLCanvasElement {
    const roundedRadius = Math.max(0.5, Math.round(radius * 2) / 2);
    const key = `${color}|${roundedRadius}|${outline ? 1 : 0}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const size = Math.ceil(roundedRadius * 2 + (outline ? 2 : 0));
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    const center = size / 2;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(center, center, roundedRadius, 0, Math.PI * 2);
    ctx.fill();

    if (outline) {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    this.cache.set(key, canvas);
    return canvas;
  }
}
```

Render:

```ts
const sprite = dotSprites.get(p.color, p.radius, p.isFlying);
ctx.drawImage(sprite, p.x - sprite.width / 2, p.y - sprite.height / 2);
```

### Task 2.2: Stop filtering active and dead particles every frame

**Objective:** Avoid large temporary arrays.

**Files:**

- Modify: `lib/battle/simulation.ts`
- Modify: `components/BattleCanvas.tsx`

**Current bad pattern:**

```ts
particlesRef.current.filter(p => p.dead).forEach(...)
const activeParticles = particlesRef.current.filter(p => !p.dead);
```

**Replacement pattern:**

```ts
for (let i = 0; i < particles.length; i++) {
  const particle = particles[i];
  if (particle.dead) {
    renderCorpse(particle);
    continue;
  }
  simulateParticle(particle);
  renderParticle(particle);
}
```

If separate active lists are needed, maintain them during death sync instead of rebuilding them every frame.

### Task 2.3: Replace string grid keys with numeric keys

**Objective:** Avoid string allocation for grid lookup.

**Files:**

- Modify: `lib/battle/simulation.ts`

**Implementation:**

```ts
const getGridIndex = (gx: number, gy: number, columns: number) => gy * columns + gx;
```

Instead of:

```ts
const key = `${Math.floor(x / gridSize)},${Math.floor(y / gridSize)}`;
```

Use:

```ts
const gx = Math.floor(x / gridSize);
const gy = Math.floor(y / gridSize);
const key = gy * columns + gx;
```

Create grid arrays:

```ts
const columns = Math.ceil(width / gridSize);
const rows = Math.ceil(height / gridSize);
const cellCount = columns * rows;
const grid: number[][] = Array.from({ length: cellCount }, () => []);
```

Later optimization: replace `number[][]` with typed arrays and linked-list cell heads.

### Task 2.4: Limit neighbor checks

**Objective:** Prevent dense mobs from doing too much local collision work.

**Files:**

- Modify: `lib/battle/simulation.ts`

**Implementation:**

```ts
const MAX_NEIGHBOR_CHECKS = 12;

let checked = 0;
for (let i = 0; i < neighbors.length && checked < MAX_NEIGHBOR_CHECKS; i++) {
  const other = particles[neighbors[i]];
  if (other === p || other.isFlying !== p.isFlying) continue;
  checked++;
  // separation logic here
}
```

---

## Phase 3: Add Tiered Formation Discipline

### Task 3.1: Add formation slot positions during spawn

**Objective:** Every visible unit gets a home slot inside its stack formation.

**Files:**

- Modify: `lib/battle/spawn.ts`
- Modify: `lib/battle/types.ts`

**Implementation idea:**

When spawning stack particles:

```ts
const col = i % cols;
const row = Math.floor(i / cols);
const localX = col * formationGap - (cols * formationGap) / 2;
const localY = row * formationGap - (rows * formationGap) / 2;

particles.push({
  // existing fields
  slotX: startX + localX,
  slotY: startY + localY,
  discipline: getFormationDiscipline(stack.defId),
});
```

### Task 3.2: Pull disciplined units toward slots

**Objective:** Trained units hold rectangles; mobs only loosely care.

**Files:**

- Modify: `lib/battle/simulation.ts`

**Implementation:**

```ts
const slotDx = p.slotX - p.x;
const slotDy = p.slotY - p.y;
p.vx += slotDx * 0.0025 * p.discipline * timeScale;
p.vy += slotDy * 0.0025 * p.discipline * timeScale;
```

Low-discipline units barely follow slots. High-discipline units strongly return to formation.

### Task 3.3: Move slot fields with battle flow

**Objective:** Slots must move with the formation, not remain at spawn location.

**Files:**

- Create: `lib/battle/formations.ts`
- Modify: `lib/battle/spawn.ts`
- Modify: `lib/battle/simulation.ts`

**Simple first version:**

Use per-stack formation center and velocity:

```ts
export interface FormationState {
  stackId: string;
  team: Team;
  centerX: number;
  centerY: number;
  vx: number;
  vy: number;
  facingY: number;
  discipline: number;
}
```

Each simulation tick:

```ts
formation.centerY += formation.facingY * marchSpeed * timeScale;
```

Then update slots:

```ts
p.slotX += formation.vx * timeScale;
p.slotY += formation.vy * timeScale;
```

Keep this simple first. Do not build a full Total War formation engine before rendering is fast.

---

## Phase 4: Fix Death Sync and Effects

### Task 4.1: Build stack-to-particle index once

**Objective:** Death sync should not scan all particles repeatedly.

**Files:**

- Modify: `lib/battle/spawn.ts`
- Modify: `lib/battle/types.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation:**

```ts
export interface BattleParticleIndex {
  byStackId: Map<string, number[]>;
}
```

When spawning:

```ts
const byStackId = new Map<string, number[]>();

const index = particles.length;
particles.push(particle);

const stackParticles = byStackId.get(stack.uid) ?? [];
stackParticles.push(index);
byStackId.set(stack.uid, stackParticles);
```

### Task 4.2: Kill representatives using indexed particles

**Objective:** Avoid rebuilding `livePool` for every casualty.

**Files:**

- Create: `lib/battle/deaths.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation:**

```ts
export const applyStackLoss = (
  particles: BattleParticle[],
  particleIndices: number[],
  lossRatio: number,
  onDeath: (particle: BattleParticle) => void,
) => {
  const killTarget = Math.ceil(particleIndices.length * lossRatio);
  let killed = 0;

  for (let i = 0; i < particleIndices.length && killed < killTarget; i++) {
    const particle = particles[particleIndices[i]];
    if (particle.dead) continue;
    particle.dead = true;
    onDeath(particle);
    killed++;
  }
};
```

Later improvement: randomize start offset so deaths do not always remove earliest slots.

### Task 4.3: Cap effect counts

**Objective:** Prevent gore/projectiles/explosions from destroying frame rate during huge battles.

**Files:**

- Modify: `lib/battle/effects.ts`
- Modify: `lib/battleQuality.ts`

**Implementation:**

```ts
export const pushCapped = <T>(items: T[], item: T, max: number) => {
  if (items.length >= max) items.shift();
  items.push(item);
};
```

Use quality config:

```ts
pushCapped(goreRef.current, gore, qualityConfig.maxEffects);
```

---

## Phase 5: Web Worker Simulation

### Task 5.1: Create worker message contract

**Objective:** Separate UI thread from simulation thread.

**Files:**

- Create: `lib/battle/workerTypes.ts`
- Create: `lib/battle/battleWorker.ts`
- Modify: `components/BattleCanvas.tsx`

**Implementation:**

```ts
export type BattleWorkerRequest =
  | { type: 'INIT'; payload: BattleInitPayload }
  | { type: 'STEP'; dt: number }
  | { type: 'APPLY_LOSSES'; losses: BattleLossPayload[] }
  | { type: 'DISPOSE' };

export type BattleWorkerResponse =
  | { type: 'READY' }
  | { type: 'FRAME'; positions: Float32Array; states: Uint8Array; perf: WorkerPerf }
  | { type: 'ERROR'; message: string };
```

Use transferable buffers later:

```ts
postMessage({ type: 'FRAME', positions }, [positions.buffer]);
```

Do not implement this until Canvas 2D cleanup is done. Worker architecture adds complexity; first remove obvious bottlenecks.

### Task 5.2: Move simulation only, keep rendering in main thread

**Objective:** Keep canvas drawing simple while moving heavy movement/grid work off-thread.

**Files:**

- Modify: `lib/battle/battleWorker.ts`
- Modify: `components/BattleCanvas.tsx`

Flow:

```text
Main thread:
  input, canvas render, UI

Worker:
  particle positions
  pressure grid
  movement
  death state

Shared contract:
  positions buffer
  state buffer
```

Avoid sending full JS objects every frame. Send typed arrays.

---

## Phase 6: Upgrade Renderer to PixiJS/WebGL if Needed

### Task 6.1: Decide based on measured Canvas limits

**Objective:** Do not add PixiJS until Canvas optimization has real numbers.

Decision rule:

- If optimized Canvas holds 15k visible units per side at acceptable FPS, keep Canvas for now.
- If Canvas cannot hold 50k total visible units, prototype PixiJS.
- If PixiJS cannot hit the target, then consider custom WebGL or Unity/C#.

### Task 6.2: Install PixiJS only after decision

**Files:**

- Modify: `package.json`
- Modify: `package-lock.json`
- Create: `components/BattlePixiCanvas.tsx`
- Create: `lib/battle/renderPixi.ts`

Command:

```powershell
npm install pixi.js
```

Renderer idea:

```ts
import { Application, Graphics, Container } from 'pixi.js';
```

Better Pixi path:

- Use `ParticleContainer` or batched sprites for simple dots.
- Use one dot texture per color/radius group.
- Avoid one expensive `Graphics` object per unit.

Important:

Do not replace the whole app with Pixi. Only the battle viewport changes.

---

## Phase 7: Tests and Verification

### Task 7.1: Add pure unit tests for battle helpers

**Objective:** Test helper logic without browser or canvas.

Current project has no test runner. Add Vitest only if Boris approves dependency work.

Files:

- Modify: `package.json`
- Create: `lib/battle/roles.test.ts`
- Create: `lib/battle/spawn.test.ts`

Command:

```powershell
npm install -D vitest
```

Package scripts:

```json
{
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest"
  }
}
```

Test example:

```ts
import { describe, expect, it } from 'vitest';
import { getFormationDiscipline } from './roles';

describe('getFormationDiscipline', () => {
  it('gives mobs weak discipline', () => {
    expect(getFormationDiscipline('zombie')).toBeLessThan(0.3);
  });

  it('gives vampires strong discipline', () => {
    expect(getFormationDiscipline('vampire_lord')).toBeGreaterThan(0.8);
  });
});
```

### Task 7.2: Manual benchmark protocol

**Objective:** Measure unit count honestly without browser automation.

Manual steps:

1. Start app:

```powershell
npm run dev
```

2. Open the local URL shown by Vite.
3. Open battle.
4. Test `LOW`, `MEDIUM`, `HIGH`, `ULTRA`, `BENCHMARK`.
5. Record:

```text
Quality:
Visible units:
Average frame ms:
Average sim ms:
Average render ms:
FPS feel:
Worst visible artifact:
```

Do not run Playwright unless Boris explicitly approves that run.

---

## Implementation Order

Use this exact order.

1. Create `lib/battleQuality.ts`.
2. Change graphics tiers away from unsafe `EXTREME = 500000`.
3. Add perf tracker and overlay.
4. Extract battle types into `lib/battle/types.ts`.
5. Extract role/flying/discipline helpers into `lib/battle/roles.ts`.
6. Extract particle spawning into `lib/battle/spawn.ts`.
7. Extract Canvas rendering into `lib/battle/renderCanvas2d.ts`.
8. Replace per-particle `ctx.arc()` with cached dot sprites.
9. Remove per-frame `filter()` allocations.
10. Replace string grid keys with numeric grid indexes.
11. Add stack-to-particle death index.
12. Add effect caps.
13. Add slot discipline behavior.
14. Benchmark Canvas.
15. Decide whether PixiJS/WebGL is needed.
16. Only then consider worker simulation.

Why this order:

- First make performance visible.
- Then separate code safely.
- Then remove obvious waste.
- Then add new behavior.
- Then decide if a larger renderer switch is justified.

---

## Stop Conditions

Stop and ask Boris before doing any of these:

- Initializing Git in this project.
- Adding PixiJS or Vitest dependencies.
- Running Playwright or browser automation.
- Replacing React battle with Unity/C#.
- Deleting or reverting `android-native/`.
- Changing save format in a way that can break existing saves.

---

## Final Desired Shape

After the refactor, `BattleCanvas.tsx` should become mostly orchestration:

```ts
export const BattleCanvas = (props: BattleCanvasProps) => {
  // canvas setup
  // deployment input
  // battle engine init
  // frame loop
  // render call
};
```

The heavy code should live here:

```text
lib/battle/
  battleQuality.ts
  deaths.ts
  dotSprites.ts
  effects.ts
  formations.ts
  perf.ts
  renderCanvas2d.ts
  roles.ts
  simulation.ts
  spawn.ts
  types.ts
```

Nocturnal Dominion should stay React-first for now. The battle screen becomes a specialized high-performance subsystem inside the React app, not a reason to restart the whole game in another language.
