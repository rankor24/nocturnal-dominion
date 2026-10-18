import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import type { PixelLayer } from './pixelLayer';
import { PLAYER_FRONT_MAX_Y } from './deploy';
import { likelyTarget } from './resolve';
import { getUnitRole } from './roles';
import { globalVisualScale, stackLayout } from './spawn';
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
  maxPerSide: number;
  quality: GraphicsQuality;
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

  const scale = globalVisualScale(v.playerArmy, v.enemyArmy, v.maxPerSide);
  const drawBlocks = (army: ArmyStack[], isPlayer: boolean) => {
    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      const pos = v.positions[stack.uid];
      if (!def || !pos) return;
      const layout = stackLayout(stack, army, scale, v.quality);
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
