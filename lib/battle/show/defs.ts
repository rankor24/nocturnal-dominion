/**
 * What the show layer can draw: ten hero-spell themes, seven spell shapes and each unit's own attack.
 * Ported from the proposal page (docs/prototypes/battle-vfx-v2.html). Picture only: nothing here has damage numbers.
 */

export interface Theme {
  id: string;
  name: string;
  hot: string; mid: string; deep: string; core: string; smoke: string;
  /** How the mass of a spell is drawn. */
  body: 'liquid' | 'light' | 'smoke' | 'solid' | 'swarm';
  /** The small piece it is made of. */
  mote: 'drop' | 'shard' | 'smoke' | 'flame' | 'blade' | 'bat' | 'wisp' | 'bone' | 'bubble';
  /** What it leaves of a man it kills. */
  kill: 'fall' | 'ash' | 'freeze';
  grav: number;
  /** Ground stain colour (default: deep). */
  resid?: string;
  puffc?: string; puffa?: number; rim?: number;
}

export const THEMES: Theme[] = [
  { id: 'blood', name: 'Blood', hot: '#ff3b30', mid: '#b3101a', deep: '#4a060b', core: '#ffc2b8', smoke: '#2a0d10', mote: 'drop', body: 'liquid', kill: 'fall', grav: 1 },
  { id: 'ice', name: 'Frost', hot: '#8fd8ff', mid: '#4aa3e0', deep: '#143a66', core: '#f2fbff', smoke: '#1a2a3d', mote: 'shard', body: 'solid', kill: 'freeze', grav: 1, resid: '#8fd8ff' },
  { id: 'dark', name: 'Shadow', hot: '#b06cff', mid: '#5b21b6', deep: '#12091f', core: '#ead9ff', smoke: '#0c0714', mote: 'smoke', body: 'smoke', kill: 'ash', grav: -0.3, puffc: '#07040c', puffa: 0.92, rim: 2.1 },
  { id: 'fire', name: 'Fire', hot: '#ff8a1f', mid: '#e0380b', deep: '#5c1404', core: '#fff1b8', smoke: '#241410', mote: 'flame', body: 'light', kill: 'ash', grav: -0.9 },
  { id: 'blades', name: 'Razor', hot: '#e8eef5', mid: '#9aa7b8', deep: '#3a4352', core: '#ffffff', smoke: '#1c2028', mote: 'blade', body: 'solid', kill: 'fall', grav: 0, resid: '#5c0f14' },
  { id: 'bats', name: 'Bat', hot: '#f43f5e', mid: '#7a1830', deep: '#1a0a10', core: '#ffc0cb', smoke: '#150b10', mote: 'bat', body: 'swarm', kill: 'fall', grav: 0, resid: '#5c0f14' },
  { id: 'mist', name: 'Mist', hot: '#cfe8f3', mid: '#8fb3c7', deep: '#35505f', core: '#ffffff', smoke: '#22323b', mote: 'smoke', body: 'smoke', kill: 'ash', grav: -0.2, puffc: '#c4dbe6', puffa: 0.4, rim: 1 },
  { id: 'soul', name: 'Soul', hot: '#5eead4', mid: '#14b8a6', deep: '#0a3d3a', core: '#eafffb', smoke: '#0c2422', mote: 'wisp', body: 'light', kill: 'fall', grav: -0.6 },
  { id: 'bone', name: 'Bone', hot: '#f1e8d5', mid: '#c9bca2', deep: '#5a5142', core: '#fffdf5', smoke: '#2a261f', mote: 'bone', body: 'solid', kill: 'fall', grav: 1, resid: '#5c0f14' },
  { id: 'plague', name: 'Plague', hot: '#b8e02a', mid: '#6a9a12', deep: '#263a08', core: '#f0ffb0', smoke: '#1a220c', mote: 'bubble', body: 'liquid', kill: 'ash', grav: 0.35 },
];

export type SpellId = 'bolt' | 'lance' | 'nova' | 'storm' | 'erupt' | 'drain' | 'ward';
export interface SpellDef {
  id: SpellId;
  name: string;
  /** Seconds the whole spell is on screen. */
  seconds: number;
  /** Most dots it may be seen to kill (only deaths the rules already owe that block). */
  dots: number;
}
export const SPELLS: SpellDef[] = [
  { id: 'bolt', name: 'Bolt', seconds: 2.6, dots: 16 },
  { id: 'lance', name: 'Lance', seconds: 3.2, dots: 24 },
  { id: 'nova', name: 'Nova', seconds: 3.0, dots: 30 },
  { id: 'storm', name: 'Storm', seconds: 4.2, dots: 36 },
  { id: 'erupt', name: 'Eruption', seconds: 3.4, dots: 26 },
  { id: 'drain', name: 'Drain', seconds: 3.8, dots: 20 },
  { id: 'ward', name: 'Ward', seconds: 4.0, dots: 0 },
];
/** Seconds the hero gathers the spell before it goes. */
export const CHARGE_S = 0.9;

/** A unit's own attack, drawn over the front rank while its block is locked in melee. */
export interface Swing {
  kind: 'slash' | 'claw' | 'thrust' | 'double' | 'smash' | 'swoop' | 'wail';
  col: string;
  /** Reach of the stroke in metres. */
  m: number;
  seconds: number;
}
const sw = (kind: Swing['kind'], col: string, m: number, seconds = 0.34): Swing => ({ kind, col, m, seconds });
export const SWINGS: Record<string, Swing> = {
  zombie: sw('claw', '#b7c79a', 1.5, 0.75),
  rotting_hulk: sw('smash', '#b7a27a', 3.6, 0.7),
  skeleton_warrior: sw('slash', '#ece2d0', 1.7),
  skeleton_champion: sw('slash', '#ef4444', 2.5, 0.42),
  spectre: sw('swoop', '#a5b4fc', 3.2, 0.6),
  banshee: sw('wail', '#c4f1ff', 4.5, 0.8),
  blood_knight: sw('slash', '#dc2626', 2.3),
  sanguine_lord: sw('double', '#ef4444', 2.4),
  vampire_lord_hero: sw('double', '#f87171', 2.6),
  sellsword: sw('slash', '#cbd5e1', 1.7),
  peasant_militia: sw('thrust', '#fb923c', 2.0),
  town_guard: sw('slash', '#cbd5e1', 1.7),
  crusader: sw('slash', '#fde68a', 2.3),
  inquisitor: sw('slash', '#f97316', 2.3),
};
/** Magic that is not a beam: the priest's smite from above, the warlock's hex orb, the witch hunter's silver blades. */
export const SPECIAL_CASTS: Record<string, 'smite' | 'orb' | 'blades'> = {
  battle_priest: 'smite',
  cultist_warlock: 'orb',
  witch_hunter: 'blades',
};
