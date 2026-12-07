import type { Pt, SpellId } from '../spells';
import type { Swing } from './defs';

export type { Pt };

/** One stroke or special cast on screen. Positions are field px. */
export interface Act {
  kind: Swing['kind'] | 'smite' | 'orb' | 'blades';
  x: number; y: number; tx: number; ty: number;
  col: string;
  /** Reach in metres. */
  m: number;
  /** Battle seconds: age and whole life. */
  t: number; life: number;
  fly: boolean;
  seed: number;
}

export interface Cast {
  spell: SpellId;
  theme: number;
  /** Battle seconds since the lord began to gather it. */
  t: number;
  from: Pt;
  to: Pt;
  /** Field px per metre. */
  metre: number;
  /** Bigger fields draw bigger spells. */
  scale: number;
  /** Spots the drain pulls from. */
  sources: Pt[];
  /** Men it was seen to kill, with the moment. */
  hits: { x: number; y: number; at: number }[];
  seed: number;
}

/** Men a spell killed that still have to be seen falling under it. */
export interface Fall { uid: string; n: number; cast: Cast; bite: number }

export interface ShowState {
  /** Metres per field px. */
  mpp: number;
  fieldW: number;
  acts: Act[];
  casts: Cast[];
  falls: Fall[];
  /** Seconds until each block's next stroke, by formation index. */
  swingIn: number[];
}

export const createShow = (mpp: number, fieldW: number): ShowState => ({ mpp, fieldW, acts: [], casts: [], falls: [], swingIn: [] });
