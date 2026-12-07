import { UNIT_DEFINITIONS } from '../../types';
import { GROUND, GroundData } from './ground';
import type { Nav } from './nav';

/**
 * Buildings that come down when the fighting is too close (Boris, 2026-10-20).
 *
 * Every building on the field has a toughness from its size (floor area x height): a shed goes within seconds of a melee
 * against its walls, a 20 x 20 m house in about half a minute, a block of flats takes a long grind, a church a siege. Each tick the fighting adds strain to
 * the buildings within a few metres of where two regiments meet (more from heavy troops and monsters), and cannon shot
 * adds strain round what it hits. A building whose strain passes its toughness falls: its ground turns to rubble
 * (passable, slow) and the battle reports it, so the map can bring it down and the campaign map keeps the ruin.
 * Deterministic, like the rest of the battle.
 */

export const RUIN = {
  /** Toughness per cubic metre of building, plus a floor so the smallest shed still takes a moment. */
  perCubicMetre: 0.04,
  minToughness: 50,
  /** Metres round the contact zone whose buildings feel the fight. */
  reachM: 6,
  /** Strain per cannon (or arbalest) per second round its target. */
  siegePerSecond: 25,
} as const;

/** Heavier fighters shake walls harder: a 1,000 hp monster counts like eleven men. */
const heft = (defId: string) => 1 + Math.min(10, (UNIT_DEFINITIONS[defId]?.baseStats.hp ?? 10) / 100);

export const isSiege = (defId: string) => defId === 'bombard_cannon' || defId === 'heavy_arbalest';

interface Box { l: number; r: number; t: number; b: number }

export class Ruins {
  private readonly g: GroundData;
  private readonly strain: Float64Array;
  private readonly toughness: Float64Array;
  private readonly bMinX: Int32Array;
  private readonly bMaxX: Int32Array;
  private readonly bMinY: Int32Array;
  private readonly bMaxY: Int32Array;
  private readonly reachPx: number;
  private readonly touched = new Map<number, number>();
  /** Map ids of the buildings that have fallen, in order. */
  readonly fallen: number[] = [];

  /** `protectedIds`: buildings that never fall (the player's lairs). */
  constructor(g: GroundData, mPerPx: number, protectedIds: Iterable<number> = []) {
    this.g = g;
    const nb = g.buildings.length;
    this.strain = new Float64Array(nb);
    const keep = new Set(protectedIds);
    this.toughness = Float64Array.from(g.buildings, b =>
      keep.has(b.id) ? Infinity : Math.max(RUIN.minToughness, b.area * b.h * RUIN.perCubicMetre));
    this.bMinX = new Int32Array(nb).fill(g.cols);
    this.bMinY = new Int32Array(nb).fill(g.rows);
    this.bMaxX = new Int32Array(nb).fill(-1);
    this.bMaxY = new Int32Array(nb).fill(-1);
    for (let y = 0; y < g.rows; y++) {
      const row = y * g.cols;
      for (let x = 0; x < g.cols; x++) {
        const o = g.owner[row + x];
        if (o > 0 && o <= nb) {
          const idx = o - 1;
          if (x < this.bMinX[idx]) this.bMinX[idx] = x;
          if (x > this.bMaxX[idx]) this.bMaxX[idx] = x;
          if (y < this.bMinY[idx]) this.bMinY[idx] = y;
          if (y > this.bMaxY[idx]) this.bMaxY[idx] = y;
        }
      }
    }
    this.reachPx = RUIN.reachM / mPerPx;
  }

  get any() { return this.g.buildings.length > 0; }

  /** Spread `amount` of strain over the building cells in `box` (field px), by how much of it each building covers. */
  private add(box: Box, amount: number) {
    if (amount <= 0) return;
    const { cols, rows, cell, owner } = this.g;
    const x0 = Math.max(0, Math.floor(box.l / cell)), x1 = Math.min(cols - 1, Math.floor(box.r / cell));
    const y0 = Math.max(0, Math.floor(box.t / cell)), y1 = Math.min(rows - 1, Math.floor(box.b / cell));
    if (x1 < x0 || y1 < y0) return;
    // Large zones are sampled, not walked cell by cell.
    const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / 900)));
    this.touched.clear();
    let cells = 0;
    for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
      cells++;
      const o = owner[y * cols + x];
      if (o > 0 && this.g.kind[y * cols + x] === GROUND.BUILDING) this.touched.set(o - 1, (this.touched.get(o - 1) ?? 0) + 1);
    }
    for (const [b, n] of this.touched) this.strain[b] += (amount * n) / cells;
  }

  /** Two regiments at blows: the ground where they meet, widened by RUIN.reachM, feels `blowsPerTick` of fighting. */
  melee(a: Box, b: Box, men: number, defId: string, dt: number, blowsPerSecond: number) {
    const r = this.reachPx;
    const zone = {
      l: Math.max(a.l, b.l) - r, r: Math.min(a.r, b.r) + r,
      t: Math.max(a.t, b.t) - r, b: Math.min(a.b, b.b) + r,
    };
    if (zone.r < zone.l) { const m = (zone.l + zone.r) / 2; zone.l = m - r; zone.r = m + r; }
    if (zone.b < zone.t) { const m = (zone.t + zone.b) / 2; zone.t = m - r; zone.b = m + r; }
    this.add(zone, men * blowsPerSecond * dt * heft(defId));
  }

  /** Siege shot landing on a regiment: the ground round it shakes. */
  siege(target: Box, guns: number, dt: number) {
    const r = this.reachPx;
    this.add({ l: target.l - r, r: target.r + r, t: target.t - r, b: target.b + r }, guns * RUIN.siegePerSecond * dt);
  }

  /** Bring down every building past its toughness; returns the map ids that fell now. */
  settle(nav: Nav | null): number[] {
    const now: number[] = [];
    for (let i = 0; i < this.strain.length; i++) {
      if (this.strain[i] < this.toughness[i]) continue;
      this.toughness[i] = Infinity;
      const owner = i + 1;
      if (this.bMaxX[i] >= this.bMinX[i]) {
        const cols = this.g.cols;
        for (let y = this.bMinY[i]; y <= this.bMaxY[i]; y++) {
          for (let x = this.bMinX[i]; x <= this.bMaxX[i]; x++) {
            const c = y * cols + x;
            if (this.g.owner[c] === owner && this.g.kind[c] === GROUND.BUILDING) this.g.kind[c] = GROUND.RUBBLE;
          }
        }
      }
      now.push(this.g.buildings[i].id);
    }
    if (now.length) {
      this.fallen.push(...now);
      nav?.refresh();
    }
    return now;
  }
}
