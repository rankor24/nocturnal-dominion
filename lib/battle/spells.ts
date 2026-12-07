/**
 * Hero spells: what each one does and where it reaches. Shared by the battle rules (live.ts) and the picture
 * (show/draw.ts), so the men who die are the ones under the drawn shape. No canvas and no dice here.
 *
 * Every number in SPELLS is a first guess (2026-12-07), not tuned. Boris chose: the player's lord casts, the player taps
 * the target, all seven spells for every lord.
 */

export type SpellId = 'bolt' | 'lance' | 'nova' | 'storm' | 'erupt' | 'drain' | 'ward';

export interface Pt { x: number; y: number }

/** One cast laid on the field, in field px. */
export interface SpellGeom {
  /** Where the lord casts from. */
  from: Pt;
  /** The spot the player tapped. */
  to: Pt;
  /** Field px per metre. */
  metre: number;
  /** Bigger fields get bigger spells. */
  scale: number;
}

export interface SpellDef {
  id: SpellId;
  name: string;
  /** What the button says it does. */
  help: string;
  /** Seconds the spell is on screen; the ward also protects this long. */
  seconds: number;
  /** Battle seconds before the same spell can be cast again. */
  cooldown: number;
  /** Share of the enemy hit points under the spell that it takes. Armour does not help against it. */
  lethality: number;
  /**
   * The most one cast can take, as a share of the enemy army's starting strength. Without it a spell grows with the army:
   * at 194,000 a side one nova covered 12% of the enemy and casting everything won a lost battle in 42 s.
   */
  cap: number;
  /** Moments it hurts, in seconds after the cast. */
  bites: number[];
  /** True: each moment covers new ground and hits it fully. False: the same ground, the damage shared out. */
  sweep: boolean;
  /** Radius (or half width of a line) in metres, before the field scale. */
  reachM: number;
}

/** Seconds the lord gathers a spell before it goes. */
export const CHARGE_S = 0.9;
/** The ward takes this share off the blows landing on your men under it. */
export const WARD_CUT = 0.5;
/** Drain raises this share of what it takes, as your own fallen. */
export const DRAIN_RAISE = 0.5;

export const SPELLS: SpellDef[] = [
  { id: 'bolt', name: 'Bolt', help: 'Hard hit on a small spot', seconds: 2.6, cooldown: 30, lethality: 0.5, cap: 0.015, bites: [1.25], sweep: false, reachM: 7 },
  { id: 'lance', name: 'Lance', help: 'Burns a line through everything to the spot', seconds: 3.2, cooldown: 40, lethality: 0.4, cap: 0.01, bites: [1.15, 1.6, 2.05], sweep: false, reachM: 3.5 },
  { id: 'nova', name: 'Nova', help: 'Ring bursting out from the spot', seconds: 3.0, cooldown: 60, lethality: 0.2, cap: 0.025, bites: [1.1, 1.3, 1.5, 1.7], sweep: true, reachM: 22 },
  { id: 'storm', name: 'Storm', help: 'Rains on a wide circle', seconds: 4.2, cooldown: 90, lethality: 0.4, cap: 0.03, bites: [1.7, 2.0, 2.3, 2.6, 2.9, 3.2], sweep: false, reachM: 14 },
  { id: 'erupt', name: 'Eruption', help: 'Bursts up along a path to the spot', seconds: 3.4, cooldown: 60, lethality: 0.3, cap: 0.01, bites: [1.05, 1.17, 1.29, 1.41, 1.53, 1.65], sweep: true, reachM: 5 },
  { id: 'drain', name: 'Drain', help: 'Takes life at the spot and raises your fallen', seconds: 3.8, cooldown: 80, lethality: 0.25, cap: 0.015, bites: [1.6, 2.1, 2.6, 3.0], sweep: false, reachM: 11 },
  { id: 'ward', name: 'Ward', help: 'Your men under it take half damage', seconds: 12, cooldown: 60, lethality: 0, cap: 0, bites: [], sweep: false, reachM: 22 },
];

export const spellDef = (id: SpellId): SpellDef => SPELLS.find(s => s.id === id)!;

export const spellScale = (fieldWidthPx: number, metresPerPx: number): number =>
  Math.max(1, Math.min(5, (fieldWidthPx * metresPerPx) / 170));

/** A line spell shorter than this looks and hits like a dot, so the lord stands back from the spot. */
const MIN_CAST_M = 35;

/** Where the cast leaves from: the lord's block, moved back if it stands too close to the spot. */
export const castOrigin = (stand: Pt, to: Pt, metre: number, scale: number): Pt => {
  const min = MIN_CAST_M * metre * scale;
  const dx = stand.x - to.x, dy = stand.y - to.y, d = Math.hypot(dx, dy);
  if (d >= min) return { x: stand.x, y: stand.y };
  // The player's side of the field is the bottom one.
  const ux = d > 1e-6 ? dx / d : 0, uy = d > 1e-6 ? dy / d : 1;
  return { x: to.x + ux * min, y: to.y + uy * min };
};

/** The ground the spell will reach, as a closed ring in field px: shown under the pointer while aiming. */
export const outline = (id: SpellId, g: SpellGeom): Pt[] => {
  const reach = spellDef(id).reachM * g.metre * g.scale;
  if (id !== 'lance' && id !== 'erupt') {
    return Array.from({ length: 49 }, (_, i) => {
      const a = (i / 48) * Math.PI * 2;
      return { x: g.to.x + Math.cos(a) * reach, y: g.to.y + Math.sin(a) * reach };
    });
  }
  const dx = g.to.x - g.from.x, dy = g.to.y - g.from.y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len, m = g.metre * g.scale;
  const start = id === 'lance' ? 4 * m : 0, end = len + (id === 'lance' ? 16 : 12) * m;
  const at = (along: number, side: number): Pt => ({ x: g.from.x + ux * along - uy * side, y: g.from.y + uy * along + ux * side });
  return [at(start, -reach), at(end, -reach), at(end, reach), at(start, reach), at(start, -reach)];
};

/** Is the point under what the spell hurts at its `bite`-th moment? (The ward: under the dome.) */
export const touches = (id: SpellId, g: SpellGeom, bite: number, x: number, y: number): boolean => {
  const def = spellDef(id);
  const reach = def.reachM * g.metre * g.scale;
  if (id === 'bolt' || id === 'storm' || id === 'drain' || id === 'ward') return Math.hypot(x - g.to.x, y - g.to.y) <= reach;
  if (id === 'nova') {
    const r = Math.hypot(x - g.to.x, y - g.to.y), step = reach / def.bites.length;
    return r <= step * (bite + 1) && (bite === 0 || r > step * bite);
  }
  const dx = g.to.x - g.from.x, dy = g.to.y - g.from.y, len = Math.hypot(dx, dy) || 1;
  const along = ((x - g.from.x) * dx + (y - g.from.y) * dy) / len;
  if (Math.abs((x - g.from.x) * -dy + (y - g.from.y) * dx) / len > reach) return false;
  const m = g.metre * g.scale;
  if (id === 'lance') return along > 4 * m && along <= len + 16 * m;
  const step = (len + 12 * m) / def.bites.length;
  return along > step * bite && along <= step * (bite + 1);
};
