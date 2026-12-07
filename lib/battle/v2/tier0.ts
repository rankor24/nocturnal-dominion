/**
 * Tier 0: Authoritative, deterministic urban battle rules engine (fixed 100 ms ticks).
 *
 * Replaces rigid single-rectangle regiments with adaptive deformable squads:
 *  - Each squad follows goal-group flow fields, splits around Riga city blocks, and squeezes
 *    its frontage into narrow streets (with chained-gap look-ahead) while conserving men in depth.
 *  - Each squad's front is split into K = 8 lateral segments with independent push-pull curves,
 *    per-segment leaky-bucket morale (so line breaks cascade naturally), flank/rear exposure,
 *    and explicit charge-momentum overrun rules.
 *  - Purely deterministic (seeded RNG, fixed dt) so watched battles and auto-resolve match.
 */

import { buildFlowField, createFlowField, FlowField, sampleFlow } from './flowField';
import {
  cellPace,
  collapseBuilding,
  isSolid,
  measureCorridorWidth,
  sampleSDF,
  UrbanGrid,
} from './grid';

export const SEGMENTS = 8;
export const TRAIL_LEN = 8;
export const TICK_DT = 0.1; // 100 ms fixed rule tick

export type TeamId = 0 | 1; // 0 = Undead (crimson, starts west), 1 = Living (azure/gold, starts east)
export type UnitKind = 'skeleton' | 'zombie' | 'knight' | 'archer' | 'guard' | 'crusader' | 'crossbow';

export interface UnitSpec {
  id: UnitKind;
  name: string;
  team: TeamId;
  role: 'MELEE' | 'CAVALRY' | 'RANGED';
  undead: boolean;
  /** RGB 0..1 */
  color: [number, number, number];
  speed: number;       // m/s normal march
  chargeSpeed: number; // m/s during charge
  power: number;       // melee lethality per fighter
  toughness: number;   // effective HP factor
  mass: number;        // push & overrun momentum weight
  rho0: number;        // natural standing density (men / m²)
  rangeM: number;      // ranged attack range (0 for melee)
  discipline: number;  // 0..1 (cohesion & morale grit)
}

export const UNIT_SPECS: Record<UnitKind, UnitSpec> = {
  skeleton: {
    id: 'skeleton', name: 'Skeleton Warriors', team: 0, role: 'MELEE', undead: true,
    color: [0.92, 0.36, 0.36], speed: 6.2, chargeSpeed: 8.2, power: 1.05, toughness: 1.05, mass: 1.0, rho0: 1.25, rangeM: 0, discipline: 0.82,
  },
  zombie: {
    id: 'zombie', name: 'Zombie Horde', team: 0, role: 'MELEE', undead: true,
    color: [0.74, 0.24, 0.26], speed: 4.5, chargeSpeed: 5.2, power: 0.68, toughness: 1.45, mass: 1.35, rho0: 1.65, rangeM: 0, discipline: 0.28,
  },
  knight: {
    id: 'knight', name: 'Blood Knights', team: 0, role: 'CAVALRY', undead: true,
    color: [1.0, 0.56, 0.22], speed: 9.8, chargeSpeed: 15.5, power: 2.7, toughness: 2.8, mass: 3.6, rho0: 0.45, rangeM: 0, discipline: 0.92,
  },
  archer: {
    id: 'archer', name: 'Bone Archers', team: 0, role: 'RANGED', undead: true,
    color: [0.96, 0.66, 0.60], speed: 5.6, chargeSpeed: 6.0, power: 0.48, toughness: 0.72, mass: 0.6, rho0: 0.85, rangeM: 185, discipline: 0.72,
  },
  guard: {
    id: 'guard', name: 'Riga Town Guard', team: 1, role: 'MELEE', undead: false,
    color: [0.36, 0.66, 0.98], speed: 6.0, chargeSpeed: 7.6, power: 1.12, toughness: 1.25, mass: 1.15, rho0: 1.25, rangeM: 0, discipline: 0.78,
  },
  crusader: {
    id: 'crusader', name: 'Order Crusaders', team: 1, role: 'CAVALRY', undead: false,
    color: [0.98, 0.84, 0.38], speed: 9.5, chargeSpeed: 15.0, power: 2.55, toughness: 2.75, mass: 3.5, rho0: 0.45, rangeM: 0, discipline: 0.88,
  },
  crossbow: {
    id: 'crossbow', name: 'Guild Crossbows', team: 1, role: 'RANGED', undead: false,
    color: [0.68, 0.84, 1.0], speed: 5.4, chargeSpeed: 5.8, power: 0.55, toughness: 0.82, mass: 0.65, rho0: 0.85, rangeM: 175, discipline: 0.76,
  },
};

export const SQUAD_MARCH = 0;
export const SQUAD_ENGAGED = 1;
export const SQUAD_ROUTING = 2;
export const SQUAD_DEAD = 3;

export interface Squad {
  id: number;
  team: TeamId;
  spec: UnitSpec;
  /** Front-centre position in world metres. */
  cx: number;
  cy: number;
  /** Unit heading vector. */
  hx: number;
  hy: number;
  /** Smoothed speed for charge momentum. */
  speed: number;
  men: number;
  startMen: number;
  /** Current deformable frontage width and depth in metres. */
  width: number;
  baseWidth: number;
  depth: number;
  /** Preferred lane Y bias (for splitting armies across parallel Riga avenues). */
  laneY: number;
  state: number;
  morale: number;
  /** Per-segment front offset along heading (m): positive = pushing forward, negative = bent back. */
  segOff: Float32Array;
  segMorale: Float32Array;
  segBroken: Uint8Array;
  segContact: Uint8Array;
  segFlanked: Uint8Array;
  /** Cached world coords of each segment's front midpoint. */
  segX: Float32Array;
  segY: Float32Array;
  /** Curved street-following spine behind the front (index 0 = front, TRAIL_LEN-1 = rear). */
  trailX: Float32Array;
  trailY: Float32Array;
  trailW: Float32Array;
  /** Casualties accumulated this tick per segment (consumed by Tier 1 to drop soldiers at the front). */
  segLosses: Float32Array;
  totalCasualtiesTick: number;
  charging: number; // 0 = no, 1 = active charge, 2 = spent
  overrunFlash: number;
  volleyCooldown: number;
}

export interface Projectile {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  t0: number;
  dur: number;
  team: TeamId;
  targetSquad: number;
  targetSeg: number;
  damageMen: number;
}

export interface BattleEvent {
  time: number;
  text: string;
  kind: 'info' | 'break' | 'overrun' | 'collapse' | 'victory';
}

export interface Tier0Stats {
  tick: number;
  timeSec: number;
  men: [number, number];
  startMen: [number, number];
  routingSquads: [number, number];
  brokenSegments: [number, number];
  overruns: number;
  collapses: number;
  tickMs: number;
  winner: -1 | 0 | 1;
}

export interface BattleConfig {
  scenario: 'old_town' | 'twin_avenues' | 'bridge_plaza';
  totalMenPerSide: number;
  seed: number;
  enablePushPull: boolean;
  enableMoraleCascade: boolean;
  enableOverrun: boolean;
  enableAutoCollapse: boolean;
}

function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Tier0Engine {
  readonly grid: UrbanGrid;
  readonly config: BattleConfig;
  readonly squads: Squad[] = [];
  readonly projectiles: Projectile[] = [];
  readonly events: BattleEvent[] = [];

  readonly flowAdvance: [FlowField, FlowField];
  readonly flowRout: [FlowField, FlowField];
  readonly congestion: Float32Array;
  readonly buildingStrain: Float32Array;

  tick = 0;
  timeSec = 0;
  overruns = 0;
  collapses = 0;
  winner: -1 | 0 | 1 = -1;
  lastTickMs = 0;
  readonly startMen: [number, number] = [0, 0];

  /** Recently collapsed building IDs this tick for visual dust/rubble bursts. */
  recentCollapses: { id: number; cx: number; cy: number; radiusM: number; heightM: number }[] = [];
  /** Recent clash points for clash-heat glow & spark flashes. */
  recentClashes: { x: number; y: number; intensity: number; overrun: boolean }[] = [];

  private rng: () => number;
  // Spatial hash for fast segment-vs-segment contact (6 m cells)
  private hashCell = 7;
  private hCols: number;
  private hRows: number;
  private hHeads: [Int32Array, Int32Array];
  private hNext = new Int32Array(0);
  private segToSquad = new Int32Array(0);
  private segToLocal = new Uint8Array(0);

  constructor(grid: UrbanGrid, config: BattleConfig) {
    this.grid = grid;
    this.config = { ...config };
    this.rng = makeRng(config.seed);
    this.flowAdvance = [createFlowField(grid), createFlowField(grid)];
    this.flowRout = [createFlowField(grid), createFlowField(grid)];
    this.congestion = new Float32Array(grid.cols * grid.rows);
    this.buildingStrain = new Float32Array(grid.buildings.length + 1);

    this.hCols = Math.ceil(grid.widthM / this.hashCell) + 1;
    this.hRows = Math.ceil(grid.depthM / this.hashCell) + 1;
    this.hHeads = [
      new Int32Array(this.hCols * this.hRows),
      new Int32Array(this.hCols * this.hRows),
    ];

    this.spawnArmies();
    this.rebuildFlowFields(true);
    this.updateAllSegmentCoords();
  }

  private addSquad(
    kind: UnitKind,
    cx: number,
    cy: number,
    hx: number,
    hy: number,
    men: number,
    widthM: number,
  ): void {
    const spec = UNIT_SPECS[kind];
    const id = this.squads.length;
    const clampedW = Math.max(8, Math.min(72, widthM));
    // Visual/tactical footprint depth capped cleanly for extreme 500k hosts while keeping men authoritative.
    const effectiveMenForDepth = Math.min(men, 4500);
    const depth = Math.max(4, Math.min(54, effectiveMenForDepth / (clampedW * spec.rho0)));
    const sq: Squad = {
      id,
      team: spec.team,
      spec,
      cx,
      cy,
      hx,
      hy,
      speed: 0,
      men,
      startMen: men,
      width: clampedW,
      baseWidth: clampedW,
      depth,
      laneY: cy,
      state: SQUAD_MARCH,
      morale: 1.0,
      segOff: new Float32Array(SEGMENTS),
      segMorale: new Float32Array(SEGMENTS).fill(1.0),
      segBroken: new Uint8Array(SEGMENTS),
      segContact: new Uint8Array(SEGMENTS),
      segFlanked: new Uint8Array(SEGMENTS),
      segX: new Float32Array(SEGMENTS),
      segY: new Float32Array(SEGMENTS),
      trailX: new Float32Array(TRAIL_LEN),
      trailY: new Float32Array(TRAIL_LEN),
      trailW: new Float32Array(TRAIL_LEN),
      segLosses: new Float32Array(SEGMENTS),
      totalCasualtiesTick: 0,
      charging: 0,
      overrunFlash: 0,
      volleyCooldown: 1.0 + this.rng() * 1.8,
    };
    for (let t = 0; t < TRAIL_LEN; t++) {
      const distBack = (t / (TRAIL_LEN - 1)) * depth;
      sq.trailX[t] = cx - hx * distBack;
      sq.trailY[t] = cy - hy * distBack;
      sq.trailW[t] = clampedW;
    }
    this.squads.push(sq);
    this.startMen[spec.team] += men;
  }

  private spawnArmies(): void {
    const total = this.config.totalMenPerSide;
    // Adaptive squad count: ~26 squads per side across all scales (men/squad scales with total)
    // so Tier 0 stays <1 ms even at 500,000 per side!
    const lanesY = [78, 150, 218, 280, 342, 410, 482];

    // --- Team 0: Undead (west side, advancing east +x) ---
    const skelCount = Math.round(total * 0.42);
    const zombCount = Math.round(total * 0.30);
    const archCount = Math.round(total * 0.16);
    const knightCount = Math.max(120, total - skelCount - zombCount - archCount);

    // Front wave: Skeletons & Zombies across all 7 avenues/lanes
    const frontKinds0: UnitKind[] = ['zombie', 'skeleton', 'skeleton', 'zombie', 'skeleton', 'skeleton', 'zombie'];
    for (let i = 0; i < lanesY.length; i++) {
      const k = frontKinds0[i];
      const share = k === 'zombie' ? zombCount / 3 : skelCount / 6;
      this.addSquad(k, 232 + (i % 2) * 14, lanesY[i], 1, 0, Math.round(share), 38);
    }
    // Second wave reserves: Skeletons + Blood Knights on flanks & centre
    this.addSquad('knight', 165, 118, 1, 0, Math.round(knightCount * 0.42), 30);
    this.addSquad('knight', 165, 442, 1, 0, Math.round(knightCount * 0.42), 30);
    this.addSquad('knight', 162, 280, 1, 0, Math.round(knightCount * 0.16), 26);
    this.addSquad('skeleton', 175, 215, 1, 0, Math.round(skelCount / 6), 36);
    this.addSquad('skeleton', 175, 345, 1, 0, Math.round(skelCount / 6), 36);
    // Ranged rear line: Bone Archers
    for (const y of [150, 280, 410]) {
      this.addSquad('archer', 110, y, 1, 0, Math.round(archCount / 3), 44);
    }

    // --- Team 1: Living Defenders (east side, advancing west -x) ---
    // Slightly smaller elite force (86% headcount, stronger individuals + Crusaders) for dramatic push-pull & breaks!
    const livingTotal = Math.round(total * 0.86);
    const guardCount = Math.round(livingTotal * 0.62);
    const xbowCount = Math.round(livingTotal * 0.22);
    const crusCount = Math.max(120, livingTotal - guardCount - xbowCount);

    for (let i = 0; i < lanesY.length; i++) {
      this.addSquad('guard', 688 - (i % 2) * 14, lanesY[i], -1, 0, Math.round(guardCount / 9), 38);
    }
    // Second line & Crusader shock wings
    this.addSquad('crusader', 755, 118, -1, 0, Math.round(crusCount * 0.44), 30);
    this.addSquad('crusader', 755, 442, -1, 0, Math.round(crusCount * 0.44), 30);
    this.addSquad('crusader', 758, 280, -1, 0, Math.round(crusCount * 0.12), 26);
    this.addSquad('guard', 745, 215, -1, 0, Math.round(guardCount / 9), 36);
    this.addSquad('guard', 745, 345, -1, 0, Math.round(guardCount / 9), 36);
    for (const y of [150, 280, 410]) {
      this.addSquad('crossbow', 810, y, -1, 0, Math.round(xbowCount / 3), 44);
    }

    const totalSegs = this.squads.length * SEGMENTS;
    this.hNext = new Int32Array(totalSegs);
    this.segToSquad = new Int32Array(totalSegs);
    this.segToLocal = new Uint8Array(totalSegs);
    for (let s = 0; s < this.squads.length; s++) {
      for (let k = 0; k < SEGMENTS; k++) {
        const gi = s * SEGMENTS + k;
        this.segToSquad[gi] = s;
        this.segToLocal[gi] = k;
      }
    }
  }

  private pushEvent(text: string, kind: BattleEvent['kind']): void {
    this.events.unshift({ time: this.timeSec, text, kind });
    if (this.events.length > 18) this.events.length = 18;
  }

  /** Manually demolish a building by id (from user click) or automatically from siege combat. */
  public triggerBuildingCollapse(buildingId: number, reason?: string): boolean {
    const res = collapseBuilding(this.grid, buildingId);
    if (!res) return false;
    this.collapses++;
    this.recentCollapses.push({
      id: res.b.id,
      cx: res.b.cx,
      cy: res.b.cy,
      radiusM: res.b.radiusM,
      heightM: res.b.heightM,
    });
    this.pushEvent(
      `${res.b.name ?? 'Building #' + res.b.id} collapsed into rubble${reason ? ' — ' + reason : ''}!`,
      'collapse',
    );
    // Refresh goal flow fields immediately so troops pour through the freshly opened breach.
    this.rebuildFlowFields(true);
    return true;
  }

  private rebuildFlowFields(force = false): void {
    const stale = force || this.flowAdvance[0].gridVersion !== this.grid.version || this.tick - this.flowAdvance[0].builtTick >= 15;
    if (!stale) return;

    // Splat current squad occupancy into congestion map so rear squads flank around jammed streets.
    this.congestion.fill(0);
    const { cols, rows, cellM } = this.grid;
    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD || sq.state === SQUAD_ROUTING) continue;
      const c0 = Math.max(0, Math.floor((sq.cx - sq.width * 0.4) / cellM));
      const c1 = Math.min(cols - 1, Math.ceil((sq.cx + sq.width * 0.4) / cellM));
      const r0 = Math.max(0, Math.floor((sq.cy - sq.width * 0.4) / cellM));
      const r1 = Math.min(rows - 1, Math.ceil((sq.cy + sq.width * 0.4) / cellM));
      const w = sq.state === SQUAD_ENGAGED ? 1.8 : 0.7;
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          this.congestion[r * cols + c] += w;
        }
      }
    }

    const goals0: { x: number; y: number; weight?: number }[] = [];
    const goals1: { x: number; y: number; weight?: number }[] = [];
    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD || sq.state === SQUAD_ROUTING) continue;
      if (sq.team === 1) goals0.push({ x: sq.cx, y: sq.cy, weight: sq.spec.role === 'RANGED' ? 6 : 0 });
      else goals1.push({ x: sq.cx, y: sq.cy, weight: sq.spec.role === 'RANGED' ? 6 : 0 });
    }
    if (goals0.length === 0) goals0.push({ x: this.grid.widthM - 40, y: this.grid.depthM * 0.5 });
    if (goals1.length === 0) goals1.push({ x: 40, y: this.grid.depthM * 0.5 });

    buildFlowField(this.flowAdvance[0], this.grid, goals0, this.tick, this.congestion);
    buildFlowField(this.flowAdvance[1], this.grid, goals1, this.tick, this.congestion);

    // Rout flow fields: escape cleanly along streets to own map edge!
    if (force || this.flowRout[0].gridVersion !== this.grid.version) {
      const edge0: { x: number; y: number }[] = [];
      const edge1: { x: number; y: number }[] = [];
      for (let y = 40; y < this.grid.depthM - 30; y += 50) {
        edge0.push({ x: 16, y });
        edge1.push({ x: this.grid.widthM - 16, y });
      }
      buildFlowField(this.flowRout[0], this.grid, edge0, this.tick, null);
      buildFlowField(this.flowRout[1], this.grid, edge1, this.tick, null);
    }
  }

  private updateAllSegmentCoords(): void {
    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD) continue;
      const rx = -sq.hy;
      const ry = sq.hx;
      for (let k = 0; k < SEGMENTS; k++) {
        const u = (k + 0.5) / SEGMENTS - 0.5;
        const lat = u * sq.width;
        const off = sq.segOff[k];
        sq.segX[k] = sq.cx + rx * lat + sq.hx * off;
        sq.segY[k] = sq.cy + ry * lat + sq.hy * off;
      }
    }
  }

  private rebuildSegmentHash(): void {
    this.hHeads[0].fill(-1);
    this.hHeads[1].fill(-1);
    for (let s = 0; s < this.squads.length; s++) {
      const sq = this.squads[s];
      if (sq.state === SQUAD_DEAD || sq.state === SQUAD_ROUTING) continue;
      const heads = this.hHeads[sq.team];
      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) continue;
        const gi = s * SEGMENTS + k;
        const cx = Math.max(0, Math.min(this.hCols - 1, Math.floor(sq.segX[k] / this.hashCell)));
        const cy = Math.max(0, Math.min(this.hRows - 1, Math.floor(sq.segY[k] / this.hashCell)));
        const cell = cy * this.hCols + cx;
        this.hNext[gi] = heads[cell];
        heads[cell] = gi;
      }
    }
  }

  public step(): void {
    const tStart = performance.now();
    this.tick++;
    this.timeSec += TICK_DT;
    this.recentCollapses.length = 0;
    this.recentClashes.length = 0;

    this.rebuildFlowFields(false);
    this.updateAllSegmentCoords();
    this.rebuildSegmentHash();

    // Reset per-tick segment counters
    for (const sq of this.squads) {
      sq.segContact.fill(0);
      sq.segFlanked.fill(0);
      sq.segLosses.fill(0);
      sq.totalCasualtiesTick = 0;
      if (sq.overrunFlash > 0) sq.overrunFlash = Math.max(0, sq.overrunFlash - TICK_DT);
    }

    const flow = { x: 0, y: 0 };
    const sdfSample = { dist: 0, gx: 0, gy: 0 };

    // ---------------------------------------------------------
    // 1. Movement, flow-field steering, street squeeze & wheeling
    // ---------------------------------------------------------
    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD) continue;

      if (sq.state === SQUAD_ROUTING) {
        sampleFlow(this.flowRout[sq.team], sq.cx, sq.cy, flow);
        const fleeSpeed = sq.spec.speed * 1.45;
        sq.cx += flow.x * fleeSpeed * TICK_DT;
        sq.cy += flow.y * fleeSpeed * TICK_DT;
        if (Math.hypot(flow.x, flow.y) > 0.1) {
          sq.hx = flow.x;
          sq.hy = flow.y;
        }
        // Keep out of buildings via SDF
        sampleSDF(this.grid, sq.cx, sq.cy, sdfSample);
        if (sdfSample.dist < 3.5) {
          sq.cx += sdfSample.gx * (3.5 - sdfSample.dist) * 0.7;
          sq.cy += sdfSample.gy * (3.5 - sdfSample.dist) * 0.7;
        }
        // Off-map routed units leave the battle
        if (sq.cx < 14 || sq.cx > this.grid.widthM - 14) {
          sq.state = SQUAD_DEAD;
        }
        continue;
      }

      // Find nearest living enemy squad for local tactical awareness (ranged distance / charge trigger)
      let nearestEnemy: Squad | null = null;
      let nearestDist = Infinity;
      for (const o of this.squads) {
        if (o.team === sq.team || o.state === SQUAD_DEAD || o.state === SQUAD_ROUTING) continue;
        const d = Math.hypot(o.cx - sq.cx, o.cy - sq.cy);
        if (d < nearestDist) {
          nearestDist = d;
          nearestEnemy = o;
        }
      }

      // Check if any segment is already in melee contact (from previous tick or close proximity)
      let engagedSegs = 0;
      const foeHeads = this.hHeads[1 - sq.team];
      const meleeReach = 6.2;
      const meleeReach2 = meleeReach * meleeReach;

      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) continue;
        const sx = sq.segX[k];
        const sy = sq.segY[k];
        const hx0 = Math.max(0, Math.floor(sx / this.hashCell) - 1);
        const hx1 = Math.min(this.hCols - 1, Math.floor(sx / this.hashCell) + 1);
        const hy0 = Math.max(0, Math.floor(sy / this.hashCell) - 1);
        const hy1 = Math.min(this.hRows - 1, Math.floor(sy / this.hashCell) + 1);
        let hit = false;
        for (let hy = hy0; hy <= hy1 && !hit; hy++) {
          for (let hx = hx0; hx <= hx1 && !hit; hx++) {
            for (let gIdx = foeHeads[hy * this.hCols + hx]; gIdx >= 0; gIdx = this.hNext[gIdx]) {
              const oSq = this.squads[this.segToSquad[gIdx]];
              const ok = this.segToLocal[gIdx];
              const dx = oSq.segX[ok] - sx;
              const dy = oSq.segY[ok] - sy;
              if (dx * dx + dy * dy <= meleeReach2) {
                hit = true;
                break;
              }
            }
          }
        }
        if (hit) {
          sq.segContact[k] = 1;
          engagedSegs++;
        }
      }

      sq.state = engagedSegs > 0 ? SQUAD_ENGAGED : SQUAD_MARCH;

      // Trigger cavalry charge when approaching enemy in open lane
      if (sq.spec.role === 'CAVALRY' && sq.charging === 0 && nearestEnemy && nearestDist < 88 && nearestDist > 12) {
        sq.charging = 1;
      }

      // Ranged units stop to shoot once in comfortable firing range (unless caught in melee!)
      const holdToShoot =
        sq.spec.role === 'RANGED' &&
        sq.state !== SQUAD_ENGAGED &&
        nearestEnemy !== null &&
        nearestDist < sq.spec.rangeM * 0.82 &&
        nearestDist > 26;

      // Determine desired movement direction: flow field around buildings, or direct charge when close and clear.
      sampleFlow(this.flowAdvance[sq.team], sq.cx, sq.cy, flow);
      let dirX = flow.x;
      let dirY = flow.y;

      if (nearestEnemy && nearestDist < 42) {
        const dx = nearestEnemy.cx - sq.cx;
        const dy = nearestEnemy.cy - sq.cy;
        const len = Math.hypot(dx, dy) || 1;
        // Blend direct pursuit with flow so flanking squads wrap around enemy ends!
        dirX = dirX * 0.4 + (dx / len) * 0.6;
        dirY = dirY * 0.4 + (dy / len) * 0.6;
        const dl = Math.hypot(dirX, dirY) || 1;
        dirX /= dl;
        dirY /= dl;
      }

      // Smoothly wheel heading toward movement direction
      if (Math.hypot(dirX, dirY) > 0.1) {
        const turnRate = sq.state === SQUAD_ENGAGED ? 1.1 : 3.2;
        const blend = Math.min(1, turnRate * TICK_DT);
        let nx = sq.hx + (dirX - sq.hx) * blend;
        let ny = sq.hy + (dirY - sq.hy) * blend;
        const nl = Math.hypot(nx, ny) || 1;
        sq.hx = nx / nl;
        sq.hy = ny / nl;
      }

      // Corridor squeeze with chained-gap look-ahead (probes 0 m, 12 m, 24 m ahead!)
      const c0 = measureCorridorWidth(this.grid, sq.cx, sq.cy, sq.hx, sq.hy, sq.baseWidth * 0.6);
      const c1 = measureCorridorWidth(this.grid, sq.cx + sq.hx * 12, sq.cy + sq.hy * 12, sq.hx, sq.hy, sq.baseWidth * 0.6);
      const c2 = measureCorridorWidth(this.grid, sq.cx + sq.hx * 24, sq.cy + sq.hy * 24, sq.hx, sq.hy, sq.baseWidth * 0.6);
      const minCorridor = Math.min(c0.left + c0.right, c1.left + c1.right, c2.left + c2.right);
      const targetWidth = Math.max(8, Math.min(sq.baseWidth, minCorridor * 0.88));
      sq.width += (targetWidth - sq.width) * Math.min(1, 3.8 * TICK_DT);

      // Conserve men in depth as width narrows in Riga streets!
      const effectiveMenForDepth = Math.min(Math.max(1, sq.men), 4500);
      const targetDepth = Math.max(4, Math.min(60, effectiveMenForDepth / (sq.width * sq.spec.rho0)));
      sq.depth += (targetDepth - sq.depth) * Math.min(1, 3.5 * TICK_DT);

      // Centre laterally inside narrow streets so squads don't scrape building walls
      if (c0.left + c0.right < sq.baseWidth) {
        const rx = -sq.hy;
        const ry = sq.hx;
        const latOff = (c0.right - c0.left) * 0.5;
        sq.cx += rx * latOff * 0.16;
        sq.cy += ry * latOff * 0.16;
      }

      // Advance squad centre
      const cIdx =
        Math.max(0, Math.min(this.grid.rows - 1, Math.floor(sq.cy / this.grid.cellM))) * this.grid.cols +
        Math.max(0, Math.min(this.grid.cols - 1, Math.floor(sq.cx / this.grid.cellM)));
      const pace = cellPace(this.grid.kind[cIdx]);

      if (holdToShoot) {
        sq.speed *= 0.7;
      } else if (sq.state === SQUAD_ENGAGED) {
        // When engaged, bulk movement follows average front push-pull (shifted in step 2)
        // plus slow press forward on unengaged wing segments so squads wrap flanks!
        sq.speed *= 0.82;
        if (engagedSegs < SEGMENTS * 0.5) {
          const creep = sq.spec.speed * 0.28 * pace;
          sq.cx += sq.hx * creep * TICK_DT;
          sq.cy += sq.hy * creep * TICK_DT;
        }
      } else {
        const wantSpeed = (sq.charging === 1 ? sq.spec.chargeSpeed : sq.spec.speed) * pace;
        sq.speed += (wantSpeed - sq.speed) * Math.min(1, 4.5 * TICK_DT);
        sq.cx += dirX * sq.speed * TICK_DT;
        sq.cy += dirY * sq.speed * TICK_DT;
      }

      // Friendly lateral separation (keeps parallel squads spreading into adjacent streets!)
      for (const other of this.squads) {
        if (other.id <= sq.id || other.team !== sq.team || other.state === SQUAD_DEAD || other.state === SQUAD_ROUTING) continue;
        const dx = sq.cx - other.cx;
        const dy = sq.cy - other.cy;
        const d = Math.hypot(dx, dy);
        const minSep = Math.min(28, (sq.width + other.width) * 0.34);
        if (d > 0.1 && d < minSep) {
          const push = ((minSep - d) / minSep) * 1.4;
          const nx = dx / d;
          const ny = dy / d;
          sq.cx += nx * push;
          sq.cy += ny * push;
          other.cx -= nx * push;
          other.cy -= ny * push;
        }
      }

      // Smooth SDF wall push-out so squad centre never penetrates a building or river
      sampleSDF(this.grid, sq.cx, sq.cy, sdfSample);
      const minClear = 4.2;
      if (sdfSample.dist < minClear) {
        const corr = minClear - sdfSample.dist;
        sq.cx += sdfSample.gx * corr * 0.85;
        sq.cy += sdfSample.gy * corr * 0.85;
      }
      sq.cx = Math.max(16, Math.min(this.grid.widthM - 16, sq.cx));
      sq.cy = Math.max(16, Math.min(this.grid.depthM - 16, sq.cy));

      // Update curved street-following spine ribbon so columns snake cleanly around Riga corners!
      sq.trailX[0] = sq.cx;
      sq.trailY[0] = sq.cy;
      sq.trailW[0] = sq.width;
      const segStep = Math.max(2.2, sq.depth / (TRAIL_LEN - 1));
      for (let t = 1; t < TRAIL_LEN; t++) {
        const px = sq.trailX[t - 1];
        const py = sq.trailY[t - 1];
        let dx = sq.trailX[t] - px;
        let dy = sq.trailY[t] - py;
        const d = Math.hypot(dx, dy);
        if (d > 0.01) {
          // Pull each spine node along the curved path at exact target spacing
          const blend = d > segStep ? 1.0 : 0.35;
          const wantX = px + (dx / d) * segStep;
          const wantY = py + (dy / d) * segStep;
          sq.trailX[t] += (wantX - sq.trailX[t]) * blend;
          sq.trailY[t] += (wantY - sq.trailY[t]) * blend;
        } else {
          sq.trailX[t] = px - sq.hx * segStep;
          sq.trailY[t] = py - sq.hy * segStep;
        }
        // Keep every spine node out of buildings via SDF so the whole column bends around walls!
        sampleSDF(this.grid, sq.trailX[t], sq.trailY[t], sdfSample);
        if (sdfSample.dist < 3.5) {
          sq.trailX[t] += sdfSample.gx * (3.5 - sdfSample.dist) * 0.85;
          sq.trailY[t] += sdfSample.gy * (3.5 - sdfSample.dist) * 0.85;
        }
        // Local corridor width at this spine node
        const localW = Math.max(7, Math.min(sq.baseWidth, sdfSample.dist * 1.9 + 6));
        sq.trailW[t] += (Math.min(sq.width * 1.15, localW) - sq.trailW[t]) * 0.25;
      }
    }

    // Refresh segment positions after bulk movement
    this.updateAllSegmentCoords();
    this.rebuildSegmentHash();

    // ---------------------------------------------------------
    // 2. Per-segment melee contact, push-pull, overrun & morale
    // ---------------------------------------------------------
    const meleeReach = 6.6;
    const meleeReach2 = meleeReach * meleeReach;
    const dmgScale = Math.max(1, this.config.totalMenPerSide / 25000);

    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD || sq.state === SQUAD_ROUTING) continue;
      const foeHeads = this.hHeads[1 - sq.team];
      const liveSegCount = SEGMENTS - sq.segBroken.reduce((a, b) => a + b, 0);
      if (liveSegCount <= 0) continue;
      const menPerSeg = sq.men / liveSegCount;

      let hadChargeImpact = false;

      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) continue;
        const sx = sq.segX[k];
        const sy = sq.segY[k];

        // Find closest opposing segment
        let bestFoeSq: Squad | null = null;
        let bestFoeK = -1;
        let bestD2 = meleeReach2;

        const hx0 = Math.max(0, Math.floor(sx / this.hashCell) - 1);
        const hx1 = Math.min(this.hCols - 1, Math.floor(sx / this.hashCell) + 1);
        const hy0 = Math.max(0, Math.floor(sy / this.hashCell) - 1);
        const hy1 = Math.min(this.hRows - 1, Math.floor(sy / this.hashCell) + 1);

        for (let hy = hy0; hy <= hy1; hy++) {
          for (let hx = hx0; hx <= hx1; hx++) {
            for (let gIdx = foeHeads[hy * this.hCols + hx]; gIdx >= 0; gIdx = this.hNext[gIdx]) {
              const oSq = this.squads[this.segToSquad[gIdx]];
              const ok = this.segToLocal[gIdx];
              const dx = oSq.segX[ok] - sx;
              const dy = oSq.segY[ok] - sy;
              const d2 = dx * dx + dy * dy;
              if (d2 < bestD2) {
                bestD2 = d2;
                bestFoeSq = oSq;
                bestFoeK = ok;
              }
            }
          }
        }

        if (!bestFoeSq || bestFoeK < 0) {
          // Free wing segment gently creeps forward to wrap around enemy flanks!
          if (sq.state === SQUAD_ENGAGED && this.config.enablePushPull) {
            sq.segOff[k] = Math.min(18, sq.segOff[k] + sq.spec.speed * 0.45 * TICK_DT);
          } else {
            sq.segOff[k] *= 0.92;
          }
          continue;
        }

        sq.segContact[k] = 1;
        const oSq = bestFoeSq;
        const ok = bestFoeK;

        // Attack angle: front vs flank vs rear against oSq
        const toMeX = sx - oSq.segX[ok];
        const toMeY = sy - oSq.segY[ok];
        const dist = Math.hypot(toMeX, toMeY) || 1;
        const facingDot = (toMeX / dist) * oSq.hx + (toMeY / dist) * oSq.hy;
        let angleMult = 1.0;
        let flankSeverity = 0;
        if (facingDot < -0.35) {
          angleMult = 2.35; // Rear attack!
          flankSeverity = 1.0;
          oSq.segFlanked[ok] = 2;
        } else if (facingDot < 0.35) {
          angleMult = 1.6; // Flank attack!
          flankSeverity = 0.55;
          oSq.segFlanked[ok] = Math.max(oSq.segFlanked[ok], 1);
        }

        // Local combat pulse (authentic battle surge & lull wave along the line)
        const pulse = 0.72 + 0.38 * Math.sin(this.timeSec * 0.9 + k * 0.75 + sq.id * 1.3);
        const segWidthM = sq.width / SEGMENTS;
        const fighters = Math.min(menPerSeg, Math.max(4, segWidthM * 2.2) * dmgScale);

        // --- Overrun / Cavalry Breakthrough Check ---
        let overrunTriggered = false;
        if (this.config.enableOverrun && sq.charging === 1 && sq.speed > 6.5) {
          const chargeMomentum = sq.spec.mass * sq.speed * (0.7 + 0.3 * sq.segMorale[k]);
          const oBrace = oSq.spec.mass * Math.sqrt(Math.max(4, oSq.depth)) * (0.35 + 0.65 * oSq.segMorale[ok]) * (oSq.spec.role === 'RANGED' ? 0.35 : 1.0);
          if (chargeMomentum > 1.35 * oBrace) {
            overrunTriggered = true;
            hadChargeImpact = true;
            const shockKills = fighters * sq.spec.power * 0.55 / oSq.spec.toughness;
            oSq.segLosses[ok] += shockKills;
            oSq.segOff[ok] = Math.max(-22, oSq.segOff[ok] - 8.5);
            sq.segOff[k] = Math.min(22, sq.segOff[k] + 6.5);
            oSq.segMorale[ok] = Math.max(0, oSq.segMorale[ok] - (oSq.spec.undead ? 0.16 : 0.38));
            if (sq.overrunFlash <= 0) {
              sq.overrunFlash = 1.4;
              this.overruns++;
              this.pushEvent(`${sq.spec.name} overran ${oSq.spec.name}!`, 'overrun');
            }
          }
        }

        // --- Regular melee exchange ---
        const kills = (fighters * sq.spec.power * angleMult * pulse * (0.45 + 0.55 * sq.segMorale[k]) * 0.95 * TICK_DT) / oSq.spec.toughness;
        oSq.segLosses[ok] += kills;

        // Record clash heat for rendering
        if ((this.tick + k) % 2 === 0 || overrunTriggered) {
          this.recentClashes.push({
            x: (sx + oSq.segX[ok]) * 0.5,
            y: (sy + oSq.segY[ok]) * 0.5,
            intensity: overrunTriggered ? 1.0 : Math.min(1, 0.35 + pulse * 0.45),
            overrun: overrunTriggered,
          });
        }

        // Siege strain on adjacent buildings (heavy fights can collapse a Riga house mid-battle!)
        if (this.config.enableAutoCollapse && (sq.spec.mass >= 2.5 || this.tick % 5 === 0)) {
          const gc = Math.max(0, Math.min(this.grid.cols - 1, Math.floor(sx / this.grid.cellM)));
          const gr = Math.max(0, Math.min(this.grid.rows - 1, Math.floor(sy / this.grid.cellM)));
          for (let dr = -2; dr <= 2; dr += 2) {
            for (let dc = -2; dc <= 2; dc += 2) {
              const nc = gc + dc;
              const nr = gr + dr;
              if (nc < 0 || nr < 0 || nc >= this.grid.cols || nr >= this.grid.rows) continue;
              const bid = this.grid.owner[nr * this.grid.cols + nc];
              if (bid > 0) {
                this.buildingStrain[bid] += sq.spec.mass * 0.16;
                if (this.buildingStrain[bid] > 180) {
                  this.buildingStrain[bid] = -1e9;
                  this.triggerBuildingCollapse(bid, 'shattered by battle');
                }
              }
            }
          }
        }

        // --- Per-segment Push-Pull Physics ---
        if (this.config.enablePushPull && !overrunTriggered) {
          const myReserve = Math.min(3.5, Math.sqrt(sq.depth) * 0.45) * sq.spec.mass;
          const foeReserve = Math.min(3.5, Math.sqrt(oSq.depth) * 0.45) * oSq.spec.mass;
          const myPush = (sq.spec.power * sq.spec.mass * (0.35 + 0.65 * sq.segMorale[k]) + myReserve) * pulse;
          const foePush = (oSq.spec.power * oSq.spec.mass * (0.35 + 0.65 * oSq.segMorale[ok]) + foeReserve);
          const net = myPush - foePush;
          const vPush = 3.2 * Math.tanh(net / 2.2);
          sq.segOff[k] = Math.max(-20, Math.min(20, sq.segOff[k] + vPush * TICK_DT));
          oSq.segOff[ok] = Math.max(-20, Math.min(20, oSq.segOff[ok] - vPush * TICK_DT * 0.55));
        }

        // Extra morale drain from flanking/rear blows
        if (flankSeverity > 0 && this.config.enableMoraleCascade) {
          const undeadFactor = oSq.spec.undead ? 0.35 : 1.0;
          oSq.segMorale[ok] = Math.max(0, oSq.segMorale[ok] - flankSeverity * 0.16 * undeadFactor * TICK_DT);
        }
      }

      if (hadChargeImpact) {
        sq.charging = 2; // Charge spent after initial impact
      }

      // --- Ranged volleys ---
      if (sq.spec.role === 'RANGED' && sq.state !== SQUAD_ENGAGED) {
        sq.volleyCooldown -= TICK_DT;
        if (sq.volleyCooldown <= 0) {
          // Pick closest living enemy within range
          let target: Squad | null = null;
          let bestD = sq.spec.rangeM;
          for (const o of this.squads) {
            if (o.team === sq.team || o.state === SQUAD_DEAD || o.state === SQUAD_ROUTING) continue;
            const d = Math.hypot(o.cx - sq.cx, o.cy - sq.cy);
            if (d < bestD && d > 22) {
              bestD = d;
              target = o;
            }
          }
          if (target) {
            sq.volleyCooldown = 2.6 + this.rng() * 1.1;
            const volleys = 4;
            const menDmg = (Math.min(sq.men, 600 * dmgScale) * 0.015) / target.spec.toughness;
            for (let v = 0; v < volleys; v++) {
              const sk = Math.floor(this.rng() * SEGMENTS);
              const tk = Math.floor(this.rng() * SEGMENTS);
              this.projectiles.push({
                x0: sq.segX[sk] + (this.rng() - 0.5) * 6,
                y0: sq.segY[sk] + (this.rng() - 0.5) * 6,
                x1: target.segX[tk] + (this.rng() - 0.5) * 14,
                y1: target.segY[tk] + (this.rng() - 0.5) * 14,
                t0: this.timeSec + v * 0.06,
                dur: Math.max(0.55, bestD / 85),
                team: sq.team,
                targetSquad: target.id,
                targetSeg: tk,
                damageMen: menDmg / volleys,
              });
            }
          } else {
            sq.volleyCooldown = 0.6;
          }
        }
      }
    }

    // ---------------------------------------------------------
    // 3. Resolve arriving arrows & bolts
    // ---------------------------------------------------------
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (this.timeSec >= p.t0 + p.dur) {
        const tSq = this.squads[p.targetSquad];
        if (tSq && tSq.state !== SQUAD_DEAD) {
          tSq.segLosses[p.targetSeg] += p.damageMen;
          if (this.config.enableMoraleCascade && !tSq.spec.undead) {
            tSq.segMorale[p.targetSeg] = Math.max(0, tSq.segMorale[p.targetSeg] - 0.014);
          }
        }
        this.projectiles.splice(i, 1);
      }
    }

    // ---------------------------------------------------------
    // 4. Apply casualties, smooth front curves, and cascade morale breaks
    // ---------------------------------------------------------
    for (const sq of this.squads) {
      if (sq.state === SQUAD_DEAD || sq.state === SQUAD_ROUTING) continue;

      let totalLoss = 0;
      for (let k = 0; k < SEGMENTS; k++) totalLoss += sq.segLosses[k];
      const applied = Math.min(sq.men, totalLoss);
      sq.men = Math.max(0, sq.men - applied);
      sq.totalCasualtiesTick = applied;

      if (sq.men <= 0.5) {
        sq.men = 0;
        sq.state = SQUAD_DEAD;
        this.pushEvent(`${sq.spec.name} were wiped out`, 'break');
        continue;
      }

      // Smooth front-curve offsets slightly between intact neighbours & transfer average push into squad position!
      if (this.config.enablePushPull) {
        let sumOff = 0;
        let cnt = 0;
        const nextOff = new Float32Array(SEGMENTS);
        const smooth = sq.spec.discipline * 0.22;
        for (let k = 0; k < SEGMENTS; k++) {
          if (sq.segBroken[k]) {
            nextOff[k] = sq.segOff[k];
            continue;
          }
          let avg = sq.segOff[k];
          let nCnt = 1;
          if (k > 0 && !sq.segBroken[k - 1]) { avg += sq.segOff[k - 1]; nCnt++; }
          if (k < SEGMENTS - 1 && !sq.segBroken[k + 1]) { avg += sq.segOff[k + 1]; nCnt++; }
          nextOff[k] = sq.segOff[k] + (avg / nCnt - sq.segOff[k]) * smooth;
          sumOff += nextOff[k];
          cnt++;
        }
        sq.segOff.set(nextOff);
        if (cnt > 0) {
          const meanOff = sumOff / cnt;
          // Gradually walk squad anchor along net push so lines physically gain/lose streets!
          const shift = meanOff * 0.14;
          const nx = sq.cx + sq.hx * shift;
          const ny = sq.cy + sq.hy * shift;
          const cc = Math.max(0, Math.min(this.grid.cols - 1, Math.floor(nx / this.grid.cellM)));
          const cr = Math.max(0, Math.min(this.grid.rows - 1, Math.floor(ny / this.grid.cellM)));
          if (!isSolid(this.grid.kind[cr * this.grid.cols + cc])) {
            sq.cx = nx;
            sq.cy = ny;
            for (let k = 0; k < SEGMENTS; k++) sq.segOff[k] -= shift;
          }
        }
      }

      // Per-segment leaky-bucket morale & cascading breaks!
      const undeadFactor = sq.spec.undead ? 0.36 : 1.0;
      const lossFrac = 1 - sq.men / sq.startMen;
      let brokenCount = 0;
      let moraleSum = 0;

      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) {
          brokenCount++;
          continue;
        }
        if (this.config.enableMoraleCascade) {
          const leftGone = k > 0 && sq.segBroken[k - 1] ? 1 : 0;
          const rightGone = k < SEGMENTS - 1 && sq.segBroken[k + 1] ? 1 : 0;
          const cascadeExposure = leftGone + rightGone;
          const segCasRate = (sq.segLosses[k] / Math.max(1, sq.startMen / SEGMENTS)) / TICK_DT;
          const drain =
            (segCasRate * 0.85 + lossFrac * 0.045 + cascadeExposure * 0.095) *
            undeadFactor *
            (1.35 - sq.spec.discipline * 0.6);
          const recover = sq.segContact[k] ? 0 : 0.015 * sq.spec.discipline;
          sq.segMorale[k] = Math.max(0, Math.min(1, sq.segMorale[k] - drain * TICK_DT + recover * TICK_DT));
          if (sq.segMorale[k] < 0.20) {
            sq.segBroken[k] = 1;
            brokenCount++;
          }
        }
        moraleSum += sq.segMorale[k];
      }

      sq.morale = brokenCount < SEGMENTS ? moraleSum / (SEGMENTS - brokenCount) : 0;

      // If more than half of the squad's segments shatter, the whole squad routs down escape streets!
      if (this.config.enableMoraleCascade && brokenCount >= 5) {
        sq.state = SQUAD_ROUTING;
        sq.segBroken.fill(1);
        this.pushEvent(`Line break! ${sq.spec.name} shattered and routed`, 'break');
      }
    }

    // ---------------------------------------------------------
    // 5. Victory check
    // ---------------------------------------------------------
    if (this.winner === -1) {
      let fight0 = 0;
      let fight1 = 0;
      for (const sq of this.squads) {
        if (sq.state === SQUAD_MARCH || sq.state === SQUAD_ENGAGED) {
          if (sq.team === 0) fight0 += sq.men;
          else fight1 += sq.men;
        }
      }
      if (fight1 <= 0 && fight0 > 0) {
        this.winner = 0;
        this.pushEvent('The Undead overran Riga and broke the defenders!', 'victory');
      } else if (fight0 <= 0 && fight1 > 0) {
        this.winner = 1;
        this.pushEvent('The Living defenders held Riga and shattered the host!', 'victory');
      }
    }

    this.updateAllSegmentCoords();
    this.lastTickMs = performance.now() - tStart;
  }

  public getStats(): Tier0Stats {
    const men: [number, number] = [0, 0];
    const routingSquads: [number, number] = [0, 0];
    const brokenSegments: [number, number] = [0, 0];
    for (const sq of this.squads) {
      if (sq.state !== SQUAD_DEAD) men[sq.team] += Math.round(sq.men);
      if (sq.state === SQUAD_ROUTING) routingSquads[sq.team]++;
      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) brokenSegments[sq.team]++;
      }
    }
    return {
      tick: this.tick,
      timeSec: this.timeSec,
      men,
      startMen: [this.startMen[0], this.startMen[1]],
      routingSquads,
      brokenSegments,
      overruns: this.overruns,
      collapses: this.collapses,
      tickMs: this.lastTickMs,
      winner: this.winner,
    };
  }

  /**
   * Pack compact squad + segment + curved street-spine snapshot into a flat Float32Array.
   * Stride per squad = 48 floats:
   *  [0..23] core state + segOff[0..7] + masks + men
   *  [24..31] trailX[0..7]
   *  [32..39] trailY[0..7]
   *  [40..47] trailW[0..7]
   */
  public packSnapshot(out: Float32Array): void {
    const stride = 48;
    for (let i = 0; i < this.squads.length; i++) {
      const sq = this.squads[i];
      const o = i * stride;
      out[o] = sq.cx;
      out[o + 1] = sq.cy;
      out[o + 2] = sq.hx;
      out[o + 3] = sq.hy;
      out[o + 4] = sq.width;
      out[o + 5] = sq.depth;
      out[o + 6] = sq.state;
      out[o + 7] = sq.morale;
      out[o + 8] = sq.totalCasualtiesTick;
      out[o + 9] = sq.team;
      out[o + 10] = sq.spec.role === 'CAVALRY' ? 1 : sq.spec.role === 'RANGED' ? 2 : 0;
      out[o + 11] = sq.spec.discipline;
      for (let k = 0; k < SEGMENTS; k++) out[o + 12 + k] = sq.segOff[k];
      let bMask = 0;
      let cMask = 0;
      for (let k = 0; k < SEGMENTS; k++) {
        if (sq.segBroken[k]) bMask |= 1 << k;
        if (sq.segContact[k]) cMask |= 1 << k;
      }
      out[o + 20] = bMask;
      out[o + 21] = cMask;
      out[o + 22] = sq.overrunFlash;
      out[o + 23] = sq.men;
      for (let t = 0; t < TRAIL_LEN; t++) {
        out[o + 24 + t] = sq.trailX[t];
        out[o + 32 + t] = sq.trailY[t];
        out[o + 40 + t] = sq.trailW[t];
      }
    }
  }
}
