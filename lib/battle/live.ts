import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS, UnitSpecial } from '../../types';
import { calculateStackStats } from '../armyUtils';
import { BATTLE_QUALITY } from '../battleQuality';
import { BattleSim } from './battleSim';
import type { DeployPositions } from './deploy';
import { Formation, stepFormations, widthOf } from './formations';
import { MOTION } from './motion';
import { FX_V2 } from './fxLook';
import { castOrigin, CHARGE_S, DRAIN_RAISE, Pt as Spot, SpellDef, SpellGeom, SpellId, spellDef, spellScale, touches, WARD_CUT } from './spells';
import type { Cast } from './show/state';
import { DEFAULT_FIELD, FieldGeometry, REACH_BASE_M } from './movement';
import type { PieceShape } from './host';
import { GroundData, hasObstacles } from './ground';
import { Nav } from './nav';
import { FlowCrowd } from './flowCrowd';
import { SwarmCrowd } from './swarm';
import { isSiege, Ruins } from './ruin';
import { createRng, Rng } from './rng';
import { getUnitRole } from './roles';
import { damageMultiplierAgainst, effectiveDefense, finalizeArmy, moraleLoss, shouldRout, unitHp } from './resolve';
import { fightingMen, moraleWeight, reachOf, RULES } from './rules';
import { fireLines, type FireLines } from './ballistics';
import { shotKindOf } from './simulation';
import type { BattleEndReason, CombatLogEntry, Engagement, Team } from './types';

/**
 * A battle fought live, from where the regiments really are (option B, 2026-10-19).
 *
 * Every 100 ms tick:
 *  1. each regiment picks its target from the real ground: whoever touches it, otherwise the nearest enemy block
 *     (shooters: the nearest in range);
 *  2. the regiments march (lib/battle/formations.ts, in fixed sub-steps, so the result never depends on the frame rate);
 *  3. melee damage only where blocks touch: the regiment's fighting front times the share of its width that meets the
 *     enemy block, more from the flank or from behind; shooters loose a believable rate of arrows, less accurate at
 *     long range, and a shooter caught in melee fights hand to hand at half strength;
 *  4. morale per side from losses weighted by kind (undead half), a leader halves it, a side at 0 breaks.
 * The watched battle runs it tick by tick; auto-resolve runs the same ticks to the end without drawing, so both agree.
 * Regiment-level, like the calculator: a regiment is one fighting unit with a count and hit points. The soldiers on
 * the map show it (BattleSim): they die as the counts fall, at the front where blocks touch, or where arrows land.
 */

const SUBSTEPS = 4;

/**
 * How many men one blow can kill. A sword stroke kills one man however hard it lands; only the great monsters cleave
 * through several. Without this a 20-damage knight "kills" 2.5 skeletons of 8 hit points per stroke.
 */
const cleaveOf = (defId: string) => {
  const hp = UNIT_DEFINITIONS[defId]?.baseStats.hp ?? 10;
  return hp >= 1000 ? 6 : hp >= 150 ? 2 : 1;
};
const ATTACK = { FRONT: 1, FLANK: RULES.flankHitMult, REAR: RULES.rearHitMult } as const;

export interface LiveOptions {
  player: ArmyStack[];
  enemy: ArmyStack[];
  positions: DeployPositions;
  seed: number;
  quality: GraphicsQuality;
  playerColor: string;
  enemyColor: string;
  /** The ground it is fought on (size picked before the battle). Default: the old 240 x 150 m field. */
  field?: FieldGeometry;
  /** What stands on that ground (buildings, water, roads; lib/battle/ground.ts). None: an open field. */
  ground?: GroundData | null;
  /** Buildings that never fall (the player's lairs), by map id. */
  protectedBuildings?: number[];
  /**
   * Pieces at their real size (lib/battle/host.ts), by stack uid: each piece's ground comes from its men and the front
   * the player drew. `positions` are then block centres on `field`. Without shapes: the old fixed-size blocks, exactly.
   */
  shapes?: Record<string, PieceShape>;
}

export interface LiveFrame {
  tick: number;
  player: ArmyStack[];
  enemy: ArmyStack[];
  engagements: Engagement[];
  morale: Record<Team, number>;
  log: CombatLogEntry[];
  /** Map ids of buildings that came down this tick. */
  collapsed: number[];
}

export interface LiveResult {
  winner: Team | 'NONE';
  reason: BattleEndReason;
  finalPlayer: ArmyStack[];
  finalEnemy: ArmyStack[];
}

/**
 * The ground a regiment covers. l/r/t/b is its box on the field (exact for a block facing straight up or down the
 * field); x, y is the middle of its front, fx, fy the way it faces, w its width and d its depth. `aligned` blocks use
 * the old box maths exactly; a turned block (real size, lib/battle/host.ts) uses its true corners.
 */
interface Rect { l: number; r: number; t: number; b: number; w: number; d: number; x: number; y: number; fx: number; fy: number; aligned: boolean }

type Pt = [number, number];

/** Real shooting: a block's lines of fire are looked at again after this many ticks (it has marched under a metre). */
const FIRE_REFRESH = 5;
const CLEAR: FireLines = { flat: 1, lob: 0, blockerCell: -1 };
/** A place in a block: `u` across its front (0 left end .. 1 right end), `v` from its front rank (0) to its last (1). */
const pointOn = (r: Rect, u: number, v: number, out: number[]) => {
  out.push(r.x - r.fy * (u - 0.5) * r.w - r.fx * v * r.d, r.y + r.fx * (u - 0.5) * r.w - r.fy * v * r.d);
};
const cornersOf = (r: Rect): Pt[] => {
  const rx = -r.fy, ry = r.fx, hw = r.w / 2;
  return [
    [r.x - rx * hw, r.y - ry * hw], [r.x + rx * hw, r.y + ry * hw],
    [r.x + rx * hw - r.fx * r.d, r.y + ry * hw - r.fy * r.d], [r.x - rx * hw - r.fx * r.d, r.y - ry * hw - r.fy * r.d],
  ];
};
/** Where the corners of `o` fall across `r`'s front (lo..hi, 0 = middle of r's front) and along its facing (0 = r's front, -r.d = its back). */
const spanIn = (r: Rect, o: Rect) => {
  let aLo = Infinity, aHi = -Infinity, fLo = Infinity, fHi = -Infinity;
  for (const [px, py] of cornersOf(o)) {
    const dx = px - r.x, dy = py - r.y;
    const across = dx * -r.fy + dy * r.fx, along = dx * r.fx + dy * r.fy;
    aLo = Math.min(aLo, across); aHi = Math.max(aHi, across); fLo = Math.min(fLo, along); fHi = Math.max(fHi, along);
  }
  return { aLo, aHi, fLo, fHi };
};
const overlap = (lo: number, hi: number, a: number, b: number) => Math.max(0, Math.min(hi, b) - Math.max(lo, a));
const segDist = (p: Pt, a: Pt, b: Pt) => {
  const vx = b[0] - a[0], vy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / Math.max(1e-9, vx * vx + vy * vy)));
  return Math.hypot(p[0] - a[0] - vx * t, p[1] - a[1] - vy * t);
};
/** px of open ground between two turned blocks (0 when they touch or overlap). */
const obbGap = (a: Rect, b: Rect) => {
  const sa = spanIn(a, b), sb = spanIn(b, a);
  const apart = sa.aHi < -a.w / 2 || sa.aLo > a.w / 2 || sa.fHi < -a.d || sa.fLo > 0
    || sb.aHi < -b.w / 2 || sb.aLo > b.w / 2 || sb.fHi < -b.d || sb.fLo > 0;
  if (!apart) return 0;
  const ca = cornersOf(a), cb = cornersOf(b);
  let best = Infinity;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    best = Math.min(best, segDist(ca[i], cb[j], cb[(j + 1) % 4]), segDist(cb[i], ca[j], ca[(j + 1) % 4]));
  }
  return best;
};

const clone = (army: ArmyStack[]) => army.map(s => ({ ...s, upgrades: [...(s.upgrades ?? [])], equippedItems: [...(s.equippedItems ?? [])] }));
const total = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);
const nameOf = (s: ArmyStack) => UNIT_DEFINITIONS[s.defId]?.name ?? s.defId;

/** A hero spell in progress. */
interface ActiveSpell {
  def: SpellDef;
  geom: SpellGeom;
  tick0: number;
  bite: number;
  /** Hit points it has taken so far, counted against its cap. */
  spent: number;
  /** Men it has killed, and men it has raised. */
  men: number;
  raised: number;
  /** Its drawing, when the battle is being watched. */
  picture: Cast | null;
}

export class LiveBattle {
  readonly sim = new BattleSim();
  readonly armies: Record<Team, ArmyStack[]>;
  readonly initialArmies: Record<Team, ArmyStack[]>;
  tick = 0;
  morale: Record<Team, number> = { PLAYER: 100, ENEMY: 100 };
  winner: Team | 'NONE' = 'NONE';
  reason: BattleEndReason | null = null;
  ended = false;

  private readonly rng: Rng;
  private readonly initialHp = new Map<string, number>();
  private readonly enemyStartHp: number;
  private readonly initialUnits: Record<Team, number>;
  /** The army stack each regiment (by formation index) stands for. */
  private readonly stackOf: ArmyStack[];
  private readonly target: Int32Array;
  /** Metres per px of the field, across and along. */
  private readonly mx: number;
  private readonly my: number;
  private readonly fieldWidth: number;
  private result: LiveResult | null = null;
  /** Routes round buildings and water; null on an open field. */
  readonly nav: Nav | null;
  /** Buildings brought down by the fighting; null without buildings. */
  readonly ruins: Ruins | null;
  /** Pieces at their real size (lib/battle/host.ts); false = the old fixed-size blocks and rules, unchanged. */
  readonly real: boolean;

  constructor(o: LiveOptions) {
    this.rng = createRng(o.seed);
    this.armies = { PLAYER: clone(o.player), ENEMY: clone(o.enemy) };
    this.initialArmies = { PLAYER: clone(o.player), ENEMY: clone(o.enemy) };
    [...this.armies.PLAYER, ...this.armies.ENEMY].forEach(s => this.initialHp.set(s.uid, s.totalHp));
    this.enemyStartHp = this.armies.ENEMY.reduce((a, s) => a + s.totalHp, 0);
    this.initialUnits = { PLAYER: total(this.armies.PLAYER), ENEMY: total(this.armies.ENEMY) };
    const q = BATTLE_QUALITY[o.quality];
    const field = o.field ?? DEFAULT_FIELD;
    this.mx = field.mPerPx;
    this.my = field.mPerPx;
    this.fieldWidth = field.widthPx;
    this.real = !!o.shapes;
    this.sim.spawn({
      playerArmy: this.armies.PLAYER, enemyArmy: this.armies.ENEMY, positions: o.positions, mPerPx: field.mPerPx,
      width: field.widthPx, height: field.heightPx, maxPerSide: q.maxVisiblePerSide, quality: o.quality, dpr: 1,
      playerColor: o.playerColor, enemyColor: o.enemyColor, shapes: o.shapes,
    }, q.maxEffects);
    this.sim.driveFormations = false;
    if (this.sim.crowd.mode === 'flow') this.sim.crowd.flow.driven = true; // free walk: the men walk in the rules' ticks
    // The battle's own copy of the ground: falling buildings turn it to rubble.
    const ground = hasObstacles(o.ground) ? { ...o.ground, kind: o.ground.kind.slice(), owner: o.ground.owner.slice() } : null;
    this.nav = ground ? new Nav(ground) : null;
    this.ruins = ground && ground.buildings.length > 0 ? new Ruins(ground, field.mPerPx, o.protectedBuildings) : null;
    this.sim.crowd.nav = this.nav;
    if (this.sim.crowd.flow instanceof SwarmCrowd) this.sim.crowd.flow.setScale(field.mPerPx, this.nav);
    const byUid = new Map([...this.armies.PLAYER, ...this.armies.ENEMY].map(s => [s.uid, s] as const));
    this.stackOf = this.sim.formations.map(f => byUid.get(f.uid)!);
    this.target = new Int32Array(this.sim.formations.length).fill(-1);
    const nf = this.sim.formations.length;
    this.pm = new Float64Array(nf).fill(100);
    this.routed = new Uint8Array(nf);
    this.routedAt = new Float64Array(nf);
    this.startCount = Float64Array.from(this.stackOf, s => Math.max(1, s.count));
    this.flanked = new Uint8Array(nf);
    this.mainFoe = new Int32Array(nf).fill(-1);
  }

  // ------------------------------------------------------------------ geometry (px of the field; metres via mx, my)

  /** Still fighting: has men, and (real size) has not broken and run. */
  private alive(i: number) {
    return this.stackOf[i].count > 0 && !this.routed[i];
  }

  // Real size only (step 5 of the plan): each piece's own morale, whether and when it broke, who hit it from the flank
  // this tick, and its main foe in melee (for the push).
  private pm = new Float64Array(0);
  private routed = new Uint8Array(0);
  private routedAt = new Float64Array(0);
  private startCount = new Float64Array(0);
  private flanked = new Uint8Array(0);
  private mainFoe = new Int32Array(0);
  private weightBuf = new Float32Array(0);
  /** Tick of the last blow or arrow that hurt anyone (real size: no clock, only "nobody can reach anybody" ends it). */
  private lastBlow = 0;

  // ------------------------------------------------------------------ real shooting (`?fire=real`)

  /** Lines of fire per pair of regiments (shooter x n + target), looked at again every FIRE_REFRESH ticks. */
  private readonly fireSeen = new Map<number, { tick: number; lines: FireLines }>();
  private readonly fireFrom: number[] = [];
  private readonly fireTo: number[] = [];

  /**
   * How regiment `i` can shoot at regiment `j` over the ground as it stands: the share of its lines of fire that are
   * flat and clear, the share that must be raised over a roof, and the building in the way of most of the rest.
   * Lines run from ten places in the shooter's block (five across its front rank, five across its middle) to six in
   * the target's. Open field, the switch off, or a flyer at either end: everything is clear. No dice.
   */
  private linesOfFire(rects: Rect[], i: number, j: number): FireLines {
    const forms = this.sim.formations;
    if (!MOTION.realFire || !this.nav || forms[i].isFlying || forms[j].isFlying) return CLEAR;
    const key = i * forms.length + j;
    let seen = this.fireSeen.get(key);
    if (seen && this.tick - seen.tick < FIRE_REFRESH) return seen.lines;
    if (!seen) { seen = { tick: 0, lines: { flat: 1, lob: 0, blockerCell: -1 } }; this.fireSeen.set(key, seen); }
    seen.tick = this.tick;
    const a = rects[i], b = rects[j];
    const from = this.fireFrom, to = this.fireTo;
    from.length = 0; to.length = 0;
    for (const v of [0, 0.5]) for (const u of [0.1, 0.3, 0.5, 0.7, 0.9]) pointOn(a, u, v, from);
    for (const v of [0.25, 0.75]) for (const u of [0.2, 0.5, 0.8]) pointOn(b, u, v, to);
    return fireLines(this.nav.g, this.mx, shotKindOf(forms[i].defId), from, to, seen.lines);
  }

  private blockPressureWeights(): Float32Array {
    const forms = this.sim.formations;
    const n = forms.length;
    if (this.weightBuf.length !== n) this.weightBuf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!this.alive(i)) { this.weightBuf[i] = 0; continue; }
      const f = forms[i];
      const s = this.stackOf[i];
      const hp = unitHp(s);
      const dmg = UNIT_DEFINITIONS[s.defId]?.baseStats.damage ?? 10;
      const mor = this.real ? this.pm[i] / 100 : this.morale[f.team] / 100;
      this.weightBuf[i] = Math.sqrt(Math.max(1, hp)) * (0.6 + 0.04 * Math.min(40, dmg)) * (0.35 + 0.65 * Math.max(0, mor));
    }
    return this.weightBuf;
  }

  /** The ground a regiment covers. Its depth follows its real head-count, so a shrinking block lets the enemy in. */
  private rect(f: Formation): Rect {
    const flowShape = this.sim.crowd.mode === 'flow' && this.sim.crowd.flow.measured[f.index];
    const w = flowShape ? this.sim.crowd.flow.shapeW[f.index] : widthOf(f);
    const s = this.stackOf[f.index];
    let d: number;
    const flow = this.sim.crowd.mode === 'flow' ? this.sim.crowd.flow : null;
    if (flow && flow.measured[f.index]) {
      // Free walk: the ground its men actually cover (lib/battle/flowCrowd.ts syncBlocks).
      d = flow.shapeD[f.index];
    } else if (f.real) {
      // Real men: as many abreast as the front holds at its spacing now, the rest in ranks behind.
      const files = Math.max(1, Math.round(w / (f.acrossPx * f.kx)));
      d = Math.max(1, Math.ceil(Math.max(1, s.count) / files)) * f.deepPx * f.ky;
    } else {
      const v = this.sim.stacks.get(f.uid);
      const shown = v && v.initialCount > 0 ? Math.max(1, Math.round((v.total * s.count) / v.initialCount)) : f.live;
      d = Math.max(1, Math.ceil(shown / f.files)) * f.gapY;
    }
    const aligned = f.fx === 0;
    if (aligned) {
      const back = f.y - f.fy * d;
      return { l: f.x - w / 2, r: f.x + w / 2, t: Math.min(f.y, back), b: Math.max(f.y, back), w, d, x: f.x, y: f.y, fx: f.fx, fy: f.fy, aligned };
    }
    const r: Rect = { l: 0, r: 0, t: 0, b: 0, w, d, x: f.x, y: f.y, fx: f.fx, fy: f.fy, aligned };
    const c = cornersOf(r);
    r.l = Math.min(c[0][0], c[1][0], c[2][0], c[3][0]); r.r = Math.max(c[0][0], c[1][0], c[2][0], c[3][0]);
    r.t = Math.min(c[0][1], c[1][1], c[2][1], c[3][1]); r.b = Math.max(c[0][1], c[1][1], c[2][1], c[3][1]);
    return r;
  }

  /**
   * Men of a regiment who can strike at once. Real pieces: the men abreast in its front (its width at its spacing now)
   * times the fighting ranks, so a wide thin line brings more blades than a deep block of the same men, and cutting a
   * block into pieces gives no free fighters. Old blocks: the fixed 3:1 formula, unchanged.
   */
  private fighters(f: Formation, r: Rect): number {
    const s = this.stackOf[f.index];
    if (!f.real) return fightingMen(s.count);
    const files = Math.max(1, Math.round(r.w / (f.acrossPx * f.kx)));
    return Math.min(s.count, files * RULES.fightingRanks);
  }

  /** Metres of open ground between two blocks (0 when they touch or overlap). */
  /** Gap in metres between pieces i and j: between their nearest men when either walks free (lib/battle/flowCrowd.ts), else between their outlines. */
  private gapIJ(rects: Rect[], i: number, j: number) {
    const flow = this.sim.crowd.mode === 'flow' ? this.sim.crowd.flow : null;
    if (flow && flow.everMeasured && (flow.measured[i] || flow.measured[j])) return flow.menGap(this.sim.particles, i, j) * this.mx;
    return this.gapM(rects[i], rects[j]);
  }

  /** Free walk: the ground where two pieces' nearest men meet (a square a quarter of the narrower front wide), for the walls the fighting shakes. */
  private meleeZone(rects: Rect[], i: number, j: number) {
    const flow = this.sim.crowd.mode === 'flow' ? this.sim.crowd.flow : null;
    if (!flow || !flow.measured[i] || !flow.measured[j]) return null;
    const mid = { x: 0, y: 0 };
    if (!Number.isFinite(flow.menGap(this.sim.particles, i, j, mid))) return null;
    const h = Math.max(this.sim.formations[i].gap0, Math.min(rects[i].w, rects[j].w) / 8);
    return { l: mid.x - h, r: mid.x + h, t: mid.y - h, b: mid.y + h };
  }

  private gapM(a: Rect, b: Rect) {
    if (!a.aligned || !b.aligned) return obbGap(a, b) * this.mx;
    const dx = Math.max(0, a.l - b.r, b.l - a.r);
    const dy = Math.max(0, a.t - b.b, b.t - a.b);
    return Math.hypot(dx * this.mx, dy * this.my);
  }

  /** Share of A's front that meets B: the overlap along the front, or along the flank for a side-on contact. */
  private contactShare(a: Rect, b: Rect) {
    if (!a.aligned || !b.aligned) {
      const s = spanIn(a, b);
      const ox = overlap(s.aLo, s.aHi, -a.w / 2, a.w / 2), oy = overlap(s.fLo, s.fHi, -a.d, 0);
      return Math.min(1, Math.max(0.1, (ox > 0 ? ox : oy) / Math.max(1, a.w)));
    }
    const ox = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));
    const oy = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    const len = ox > 0 ? ox : oy;
    return Math.min(1, Math.max(0.1, len / Math.max(1, a.w)));
  }

  /**
   * The surround rule. Shares of A's front that fold round B when A overhangs it: each wing first covers B's flank
   * (as far as B is deep), and what is left of a much wider wing closes in behind B (at most B's own width between
   * the two wings). So a horde three times as wide as an elite block fights it on four sides, Cannae-style, while
   * a line only slightly wider gets its wings onto the flanks and no more.
   */
  private wrapShare(a: Rect, b: Rect): { flank: number; rear: number } {
    let ox: number, left: number, right: number;
    if (!a.aligned || !b.aligned) {
      // Seen across B's front: how far A's line reaches past each of B's ends.
      const s = spanIn(b, a);
      ox = overlap(s.aLo, s.aHi, -b.w / 2, b.w / 2);
      left = Math.max(0, -b.w / 2 - s.aLo);
      right = Math.max(0, s.aHi - b.w / 2);
    } else {
      ox = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));
      left = Math.max(0, b.l - a.l);
      right = Math.max(0, a.r - b.r);
    }
    if (ox <= 0) return { flank: 0, rear: 0 };
    const flank = Math.min(left, b.d) + Math.min(right, b.d);
    const rear = Math.min(Math.max(0, left - b.d) + Math.max(0, right - b.d), b.w);
    const free = Math.max(0, 1 - ox / Math.max(1, a.w)); // the front not already fighting B head-on
    const w = Math.max(1, a.w);
    const f = Math.min(flank / w, free);
    return { flank: f, rear: Math.min(rear / w, free - f) };
  }

  /** Where A hits B from, seen from B: its front, its flank or its back. */
  private attackSide(a: Rect, b: Rect, fb: Formation): number {
    if (!a.aligned || !b.aligned) {
      const s = spanIn(b, a);
      const ox = overlap(s.aLo, s.aHi, -b.w / 2, b.w / 2), oy = overlap(s.fLo, s.fHi, -b.d, 0);
      if (ox <= 0 && oy > 0) return ATTACK.FLANK;
      // A's middle, measured along B's facing from B's front: well behind B's middle = from behind.
      const cx = a.x - a.fx * a.d / 2 - b.x, cy = a.y - a.fy * a.d / 2 - b.y;
      return cx * b.fx + cy * b.fy < -b.d * 0.5 ? ATTACK.REAR : ATTACK.FRONT;
    }
    const ox = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));
    const oy = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    if (ox <= 0 && oy > 0) return ATTACK.FLANK;
    const along = ((a.t + a.b) / 2 - fb.y) * fb.fy; // > 0: A stands in front of B's front edge
    return along < -b.d * 0.5 ? ATTACK.REAR : ATTACK.FRONT;
  }

  // ------------------------------------------------------------------ hero spells (lib/battle/spells.ts)
  // Only a player's tap casts one. Auto-resolve, FINISH and the forecast never cast; a spell already in flight still lands.

  private spells: ActiveSpell[] = [];
  private readonly readyAt = new Map<SpellId, number>();
  private casts = 0;

  /** Battle seconds until the spell can be cast again (0 = ready). */
  cooldownOf(id: SpellId): number {
    return Math.max(0, ((this.readyAt.get(id) ?? 0) - this.tick) * RULES.tickMs / 1000);
  }

  /** The lord's spot for a cast at `to`: his own unit if he has one in the army, else your block nearest the spot. */
  castGeometry(to: Spot): SpellGeom | null {
    const forms = this.sim.formations;
    let stand: Spot | null = null, best = Infinity;
    for (let i = 0; i < forms.length; i++) {
      const f = forms[i];
      if (f.team !== 'PLAYER' || !this.alive(i)) continue;
      const r = this.rect(f);
      const mid = { x: r.x - r.fx * r.d / 2, y: r.y - r.fy * r.d / 2 };
      const score = f.defId === 'vampire_lord_hero' ? -1 : Math.hypot(mid.x - to.x, mid.y - to.y) + (f.isFlying ? 1e6 : 0);
      if (score < best) { best = score; stand = mid; }
    }
    if (!stand) return null;
    const metre = 1 / this.mx;
    const scale = spellScale(this.fieldWidth, this.mx);
    return { from: castOrigin(stand, to, metre, scale), to: { x: to.x, y: to.y }, metre, scale };
  }

  /** Cast at a spot on the field (field px). False when it is still cooling down or nobody is left to cast. */
  cast(id: SpellId, x: number, y: number, theme = 0): boolean {
    if (this.ended || this.cooldownOf(id) > 0) return false;
    const geom = this.castGeometry({ x, y });
    if (!geom) return false;
    const def = spellDef(id);
    const seed = ++this.casts;
    let picture: Cast | null = null;
    if (this.sim.fx.show) {
      // Drain pulls from spots spread over its circle.
      const sources = id !== 'drain' ? [] : Array.from({ length: 9 }, (_, i) => {
        const r = def.reachM * geom.metre * geom.scale * Math.sqrt((i + 0.5) / 9);
        return { x: x + Math.cos(i * 2.4) * r, y: y + Math.sin(i * 2.4) * r };
      });
      picture = { spell: id, theme, t: 0, ...geom, sources, hits: [], seed };
      this.sim.fx.show.casts.push(picture);
    }
    this.spells.push({ def, geom, tick0: this.tick, bite: 0, spent: 0, men: 0, raised: 0, picture });
    this.readyAt.set(id, this.tick + Math.round((def.cooldown * 1000) / RULES.tickMs));
    return true;
  }

  /** Share of a block's ground under the spell at that moment. */
  private covered(s: ActiveSpell, bite: number, r: Rect): number {
    let hit = 0;
    for (let i = 0; i < 16; i++) {
      const u = ((i + 0.5) / 16 - 0.5) * r.w;
      for (let j = 0; j < 8; j++) {
        const v = ((j + 0.5) / 8) * r.d;
        if (touches(s.def.id, s.geom, bite, r.x - r.fy * u - r.fx * v, r.y + r.fx * u - r.fy * v)) hit++;
      }
    }
    return hit / 128;
  }

  /** This tick's spell damage added to the blows (and the ward's shelter taken off them). */
  private strikeSpells(rects: Rect[], dmgTo: Float64Array, hits: { a: number; t: number; dmg: number }[]) {
    const forms = this.sim.formations;
    const struck: { spell: ActiveSpell; bite: number; t: number; dmg: number }[] = [];
    for (const s of this.spells) {
      const age = ((this.tick - s.tick0) * RULES.tickMs) / 1000;
      if (s.def.id === 'ward') {
        if (age < CHARGE_S) continue;
        for (let t = 0; t < forms.length; t++) {
          if (forms[t].team !== 'PLAYER' || !this.alive(t)) continue;
          const keep = 1 - WARD_CUT * this.covered(s, 0, rects[t]);
          if (keep >= 1) continue;
          dmgTo[t] *= keep;
          for (const h of hits) if (h.t === t) h.dmg *= keep;
        }
        continue;
      }
      while (s.bite < s.def.bites.length && age >= s.def.bites[s.bite]) {
        const bite = s.bite++;
        const share = s.def.lethality / (s.def.sweep ? 1 : s.def.bites.length);
        const first = struck.length;
        let total = 0;
        for (let t = 0; t < forms.length; t++) {
          if (forms[t].team !== 'ENEMY' || !this.alive(t)) continue;
          const dmg = this.stackOf[t].totalHp * this.covered(s, bite, rects[t]) * share;
          if (dmg <= 0) continue;
          total += dmg;
          struck.push({ spell: s, bite, t, dmg });
        }
        // Never more than the cast's share of the enemy army; what one moment leaves unused carries to the next.
        const allowed = Math.max(0, (s.def.cap * this.enemyStartHp * (bite + 1)) / s.def.bites.length - s.spent);
        const trim = total > allowed ? allowed / total : 1;
        for (let n = first; n < struck.length; n++) {
          struck[n].dmg *= trim;
          dmgTo[struck[n].t] += struck[n].dmg;
        }
        s.spent += total * trim;
      }
    }
    return struck;
  }

  /** Drain: put some of the taken life back into your own fallen, never above the strength you came with. */
  private raiseDead(hp: number): number {
    const forms = this.sim.formations;
    const missing = forms.map((f, i) => (f.team === 'PLAYER' && this.alive(i)
      ? Math.max(0, (this.initialHp.get(f.uid) ?? 0) - this.stackOf[i].totalHp) : 0));
    const all = missing.reduce((a, b) => a + b, 0);
    if (all <= 0) return 0;
    const give = Math.min(1, hp / all);
    let men = 0;
    for (let i = 0; i < forms.length; i++) {
      if (missing[i] <= 0) continue;
      const s = this.stackOf[i];
      const before = s.count;
      s.totalHp = Math.min(this.initialHp.get(s.uid)!, s.totalHp + missing[i] * give);
      s.count = Math.max(before, Math.min(Math.round(this.startCount[i]), Math.ceil(s.totalHp / unitHp(s))));
      men += s.count - before;
    }
    return men;
  }

  /** Count what each spell did this tick, tell the picture where to drop men, and close spells that are over. */
  private settleSpells(struck: { spell: ActiveSpell; bite: number; t: number; dmg: number }[], killsOf: Float64Array, dmgTo: Float64Array, log: CombatLogEntry[]) {
    const forms = this.sim.formations;
    const falls: { uid: string; kills: number; spell: ActiveSpell; bite: number }[] = [];
    for (const h of struck) {
      const kills = dmgTo[h.t] > 0 ? Math.round((killsOf[h.t] * h.dmg) / dmgTo[h.t]) : 0;
      h.spell.men += kills;
      if (kills > 0) falls.push({ uid: forms[h.t].uid, kills, spell: h.spell, bite: h.bite });
      if (h.spell.def.id === 'drain') h.spell.raised += this.raiseDead(h.dmg * DRAIN_RAISE);
    }
    this.spells = this.spells.filter(s => {
      const age = ((this.tick - s.tick0) * RULES.tickMs) / 1000;
      if (age < s.def.seconds) return true;
      if (s.def.id !== 'ward') {
        log.push({ tick: this.tick, type: 'info', message: `Your lord's ${s.def.name} cuts down ${s.men.toLocaleString('en-US')}${s.raised > 0 ? ` and raises ${s.raised.toLocaleString('en-US')} of your fallen` : ''}.` });
      }
      return false;
    });
    return falls;
  }

  // ------------------------------------------------------------------ one tick

  /** Advance one tick (RULES.tickMs). `draw` = feed the soldiers on the map (off for auto-resolve). */
  step(draw = true): LiveFrame | null {
    if (this.ended) return null;
    this.tick++;
    const forms = this.sim.formations;
    const n = forms.length;
    const log: CombatLogEntry[] = [];
    const meleeReachM = RULES.meleeReach * REACH_BASE_M + 0.5;

    // Own count (trial, lib/battle/motion.ts): between ticks the drawn soldiers die one by one and lower f.live, so the
    // march and blocking below would follow the picture (frame rate, arrows in the air) instead of the rules' own
    // head-count. Reset it from the counts, as the end of every tick does, so a watched battle equals its auto-resolve.
    // Also with the new effects: hero spells change when drawn soldiers fall, and that must not reach the rules.
    if (MOTION.ownCount || FX_V2 || MOTION.realFire) {
      for (let i = 0; i < n; i++) {
        const v = this.sim.stacks.get(forms[i].uid);
        const c = this.stackOf[i].count;
        if (v && v.initialCount > 0) forms[i].live = c > 0 ? Math.max(1, Math.round((v.total * c) / v.initialCount)) : 0;
      }
    }

    // Free walk (trial, `motion=flow`): each real block on foot is where its men are.
    const flow = this.sim.crowd.mode === 'flow' ? this.sim.crowd.flow : null;
    // Men only move inside the tick (below), so the outline measured after last tick's walk is still true; measure only
    // the first time.
    if (flow && !flow.everMeasured) flow.syncBlocks(this.sim.particles, forms, this.target);

    // 1. Targets from the ground as it is.
    let rects = forms.map(f => this.rect(f));
    for (let i = 0; i < n; i++) {
      if (!this.alive(i)) { this.target[i] = -1; continue; }
      const f = forms[i];
      const role1 = getUnitRole(f.defId);
      const shooter = role1 !== 'MELEE';
      const reachM = reachOf(f.defId) * REACH_BASE_M;
      let best = -1;
      let bestGap = Infinity;
      for (let j = 0; j < n; j++) {
        if (forms[j].team === f.team || !this.alive(j)) continue;
        let g = this.gapIJ(rects, i, j);
        // Shooters prefer whoever they can already hit; everyone sticks to his foe unless another is clearly closer.
        if (shooter && g > reachM) g += 10_000;
        // Real shooting: of those in range, one they can see before one behind houses.
        else if (shooter && role1 === 'RANGED' && MOTION.realFire) {
          const l = this.linesOfFire(rects, i, j);
          if (l.flat + l.lob < RULES.fireHideShare) g += 5_000;
        }
        if (j === this.target[i]) g *= 0.75;
        if (g < bestGap) { bestGap = g; best = j; }
      }
      this.target[i] = best;
      // Real shooting: in range of a target the houses hide, the regiment walks on until it can shoot (formations.ts).
      if (MOTION.realFire) {
        let hidden = false;
        if (role1 === 'RANGED' && best >= 0 && this.nav) {
          const l = this.linesOfFire(rects, i, best);
          hidden = l.flat + l.lob < (f.noFire ? RULES.fireSeeShare : RULES.fireHideShare);
        }
        f.noFire = hidden;
      }
    }

    // 2. March, in fixed sub-steps.
    if (this.nav) this.nav.tick = this.tick;
    for (let k = 0; k < SUBSTEPS; k++) stepFormations(forms, this.target, null, RULES.tickMs / SUBSTEPS, this.nav);
    // Free walk: the men walk this tick's 100 ms, then each block is measured again from where they now stand.
    if (flow) {
      if (flow instanceof FlowCrowd || flow instanceof SwarmCrowd) flow.setBlockWeights(this.blockPressureWeights());
      flow.step(this.sim.particles, forms, RULES.tickMs, this.nav);
      flow.syncBlocks(this.sim.particles, forms, this.target);
    }
    rects = forms.map(f => this.rect(f));
    // Free walk: a measured block's state comes from the real gap to its target (its men decide where it goes).
    if (flow) {
      for (let i = 0; i < n; i++) {
        const f = forms[i];
        if (!flow.measured[i] || f.state === 'ROUTING') continue;
        const t = this.target[i];
        if (!this.alive(i) || t < 0) { f.state = 'HOLDING'; f.contact = Infinity; continue; }
        const g = this.gapIJ(rects, i, t);
        const shooter = getUnitRole(f.defId) !== 'MELEE';
        const reach = shooter && !f.noFire ? reachOf(f.defId) * REACH_BASE_M : meleeReachM;
        f.state = g <= reach ? (shooter ? 'HOLDING' : 'ENGAGED') : 'ADVANCING';
        f.contact = Math.max(0, g) / this.mx;
      }
    }

    // 3. Blows and arrows, all worked out from the same moment, then applied together.
    const dt = RULES.tickMs / 1000;
    const stats = forms.map((f, i) => (this.alive(i) ? calculateStackStats(this.stackOf[i], this.armies[f.team]) : null));
    const dmgTo = new Float64Array(n);
    const hits: { a: number; t: number; dmg: number }[] = [];
    const engagements: Engagement[] = [];
    this.flanked.fill(0);
    this.mainFoe.fill(-1);
    for (let i = 0; i < n; i++) {
      const st = stats[i];
      if (!st) continue;
      const f = forms[i];
      const s = this.stackOf[i];
      const role = getUnitRole(f.defId);
      // Everyone touching us gets the part of our front that meets him (a block hit by two regiments fights both).
      const touching: { j: number; share: number }[] = [];
      for (let j = 0; j < n; j++) {
        if (forms[j].team === f.team || !this.alive(j)) continue;
        if (this.gapIJ(rects, i, j) > meleeReachM) continue;
        touching.push({ j, share: this.contactShare(rects[i], rects[j]) });
      }
      // Fighting this close shakes the walls round it.
      if (this.ruins && touching.length > 0 && !f.isFlying) {
        const men = this.fighters(f, rects[i]) / touching.length;
        for (const c of touching) {
          const zone = this.meleeZone(rects, i, c.j);
          this.ruins.melee(zone ?? rects[i], zone ?? rects[c.j], men, f.defId, dt, RULES.meleePerSecond);
        }
      }
      // Blows per second and the damage of one blow (one man's damage with all bonuses).
      const blows: { t: number; perSec: number }[] = [];
      const perBlow = st.effectiveDamage / Math.max(1, role === 'MELEE' ? fightingMen(s.count) : s.count);
      if (touching.length > 0) {
        const men = this.fighters(f, rects[i]) * (role === 'MELEE' ? 1 : RULES.shooterInMelee);
        const shareSum = touching.reduce((a, c) => a + c.share, 0);
        const scale = shareSum > 1 ? 1 / shareSum : 1; // never more than the whole front
        let best = 0;
        const capPairs = flow instanceof SwarmCrowd && flow.measured[i];
        for (const c of touching) {
          // A lone opponent that our wider front overhangs gets our wings round his flanks too.
          const wrap = touching.length === 1 ? this.wrapShare(rects[i], rects[c.j]) : { flank: 0, rear: 0 };
          const side = this.attackSide(rects[i], rects[c.j], forms[c.j]);
          const pairMen = capPairs && (flow as SwarmCrowd).measured[c.j]
            ? Math.min(men, Math.max(1, Math.max((flow as SwarmCrowd).contactMen(i, c.j), (flow as SwarmCrowd).contactMen(c.j, i)) * RULES.fightingRanks))
            : men;
          blows.push({ t: c.j, perSec: pairMen * RULES.meleePerSecond * (c.share * scale * side + wrap.flank * ATTACK.FLANK + wrap.rear * ATTACK.REAR) });
          if (side > ATTACK.FRONT || wrap.flank > 0 || wrap.rear > 0) this.flanked[c.j] = 1;
          if (role === 'MELEE' && c.share > best) { best = c.share; this.mainFoe[i] = c.j; }
        }
      } else if (role !== 'MELEE' && this.target[i] >= 0) {
        const g = this.gapIJ(rects, i, this.target[i]);
        const reachM = reachOf(f.defId) * REACH_BASE_M;
        if (g <= reachM) {
          let shooters = flow instanceof SwarmCrowd && flow.measured[i]
            ? Math.min(s.count, flow.shootersInRange(i))
            : s.count;
          // Real shooting: only the men with a way to shoot count, and a shot raised over a roof counts for less.
          // Guns whose shot is stopped by a building pound that building instead.
          if (role === 'RANGED' && MOTION.realFire && this.nav) {
            const l = this.linesOfFire(rects, i, this.target[i]);
            const stopped = shooters * Math.max(0, 1 - l.flat - l.lob);
            if (this.ruins && isSiege(f.defId) && stopped > 0 && l.blockerCell >= 0) {
              const g0 = this.nav.g, cx = (l.blockerCell % g0.cols) * g0.cell, cy = Math.floor(l.blockerCell / g0.cols) * g0.cell;
              this.ruins.siege({ l: cx, r: cx + g0.cell, t: cy, b: cy + g0.cell }, stopped, dt);
            }
            shooters *= l.flat + l.lob * RULES.lobAccuracy;
          }
          if (shooters > 0) {
            if (this.ruins && isSiege(f.defId)) this.ruins.siege(rects[this.target[i]], shooters, dt);
            const accuracy = 1 - 0.5 * Math.min(1, g / Math.max(1, reachM));
            blows.push({ t: this.target[i], perSec: shooters * (role === 'MAGIC' ? RULES.magicPerSecond : RULES.rangedPerSecond) * accuracy });
          }
        }
      }
      if (blows.length === 0) {
        if (this.target[i] >= 0) engagements.push({ attackerUid: f.uid, targetUid: forms[this.target[i]].uid, damage: 0, kills: 0 });
        continue;
      }
      for (const { t, perSec } of blows) {
        if (perSec <= 0) continue;
        const ts = this.stackOf[t];
        const defense = effectiveDefense(ts, stats[t]!.defense, this.initialHp.get(ts.uid) ?? ts.totalHp);
        const jitter = 1 - RULES.damageJitter / 2 + this.rng() * RULES.damageJitter;
        const landed = (perBlow * jitter * damageMultiplierAgainst(s, ts)) / (1 + defense / RULES.defenseDivisor);
        const dmg = perSec * dt * Math.min(landed, unitHp(ts) * cleaveOf(s.defId)); // a blow kills at most `cleave` men
        dmgTo[t] += dmg;
        hits.push({ a: i, t, dmg });
      }
    }

    const struck = this.spells.length ? this.strikeSpells(rects, dmgTo, hits) : [];

    const lost: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };
    const destroyed: Record<Team, number> = { PLAYER: 0, ENEMY: 0 };
    const killsOf = new Float64Array(n);
    for (let t = 0; t < n; t++) {
      if (dmgTo[t] <= 0) continue;
      this.lastBlow = this.tick;
      const ts = this.stackOf[t];
      const before = ts.count;
      ts.totalHp = Math.max(0, ts.totalHp - dmgTo[t]);
      ts.count = Math.ceil(ts.totalHp / unitHp(ts));
      const kills = before - ts.count;
      killsOf[t] = kills;
      const side = forms[t].team;
      lost[side] += kills * moraleWeight(ts.defId);
      if (before > 0 && ts.count === 0) {
        destroyed[side] += moraleWeight(ts.defId);
        log.push({ tick: this.tick, type: 'death', message: side === 'ENEMY' ? `The enemy ${nameOf(ts)} are cut down to the last.` : `Your ${nameOf(ts)} are destroyed.` });
      }
    }
    for (const h of hits) {
      const kills = dmgTo[h.t] > 0 ? Math.round((killsOf[h.t] * h.dmg) / dmgTo[h.t]) : 0;
      engagements.push({ attackerUid: forms[h.a].uid, targetUid: forms[h.t].uid, damage: h.dmg, kills });
      const as = this.stackOf[h.a];
      if (as.count > 0 && UNIT_DEFINITIONS[as.defId].special === UnitSpecial.LIFESTEAL) {
        as.totalHp = Math.min(as.count * unitHp(as), as.totalHp + h.dmg * RULES.lifestealRatio);
      }
    }
    const falls = this.spells.length ? this.settleSpells(struck, killsOf, dmgTo, log) : [];

    // Each block shrinks with its head-count at once (the drawn soldiers catch up over the next frames), and a destroyed
    // regiment leaves the field: no ghost block keeps blocking or holding anyone.
    for (let i = 0; i < n; i++) {
      const v = this.sim.stacks.get(forms[i].uid);
      const c = this.stackOf[i].count;
      if (v && v.initialCount > 0) forms[i].live = c > 0 ? Math.max(1, Math.round((v.total * c) / v.initialCount)) : 0;
    }
    for (const s of [...this.armies.PLAYER, ...this.armies.ENEMY]) {
      if (s.count <= 0 || UNIT_DEFINITIONS[s.defId].special !== UnitSpecial.REGENERATION) continue;
      const cap = s.count * unitHp(s);
      s.totalHp = Math.min(cap, s.totalHp + cap * RULES.regenPerTick);
    }

    // Buildings the fighting has shaken past their strength come down (their ground turns to rubble).
    const collapsed = this.ruins ? this.ruins.settle(this.nav) : [];
    if (collapsed.length) log.push({ tick: this.tick, type: 'info', message: collapsed.length === 1 ? 'A building collapses under the fighting.' : `${collapsed.length} buildings collapse under the fighting.` });

    // 4. Morale and the end. Real size: every piece has its own morale and breaks on its own (below).
    if (this.real) {
      this.realMoraleAndPush(rects, killsOf, dt, log);
      this.realEnd(log);
    } else (['PLAYER', 'ENEMY'] as Team[]).forEach(side => {
      const leaderAlive = this.armies[side].some(s => s.count > 0 && UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER);
      this.morale[side] = Math.max(0, this.morale[side] - moraleLoss(lost[side], destroyed[side], this.initialUnits[side], leaderAlive));
    });
    const playerAlive = total(this.armies.PLAYER) > 0;
    const enemyAlive = total(this.armies.ENEMY) > 0;
    if (this.real) {
      // realEnd decided it.
    } else if (!playerAlive || !enemyAlive) {
      this.end(playerAlive ? 'PLAYER' : enemyAlive ? 'ENEMY' : 'NONE', 'ANNIHILATED');
    } else {
      const routing = (['ENEMY', 'PLAYER'] as Team[]).find(side => this.morale[side] <= 0 && shouldRout(this.armies[side]));
      if (routing) {
        this.armies[routing].forEach(s => {
          if (s.count <= 0) return;
          s.count -= Math.floor(s.count * RULES.routPursuitLoss);
          s.totalHp = Math.min(s.totalHp, s.count * unitHp(s));
        });
        log.push({ tick: this.tick, type: 'info', message: routing === 'ENEMY' ? 'The enemy line breaks. They flee into the night!' : 'Your living soldiers break and flee!' });
        this.end(routing === 'ENEMY' ? 'PLAYER' : 'ENEMY', 'ROUTED');
      } else if (this.tick >= RULES.maxTicks) {
        log.push({ tick: this.tick, type: 'info', message: 'Dawn approaches. Neither host yields — you withdraw.' });
        this.end('NONE', 'STALEMATE');
      }
    }

    // Mass free walk (trial, `motion=swarm`): who dies is decided here, in the tick, so a watched battle and its
    // auto-resolve lose the same men (lib/battle/swarm.ts applyDeaths); the picture then has nothing left to kill.
    if (flow instanceof SwarmCrowd) flow.applyDeaths(this.sim.particles, this.sim.visuals, this.stackOf.map(s => s.count), forms, this.tick);
    // Feed the picture: the soldiers die as the counts fall, at the front of the blocks that are hit.
    if (draw || this.ended) {
      this.sim.queueLosses(this.armies.PLAYER, this.armies.ENEMY);
      // The men a spell killed fall where it hit, not at the front.
      for (const f of falls) {
        const v = this.sim.stacks.get(f.uid);
        if (!f.spell.picture || !v || v.initialCount <= 0) continue;
        this.sim.fx.show!.falls.push({ uid: f.uid, n: Math.max(1, Math.round((f.kills * v.total) / v.initialCount)), cast: f.spell.picture, bite: f.bite });
      }
      this.sim.setEngagements(this.ended ? [] : engagements);
    }
    if (!draw) return null;
    return {
      tick: this.tick,
      player: this.armies.PLAYER.map(s => ({ ...s })),
      enemy: this.armies.ENEMY.map(s => ({ ...s })),
      engagements,
      morale: { ...this.morale },
      log,
      collapsed,
    };
  }

  /**
   * Real size: each piece's own morale (Total War style, per regiment instead of per army).
   *  - its own losses shake it: two thirds of its men dead takes it to nothing (RULES.moraleLossScale, undead at half);
   *  - blows on its flank or rear shake it more, and so does a neighbour breaking within RULES.panicReachM;
   *  - a living leader on its side halves all of it, and nobody breaks while he lives (the side rule, kept).
   * A piece at nothing breaks: it loses RULES.routPursuitLoss of its men to the pursuit and runs; it no longer fights.
   * Then the push: two pieces locked in melee lean on each other, and the weaker gives ground (RULES.pushMps).
   */
  private realMoraleAndPush(rects: Rect[], killsOf: Float64Array, dt: number, log: CombatLogEntry[]) {
    const forms = this.sim.formations;
    const n = forms.length;
    const leader: Record<Team, boolean> = {
      PLAYER: this.armies.PLAYER.some(s => s.count > 0 && UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER),
      ENEMY: this.armies.ENEMY.some(s => s.count > 0 && UNIT_DEFINITIONS[s.defId].special === UnitSpecial.LEADER),
    };
    const panicReachPx = RULES.panicReachM / this.mx;
    for (let i = 0; i < n; i++) {
      if (!this.alive(i)) continue;
      const f = forms[i];
      const s = this.stackOf[i];
      let loss = (killsOf[i] / this.startCount[i]) * RULES.moraleLossScale * moraleWeight(s.defId);
      // Only the living feel a blow in the flank or a neighbour running: the dead lose heart only from their own losses,
      // at half the rate, so in practice they fight to the end (Boris, 2026-10-19).
      const living = moraleWeight(s.defId) >= 1;
      if (living && this.flanked[i]) loss += RULES.flankedMoralePerSecond * dt;
      for (let j = 0; living && j < n; j++) {
        if (!this.routed[j] || forms[j].team !== f.team || this.tick - this.routedAt[j] > RULES.panicTicks) continue;
        if (Math.hypot(forms[j].x - f.x, forms[j].y - f.y) < panicReachPx) loss += RULES.panicPerSecond * dt;
      }
      if (leader[f.team]) loss *= RULES.leaderMoraleShield;
      this.pm[i] = Math.max(0, this.pm[i] - loss);
      if (this.pm[i] > 0 || leader[f.team]) continue; // undead lose morale at half the rate (moraleWeight), as the side rule did
      this.routed[i] = 1;
      this.routedAt[i] = this.tick;
      f.routing = true;
      s.count -= Math.floor(s.count * RULES.routPursuitLoss);
      s.totalHp = Math.min(s.totalHp, s.count * unitHp(s));
      log.push({ tick: this.tick, type: 'info', message: f.team === 'ENEMY' ? `The enemy ${nameOf(s)} break and run.` : `Your ${nameOf(s)} break and flee!` });
    }
    // The push: men pressing at the front, heavier men harder, a deep block leaning in behind them, all as steady as they feel.
    const pressure = (i: number) => {
      const s = this.stackOf[i];
      const ranks = rects[i].d / Math.max(1e-6, forms[i].deepPx * forms[i].ky || forms[i].gapY);
      return this.fighters(forms[i], rects[i]) * Math.sqrt(unitHp(s)) * (0.4 + 0.6 * this.pm[i] / 100) * Math.min(1.5, 0.5 + ranks / 20);
    };
    for (let i = 0; i < n; i++) {
      const j = this.mainFoe[i];
      if (j < 0 || !this.alive(i) || !this.alive(j) || forms[i].isFlying || forms[j].isFlying) continue;
      if (this.sim.crowd.mode === 'flow' && this.sim.crowd.flow.measured[i]) continue; // free walk: men are not shoved by the rules
      const pi = pressure(i), pj = pressure(j);
      if (pj <= pi) continue;
      const give = (RULES.pushMps * Math.min(1, ((pj - pi) / (pi + pj)) * 2) * dt) / this.mx;
      const f = forms[i];
      const nx = f.x - f.fx * give, ny = f.y - f.fy * give;
      if (this.nav && this.nav.pushOut(nx - f.fx * rects[i].d, ny - f.fy * rects[i].d, { x: 0, y: 0 })) continue; // a wall at its back holds it
      f.x = nx;
      f.y = ny;
    }
    // The side's morale for the screen: the fighting pieces' morale, weighted by their men.
    (['PLAYER', 'ENEMY'] as Team[]).forEach(side => {
      let m = 0, w = 0;
      for (let i = 0; i < n; i++) if (forms[i].team === side && this.alive(i)) { m += this.pm[i] * this.stackOf[i].count; w += this.stackOf[i].count; }
      this.morale[side] = w > 0 ? m / w : 0;
    });
  }

  /** Real size: the battle ends when one side has no piece left fighting (all dead, or broken and running). */
  private realEnd(log: CombatLogEntry[]) {
    const fighting = (side: Team) => this.sim.formations.some((f, i) => f.team === side && this.alive(i));
    const p = fighting('PLAYER'), e = fighting('ENEMY');
    if (p && e) {
      // No clock (Boris, 2026-11-28: "no time limit"). The fight ends only if no blow at all has landed for
      // RULES.idleTicksToStalemate (the hosts cannot reach each other), or as a last guard after RULES.realMaxTicks.
      if (this.tick - this.lastBlow >= RULES.idleTicksToStalemate || this.tick >= RULES.realMaxTicks) {
        log.push({ tick: this.tick, type: 'info', message: 'Neither host can come to grips with the other. Both withdraw.' });
        this.end('NONE', 'STALEMATE');
      }
      return;
    }
    // Both sides out in the same tick: the defender breaks first (the old side rule); only if both are dead to the
    // last man is there no winner.
    const loser: Team | null = !p && !e
      ? (total(this.armies.ENEMY) > 0 ? 'ENEMY' : total(this.armies.PLAYER) > 0 ? 'PLAYER' : null)
      : p ? 'ENEMY' : 'PLAYER';
    const fled = loser ? total(this.armies[loser]) > 0 : false;
    if (loser && fled) log.push({ tick: this.tick, type: 'info', message: loser === 'ENEMY' ? 'The last of the enemy flee into the night!' : 'The last of your living soldiers flee!' });
    this.end(loser === null ? 'NONE' : loser === 'ENEMY' ? 'PLAYER' : 'ENEMY', fled ? 'ROUTED' : 'ANNIHILATED');
  }

  private end(winner: Team | 'NONE', reason: BattleEndReason) {
    this.winner = winner;
    this.reason = reason;
    this.ended = true;
    this.sim.driveFormations = true; // a routed host runs on its own now
    this.sim.crowd.flow.driven = false;
  }

  /** Auto-resolve: the same rules, to the end, without drawing. */
  finish() {
    while (!this.ended) this.step(false);
  }

  /** Battle-ms fought so far. */
  get elapsedMs() {
    return this.tick * RULES.tickMs;
  }

  /** Who won and what walks home (computed once, after the end). */
  outcome(): LiveResult {
    if (!this.ended) this.finish();
    if (!this.result) {
      this.result = {
        winner: this.winner,
        reason: this.reason ?? 'STALEMATE',
        finalPlayer: finalizeArmy(clone(this.armies.PLAYER), this.initialArmies.PLAYER, this.winner === 'PLAYER'),
        finalEnemy: finalizeArmy(clone(this.armies.ENEMY), this.initialArmies.ENEMY, this.winner === 'ENEMY'),
      };
    }
    return this.result;
  }
}
