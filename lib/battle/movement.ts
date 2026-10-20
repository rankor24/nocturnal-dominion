import { UNIT_DEFINITIONS } from '../../types';

/**
 * The battlefield is real ground: the simulation's flat field (960 x 600 px, 1 x 1 in the resolver's normalised
 * coordinates) lies on FIELD_WIDTH_M x FIELD_DEPTH_M metres of Riga (see lib/battle/battlefield.ts). Speeds are
 * metres per second on that ground, so what the soldiers do on the map and what the resolver counts agree.
 */
export const FIELD_WIDTH_M = 240;
export const FIELD_DEPTH_M = 150;
/** The simulation field in px: 0.25 m per px both ways. */
export const FIELD_PX = { width: 960, height: 600 } as const;

/** Ranges (RULES.*Reach, lib/battle/rules.ts) are shares of this many metres, whatever the size of the field. */
export const REACH_BASE_M = FIELD_DEPTH_M;

/**
 * One battle's field: its real size and the simulation grid laid on it. The player picks the size before the battle
 * (lib/battle/battlefield.ts); the grid keeps the same number of px (the dots' budget) and the field's proportions,
 * so one px is the same number of metres both ways. 240 x 150 m is the old fixed field, exactly.
 */
export interface FieldGeometry {
  widthM: number;
  depthM: number;
  widthPx: number;
  heightPx: number;
  /** Metres per px, both ways. */
  mPerPx: number;
}

const FIELD_PX_AREA = FIELD_PX.width * FIELD_PX.height;

export const fieldGeometry = (widthM: number, depthM: number): FieldGeometry => {
  const widthPx = Math.round(Math.sqrt((FIELD_PX_AREA * widthM) / depthM));
  const heightPx = Math.round((widthPx * depthM) / widthM);
  return { widthM, depthM, widthPx, heightPx, mPerPx: widthM / widthPx };
};

export const DEFAULT_FIELD: FieldGeometry = fieldGeometry(FIELD_WIDTH_M, FIELD_DEPTH_M);

/**
 * How fast each unit type advances in battle, in metres per second. Walking pace is about 1.4 m/s, a formation
 * marching in order about 1.5, a trot about 3.5, a gallop 10+. The `speed` stat (1-10) still drives initiative.
 */
const MPS: Record<string, number> = {
  // Undead on foot: ranks march at walking pace; the dead shamble.
  zombie: 0.8,
  rotting_hulk: 1.0,
  skeleton_warrior: 1.5,
  skeleton_archer: 1.5,
  skeleton_champion: 1.7,
  // Undead flyers: wraiths drift, banshees swoop, the great ones are fast.
  spectre: 7,
  banshee: 9,
  bone_dragon: 14,
  dracolich: 16,
  // Vampires: unnaturally quick for their size; knights ride.
  blood_knight: 4,
  vampire_marksman: 1.8,
  sanguine_lord: 3,
  vampire_lord_hero: 3.5,
  // Casters and crews: slow.
  lich: 1.3,
  ancient_lich: 1.4,
  cultist_warlock: 1.5,
  heavy_arbalest: 1,
  bombard_cannon: 0.6,
  // Human armies: infantry at marching pace, mounted knights at a trot.
  peasant_militia: 1.4,
  sellsword: 1.5,
  town_guard: 1.5,
  crossbowman: 1.5,
  battle_priest: 1.5,
  inquisitor: 1.8,
  witch_hunter: 2,
  crusader: 3.5,
  vampire_hunter: 2.5,
  seraphim: 12,
};

/** Advance speed of a unit type in m/s. Unknown types fall back on their speed stat. */
export const unitMps = (defId: string): number =>
  MPS[defId] ?? 1 + (UNIT_DEFINITIONS[defId]?.baseStats.speed ?? 5) * 0.2;
