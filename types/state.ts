
import { ResourceType } from './resources';
import { ActiveBuilding } from './buildings';
import { ArmyStack, RecruitmentOrder } from './units';
import { ScoutResult } from './world';
import { Item } from './items';

export interface LogEntry {
  id: string;
  timestamp: number;
  type: 'Request' | 'Response' | 'Error';
  action: string;
  data: any;
}

export interface ProgressionMilestone {
  id: string;
  requiredInfluence: number;
  title: string;
  description: string;
  unlocked: boolean;
}

export type GraphicsQuality = 'LOW' | 'MEDIUM' | 'HIGH' | 'ULTRA' | 'BENCHMARK';

export enum GameDifficulty {
  EASY = 'EASY',     // Pure Efficiency (Slaves boost output, not cost)
  MEDIUM = 'MEDIUM', // Trade-off (Slaves boost output 2x, cost 1.5x)
  HARD = 'HARD'      // Hardcore (Slaves boost output 2x, cost 2x - Zero Efficiency)
}

export interface GameSettings {
  graphics: GraphicsQuality;
  difficulty: GameDifficulty;
}

export interface QueuedResearch { techId: string; paid: Partial<Record<ResourceType, number>> }

export interface GameState {
  resources: Record<ResourceType, number>;
  buildings: ActiveBuilding[];
  army: ArmyStack[];
  inventory: Item[];
  recruitmentQueue: RecruitmentOrder[];
  activeResearch: { techId: string; startTime: number; endTime: number } | null;
  /** Research waiting behind activeResearch, in order. Each price was paid when it was queued and is refunded on cancel. */
  researchQueue: QueuedResearch[];
  researchedTechs: string[];
  location: { lat: number; lng: number } | null;
  scoutResults: ScoutResult[];
  lastTick: number;
  activeQuests: any[]; // Placeholder
  logs: LogEntry[];
  playerLevel: number;
  settings: GameSettings;
  /** Riga buildings brought down in battle (map feature ids): they stay rubble for good. */
  ruins: number[];
  /** The player's last deployment by hand (lib/battle/pieces.ts): pieces as shares of each stack, metres from the field's centre. */
  lastDeployment?: { stackUid: string; share: number; xM: number; yM: number; widthM: number; angle: number }[];
}

export const INITIAL_STATE: GameState = {
  resources: {
    [ResourceType.BLOOD]: 2000,
    [ResourceType.SOULS]: 100,
    [ResourceType.BONE]: 500,
    [ResourceType.OBSIDIAN]: 500,
    [ResourceType.IRON]: 0,
    [ResourceType.ESSENCE]: 0,
    [ResourceType.VOID_CRYSTALS]: 0,
    [ResourceType.INFLUENCE]: 1000,
    [ResourceType.DARK_WEAPONS]: 0,
    [ResourceType.DARK_ARMOR]: 0,
    [ResourceType.SLAVES]: 0,
    [ResourceType.REFINED_OBSIDIAN]: 0,
    [ResourceType.CONCENTRATED_ESSENCE]: 0,
    [ResourceType.GOLD]: 0
  },
  buildings: [],
  army: [],
  inventory: [],
  recruitmentQueue: [],
  activeResearch: null,
  researchQueue: [],
  researchedTechs: ['dark_covenant'],
  location: null,
  scoutResults: [],
  ruins: [],
  lastTick: Date.now(),
  activeQuests: [],
  logs: [],
  playerLevel: 1,
  settings: {
    graphics: 'MEDIUM',
    difficulty: GameDifficulty.EASY // Default to Easy for better economy feel
  }
};
