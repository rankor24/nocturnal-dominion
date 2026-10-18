import { ArmyStack, GraphicsQuality, UNIT_DEFINITIONS } from '../../types';
import type { StackVisual, StackVisualIndex } from './deaths';
import { Formation, slotPosition } from './formations';
import { getFormationDiscipline, getUnitRole, isUnitFlying } from './roles';
import { packColor, shade } from './color';
import { RULES } from './rules';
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

/** On-screen block of one regiment: a RULES.formationAspect (wide:deep) rectangle of dots. */
export const stackLayout = (stack: ArmyStack, sideArmy: ArmyStack[], globalScale: number, quality: GraphicsQuality): StackLayout => {
  const total = sideTotal(sideArmy);
  const densityMod = quality === 'BENCHMARK' && total > 10000 ? 0.5 : total > 100000 ? 0.7 : total > 10000 ? 0.9 : 1.0;
  const hp = UNIT_DEFINITIONS[stack.defId]?.baseStats.hp ?? 10;
  const radius = Math.max(0.5, (hp > 100 ? 2.5 : hp > 40 ? 1.8 : 1.2) * densityMod);
  const visualCount = stack.count > 0 ? Math.max(1, Math.ceil(stack.count * globalScale)) : 0;
  const files = Math.max(1, Math.ceil(Math.sqrt(visualCount * RULES.formationAspect)));
  const gap = Math.max(2.5, radius * 2 + 1.2);
  return { visualCount, radius, files, gap, width: files * gap, depth: Math.ceil(visualCount / files) * gap };
};

export interface SpawnInput {
  playerArmy: ArmyStack[];
  enemyArmy: ArmyStack[];
  positions: Record<string, { x: number; y: number }>;
  width: number;
  height: number;
  maxPerSide: number;
  quality: GraphicsQuality;
  playerColor: string;
  enemyColor: string;
}

export interface SpawnResult {
  particles: BattleParticle[];
  formations: Formation[];
  /** Same objects twice: by stack uid (store sync) and by formation index (volleys). */
  stacks: StackVisualIndex;
  visuals: StackVisual[];
}

export const spawnParticles = (input: SpawnInput): SpawnResult => {
  const particles: BattleParticle[] = [];
  const formations: Formation[] = [];
  const stacks: StackVisualIndex = new Map();
  const visuals: StackVisual[] = [];
  const globalScale = globalVisualScale(input.playerArmy, input.enemyArmy, input.maxPerSide);
  const pos = { x: 0, y: 0 };

  const initSide = (army: ArmyStack[], team: Team) => {
    const teamColor = team === 'PLAYER' ? input.playerColor : input.enemyColor;
    const forwardY = team === 'PLAYER' ? -1 : 1;

    army.forEach(stack => {
      const def = UNIT_DEFINITIONS[stack.defId];
      if (!def || stack.count <= 0) return;
      const layout = stackLayout(stack, army, globalScale, input.quality);
      const deploy = input.positions[stack.uid];
      const cx = deploy ? deploy.x * input.width : input.width / 2;
      const cy = deploy ? deploy.y * input.height : (team === 'PLAYER' ? input.height - 50 : 50);
      const role = getUnitRole(stack.defId);
      const isFlying = isUnitFlying(stack.defId);
      // Same team colour, lighter for shooters and lighter still for flyers, so a block's job reads at a glance.
      const color = shade(teamColor, isFlying ? 0.5 : role === 'RANGED' ? 0.38 : role === 'MAGIC' ? 0.2 : 0);
      const color32 = packColor(color);
      const reach = role === 'RANGED' ? RULES.rangedReach : role === 'MAGIC' ? RULES.magicReach : RULES.meleeReach;
      const index = formations.length;

      const formation: Formation = {
        uid: stack.uid,
        index,
        team,
        defId: stack.defId,
        role,
        isFlying,
        x: cx,
        y: cy + (forwardY * layout.depth) / 2, // deploy point is the block centre; anchor is its front edge
        fx: 0,
        fy: forwardY,
        files: layout.files,
        gap: layout.gap,
        speed: (RULES.closingPerSpeed * (def.baseStats.speed || 5) * (isFlying ? RULES.flyingSpeedMult : 1) * input.height) / RULES.tickMs,
        range: reach * input.height,
        discipline: getFormationDiscipline(stack.defId),
        live: layout.visualCount,
        state: 'HOLDING',
        volleyCooldown: Math.random() * 1000,
      };
      formations.push(formation);

      const slotOwner = new Int32Array(layout.visualCount).fill(-1);
      for (let slot = 0; slot < layout.visualCount; slot++) {
        slotPosition(formation, slot, pos);
        slotOwner[slot] = particles.length;
        particles.push({
          id: particles.length,
          stackId: stack.uid,
          stackIndex: index,
          slot,
          defId: stack.defId,
          x: pos.x + (Math.random() - 0.5) * 2,
          y: pos.y + (Math.random() - 0.5) * 2,
          vx: 0,
          vy: 0,
          team,
          color,
          color32,
          radius: layout.radius,
          dead: false,
          role,
          isFlying,
        });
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
