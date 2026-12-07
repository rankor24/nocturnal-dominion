import type { SpellId, Swing } from './defs';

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

export interface Pt { x: number; y: number }

export interface Cast {
  spell: SpellId;
  theme: number;
  /** Battle seconds since the hero began to gather it. */
  t: number;
  from: Pt;
  to: Pt;
  /** Base reach in field px (ring radius, line width, cloud radius are multiples of it). */
  metre: number;
  /** Bigger fields draw bigger spells. */
  scale: number;
  /** Where men were standing when the drain began. */
  sources: Pt[];
  /** Men it was seen to kill, with the moment. */
  hits: { x: number; y: number; at: number }[];
  /** Kill steps already done. */
  bite: number;
  /** Dots it may still kill. */
  left: number;
  seed: number;
}

export interface ShowState {
  /** Metres per field px. */
  mpp: number;
  fieldW: number;
  acts: Act[];
  casts: Cast[];
  /** Seconds until each block's next stroke, by formation index. */
  swingIn: number[];
  /** Seconds until the hero may cast again. */
  wait: number;
  /** Casts so far: picks the next spell and theme. */
  count: number;
}

export const createShow = (mpp: number, fieldW: number): ShowState => ({ mpp, fieldW, acts: [], casts: [], swingIn: [], wait: 1.5, count: 0 });
