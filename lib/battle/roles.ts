import { CombatRole } from './types';

export const getUnitRole = (defId: string): CombatRole => {
  const rangedIds = ['crossbowman', 'heavy_arbalest', 'bombard_cannon', 'vampire_hunter', 'skeleton_archer', 'marksman'];
  const magicIds = ['lich', 'ancient_lich', 'cultist_warlock', 'battle_priest', 'witch_hunter', 'seraphim'];
  if (rangedIds.some(id => defId.includes(id))) return 'RANGED';
  if (magicIds.some(id => defId.includes(id))) return 'MAGIC';
  return 'MELEE';
};

export const isUnitFlying = (defId: string): boolean => {
  const flyingIds = ['spectre', 'banshee', 'bone_dragon', 'dracolich', 'seraphim'];
  return flyingIds.some(id => defId.includes(id)) || defId.split('_').includes('bat');
};

export const getFormationDiscipline = (defId: string): number => {
  if (defId.includes('zombie') || defId.includes('skeleton') || defId.includes('peasant')) return 0.15;
  if (defId.includes('town_guard') || defId.includes('crossbowman') || defId.includes('hunter')) return 0.55;
  if (defId.includes('knight') || defId.includes('vampire') || defId.includes('crusader') || defId.includes('seraphim')) return 0.88;
  if (defId.includes('dragon') || defId.includes('hero')) return 0.35;
  return 0.45;
};
