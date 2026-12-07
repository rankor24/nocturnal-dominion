import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import type { PixelLayer } from './pixelLayer';
import { ATLAS_COLS, ATLAS_TILE, getMoonlitAtlas, unitAtlasIndex, unitAtlasScale } from './unitAtlas';
import { PLAYER_FRONT_MAX_Y } from './deploy';
import { likelyTarget } from './resolve';
import { getUnitRole } from './roles';
import type { StackVisual } from './deaths';
import type { Formation } from './formations';
import type { StackLayout } from './spawn';
import type { BattleParticle, Team } from './types';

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
  /** Block footprints from `computeLayouts`, per side. */
  layouts: Record<Team, Record<string, StackLayout>>;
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

  const drawBlocks = (army: ArmyStack[], isPlayer: boolean) => {
    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      const pos = v.positions[stack.uid];
      if (!def || !pos) return;
      const layout = v.layouts[isPlayer ? 'PLAYER' : 'ENEMY'][stack.uid];
      if (!layout) return;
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

/** Device-pixel size of a dot with the given on-screen radius (CSS px). */
export const dotSize = (radius: number, dpr: number) => Math.max(1, Math.round(radius * 2 * dpr * 0.85));

/**
 * Write every living dot into the pixel layer. `stride` > 1 draws every n-th dot a size larger,
 * the fallback when a slow machine cannot keep up: dots are only a picture of the real armies.
 */
export const plotParticles = (layer: PixelLayer, particles: BattleParticle[], dpr: number, stride = 1) => {
  for (let i = 0; i < particles.length; i += stride) {
    const p = particles[i];
    if (p.dead) continue;
    layer.plot(p.x, p.y, dotSize(p.radius, dpr) + (stride > 1 ? 1 : 0), p.color32);
  }
};

const sortedScratch: BattleParticle[] = [];

/**
 * Draw living soldiers and fallen corpses from the cached Moonlit Rim Phalanx 128x128 sprite atlas
 * on the 2D fallback canvas (Y-sorted back-to-front, with flyers drawn over ground troops).
 */
export const drawUnitSprites2d = (
  ctx: CanvasRenderingContext2D,
  particles: BattleParticle[],
  formations: Formation[],
  timeSec: number,
) => {
  const atlas = getMoonlitAtlas();
  sortedScratch.length = 0;
  for (let i = 0; i < particles.length; i++) sortedScratch.push(particles[i]);
  sortedScratch.sort((a, b) => {
    const la = a.dead ? 0 : a.isFlying ? 2 : 1;
    const lb = b.dead ? 0 : b.isFlying ? 2 : 1;
    return la !== lb ? la - lb : a.y - b.y;
  });

  ctx.imageSmoothingEnabled = true;
  for (let i = 0; i < sortedScratch.length; i++) {
    const p = sortedScratch[i];
    const uid = unitAtlasIndex(p.defId);
    const scale = unitAtlasScale(p.defId);
    const state = p.dead ? 2 : (Math.floor(timeSec * 4.5 + p.phase) & 1);
    const tileIdx = uid * 3 + state;
    const sx = (tileIdx % ATLAS_COLS) * ATLAS_TILE;
    const sy = Math.floor(tileIdx / ATLAS_COLS) * ATLAS_TILE;
    const sz = Math.max(12, p.radius * 4.8 * (p.isFlying ? Math.max(1.35, scale) : scale));
    const form = formations[p.stackIndex];
    const flip = form ? form.fx < -0.15 : p.team === 'ENEMY';
    if (flip) {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(-1, 1);
      ctx.drawImage(atlas, sx, sy, ATLAS_TILE, ATLAS_TILE, -sz * 0.5, -sz * 0.81, sz, sz);
      ctx.restore();
    } else {
      ctx.drawImage(atlas, sx, sy, ATLAS_TILE, ATLAS_TILE, p.x - sz * 0.5, p.y - sz * 0.81, sz, sz);
    }
  }
};

const compact = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  : n >= 10_000 ? `${Math.round(n / 1000)}k`
  : n >= 1000 ? `${(n / 1000).toFixed(1)}k`
  : String(Math.max(0, Math.round(n)));

export interface BannerInput {
  formations: Formation[];
  visuals: StackVisual[];
  /** Current real soldiers per stack uid. */
  counts: Map<string, number>;
  playerColor: string;
  enemyColor: string;
  width: number;
  height: number;
}

const boxes: { x0: number; y0: number; x1: number; y1: number }[] = [];

/**
 * One small label per regiment, behind its block: unit, soldiers left, and a health bar.
 * This is how a 100,000-man regiment stays readable when each man is two pixels.
 */
export const drawBanners = (ctx: CanvasRenderingContext2D, b: BannerInput) => {
  ctx.font = '600 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  boxes.length = 0;
  for (const f of b.formations) {
    if (f.live <= 0) continue;
    const def = UNIT_DEFINITIONS[f.defId];
    const count = b.counts.get(f.uid) ?? 0;
    if (!def || count <= 0) continue;
    const start = b.visuals[f.index].initialCount;
    const name = def.name.length > 15 ? `${def.name.slice(0, 14)}…` : def.name;
    const text = `${name}  ${compact(count)}`;
    const w = ctx.measureText(text).width + 12;
    const h = 17;
    const depth = Math.max(1, Math.ceil(f.live / f.files)) * f.gap;
    // Behind the block (away from the enemy), so the label never covers the men.
    let cx = f.x - f.fx * (depth + 12);
    let cy = f.y - f.fy * (depth + 12);
    cx = Math.max(w / 2 + 2, Math.min(b.width - w / 2 - 2, cx));
    cy = Math.max(h / 2 + 2, Math.min(b.height - h / 2 - 2, cy));
    // Nudge away from labels already placed.
    const away = f.team === 'PLAYER' ? 1 : -1;
    for (let tries = 0; tries < 6; tries++) {
      const hit = boxes.find(o => cx - w / 2 < o.x1 && cx + w / 2 > o.x0 && cy - h / 2 < o.y1 && cy + h / 2 > o.y0);
      if (!hit) break;
      cy += away * (h + 2);
    }
    boxes.push({ x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 });

    const color = f.state === 'ROUTING' ? '#9ca3af' : f.team === 'PLAYER' ? b.playerColor : b.enemyColor;
    ctx.fillStyle = 'rgba(5,5,5,0.72)';
    ctx.fillRect(cx - w / 2, cy - h / 2, w, h);
    ctx.fillStyle = color;
    ctx.fillRect(cx - w / 2, cy + h / 2 - 3, w * Math.max(0, Math.min(1, count / Math.max(1, start))), 3);
    ctx.fillStyle = '#f3f4f6';
    ctx.fillText(text, cx, cy - 1);
  }
};
