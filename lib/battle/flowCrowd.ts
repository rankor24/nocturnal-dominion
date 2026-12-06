import type { Formation } from './formations';
import { slotPosition } from './formations';
import { MOTION } from './motion';
import type { Nav, SeededField } from './nav';
import type { BattleParticle, Team } from './types';

/**
 * Free walk (trial, behind `motion=flow`; lib/battle/motion.ts). Step 1 of "make them move first" (Boris, 2026-12-06).
 *
 * Every soldier on foot walks by himself, as the zombies of a horde game do (its pursuit field, read from the decompiled
 * game: one distance field grown from every target, each zombie stepping down it where it stands):
 *  - one route field per side, grown from every living enemy soldier's cell and rebuilt every second (lib/battle/nav.ts
 *    seededField); each soldier reads the walking direction at his own position (nav.flowAt), so a block is never
 *    steered by one point and never has to squeeze its width into a street (docs/perf/2026-12-06-why-motion-is-sporadic-v2.md
 *    D1, D2);
 *  - he keeps a man's distance from his own side's soldiers (a push away from anyone closer than 0.75 of the spacing);
 *  - he moves like a man: speed capped at a run, acceleration capped, everything per millisecond, so a long frame or 2
 *    ticks in one frame change nothing (D8, D9);
 *  - he never enters a building or water: a step into one slides along the wall (no push-out every frame, D6); a soldier
 *    deployed inside one is moved out once, before the first step (D5);
 *  - melee men stop at arm's length (one spacing) from the nearest enemy soldier and stand there; shooters stand once
 *    their block is in range (the rules' state);
 *  - a routed block's men run down the field the other way, each at his own fixed pace.
 * The block the rules fight with is measured from its men (syncBlocks), so the rules and the picture never disagree.
 * Flyers keep the old block movement and follow their slots, capped.
 *
 * Formed on open ground (MOTION.formed, on by default; `&form=off` turns it off). Boris 2026-12-06: free walk "looks
 * good between buildings", but in parks, parking lots and squares a regiment should keep its ranks. As in the mjgdev
 * video (docs/research/2026-12-05-formation-numbers-and-recommendation.md 3.1 and 6.2 step 7) each regiment is in one of
 * two modes, decided once per rules tick:
 *  - FORMED: the regiment has its own front-middle point (the anchor) that walks the route field; every man has a
 *    place (slot) in a grid of ranks and files behind it and walks to it. The anchor waits while the men are out of
 *    their places (dressing the ranks), turns no faster than its flank can walk, and stops at arm's length from the
 *    enemy, where the front rank goes at the foe man to man and the ranks behind keep their places.
 *  - LOOSE: free walk as above (a stream through the streets).
 *  FORMED -> narrower FORMED -> LOOSE when the ground a few metres ahead does not fit the block (tested on the real
 *  building cells under its outline); LOOSE -> FORMED only when, ahead of the leading men, the outline fits AND the
 *  route stays open for a long stretch after it (REFORM_LOOK) for REFORM_MS in a row. The long look is the "be smart
 *  about it" part: a regiment between two narrow places stays in its stream instead of forming up for a few seconds.
 */

/** 0..1 from an integer, fixed per man. */
const hash = (n: number) => {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
};

/** Longest single movement step, battle ms. */
const SUBSTEP_MS = 100;
/** ms from standing to full pace. */
const ACCEL_MS = 400;
/** Fastest a man may move, share of his block's pace (the charge runs at 2x; RULES.chargeSpeedMult). */
const MAX_PACE = 2.2;
/** A route field is rebuilt this often, battle ms (each side in turn). */
const FIELD_MS = 1000;
/** Closest two men of one side stand, share of their block's spacing. */
const PERSONAL = 0.75;
/** Melee men stop this far from the nearest enemy soldier, share of their spacing. */
const HOLD = 0.9;
/** Within this many hold distances a melee man leaves the route and goes straight for the nearest enemy. */
const CLOSE_IN = 2.5;

/** Most a measured block's facing turns per rules tick (0.15 rad = 8.6 degrees per 100 ms). */
const TURN_PER_TICK = 0.15;

// Formed on open ground (MOTION.formed). Distances in nav cells (2 m on the real map) unless said otherwise.
/** A block breaks ranks when its outline does not fit this far ahead along its way. */
const BREAK_LOOK = 3;
/** A loose block forms up only if its outline fits all along this much of its way ahead (about 50 m). */
const REFORM_LOOK = 25;
/** ...for this long in a row, battle ms (so one open courtyard between two streets is not enough). */
const REFORM_MS = 1500;
/** Share of the outline that may stand on buildings or water and still "fit" (a lamp post's cell, a corner). */
const TIGHT = 0.03;
/** Narrower shapes tried, as a share of the deployed frontage, before breaking ranks. */
const NARROW = [1, 0.7, 0.5];
/** A man counts as "in his place" within this many spacings of his slot (for the anchor's dressing wait). */
const IN_PLACE = 2.5;
/** Battle ms a man takes to close the gap to his slot (the pull's time constant). */
const SLOT_MS = 500;
/** A block's gather field (for men cut off from their places) is grown again this often while needed, battle ms. */
const GATHER_MS = 2000;
/** Every block's men get their slots handed out again this often while formed (closes the holes left by the dead). */
const RESLOT_MS = 2000;

const TEAMS: Team[] = ['PLAYER', 'ENEMY'];

export class FlowCrowd {
  private fields: (SeededField | undefined)[] = [undefined, undefined];
  private sinceField = [FIELD_MS, FIELD_MS / 2];
  private seeds = new Int32Array(0);
  private snapped = false;
  private fill = new Int32Array(0);
  // Spatial grid per side: counting sort of soldier indices by cell (as the horde game's sort does).
  private cell = 8;
  private cols = 1;
  private rows = 1;
  private start: [Int32Array, Int32Array] = [new Int32Array(2), new Int32Array(2)];
  private order: [Int32Array, Int32Array] = [new Int32Array(0), new Int32Array(0)];
  /** The ground outline of each block as measured from its men (px), read by lib/battle/live.ts rect(). */
  shapeW = new Float64Array(0);
  shapeD = new Float64Array(0);
  /** 1 = this block's shape comes from its men (real pieces on foot in flow mode). */
  measured = new Uint8Array(0);
  /**
   * True while a live battle (lib/battle/live.ts) walks the men in its own 100 ms ticks: walking is what the rules fight
   * with now, so it runs on the rules' clock (same in auto-resolve and on screen, whatever the frame rate). The picture
   * then only draws them. False before and after the battle, when the frame loop walks them.
   */
  driven = false;
  /** At least one syncBlocks done. */
  everMeasured = false;
  /**
   * Where each man really stands (px): what the rules, the route fields and the spacing use. The drawn dot (p.x, p.y)
   * follows it smoothly every frame (present), so a 100 ms rules step is not drawn as a jump (v2 doc D9).
   */
  private rx = new Float64Array(0);
  private ry = new Float64Array(0);
  private shownX = new Float64Array(0);
  private shownY = new Float64Array(0);
  private hasTrue = false;
  private snapShown = false;
  /**
   * Drawing between rules steps: each drawn dot glides from where it was shown when the last batch of ticks began
   * (fromX/Y) to its man's true position after them, over the battle time those ticks covered (one batch behind), so a
   * steady walk is drawn at a steady speed (two ticks landing in one frame at 2x no longer give surge-and-coast).
   */
  private fromX = new Float64Array(0);
  private fromY = new Float64Array(0);
  private batchMs = 0;
  private sinceBatch = 0;
  private frameSeen = true;

  configure(width: number, height: number, formations: Formation[], particleCount: number) {
    let gap = 0;
    for (const f of formations) if (!f.isFlying) gap = Math.max(gap, f.gap0);
    this.cell = Math.max(2, gap * 1.1);
    this.cols = Math.ceil(width / this.cell) + 2;
    this.rows = Math.ceil(height / this.cell) + 2;
    for (let t = 0; t < 2; t++) {
      this.start[t] = new Int32Array(this.cols * this.rows + 1);
      this.order[t] = new Int32Array(particleCount);
    }
    this.seeds = new Int32Array(particleCount);
    this.fill = new Int32Array(this.cols * this.rows);
    this.fields = [undefined, undefined];
    this.sinceField = [FIELD_MS, FIELD_MS / 2];
    this.snapped = false;
    this.shapeW = new Float64Array(formations.length);
    this.shapeD = new Float64Array(formations.length);
    this.measured = new Uint8Array(formations.length);
    this.rx = new Float64Array(particleCount);
    this.ry = new Float64Array(particleCount);
    this.shownX = new Float64Array(particleCount);
    this.shownY = new Float64Array(particleCount);
    this.fromX = new Float64Array(particleCount);
    this.fromY = new Float64Array(particleCount);
    this.batchMs = 0; this.sinceBatch = 0; this.frameSeen = true;
    this.hasTrue = false;
    this.snapShown = false;
    this.everMeasured = false;
    const nf = formations.length;
    this.formed = new Uint8Array(nf);
    this.formInit = false;
    this.ax = new Float64Array(nf); this.ay = new Float64Array(nf);
    this.hx = new Float64Array(nf); this.hy = new Float64Array(nf);
    this.avx = new Float64Array(nf); this.avy = new Float64Array(nf);
    this.files = new Int32Array(nf); this.ranks = new Int32Array(nf); this.lastRank = new Int32Array(nf);
    this.clearMs = new Float64Array(nf); this.wideMs = new Float64Array(nf); this.reslotMs = new Float64Array(nf);
    this.coh = new Float64Array(nf).fill(1);
    this.cohIn = new Int32Array(nf); this.cohAll = new Int32Array(nf); this.errSum = new Float64Array(nf);
    this.leadD = new Float64Array(nf).fill(Infinity); this.leadX = new Float64Array(nf); this.leadY = new Float64Array(nf);
    this.fslot = new Int32Array(particleCount);
    this.slotScratch = new Int32Array(particleCount);
    this.cutOff = new Uint8Array(particleCount);
    this.gather = new Array(nf).fill(undefined);
    this.gatherMs = new Float64Array(nf).fill(Infinity);
    this.cutCount = new Int32Array(nf);
  }

  /** Grow (or regrow) block i's gather field from the open cells under its outline. */
  private buildGather(i: number, f: Formation, nav: Nav) {
    const { cols, rows, cell } = nav.g;
    const files = this.files[i], ranks = this.ranks[i];
    const w = Math.max(1, files - 1) * f.gap0, d = Math.max(0, ranks - 1) * f.gapY0;
    const na = Math.max(2, Math.ceil(w / cell) + 1), nd = Math.max(2, Math.ceil(d / cell) + 1);
    const seeds: number[] = [];
    for (let a = 0; a < na; a++) for (let b = 0; b < nd; b++) {
      const lat = (a / (na - 1) - 0.5) * w, back = (b / (nd - 1)) * d;
      const x = this.ax[i] - this.hy[i] * lat - this.hx[i] * back, y = this.ay[i] + this.hx[i] * lat - this.hy[i] * back;
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows || nav.blocked(x, y)) continue;
      seeds.push(cy * cols + cx);
    }
    this.gather[i] = seeds.length ? nav.seededField(seeds, seeds.length, this.gather[i]) : undefined;
    this.gatherMs[i] = 0;
  }


  // ---------------------------------------------------------------- formed on open ground (MOTION.formed)
  /** Per block: 1 = formed (men hold slots round the anchor), 0 = loose (free walk). Read by the test bench. */
  formed = new Uint8Array(0);
  private formInit = false;
  /** Anchor (front middle, true px), heading (unit) and the anchor's velocity this sub-step (px/ms). */
  private ax = new Float64Array(0);
  private ay = new Float64Array(0);
  private hx = new Float64Array(0);
  private hy = new Float64Array(0);
  private avx = new Float64Array(0);
  private avy = new Float64Array(0);
  /** Files (men abreast), ranks and men in the last rank, as the slots were last handed out. */
  private files = new Int32Array(0);
  private ranks = new Int32Array(0);
  private lastRank = new Int32Array(0);
  private clearMs = new Float64Array(0);
  private wideMs = new Float64Array(0);
  private reslotMs = new Float64Array(0);
  /** Share of a formed block's men in their place (last sub-step), and the counts it is made from. */
  private coh = new Float64Array(0);
  private cohIn = new Int32Array(0);
  private cohAll = new Int32Array(0);
  /** Sum of the men's distances from their slots in spacings (last sub-step), for the test bench. */
  private errSum = new Float64Array(0);
  /** A block's leading man (lowest route cost) in the last sub-step: where a loose block would form up. */
  private leadD = new Float64Array(0);
  private leadX = new Float64Array(0);
  private leadY = new Float64Array(0);
  /** Each man's slot in his formed block. */
  private fslot = new Int32Array(0);
  /** 1 = this man is cut off from his slot by a wall and walks the block's gather field until he is close. */
  private cutOff = new Uint8Array(0);
  /** Per formed block with men cut off: a route field grown from the ground under its outline (rebuilt every
   *  GATHER_MS while needed), so a man deployed behind a building finds his way round it to his place. */
  private gather: (SeededField | undefined)[] = [];
  private gatherMs = new Float64Array(0);
  private cutCount = new Int32Array(0);

  /** Is this block one the formed mode handles (a real piece on foot)? */
  private formable(f: Formation) { return MOTION.formed && f.real && !f.isFlying; }

  /** Share (0..1) of a block outline with its front middle at (x, y), facing (hx, hy), standing on closed ground. */
  private footprint(nav: Nav, x: number, y: number, hx: number, hy: number, w: number, d: number): number {
    const c = nav.g.cell;
    const na = Math.min(13, Math.max(2, Math.ceil(w / c) + 1)), nd = Math.min(7, Math.max(2, Math.ceil(d / c) + 1));
    let b = 0;
    for (let i = 0; i < na; i++) {
      const lat = (i / (na - 1) - 0.5) * w;
      for (let j = 0; j < nd; j++) {
        const back = (j / (nd - 1)) * d;
        if (nav.blocked(x - hy * lat - hx * back, y + hx * lat - hy * back)) b++;
      }
    }
    return b / (na * nd);
  }

  /**
   * Does a block outline (w x d px) fit all along the way from (x, y) for `look` cells? The front walks down the route
   * field one cell at a time, the outline turned to the way there. Stops early where the enemy is (route cost near 0).
   */
  private fitsAlong(nav: Nav, fl: SeededField, x: number, y: number, hx: number, hy: number, w: number, d: number, look: number): boolean {
    const c = nav.g.cell;
    let px = x, py = y, ux = hx, uy = hy;
    const dir = scratchDir;
    for (let s = 0; s <= look; s++) {
      if (this.footprint(nav, px, py, ux, uy, w, d) > TIGHT) return false;
      const fd = nav.flowAt(fl, px, py, dir);
      if (!Number.isFinite(fd) || fd < 2) break;
      if (dir.x || dir.y) { ux = dir.x; uy = dir.y; }
      px += ux * c; py += uy * c;
    }
    return true;
  }

  /** Frontage and depth (px) of block i formed `files` wide with `n` men. */
  private shapeOf(f: Formation, files: number, n: number) {
    return { w: Math.max(1, files - 1) * f.gap0, d: Math.max(0, Math.ceil(n / files) - 1) * f.gapY0 };
  }

  /** Hand out the slots of block `bi`: the men nearest the front take the front rank, left to right, and so on back. */
  private assignSlots(ps: BattleParticle[], bi: number, files: number) {
    let n = 0;
    for (let k = 0; k < ps.length; k++) { const p = ps[k]; if (!p.dead && p.stackIndex === bi) n++; }
    if (!n) return;
    const idx = new Uint32Array(n), along = new Float64Array(n), lat = new Float64Array(n);
    const hx = this.hx[bi], hy = this.hy[bi], ax = this.ax[bi], ay = this.ay[bi];
    for (let k = 0, j = 0; k < ps.length; k++) {
      const p = ps[k];
      if (p.dead || p.stackIndex !== bi) continue;
      const dx = p.x - ax, dy = p.y - ay;
      idx[j] = j; along[j] = dx * hx + dy * hy; lat[j] = -dx * hy + dy * hx;
      this.slotScratch[j] = k;
      j++;
    }
    const man = this.slotScratch.slice(0, n);
    idx.sort((a, b) => along[b] - along[a]);
    files = Math.max(1, Math.min(files, n));
    const ranks = Math.ceil(n / files);
    for (let r = 0; r < ranks; r++) {
      const rank = idx.subarray(r * files, Math.min(n, (r + 1) * files)).sort((a, b) => lat[a] - lat[b]);
      for (let c = 0; c < rank.length; c++) this.fslot[man[rank[c]]] = r * files + c;
    }
    this.files[bi] = files; this.ranks[bi] = ranks; this.lastRank[bi] = n - files * (ranks - 1);
    this.reslotMs[bi] = 0;
  }
  private slotScratch = new Int32Array(0);

  /** World position of slot `slot` of formed block `bi`. */
  private slotOf(f: Formation, bi: number, slot: number, out: { x: number; y: number }) {
    const files = this.files[bi], r = Math.floor(slot / files), c = slot % files;
    const inRank = r < this.ranks[bi] - 1 ? files : this.lastRank[bi];
    const lat = (c - (inRank - 1) / 2) * f.gap0, back = r * f.gapY0;
    out.x = this.ax[bi] - this.hy[bi] * lat - this.hx[bi] * back;
    out.y = this.ay[bi] + this.hx[bi] * lat - this.hy[bi] * back;
  }

  /** Living men of each block, on foot. */
  private counts(ps: BattleParticle[], n: number) {
    const cnt = new Int32Array(n);
    for (const p of ps) if (!p.dead && !p.isFlying) cnt[p.stackIndex]++;
    return cnt;
  }

  /** First tick: every real block on foot starts formed where its men stand (if the ground there fits it). */
  private initFormed(ps: BattleParticle[], forms: Formation[], nav: Nav) {
    const n = forms.length, cnt = this.counts(ps, n);
    const sx = new Float64Array(n), sy = new Float64Array(n);
    for (const p of ps) if (!p.dead && !p.isFlying) { sx[p.stackIndex] += p.x; sy[p.stackIndex] += p.y; }
    const front = new Float64Array(n).fill(-Infinity);
    for (const p of ps) {
      if (p.dead || p.isFlying) continue;
      const f = forms[p.stackIndex], b = p.stackIndex;
      const a = (p.x - sx[b] / cnt[b]) * f.fx + (p.y - sy[b] / cnt[b]) * f.fy;
      if (a > front[b]) front[b] = a;
    }
    for (let i = 0; i < n; i++) {
      const f = forms[i];
      this.formed[i] = 0;
      if (!this.formable(f) || !cnt[i]) continue;
      this.hx[i] = f.fx; this.hy[i] = f.fy;
      this.ax[i] = sx[i] / cnt[i] + f.fx * front[i];
      this.ay[i] = sy[i] / cnt[i] + f.fy * front[i];
      const files = Math.min(f.baseFiles, cnt[i]);
      const { w, d } = this.shapeOf(f, files, cnt[i]);
      if (this.footprint(nav, this.ax[i], this.ay[i], f.fx, f.fy, w, d) > TIGHT) continue;
      this.assignSlots(ps, i, files);
      this.formed[i] = 1;
      this.gatherMs[i] = Infinity;
    }
    this.formInit = true;
  }

  /** Once per rules tick: which blocks hold formation, which walk free (the hysteresis lives here). */
  private updateModes(ps: BattleParticle[], forms: Formation[], nav: Nav, ms: number) {
    const cnt = this.counts(ps, forms.length);
    const dir = scratchDir;
    for (let i = 0; i < forms.length; i++) {
      const f = forms[i];
      if (!this.formable(f)) continue;
      const n = cnt[i];
      const fl = this.fields[f.team === 'PLAYER' ? 0 : 1];
      if (!n || f.state === 'ROUTING' || f.routing) { this.formed[i] = 0; this.clearMs[i] = 0; continue; }
      if (!fl) continue;
      const hold = Math.max(f.contactPx, f.gap0 * HOLD);
      const base = Math.min(f.baseFiles, n);
      const options = NARROW.map(k => Math.max(Math.min(6, base), Math.round(base * k))).filter((v, k, a) => a.indexOf(v) === k);
      if (this.formed[i]) {
        this.reslotMs[i] += ms;
        this.gatherMs[i] += ms;
        if (this.cutCount[i] > 0 && this.gatherMs[i] >= GATHER_MS) this.buildGather(i, f, nav);
        if (this.anchorStopped(f, i, hold)) {
          // Standing (in range, in contact): the ground does not matter, only the dead leave holes to close.
          if (this.holes(i, n)) this.assignSlots(ps, i, this.files[i]);
          continue;
        }
        const cur = this.files[i];
        const s0 = this.shapeOf(f, cur, n);
        if (!this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s0.w, s0.d, BREAK_LOOK)) {
          // Does not fit: narrower first (fewer files, more ranks), and only if nothing fits, break ranks.
          const narrower = options.find(o => o < cur && (() => { const s = this.shapeOf(f, o, n); return this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s.w, s.d, BREAK_LOOK); })());
          if (narrower !== undefined) this.assignSlots(ps, i, narrower);
          else { this.formed[i] = 0; this.clearMs[i] = 0; }
          this.wideMs[i] = 0;
          continue;
        }
        // Narrowed for a gap: widen back only once the wider shape fits the long look, for a while.
        const wider = options.find(o => o > cur && (() => { const s = this.shapeOf(f, o, n); return this.fitsAlong(nav, fl, this.ax[i], this.ay[i], this.hx[i], this.hy[i], s.w, s.d, REFORM_LOOK); })());
        if (wider !== undefined) {
          this.wideMs[i] += ms;
          if (this.wideMs[i] >= REFORM_MS) { this.assignSlots(ps, i, wider); this.wideMs[i] = 0; }
        } else this.wideMs[i] = 0;
        if (this.holes(i, n)) this.assignSlots(ps, i, this.files[i]);
        continue;
      }
      // Loose: form up ahead of the leading man, if there is room there and for a long way after it.
      if (!Number.isFinite(this.leadD[i]) || f.contact < hold * CLOSE_IN * 4) { this.clearMs[i] = 0; continue; }
      const lx = this.leadX[i], ly = this.leadY[i];
      const fd = nav.flowAt(fl, lx, ly, dir);
      if (!Number.isFinite(fd) || !(dir.x || dir.y)) { this.clearMs[i] = 0; continue; }
      let ux = dir.x, uy = dir.y;
      let chosen = -1, cx = 0, cy = 0;
      // First where it stands (its measured front, facing its foe), so a block that only brushed a corner forms up
      // without a step; standing still that is all it needs, on the move the way after it must be open too.
      const standing = this.anchorStopped(f, i, hold);
      for (const o of options) {
        const s = this.shapeOf(f, o, n);
        if (standing ? this.footprint(nav, f.x, f.y, f.fx, f.fy, s.w, s.d) > TIGHT : !this.fitsAlong(nav, fl, f.x, f.y, f.fx, f.fy, s.w, s.d, REFORM_LOOK)) continue;
        chosen = o; cx = f.x; cy = f.y; ux = f.fx; uy = f.fy;
        break;
      }
      // Then ahead of its leading man: a stream coming out of a street forms up in the open in front of it.
      if (chosen < 0 && !standing) for (const o of options) {
        const s = this.shapeOf(f, o, n);
        const ahead = s.d + f.gapY0 * 2;
        const x = lx + ux * ahead, y = ly + uy * ahead;
        if (!nav.clear(lx, ly, x, y, f.gap0)) continue;
        if (!this.fitsAlong(nav, fl, x, y, ux, uy, s.w, s.d, REFORM_LOOK)) continue;
        chosen = o; cx = x; cy = y;
        break;
      }
      if (chosen < 0) { this.clearMs[i] = 0; continue; }
      this.clearMs[i] += ms;
      if (this.clearMs[i] < REFORM_MS) continue;
      this.ax[i] = cx; this.ay[i] = cy; this.hx[i] = ux; this.hy[i] = uy;
      this.avx[i] = 0; this.avy[i] = 0;
      this.assignSlots(ps, i, chosen);
      this.formed[i] = 1; this.clearMs[i] = 0; this.wideMs[i] = 0; this.coh[i] = 0; this.gatherMs[i] = Infinity;
    }
  }

  /** Enough of a formed block's men have fallen since its slots were handed out to close the ranks (not more often than RESLOT_MS). */
  private holes(i: number, n: number) {
    const had = (this.ranks[i] - 1) * this.files[i] + this.lastRank[i];
    return this.reslotMs[i] >= RESLOT_MS && had - n >= Math.max(1, had * 0.02);
  }

  /** A formed block's anchor stands: shooters in range, or melee at arm's length (its front rank already went at them). */
  private anchorStopped(f: Formation, i: number, hold: number) {
    void i;
    if (f.role !== 'MELEE') return f.state === 'HOLDING';
    return f.state === 'ENGAGED' || f.contact <= hold;
  }

  /** Test bench / headless runs: a formed block's share of men in place, anchor speed (px/ms) and heading. */
  formedInfo(i: number) {
    return { dressed: this.coh[i], slotErr: this.cohAll[i] ? this.errSum[i] / this.cohAll[i] : 0, speed: Math.hypot(this.avx[i], this.avy[i]), hx: this.hx[i], hy: this.hy[i], files: this.files[i], ranks: this.ranks[i] };
  }

  /** Every sub-step: walk each formed block's anchor down its route, waiting for its men and wheeling slowly. */
  private stepAnchors(forms: Formation[], ms: number, nav: Nav) {
    const dir = scratchDir;
    for (let i = 0; i < forms.length; i++) {
      this.avx[i] = 0; this.avy[i] = 0;
      if (!this.formed[i]) continue;
      const f = forms[i];
      const fl = this.fields[f.team === 'PLAYER' ? 0 : 1];
      const hold = Math.max(f.contactPx, f.gap0 * HOLD);
      if (!fl || this.anchorStopped(f, i, hold)) continue;
      const fd = nav.flowAt(fl, this.ax[i], this.ay[i], dir);
      if (!Number.isFinite(fd) || !(dir.x || dir.y)) continue;
      // Wheel toward the way, no faster than the outer flank can walk.
      const half = Math.max(f.gap0, ((this.files[i] - 1) * f.gap0) / 2);
      const ang = Math.atan2(this.hx[i] * dir.y - this.hy[i] * dir.x, this.hx[i] * dir.x + this.hy[i] * dir.y);
      const most = (f.speed * ms) / half;
      const turn = Math.max(-most, Math.min(most, ang));
      const c = Math.cos(turn), s = Math.sin(turn);
      const hx = this.hx[i] * c - this.hy[i] * s, hy = this.hx[i] * s + this.hy[i] * c, hl = Math.hypot(hx, hy) || 1;
      this.hx[i] = hx / hl; this.hy[i] = hy / hl;
      // March at the pace of the slower men, slower while wheeling, and wait while the ranks are out of order.
      const dress = Math.max(0, Math.min(1, (this.coh[i] - 0.45) / 0.4));
      const wheel = Math.max(0.2, Math.cos(ang));
      const v = f.speed * 0.93 * Math.min(1, nav.pace(this.ax[i], this.ay[i])) * dress * wheel;
      if (v <= 0) continue;
      let nx = this.ax[i] + this.hx[i] * v * ms, ny = this.ay[i] + this.hy[i] * v * ms;
      if (nav.blocked(nx, ny)) {
        // The front middle met a corner: step the way the route goes instead (the outline test breaks ranks if it must).
        nx = this.ax[i] + dir.x * v * ms; ny = this.ay[i] + dir.y * v * ms;
        if (nav.blocked(nx, ny)) continue;
      }
      this.avx[i] = (nx - this.ax[i]) / ms; this.avy[i] = (ny - this.ay[i]) / ms;
      this.ax[i] = nx; this.ay[i] = ny;
    }
  }

  /** Put the true positions into the particles (keeping the drawn ones aside) for the code below, which reads p.x / p.y. */
  private swapIn(ps: BattleParticle[]) {
    if (!this.hasTrue) { for (let i = 0; i < ps.length; i++) { this.rx[i] = ps[i].x; this.ry[i] = ps[i].y; } this.hasTrue = true; }
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      this.shownX[i] = p.x; this.shownY[i] = p.y;
      if (!p.dead) { p.x = this.rx[i]; p.y = this.ry[i]; }
    }
  }

  /** Keep the true positions and give the particles their drawn ones back. */
  private swapOut(ps: BattleParticle[]) {
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      this.rx[i] = p.x; this.ry[i] = p.y;
      if (!this.snapShown) { p.x = this.shownX[i]; p.y = this.shownY[i]; }
      else { this.fromX[i] = p.x; this.fromY[i] = p.y; }
    }
    this.snapShown = false;
  }

  /** Every display frame (`ms` battle ms): move each drawn dot along its glide from the batch's start to its man. */
  present(ps: BattleParticle[], forms: Formation[], ms: number) {
    if (!this.hasTrue || ms <= 0) return;
    this.frameSeen = true;
    this.sinceBatch += ms;
    const a = this.batchMs > 0 ? Math.min(1, this.sinceBatch / this.batchMs) : 1;
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      p.x = this.fromX[i] + (this.rx[i] - this.fromX[i]) * a;
      p.y = this.fromY[i] + (this.ry[i] - this.fromY[i]) * a;
    }
    void forms;
  }

  private cellOf(x: number, y: number) {
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    return cy * this.cols + cx;
  }

  /** Counting sort of each side's living soldiers into the grid. */
  private sort(ps: BattleParticle[]) {
    for (let t = 0; t < 2; t++) {
      const start = this.start[t], order = this.order[t];
      start.fill(0);
      const team = TEAMS[t];
      for (const p of ps) if (!p.dead && p.team === team) start[this.cellOf(p.x, p.y) + 1]++;
      for (let c = 1; c < start.length; c++) start[c] += start[c - 1];
      const fill = this.fill;
      fill.set(start.subarray(0, start.length - 1));
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        if (p.dead || p.team !== team) continue;
        order[fill[this.cellOf(p.x, p.y)]++] = i;
      }
    }
  }

  /** Rebuild a side's route field from the cells of every living enemy soldier on foot (flyers if no one is on foot). */
  private buildField(t: number, ps: BattleParticle[], nav: Nav) {
    const enemy = TEAMS[1 - t];
    let n = 0;
    for (const pass of [false, true]) {
      for (const p of ps) {
        if (p.dead || p.team !== enemy || p.isFlying !== pass) continue;
        const c = nav.openCellNear(p.x, p.y);
        if (c >= 0) this.seeds[n++] = c;
      }
      if (n > 0) break;
    }
    this.fields[t] = n > 0 ? nav.seededField(this.seeds, n, this.fields[t]) : undefined;
  }

  /**
   * Deployment ignores the ground (lib/battle/host.ts autoHostDeploy): before the first step, move every man standing in
   * a building, or in a closed courtyard with no way out, to the nearest cell that has a way to the enemy (his side's
   * route field is finite there). One breadth-first pass per side over the whole grid finds that cell for every cell.
   */
  private snapOut(ps: BattleParticle[], nav: Nav) {
    const { cols, rows, cell } = nav.g;
    const n = cols * rows;
    for (let t = 0; t < 2; t++) {
      const fl = this.fields[t];
      if (!fl) continue;
      const near = new Int32Array(n).fill(-1);
      const q = new Int32Array(n);
      let h = 0, tl = 0;
      for (let i = 0; i < n; i++) if (Number.isFinite(fl.dist[i]) && nav.g.kind[i] < 3) { near[i] = i; q[tl++] = i; }
      while (h < tl) {
        const i = q[h++], x = i % cols, y = (i / cols) | 0;
        for (let k = 0; k < 4; k++) {
          const nx = x + (k === 0 ? 1 : k === 1 ? -1 : 0), ny = y + (k === 2 ? 1 : k === 3 ? -1 : 0);
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (near[j] >= 0) continue;
          near[j] = near[i];
          q[tl++] = j;
        }
      }
      const team = TEAMS[t];
      for (const p of ps) {
        if (p.dead || p.isFlying || p.team !== team) continue;
        const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const c = cy * cols + cx;
        if (near[c] === c || near[c] < 0) continue;
        const o = near[c];
        p.x = ((o % cols) + 0.2 + 0.6 * hash(p.id * 3 + 1)) * cell;
        p.y = (((o / cols) | 0) + 0.2 + 0.6 * hash(p.id * 3 + 2)) * cell;
        p.vx = 0; p.vy = 0;
      }
    }
  }

  step(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (ms <= 0) return;
    if (this.frameSeen) {
      // A new batch of ticks: glide from where the dots are drawn right now.
      for (let i = 0; i < ps.length; i++) { this.fromX[i] = ps[i].x; this.fromY[i] = ps[i].y; }
      this.batchMs = 0; this.sinceBatch = 0; this.frameSeen = false;
    }
    this.batchMs += ms;
    this.swapIn(ps);
    if (nav && !this.snapped) {
      for (let t = 0; t < 2; t++) { this.buildField(t, ps, nav); this.sinceField[t] = t === 0 ? 0 : FIELD_MS / 2; }
      this.snapOut(ps, nav);
      this.snapped = true;
      this.snapShown = true; // before the first frame of the fight: draw them where they now stand, no glide through walls
    }
    if (nav && MOTION.formed) {
      if (!this.formInit) this.initFormed(ps, forms, nav);
      else this.updateModes(ps, forms, nav, ms);
    }
    for (let left = ms; left > 1e-6; left -= SUBSTEP_MS) this.substep(ps, forms, Math.min(SUBSTEP_MS, left), nav);
    this.swapOut(ps);
  }

  private substep(ps: BattleParticle[], forms: Formation[], ms: number, nav: Nav | null) {
    if (nav) {
      for (let t = 0; t < 2; t++) {
        this.sinceField[t] += ms;
        if (this.sinceField[t] >= FIELD_MS || !this.fields[t]) { this.buildField(t, ps, nav); this.sinceField[t] = 0; }
      }
    }
    this.sort(ps);
    const formedOn = !!nav && MOTION.formed && this.formInit;
    if (formedOn) {
      this.stepAnchors(forms, ms, nav!);
      this.leadD.fill(Infinity); this.cohIn.fill(0); this.cohAll.fill(0); this.errSum.fill(0); this.cutCount.fill(0);
    }
    const dir = { x: 0, y: 0 };
    const slot = { x: 0, y: 0 };
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p.dead) continue;
      const f = forms[p.stackIndex];
      const pace = f.speed * (0.93 + 0.14 * hash(p.id));
      const most = f.speed * MAX_PACE;
      let wx = 0, wy = 0; // the velocity he wants, px/ms

      if (p.isFlying || !f.real) {
        // Flyers (and the old fixed-size blocks) follow their place in the block, capped.
        slotPosition(f, p.slot, slot);
        const tx = slot.x + p.jx * 0.3 - p.x, ty = slot.y + p.jy * 0.3 - p.y;
        const d = Math.hypot(tx, ty);
        if (d > 1e-6) { const v = Math.min(most, d / 300); wx = (tx / d) * v; wy = (ty / d) * v; }
      } else if (f.state === 'ROUTING') {
        const fl = this.fields[p.team === 'PLAYER' ? 0 : 1];
        if (nav && fl && Number.isFinite(nav.flowAt(fl, p.x, p.y, dir)) && (dir.x || dir.y)) { wx = -dir.x; wy = -dir.y; }
        else { wx = -f.fx; wy = -f.fy; }
        const run = f.speed * 1.3 * (0.8 + 0.4 * hash(p.id + 7));
        wx *= run; wy *= run;
      } else {
        const t = p.team === 'PLAYER' ? 0 : 1;
        const hold = Math.max(f.contactPx, f.gap0 * HOLD);
        const fl0 = this.fields[t];
        // The route field already says how far the nearest enemy is (in cells, roads cost 0.6 a cell): only men within
        // reach of one look for him among the soldiers.
        const fd = nav && fl0 ? nav.flowAt(fl0, p.x, p.y, dir) : 0;
        const near = !nav || !fl0 || fd * nav.g.cell * 0.55 <= hold * CLOSE_IN + this.cell ? this.nearestEnemy(ps, 1 - t, p.x, p.y, hold * CLOSE_IN) : -1;
        const shooterInRange = f.role !== 'MELEE' && f.state === 'HOLDING';
        const b = p.stackIndex;
        if (formedOn && Number.isFinite(fd) && fd < this.leadD[b]) { this.leadD[b] = fd; this.leadX[b] = p.x; this.leadY[b] = p.y; }
        // Formed men break ranks only for a foe on foot: a dragon overhead is no reason to leave the line.
        const fighting = !shooterInRange && near >= 0 && near_d2 < (hold * CLOSE_IN) ** 2 && !(formedOn && this.formed[b] && ps[near].isFlying);
        if (formedOn && this.formed[b] && !fighting) {
          // Formed: walk to his place in the ranks, moving with the block (its anchor's velocity) plus the pull.
          this.slotOf(f, b, this.fslot[i], slot);
          const ex = slot.x - p.x, ey = slot.y - p.y, d = Math.hypot(ex, ey);
          const g = Math.max(f.gap0, f.gapY0);
          this.cohAll[b]++;
          this.errSum[b] += d / g;
          if (d < g * IN_PLACE) this.cohIn[b]++;
          // Far from it with a wall in between (deployed behind a building, or coming out of a street): he walks the
          // block's gather field round the wall until he is close, then straight to his place.
          if (nav && d > g * 4) {
            const c3 = Math.min(1, (nav.g.cell * 2) / Math.max(d, 1e-6));
            this.cutOff[i] = nav.blocked(p.x + ex * c3, p.y + ey * c3) || nav.blocked(p.x + ex * 0.5, p.y + ey * 0.5) ? 1 : 0;
          } else this.cutOff[i] = 0;
          const gf = this.cutOff[i] ? this.gather[b] : undefined;
          if (this.cutOff[i]) this.cutCount[b]++;
          let gd = Infinity;
          if (gf && nav) gd = nav.flowAt(gf, p.x, p.y, gdir);
          if (this.cutOff[i] && nav && ((Number.isFinite(gd) && (gdir.x || gdir.y)) || (fl0 && Number.isFinite(fd) && (dir.x || dir.y)))) {
            const u = Number.isFinite(gd) && (gdir.x || gdir.y) ? gdir : dir;
            const v = pace * nav.pace(p.x, p.y);
            wx = this.avx[b] + u.x * v; wy = this.avy[b] + u.y * v;
          } else {
            wx = this.avx[b] + ex / SLOT_MS; wy = this.avy[b] + ey / SLOT_MS;
            // A man already in place does not run to the last centimetre: never faster than a brisk walk to close in.
            const wl0 = Math.hypot(wx, wy), cap = Math.hypot(this.avx[b], this.avy[b]) + pace * (d < g ? 0.6 : 1.4);
            if (wl0 > cap) { wx *= cap / wl0; wy *= cap / wl0; }
          }
        } else if (shooterInRange) {
          // stand
        } else if (fighting) {
          if (near_d2 > hold * hold) {
            const q = ps[near];
            const d = Math.sqrt(near_d2);
            wx = ((q.x - p.x) / d) * pace; wy = ((q.y - p.y) / d) * pace;
          }
        } else {
          if (nav && fl0 && Number.isFinite(fd) && (dir.x || dir.y)) {
            const v = pace * nav.pace(p.x, p.y);
            wx = dir.x * v; wy = dir.y * v;
          } else if (near >= 0) {
            const q = ps[near];
            const d = Math.sqrt(near_d2) || 1;
            wx = ((q.x - p.x) / d) * pace; wy = ((q.y - p.y) / d) * pace;
          }
        }
      }

      // Keep a man's distance from his own side.
      if (!p.isFlying) {
        const r = (formedOn && this.formed[p.stackIndex] ? Math.min(f.gap0, f.gapY0) : f.gap0) * PERSONAL;
        this.separation(ps, p.team === 'PLAYER' ? 0 : 1, i, r, sep);
        wx += sep.x * pace * 1.2;
        wy += sep.y * pace * 1.2;
      }
      const wl = Math.hypot(wx, wy);
      if (wl > most) { wx *= most / wl; wy *= most / wl; }

      // Turn and speed up like a man: the velocity changes by at most a run's worth per ACCEL_MS.
      let ax = wx - p.vx, ay = wy - p.vy;
      const al = Math.hypot(ax, ay), amax = (most / ACCEL_MS) * ms;
      if (al > amax) { ax *= amax / al; ay *= amax / al; }
      p.vx += ax; p.vy += ay;
      const vl = Math.hypot(p.vx, p.vy);
      if (vl > most) { p.vx *= most / vl; p.vy *= most / vl; }

      const nx = p.x + p.vx * ms, ny = p.y + p.vy * ms;
      if (!nav || p.isFlying || !nav.blocked(nx, ny)) { p.x = nx; p.y = ny; }
      else if (!nav.blocked(nx, p.y)) { p.x = nx; p.vy *= 0.3; }
      else if (!nav.blocked(p.x, ny)) { p.y = ny; p.vx *= 0.3; }
      else { p.vx *= 0.3; p.vy *= 0.3; }
    }
    if (formedOn) for (let b = 0; b < forms.length; b++) if (this.cohAll[b]) this.coh[b] = this.cohIn[b] / this.cohAll[b];
  }

  /** Nearest living soldier of side `t` within the 3 x 3 grid cells round (x, y); its squared distance in `near_d2`. */
  private nearestEnemy(ps: BattleParticle[], t: number, x: number, y: number, radius: number): number {
    const start = this.start[t], order = this.order[t];
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(y / this.cell)));
    const r = Math.max(1, Math.ceil(radius / this.cell));
    let best = -1, bd = Infinity;
    for (let yy = Math.max(0, cy - r); yy <= Math.min(this.rows - 1, cy + r); yy++) {
      for (let xx = Math.max(0, cx - r); xx <= Math.min(this.cols - 1, cx + r); xx++) {
        const c = yy * this.cols + xx;
        for (let k = start[c]; k < start[c + 1]; k++) {
          const q = ps[order[k]];
          if (q.dead) continue;
          const d = (q.x - x) ** 2 + (q.y - y) ** 2;
          if (d < bd) { bd = d; best = order[k]; }
        }
      }
    }
    near_d2 = bd;
    return best;
  }

  /** Push (unit-less, about 0..few) away from own-side soldiers closer than `r`; at most 10 looked at. */
  private separation(ps: BattleParticle[], t: number, self: number, r: number, out: { x: number; y: number }) {
    out.x = 0; out.y = 0;
    const p = ps[self];
    const start = this.start[t], order = this.order[t];
    const cx = Math.min(this.cols - 1, Math.max(0, Math.floor(p.x / this.cell)));
    const cy = Math.min(this.rows - 1, Math.max(0, Math.floor(p.y / this.cell)));
    let seen = 0;
    const r2 = r * r;
    for (let yy = Math.max(0, cy - 1); yy <= Math.min(this.rows - 1, cy + 1) && seen < 10; yy++) {
      for (let xx = Math.max(0, cx - 1); xx <= Math.min(this.cols - 1, cx + 1) && seen < 10; xx++) {
        const c = yy * this.cols + xx;
        for (let k = start[c]; k < start[c + 1] && seen < 10; k++) {
          const j = order[k];
          if (j === self) continue;
          const q = ps[j];
          const dx = p.x - q.x, dy = p.y - q.y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= r2) continue;
          seen++;
          if (d2 < 1e-9) { const a = hash(self * 31 + j) * Math.PI * 2; out.x += Math.cos(a); out.y += Math.sin(a); continue; }
          const d = Math.sqrt(d2);
          const push = (r - d) / r;
          out.x += (dx / d) * push;
          out.y += (dy / d) * push;
        }
      }
    }
  }

  /**
   * Measure each real block on foot from its men, for the rules (lib/battle/live.ts): facing toward its target block,
   * width and depth from the middle 90% of its men across and along that facing, front edge at the front of them
   * (shapeW / shapeD, read by lib/battle/live.ts rect).
   */
  syncBlocks(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    if (!this.hasTrue) return;
    this.swapIn(ps);
    this.measure(ps, forms, targets);
    this.everMeasured = true;
    this.snapShown = false;
    this.swapOut(ps);
  }

  /**
   * Gap between two measured blocks, px: the distance between their nearest men (true positions), cached until the men
   * next move. A box round a crowd spread through streets reaches far beyond its men (Skeleton Warriors on Esplanade:
   * box 54 m from the Witch Hunters, nearest men 187 m), so range and contact are measured on the men themselves.
   * Searched among each block's 96 men nearest the other block's middle: it can only say "farther" than the truth, never
   * "nearer", so nobody strikes from out of reach. Also gives the midpoint of that nearest pair (for the fighting's
   * damage to buildings).
   */
  menGap(ps: BattleParticle[], i: number, j: number, mid?: { x: number; y: number }): number {
    const key = i < j ? i * 4096 + j : j * 4096 + i;
    let c = this.gapCache.get(key);
    if (!c) {
      const a = this.nearestTo(ps, i, this.cx[j], this.cy[j]), b = this.nearestTo(ps, j, this.cx[i], this.cy[i]);
      let best = Infinity, bi = -1, bj = -1;
      for (const p of a) for (const q of b) {
        const d = (this.rx[p] - this.rx[q]) ** 2 + (this.ry[p] - this.ry[q]) ** 2;
        if (d < best) { best = d; bi = p; bj = q; }
      }
      c = bi < 0 ? { d: Infinity, x: 0, y: 0 } : { d: Math.sqrt(best), x: (this.rx[bi] + this.rx[bj]) / 2, y: (this.ry[bi] + this.ry[bj]) / 2 };
      this.gapCache.set(key, c);
    }
    if (mid) { mid.x = c.x; mid.y = c.y; }
    return c.d;
  }

  /** Indices of block `i`'s (up to) 96 living men nearest to (x, y). */
  private nearestTo(ps: BattleParticle[], i: number, x: number, y: number): number[] {
    const idx: number[] = [], d: number[] = [];
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      if (p.dead || p.stackIndex !== i) continue;
      idx.push(k); d.push((this.rx[k] - x) ** 2 + (this.ry[k] - y) ** 2);
    }
    if (idx.length <= 96) return idx;
    const order = Float64Array.from(d).sort();
    const cut = order[95];
    return idx.filter((_, k) => d[k] <= cut).slice(0, 96);
  }
  private gapCache = new Map<number, { d: number; x: number; y: number }>();
  private cx = new Float64Array(0);
  private cy = new Float64Array(0);

  private measure(ps: BattleParticle[], forms: Formation[], targets: Int32Array) {
    const n = forms.length;
    this.gapCache.clear();
    const sx = new Float64Array(n), sy = new Float64Array(n), cnt = new Int32Array(n);
    for (const p of ps) {
      if (p.dead) continue;
      sx[p.stackIndex] += p.x; sy[p.stackIndex] += p.y; cnt[p.stackIndex]++;
    }
    const cx = new Float64Array(n), cy = new Float64Array(n);
    for (let i = 0; i < n; i++) if (cnt[i]) { cx[i] = sx[i] / cnt[i]; cy[i] = sy[i] / cnt[i]; }
    this.cx = cx; this.cy = cy;
    // Each block's men along and across its facing, in typed arrays (sorted much faster than plain ones).
    const fwd = Array.from(cnt, c => new Float64Array(c)), side = Array.from(cnt, c => new Float64Array(c));
    const fill = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const f = forms[i];
      this.measured[i] = f.real && !f.isFlying && cnt[i] > 0 ? 1 : 0;
      if (!this.measured[i]) continue;
      const t = targets[i];
      if (t >= 0 && cnt[t] > 0) {
        const dx = cx[t] - cx[i], dy = cy[t] - cy[i];
        const l = Math.hypot(dx, dy);
        if (l > f.gap0) {
          // Turn toward it by at most TURN_PER_TICK, so the outline the rules fight with swings, not jumps.
          const want = Math.atan2(dy / l, dx / l), have = Math.atan2(f.fy, f.fx);
          let d = want - have;
          while (d > Math.PI) d -= 2 * Math.PI;
          while (d < -Math.PI) d += 2 * Math.PI;
          const a = have + Math.max(-TURN_PER_TICK, Math.min(TURN_PER_TICK, d));
          f.fx = Math.cos(a); f.fy = Math.sin(a);
        }
      }
    }
    for (const p of ps) {
      const i = p.stackIndex;
      if (p.dead || !this.measured[i]) continue;
      const f = forms[i];
      const dx = p.x - cx[i], dy = p.y - cy[i];
      fwd[i][fill[i]] = dx * f.fx + dy * f.fy;
      side[i][fill[i]++] = -dx * f.fy + dy * f.fx;
    }
    const q = (a: Float64Array, k: number) => a[Math.min(a.length - 1, Math.max(0, Math.floor(a.length * k)))];
    for (let i = 0; i < n; i++) {
      if (!this.measured[i]) continue;
      const f = forms[i];
      const a = fwd[i].sort(), s = side[i].sort();
      const a5 = q(a, 0.05), a95 = q(a, 0.95), s5 = q(s, 0.05), s95 = q(s, 0.95);
      const w = Math.max(f.gap0, s95 - s5 + f.gap0);
      const d = Math.max(f.gapY0, a95 - a5 + f.gapY0);
      const mid = (s5 + s95) / 2;
      f.x = cx[i] + f.fx * (a95 + f.gapY0 / 2) - f.fy * mid;
      f.y = cy[i] + f.fy * (a95 + f.gapY0 / 2) + f.fx * mid;
      // The block's own spacing (f.gap / f.gapY) is left alone: the dots are drawn sized by it (mapBattleLayer.ts), and
      // a crowd spreading through the streets must not make its men look bigger. The outline lives in shapeW / shapeD.
      this.shapeW[i] = w;
      this.shapeD[i] = d;
    }
  }
}

// Scratch shared by the methods above (one crowd steps at a time).
let near_d2 = Infinity;
const sep = { x: 0, y: 0 };
const scratchDir = { x: 0, y: 0 };
const gdir = { x: 0, y: 0 };
