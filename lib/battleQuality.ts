import { GraphicsQuality } from '../types';

export interface BattleQualityConfig {
  label: string;
  maxVisiblePerSide: number;
  maxEffects: number;
  targetFps: number;
}

export const BATTLE_QUALITY: Record<GraphicsQuality, BattleQualityConfig> = {
  LOW: { label: 'Low', maxVisiblePerSide: 1000, maxEffects: 300, targetFps: 60 },
  MEDIUM: { label: 'Medium', maxVisiblePerSide: 5000, maxEffects: 700, targetFps: 60 },
  HIGH: { label: 'High', maxVisiblePerSide: 15000, maxEffects: 1200, targetFps: 60 },
  ULTRA: { label: 'Ultra', maxVisiblePerSide: 50000, maxEffects: 2000, targetFps: 45 },
  BENCHMARK: { label: 'Benchmark', maxVisiblePerSide: 100000, maxEffects: 2500, targetFps: 30 },
};
