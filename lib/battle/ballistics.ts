import { GROUND, type GroundData } from './ground';

/**
 * How an arrow, a crossbow bolt or a cannon ball really flies (trial, `?fire=real`, lib/battle/motion.ts).
 *
 * Plain school ballistics in metres and seconds, no air drag: a shot that leaves at speed v and elevation a lands
 * v² sin(2a) / g away, peaks at (v sin a)² / 2g and takes 2 v sin a / g. Over a house the archer raises the bow
 * and draws less (the method of mjgdev's archer video, docs/research: "it can also reduce the launch speed").
 *
 * Used twice: by the picture, one shot per drawn archer (lib/battle/simulation.ts), and by the rules, as the share
 * of a regiment's lines of fire that are clear (lib/battle/live.ts). Nothing here rolls dice.
 */

export const G = 9.81;
/** Shots leave and are aimed at about this height, metres (the map view draws arrows from 1.6 m too). */
export const LAUNCH_M = 1.6;
/** A shot must pass this far above a roof, metres. GUESS (mine). */
export const ROOF_MARGIN_M = 1;

export type ShotKind = 0 | 1 | 2; // ARROW, BOLT, SHELL (lib/battle/effects.ts)

/**
 * Per weapon: launch speed, steepest elevation it is shot at, and the weakest shot as a share of full speed.
 *  - Arrow 55 m/s, bolt 58 m/s: informal test figures for a 160 lb war bow and a 960 lb windlass crossbow, seen only
 *    in search summaries on 2026-12-07 (Tod's Workshop video description, M. Stretton quoted on a forum). The pages
 *    themselves were NOT opened: treat as leads, not as measured facts.
 *  - Ball 125 m/s: the big bombard at a standard charge in mjgdev's siege video (Vault note of 2026-12-05).
 *  - Weakest arrow shot 30% of full speed: the lowest step in the archer video.
 *  - A crossbow cannot be half drawn, so it never lobs: it has a clear straight shot or none (my reasoning).
 *  - 60 degrees for bows and 30 for guns, and half charge for guns: GUESSES (mine).
 */
export const WEAPON: Record<ShotKind, { mps: number; maxElev: number; minDraw: number }> = {
  0: { mps: 55, maxElev: (60 * Math.PI) / 180, minDraw: 0.3 },
  1: { mps: 58, maxElev: 0, minDraw: 1 },
  2: { mps: 125, maxElev: (30 * Math.PI) / 180, minDraw: 0.5 },
};

export interface Shot {
  /** False: no way to reach the target from here (a wall too close or too high). */
  ok: boolean;
  /** True: raised over a roof. False: the ordinary flat shot. */
  lob: boolean;
  /** Elevation as a tangent, and launch speed in m/s. */
  tan: number;
  mps: number;
}

/**
 * The flattest elevation (as a tangent) that clears every standing building on the straight line from A to B
 * (field px), 0 when nothing stands between. The path over the ground is x tan(a) (1 - x/R) above launch height,
 * so a roof h metres up at distance x needs tan(a) >= (h + margin - launch) / (x (1 - x/R)). Cells nearer than one
 * cell to the shooter are his own footing and are skipped.
 * `hit` (optional) receives the cell index of the building that asks for the steepest shot.
 */
export const clearanceTan = (g: GroundData, mpp: number, ax: number, ay: number, bx: number, by: number, hit?: { cell: number }): number => {
  const dx = bx - ax, dy = by - ay;
  const distPx = Math.hypot(dx, dy);
  if (hit) hit.cell = -1;
  if (distPx < g.cell * 2) return 0;
  const rangeM = distPx * mpp;
  const n = Math.ceil(distPx / (g.cell * 0.5));
  const skip = Math.ceil(n * g.cell / distPx);
  let need = 0;
  let last = -1;
  for (let s = skip; s < n; s++) {
    const k = s / n;
    const cx = Math.floor((ax + dx * k) / g.cell), cy = Math.floor((ay + dy * k) / g.cell);
    if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) continue;
    const c = cy * g.cols + cx;
    if (c === last) continue;
    last = c;
    if (g.kind[c] !== GROUND.BUILDING) continue;
    const h = g.buildings[g.owner[c] - 1]?.h ?? 8;
    const over = h + ROOF_MARGIN_M - LAUNCH_M;
    if (over <= 0) continue;
    const t = over / (rangeM * k * (1 - k));
    if (t > need) { need = t; if (hit) hit.cell = c; }
  }
  return need;
};

/** The shot a `kind` takes at `rangeM` metres when the roofs in between ask for elevation `needTan` (0 = open). */
export const solveShot = (kind: ShotKind, rangeM: number, needTan: number, out: Shot): Shot => {
  const w = WEAPON[kind];
  const s2 = Math.min(1, (G * rangeM) / (w.mps * w.mps));
  const flat = Math.tan(0.5 * Math.asin(s2));
  out.ok = true; out.lob = false; out.tan = flat; out.mps = w.mps;
  if (needTan <= flat) return out;
  const a = Math.atan(needTan);
  const mps = Math.sqrt((G * rangeM) / Math.sin(2 * a));
  if (a > w.maxElev || mps > w.mps || mps < w.mps * w.minDraw) { out.ok = false; return out; }
  out.lob = true; out.tan = needTan; out.mps = mps;
  return out;
};

/** Where a shot at elevation `elev` (radians) and speed `mps` comes down, how high it peaks and how long it flies. */
export const flightOf = (elev: number, mps: number, out: { rangeM: number; apexM: number; seconds: number }) => {
  const vy = mps * Math.sin(elev);
  out.rangeM = (mps * mps * Math.sin(2 * elev)) / G;
  out.apexM = (vy * vy) / (2 * G);
  out.seconds = (2 * vy) / G;
  return out;
};

/** A standing man is struck by anything passing below this height, metres. */
export const MAN_M = 1.8;

/**
 * A shot's path is given as a stretch from the bow (0) to where it is back at launch height (1); it flies on past 1,
 * sinking, until the ground. `groundAt`: the point of that stretch where it meets the ground. `lowAt`: the point from
 * which, coming down, it is low enough to strike a standing man.
 */
export const groundAt = (rangeM: number, tan: number) => (1 + Math.sqrt(1 + (4 * LAUNCH_M) / Math.max(1e-6, rangeM * tan))) / 2;
export const lowAt = (rangeM: number, tan: number) => {
  const d = 1 - (4 * (MAN_M - LAUNCH_M)) / Math.max(1e-6, rangeM * tan);
  return d > 0 ? (1 + Math.sqrt(d)) / 2 : 0.5;
};

/**
 * The point of its path (see `groundAt`) at which a shot strikes a building, or `end` when it meets none before
 * `end`. A is the bow and B where the shot is back at launch height (field px). `tan` and `rangeM` are the shot
 * actually loosed (aim error included), so an arrow can clip the roof it was meant to clear, and one that falls short
 * or long can end in a wall.
 */
export const firstStrike = (g: GroundData, ax: number, ay: number, bx: number, by: number, tan: number, rangeM: number, end: number): number => {
  const dx = bx - ax, dy = by - ay;
  const distPx = Math.hypot(dx, dy);
  if (distPx < g.cell) return end;
  const n = Math.ceil(distPx / (g.cell * 0.5));
  const skip = Math.ceil(n * g.cell / distPx);
  const last = Math.ceil(n * end);
  for (let s = skip; s <= last; s++) {
    const k = Math.min(end, s / n);
    const cx = Math.floor((ax + dx * k) / g.cell), cy = Math.floor((ay + dy * k) / g.cell);
    if (cx < 0 || cy < 0 || cx >= g.cols || cy >= g.rows) continue;
    const c = cy * g.cols + cx;
    if (g.kind[c] !== GROUND.BUILDING) continue;
    const h = g.buildings[g.owner[c] - 1]?.h ?? 8;
    if (LAUNCH_M + rangeM * k * (1 - k) * tan < h) return k;
  }
  return end;
};

/**
 * Lines of fire from one regiment to another, for the rules: `from` and `to` are points on the two blocks (field px,
 * x then y). Every pair is tried; the result is the share with a flat shot, the share that must be lobbed, and (for
 * guns) the building cell that blocks the most lines.
 */
export interface FireLines { flat: number; lob: number; blockerCell: number }

const shot: Shot = { ok: true, lob: false, tan: 0, mps: 0 };
const hit = { cell: -1 };
const blockers = new Map<number, number>();

export const fireLines = (g: GroundData, mpp: number, kind: ShotKind, from: number[], to: number[], out: FireLines): FireLines => {
  let flat = 0, lob = 0, total = 0;
  blockers.clear();
  for (let i = 0; i < from.length; i += 2) {
    for (let j = 0; j < to.length; j += 2) {
      total++;
      const need = clearanceTan(g, mpp, from[i], from[i + 1], to[j], to[j + 1], hit);
      const rangeM = Math.hypot(to[j] - from[i], to[j + 1] - from[i + 1]) * mpp;
      solveShot(kind, rangeM, need, shot);
      if (!shot.ok) { if (hit.cell >= 0) blockers.set(hit.cell, (blockers.get(hit.cell) ?? 0) + 1); }
      else if (shot.lob) lob++;
      else flat++;
    }
  }
  out.flat = total ? flat / total : 1;
  out.lob = total ? lob / total : 0;
  out.blockerCell = -1;
  let most = 0;
  for (const [c, k] of blockers) if (k > most || (k === most && c < out.blockerCell)) { most = k; out.blockerCell = c; }
  return out;
};
