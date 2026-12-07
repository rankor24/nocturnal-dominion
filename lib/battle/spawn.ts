import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import type { StackVisual, StackVisualIndex } from './deaths';
import { planRows, ROW_SPAN, RowPlan } from './deploy';
import { Formation, slotPosition } from './formations';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from './roles';
import { packColor, shade } from './color';
import { DOT_LOOK, dotTones, toneOf } from './dotColor';
import { reachOf, RULES } from './rules';
import { DEFAULT_FIELD, FIELD_DEPTH_M, FIELD_WIDTH_M, REACH_BASE_M, unitMps } from './movement';
import { dotRatio, facingOf, PieceShape, realLayout } from './host';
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

/** A dot needs at least this many device pixels between neighbours to stay a dot. */
export const MIN_PITCH_DEVICE_PX = 2;
/** Share of a side's half of the field its dots may cover, and the depth one block may use (share of height). */
const FILL = 0.34;
const ZONE_HEIGHT = 0.4;
const BLOCK_DEPTH = 0.15; // fits between the front row (0.68) and the rear row (0.87) of lib/battle/deploy.ts

/** Most dots one side can show on this field without turning into a solid smear. */
export const pixelCap = (width: number, height: number, dpr: number): number => {
  const pitch = MIN_PITCH_DEVICE_PX / dpr;
  return Math.floor((width * height * ZONE_HEIGHT * FILL) / (pitch * pitch));
};

export interface LayoutContext {
  width: number;
  height: number;
  dpr: number;
  quality: GraphicsQuality;
  /** Real soldiers → visible dots, one ratio for both sides. */
  globalScale: number;
  /** The same ratio at the reference density: decides how much ground a regiment covers, whatever the quality setting. */
  refScale: number;
  /** Soldier spacing in px per metre of the old 240 x 150 m field (1 there): keeps a small regiment the same size on the ground on any field. */
  gapScale: number;
  /** px of the ground the lines are drawn on (lib/battle/deploy.ts FieldSize): the old 240 x 150 m, or less on a smaller field. */
  refWidth: number;
  refHeight: number;
  plans: Record<Team, Record<string, RowPlan>>;
}

export interface LayoutOptions {
  width: number;
  height: number;
  dpr: number;
  /** The quality tier's cap per side. The field's own cap (`pixelCap`) applies on top. */
  maxPerSide: number;
  quality: GraphicsQuality;
  /** Metres per px of a field laid on real ground (lib/battle/movement.ts FieldGeometry). Unset: the flat canvas, spacing in screen px. */
  mPerPx?: number;
}

/** Dots per side the ground footprint of a regiment is worked out for (the field's own cap applies on top). */
const REF_PER_SIDE = 50000;

export const makeLayoutContext = (playerArmy: ArmyStack[], enemyArmy: ArmyStack[], o: LayoutOptions): LayoutContext => {
  // A regiment covers the same metres on any field, so its dots are budgeted on the reference ground, not the whole field.
  const refWidth = o.mPerPx ? Math.min(o.width, FIELD_WIDTH_M / o.mPerPx) : o.width;
  const refHeight = o.mPerPx ? Math.min(o.height, FIELD_DEPTH_M / o.mPerPx) : o.height;
  const cap = pixelCap(refWidth, refHeight, o.dpr);
  return {
    width: o.width,
    height: o.height,
    dpr: o.dpr,
    quality: o.quality,
    globalScale: globalVisualScale(playerArmy, enemyArmy, Math.min(o.maxPerSide, cap)),
    refScale: globalVisualScale(playerArmy, enemyArmy, Math.min(REF_PER_SIDE, cap)),
    gapScale: o.mPerPx ? DEFAULT_FIELD.mPerPx / o.mPerPx : 1,
    refWidth,
    refHeight,
    plans: { PLAYER: planRows(playerArmy, 'PLAYER'), ENEMY: planRows(enemyArmy, 'ENEMY') },
  };
};

/**
 * On-screen blocks of one side. A block is a RULES.formationAspect (wide:deep) rectangle of dots,
 * squeezed to fit the slot the deployment plan gives it: first the dots move closer together, down to
 * MIN_PITCH_DEVICE_PX, and the block gets wider or deeper than 3:1 only as far as the slot needs.
 * Picture only: the rules keep using real counts and the 3:1 frontage formula.
 */
export const computeLayouts = (army: ArmyStack[], team: Team, ctx: LayoutContext): Record<string, StackLayout> => {
  const total = sideTotal(army);
  const densityMod = total > 100000 ? 0.7 : total > 10000 ? 0.9 : 1.0;
  const minGap = MIN_PITCH_DEVICE_PX / ctx.dpr;
  const maxDepth = ctx.refHeight * BLOCK_DEPTH;
  const layouts: Record<string, StackLayout> = {};
  for (const stack of army) {
    const hp = UNIT_DEFINITIONS[stack.defId]?.baseStats.hp ?? 10;
    const baseRadius = Math.max(0.5, (hp > 100 ? 2.5 : hp > 40 ? 1.8 : 1.2) * densityMod);
    // The block is laid out at the reference density, so it covers the same ground at every quality setting:
    // a live battle (lib/battle/live.ts) fights with that ground, and the result must not depend on the graphics.
    const visualCount = stack.count > 0 ? Math.max(1, Math.ceil(stack.count * ctx.refScale)) : 0;
    const share = ctx.plans[team][stack.uid]?.share ?? 1;
    const maxWidth = share * ROW_SPAN * ctx.refWidth * 0.97;
    const naturalGap = (baseRadius * 2 + 1.2) * ctx.gapScale;
    const fitGap = Math.sqrt((maxWidth * maxDepth * 0.85) / Math.max(1, visualCount));
    const gap = Math.max(minGap, Math.min(naturalGap, fitGap));
    const radius = Math.max(0.4, Math.min(baseRadius, (gap - 1) / 2));
    const preferred = Math.ceil(Math.sqrt(visualCount * RULES.formationAspect));
    const deepEnough = Math.ceil((visualCount * gap) / maxDepth);
    const wideEnough = Math.max(1, Math.floor(maxWidth / gap));
    const files = Math.max(1, Math.min(visualCount || 1, Math.max(deepEnough, Math.min(preferred, wideEnough))));
    const ref: StackLayout = { visualCount, radius, files, gap, width: files * gap, depth: Math.ceil(visualCount / files) * gap };
    layouts[stack.uid] = ctx.globalScale === ctx.refScale ? ref : refit(ref, stack.count > 0 ? Math.max(1, Math.ceil(stack.count * ctx.globalScale)) : 0, baseRadius);
  }
  return layouts;
};

/** Fewer (or more) dots spread over the same ground as `ref`: a lower quality setting draws a thinner crowd, not a smaller regiment. */
const refit = (ref: StackLayout, visualCount: number, baseRadius: number): StackLayout => {
  if (visualCount <= 0) return { ...ref, visualCount: 0 };
  const gap = Math.sqrt((ref.width * ref.depth) / visualCount);
  const files = Math.max(1, Math.min(visualCount, Math.round(ref.width / gap)));
  const g = ref.width / files;
  return { visualCount, radius: Math.max(0.4, Math.min(baseRadius, (g - 1) / 2)), files, gap: g, width: files * g, depth: Math.ceil(visualCount / files) * g };
};

export interface SpawnInput {
  playerArmy: ArmyStack[];
  enemyArmy: ArmyStack[];
  positions: Record<string, { x: number; y: number }>;
  width: number;
  height: number;
  maxPerSide: number;
  quality: GraphicsQuality;
  /** Device pixel ratio the dots will be drawn at. */
  dpr?: number;
  playerColor: string;
  enemyColor: string;
  /** Metres per px when the field lies on real ground (the map). Unset: the field's height stands for FIELD_DEPTH_M metres. */
  mPerPx?: number;
  /**
   * Pieces at their real size (lib/battle/host.ts): the width and turn of each piece's front, by stack uid. With shapes a
   * piece's ground comes from its men and the soldiers drawn from the graphics setting; `positions` are block centres.
   * Without them, the old fixed-size blocks.
   */
  shapes?: Record<string, PieceShape>;
}

export interface SpawnResult {
  particles: BattleParticle[];
  formations: Formation[];
  /** Same objects twice: by stack uid (store sync) and by formation index (volleys). */
  stacks: StackVisualIndex;
  visuals: StackVisual[];
}

export const spawnParticles = (input: SpawnInput): SpawnResult => {
  const shapes = input.shapes;
  const layoutCtx = makeLayoutContext(input.playerArmy, input.enemyArmy, {
    width: input.width, height: input.height, dpr: input.dpr ?? 1, maxPerSide: input.maxPerSide, quality: input.quality, mPerPx: input.mPerPx,
  });
  const mPerPx = input.mPerPx ?? FIELD_DEPTH_M / input.height;
  const ratio = shapes ? dotRatio(input.playerArmy, input.enemyArmy, input.quality) : 1;
  const layoutsByTeam: Record<Team, Record<string, StackLayout>> = {
    PLAYER: shapes ? {} : computeLayouts(input.playerArmy, 'PLAYER', layoutCtx),
    ENEMY: shapes ? {} : computeLayouts(input.enemyArmy, 'ENEMY', layoutCtx),
  };
  const realCache = new Map<string, ReturnType<typeof realLayout>>();
  let totalParticles = 0;
  for (const army of [input.playerArmy, input.enemyArmy]) {
    for (const stack of army) {
      if (!UNIT_DEFINITIONS[stack.defId] || stack.count <= 0) continue;
      const shape = shapes?.[stack.uid];
      if (shape) {
        const r = realLayout(stack, shape, ratio, mPerPx);
        realCache.set(stack.uid, r);
        totalParticles += r.visualCount;
      } else {
        const team: Team = army === input.playerArmy ? 'PLAYER' : 'ENEMY';
        totalParticles += layoutsByTeam[team][stack.uid].visualCount;
      }
    }
  }
  const particles = new Array<BattleParticle>(totalParticles);
  let pIdx = 0;
  const formations: Formation[] = [];
  const stacks: StackVisualIndex = new Map();
  const visuals: StackVisual[] = [];
  const pos = { x: 0, y: 0 };

  const initSide = (army: ArmyStack[], team: Team) => {
    const teamColor = team === 'PLAYER' ? input.playerColor : input.enemyColor;
    const forwardY = team === 'PLAYER' ? -1 : 1;
    const layouts = layoutsByTeam[team];

    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      if (!def || stack.count <= 0) return;
      const shape = shapes?.[stack.uid];
      const real = shape ? (realCache.get(stack.uid) ?? realLayout(stack, shape, ratio, mPerPx)) : null;
      const layout: StackLayout = real
        ? { visualCount: real.visualCount, radius: real.radius, files: real.files, gap: real.gap, width: real.widthPx, depth: real.depthPx }
        : layouts[stack.uid];
      const gapY = real ? real.gapY : layout.gap;
      const facing = shape ? facingOf(team, shape.angle) : { fx: 0, fy: forwardY };
      const deploy = input.positions[stack.uid];
      const cx = deploy ? deploy.x * input.width : input.width / 2;
      const cy = deploy ? deploy.y * input.height : (team === 'PLAYER' ? input.height - 50 : 50);
      const role = getUnitRole(stack.defId);
      const isFlying = isUnitFlying(stack.defId);
      // Far-zoom dots: the unit's own colour tinted to its side (dotColor.ts). Where that is off, or for a unit without a
      // picture: the team colour, lighter for shooters and lighter still for flyers, so a block's job reads at a glance.
      const tones = DOT_LOOK ? dotTones(stack.defId, teamColor, isFlying || role === 'RANGED' ? 0.04 : role === 'MAGIC' ? 0.02 : 0) : null;
      const colors = tones ?? [shade(teamColor, isFlying ? 0.5 : role === 'RANGED' ? 0.38 : role === 'MAGIC' ? 0.2 : 0)];
      const colors32 = colors.map(c => packColor(c));
      const reach = reachOf(stack.defId);
      const index = formations.length;

      const formation: Formation = {
        uid: stack.uid,
        index,
        team,
        defId: stack.defId,
        role,
        isFlying,
        // The deploy point is the block centre; the anchor is the middle of its front edge.
        x: cx + (facing.fx * layout.depth) / 2,
        y: cy + (facing.fy * layout.depth) / 2,
        fx: facing.fx,
        fy: facing.fy,
        files: layout.files,
        baseFiles: layout.files,
        gap: layout.gap,
        gapY,
        gap0: layout.gap,
        gapY0: gapY,
        kx: 1,
        ky: 1,
        kxMin: real ? real.kxMin : 1,
        kyMin: real ? real.kyMin : 1,
        real: !!real,
        acrossPx: real ? real.acrossPx : 0,
        deepPx: real ? real.deepPx : 0,
        // Its flanks may walk at half its pace while it swings round its middle.
        turnRate: real ? (unitMps(stack.defId) * 0.5) / (mPerPx * 1000) : 0,
        routing: false,
        // px per battle-ms: real metres per second
        speed: unitMps(stack.defId) / (mPerPx * 1000),
        range: (reach * REACH_BASE_M) / mPerPx,
        discipline: getFormationDiscipline(stack.defId),
        live: layout.visualCount,
        state: 'HOLDING',
        contact: Infinity,
        contactPx: real ? Math.max(0.25, (RULES.meleeReach * REACH_BASE_M * 0.6) / mPerPx) : Math.max(2, (RULES.meleeReach * REACH_BASE_M * 0.6) / mPerPx),
        chargePx: RULES.chargeDistanceM / mPerPx,
        volleyCooldown: Math.random() * 1000,
      };
      formations.push(formation);

      const slotOwner = new Int32Array(layout.visualCount).fill(-1);
      const count = layout.visualCount;
      const files = layout.files;
      const gap = layout.gap;
      const ranks = Math.max(1, Math.ceil(count / files));
      const invFiles = 1 / files;
      const invRanks = 1 / ranks;
      const looseness = 1.15 - 0.6 * formation.discipline;
      for (let slot = 0; slot < count; slot++) {
        slotPosition(formation, slot, pos);
        const id = pIdx;
        slotOwner[slot] = id;
        const px = pos.x + (Math.random() - 0.5) * 2;
        const py = pos.y + (Math.random() - 0.5) * 2;
        const file = slot % files;
        const rank = Math.floor(slot * invFiles);
        const cxRatio = (file + 0.5) * invFiles;
        const edge = Math.max(0, Math.abs(cxRatio - 0.5) * 2 - 0.9) * 10;
        const tail = Math.max(0, rank * invRanks - 0.88) / 0.12;
        const head = Math.max(0, 1 - rank * 0.4);
        const rStray = Math.random();
        const mOff = Math.max(edge, tail, head * 0.6);
        const stray = mOff > 0 ? 1 + 3 * mOff * Math.pow(rStray, 1.6) : 1;
        const side = (cxRatio < 0.5 ? -1 : 1) * edge * Math.random() * gap * 2.2;
        const spreadGap = gap * looseness * stray;
        const jx = (Math.random() - 0.5) * spreadGap + side;
        const jy = (Math.random() - 0.5) * spreadGap + (-forwardY * tail * Math.random() * gap * 2 + head * (Math.random() - 0.5) * gap * 1.5);
        particles[pIdx++] = {
          id,
          stackId: stack.uid,
          stackIndex: index,
          slot,
          defId: stack.defId,
          x: px,
          y: py,
          vx: 0,
          vy: 0,
          jx,
          jy,
          lag: 0.55 + Math.random() * 0.9,
          phase: Math.random() * Math.PI * 2,
          team,
          color: colors[tones ? toneOf(slot) : 0],
          color32: colors32[tones ? toneOf(slot) : 0],
          radius: layout.radius,
          dead: false,
          role,
          isFlying,
        };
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
