/**
 * Switch for the reworked battle effects (arrows, bolts, shells, blasts, magic, dragon breath, seraph flash).
 * Picture only: with it on, the same projectiles fly the same paths and the rules see no difference; only the
 * drawing changes (lib/battle/fxV2.ts for the flat canvas, lib/battle/fxV2Map.ts for the map view).
 * Off unless the page address has `fx=v2`. Read once, like lib/battle/motion.ts.
 */
const url = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;

export const FX_V2_DEFAULT = false;

export const FX_V2: boolean = FX_V2_DEFAULT || url?.get('fx') === 'v2';

/** With fx=v2: `hero=test` lets spells be seen in an army with no hero; `spell=` and `theme=` hold one of each. */
export const HERO_TEST: boolean = url?.get('hero') === 'test';
export const SPELL_PICK: string | null = url?.get('spell') ?? null;
export const THEME_PICK: string | null = url?.get('theme') ?? null;
