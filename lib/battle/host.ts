import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import { BATTLE_QUALITY } from '../battleQuality';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from './roles';
import { RULES } from './rules';
import { MOTION } from './motion';
import type { Team } from './types';

/**
 * The whole host at its real size (docs/plans/2026-11-28-show-the-whole-host_v3.md).
 *
 * Every man needs ground: `across` metres beside his neighbour and `deep` metres to the man behind, in standing order.
 * At the fighting front the ranks close up to `tightDeep`; to pass a street the files squeeze to `tightAcross`
 * (shoulder to shoulder). A piece's ground is its men times that spacing, laid out to the width of front the player
 * drew. The soldiers drawn are only a picture of it: their number comes from the graphics setting.
 *
 * The spacings below are first guesses (not measured, not sourced), to be set by eye in the game.
 */
export interface Spacing { across: number; deep: number; tightAcross: number; tightDeep: number }

const sp = (across: number, deep: number, tightAcross: number, tightDeep: number): Spacing => ({ across, deep, tightAcross, tightDeep });
const CAVALRY = ['crusader', 'blood_knight'];

export const spacingOf = (defId: string): Spacing => {
  const hp = UNIT_DEFINITIONS[defId]?.baseStats.hp ?? 10;
  if (defId === 'bombard_cannon') return sp(5, 6, 4, 5);
  if (defId === 'heavy_arbalest') return sp(2, 2.5, 1.6, 2);
  if (hp >= 1000) {
    const s = defId === 'dracolich' ? 10 : isUnitFlying(defId) ? 8 : 4;
    return sp(s, s, s * 0.7, s * 0.7);
  }
  if (hp >= 150) return sp(2, 2, 1.4, 1.4);
  if (CAVALRY.some(id => defId.includes(id))) return sp(1.5, 3, 1.1, 2.6);
  if (isUnitFlying(defId)) return sp(1.5, 1.5, 1, 1);
  if (getFormationDiscipline(defId) < 0.3) return sp(0.9, 0.9, 0.6, 0.7);
  return sp(1, 1, 0.6, 0.9);
};

/**
 * Real-size battles with deployment by hand in the campaign. OFF since 2026-11-29: Boris saw it and found the battles
 * broken, so campaign battles use the old fixed-size blocks again. `?realhost` in the URL turns it on for testing, and
 * the dev page `?mapbattle=1` always runs at real size.
 */
export const REAL_HOST_DEFAULT = false;
export const realHostOn = () =>
  REAL_HOST_DEFAULT || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('realhost'));

/** Where a piece stands: its centre in metres from the field's centre (+x to the player's right, +y toward the player's
 *  side), the width of its front in metres, and how far it is turned (radians, 0 = facing straight at the other side). */
export interface HostPlace { xM: number; yM: number; widthM: number; angle: number }

/** What the engine needs besides the position: the front's width and the turn. */
export interface PieceShape { widthM: number; angle: number }

/** The way a piece faces, in field px (y grows toward the player's side). */
export const facingOf = (team: Team, angle: number) => {
  const s = Math.sin(angle), c = Math.cos(angle);
  return team === 'PLAYER' ? { fx: s, fy: -c } : { fx: -s, fy: c };
};

/** Narrowest and widest front a piece of `count` men may have: three men abreast, or every man in one rank. */
export const widthLimitsM = (defId: string, count: number) => {
  const s = spacingOf(defId);
  return { min: s.across * Math.max(1, Math.min(count, 3)), max: s.across * Math.max(1, count) };
};

export const clampWidthM = (defId: string, count: number, widthM: number) => {
  const l = widthLimitsM(defId, count);
  return Math.min(l.max, Math.max(l.min, widthM));
};

/** A front three times as wide as the block is deep, the shape the game always used (RULES.formationAspect). */
export const naturalWidthM = (defId: string, count: number) => {
  const s = spacingOf(defId);
  const files = Math.round(Math.sqrt((RULES.formationAspect * Math.max(1, count) * s.deep) / s.across));
  return clampWidthM(defId, count, Math.max(1, files) * s.across);
};

/** Men abreast, ranks deep and the ground in metres of `count` men standing on a front `widthM` wide. */
export const footprintM = (defId: string, count: number, widthM: number) => {
  const s = spacingOf(defId);
  const n = Math.max(1, count);
  const files = Math.max(1, Math.min(n, Math.round(clampWidthM(defId, n, widthM) / s.across)));
  const ranks = Math.ceil(n / files);
  return { files, ranks, widthM: files * s.across, depthM: ranks * s.deep };
};

const men = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);

/** Soldiers drawn per real man, one ratio for both sides (so the bigger host looks bigger), from the graphics setting. */
export const dotRatio = (player: ArmyStack[], enemy: ArmyStack[], quality: GraphicsQuality) =>
  // Mass free walk (trial, `motion=swarm`): every man is one dot, whatever the graphics setting (Boris 2026-12-06: "no
  // reduction in amount of drawn units allowed, must be working on 500k versus 500k").
  MOTION.swarm || MOTION.allDots ? 1 : Math.min(1, BATTLE_QUALITY[quality].maxVisiblePerSide / Math.max(1, men(player), men(enemy)));

/** Metres of open ground between the two front lines when the game sets a host out by itself. */
export const START_GAP_M = 100;
const ROW_GAP_M = 8;
const LINE_GAP_M = 15;
const isFrontline = (s: ArmyStack) => getUnitRole(s.defId) === 'MELEE' || isUnitFlying(s.defId);

interface Row { stacks: ArmyStack[]; widths: number[]; total: number; depth: number }

const rowOf = (stacks: ArmyStack[], maxWidthM = Infinity): Row => {
  let widths = stacks.map(s => naturalWidthM(s.defId, s.count));
  const gaps = ROW_GAP_M * Math.max(0, stacks.length - 1);
  const sum = widths.reduce((a, w) => a + w, 0);
  if (sum + gaps > maxWidthM && sum > 0) {
    const k = Math.max(0.05, (maxWidthM - gaps) / sum);
    widths = stacks.map((s, i) => clampWidthM(s.defId, s.count, widths[i] * k));
  }
  const total = widths.reduce((a, w) => a + w, 0) + gaps;
  const depth = stacks.reduce((a, s, i) => Math.max(a, footprintM(s.defId, s.count, widths[i]).depthM), 0);
  return { stacks, widths, total, depth };
};

/** Width and depth one host needs in the game's own two rows (melee and flyers in front, shooters behind). */
export const hostExtentM = (army: ArmyStack[]) => {
  const live = army.filter(s => s.count > 0);
  const front = rowOf(live.filter(isFrontline));
  const rear = rowOf(live.filter(s => !isFrontline(s)));
  const depth = front.depth + (front.stacks.length && rear.stacks.length ? LINE_GAP_M : 0) + rear.depth;
  return { widthM: Math.max(front.total, rear.total), depthM: depth };
};

/**
 * The game's own deployment at real size: one piece per unit type, melee and flyers in a front row, shooters and
 * casters behind, every block three times as wide as deep (narrower if the row would not fit the field).
 * Used for the enemy (it has no player), for the "Auto-deploy" button, the scouts' forecast and the balance tool.
 */
export const autoHostDeploy = (army: ArmyStack[], side: Team, field: { widthM: number; depthM: number }, gapM = START_GAP_M): Record<string, HostPlace> => {
  const live = army.filter(s => s.count > 0);
  const maxRow = field.widthM * 0.94;
  const front = rowOf(live.filter(isFrontline), maxRow);
  const rear = rowOf(live.filter(s => !isFrontline(s)), maxRow);
  const back = side === 'PLAYER' ? 1 : -1; // +y is the player's side
  const out: Record<string, HostPlace> = {};
  const place = (row: Row, frontEdgeM: number) => {
    let x = -row.total / 2;
    row.stacks.forEach((s, i) => {
      const w = row.widths[i];
      const d = footprintM(s.defId, s.count, w).depthM;
      out[s.uid] = { xM: (x + w / 2) * back, yM: frontEdgeM + back * (d / 2), widthM: w, angle: 0 };
      x += w + ROW_GAP_M;
    });
  };
  const frontEdge = back * (gapM / 2);
  place(front, frontEdge);
  place(rear, frontEdge + back * (front.stacks.length ? front.depth + LINE_GAP_M : 0));
  return out;
};

/** A field big enough for both hosts in the game's own rows, with room round them. */
export const suggestHostField = (player: ArmyStack[], enemy: ArmyStack[]) => {
  const p = hostExtentM(player), e = hostExtentM(enemy);
  let widthM = Math.max(150, Math.max(p.widthM, e.widthM) * 1.15 + 40);
  let depthM = Math.max(95, START_GAP_M + p.depthM + e.depthM + 120);
  if (widthM / depthM > 3) depthM = widthM / 3;
  if (widthM / depthM < 0.6) widthM = depthM * 0.6;
  return { widthM: Math.round(widthM), depthM: Math.round(depthM) };
};

/** Field px for the engine: block centres as shares of the field, and each piece's shape. */
export const toEngine = (places: Record<string, HostPlace>, field: { widthM: number; depthM: number }) => {
  const positions: Record<string, { x: number; y: number }> = {};
  const shapes: Record<string, PieceShape> = {};
  for (const [uid, p] of Object.entries(places)) {
    positions[uid] = { x: 0.5 + p.xM / field.widthM, y: 0.5 + p.yM / field.depthM };
    shapes[uid] = { widthM: p.widthM, angle: p.angle };
  }
  return { positions, shapes };
};

/** Dots, spacing and ground of one piece at real size, in field px (`mPerPx` metres per px). */
export interface RealLayout {
  visualCount: number;
  files: number;
  /** px between dots across the front, and front to back. */
  gap: number;
  gapY: number;
  radius: number;
  /** One real man's spacing in px, standing order. */
  acrossPx: number;
  deepPx: number;
  /** Tightest spacing as a share of standing order. */
  kxMin: number;
  kyMin: number;
  widthPx: number;
  depthPx: number;
}

export const realLayout = (stack: ArmyStack, shape: PieceShape, ratio: number, mPerPx: number): RealLayout => {
  const s = spacingOf(stack.defId);
  const fp = footprintM(stack.defId, stack.count, shape.widthM);
  const visualCount = stack.count > 0 ? Math.max(1, Math.ceil(stack.count * ratio)) : 0;
  const share = visualCount / Math.max(1, stack.count);
  const files = Math.max(1, Math.min(Math.max(1, visualCount), Math.round(fp.files * Math.sqrt(share))));
  const rows = Math.max(1, Math.ceil(visualCount / files));
  const gap = fp.widthM / files / mPerPx;
  const gapY = fp.depthM / rows / mPerPx;
  return {
    visualCount, files, gap, gapY,
    radius: Math.max(0.3, 0.3 * Math.min(gap, gapY)),
    acrossPx: s.across / mPerPx,
    deepPx: s.deep / mPerPx,
    kxMin: Math.min(1, s.tightAcross / s.across),
    kyMin: Math.min(1, s.tightDeep / s.deep),
    widthPx: fp.widthM / mPerPx,
    depthPx: fp.depthM / mPerPx,
  };
};
