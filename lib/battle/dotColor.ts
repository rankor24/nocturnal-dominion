/**
 * Colour of a soldier while he is still a dot (far zoom): his unit's own colour, tinted toward his side.
 * Picture only. No dice here, so battles come out the same with it on or off.
 *
 * LOOKS is measured from the unit pictures (lib/battle/unitAtlas.ts, 2026-12-07): [hue of the picture's strongest
 * colour in degrees OKLCh, how strong it is, how light the brightest 15% of the picture is].
 */
const LOOKS: Record<string, [number, number, number]> = {
  zombie: [23, 0.08, 0.38], rotting_hulk: [21, 0.09, 0.52],
  skeleton_warrior: [82, 0.066, 0.57], skeleton_archer: [67, 0.039, 0.6], skeleton_champion: [82, 0.081, 0.54],
  spectre: [259, 0.036, 0.69], banshee: [258, 0.038, 0.54],
  blood_knight: [7, 0.048, 0.47], vampire_marksman: [22, 0.132, 0.48], sanguine_lord: [11, 0.066, 0.47],
  lich: [297, 0.117, 0.57], ancient_lich: [297, 0.114, 0.54],
  bone_dragon: [19, 0.073, 0.78], dracolich: [307, 0.074, 0.66], vampire_lord_hero: [360, 0.042, 0.52],
  sellsword: [68, 0.068, 0.57], heavy_arbalest: [82, 0.078, 0.55], cultist_warlock: [305, 0.164, 0.42],
  peasant_militia: [47, 0.093, 0.52], town_guard: [80, 0.064, 0.56], crossbowman: [83, 0.087, 0.45],
  battle_priest: [83, 0.087, 0.62], crusader: [23, 0.152, 0.61], inquisitor: [26, 0.114, 0.43],
  witch_hunter: [23, 0.156, 0.52], bombard_cannon: [27, 0.114, 0.55], vampire_hunter: [82, 0.083, 0.5],
  seraphim: [77, 0.076, 0.66],
};

const url = typeof window !== 'undefined' ? new URLSearchParams(window.location?.search ?? '') : null;
/** A number from the address (0–100), for comparing looks side by side. */
const percent = (key: string, fallback: number) => {
  const v = Number(url?.get(key) ?? NaN);
  return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) / 100 : fallback;
};
/** How much of the dot's colour (hue and strength) is the side colour; the rest is the unit's own. `tint=` */
const SIDE = percent('tint', 0.6);
/** The side colour is dulled to this much of itself first: the unit pictures are iron and old bone, not poster paint. `mute=` */
const MUTE = percent('mute', 0.85);
/** Lightness: the side's own, moved by how light the unit's picture is against the middle one (0.54). */
const MEDIAN_LIT = 0.54, SPREAD = 0.55;
/** Lightness of the three kinds of man in one block (armour in shadow, the colour, a catching highlight). */
const TONES = [-0.06, 0, 0.06];

type Lab = [number, number, number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const fromLinear = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

export const toOklab = (hex: string): Lab => {
  const n = parseInt(hex.slice(1), 16);
  const r = toLinear(((n >> 16) & 255) / 255), g = toLinear(((n >> 8) & 255) / 255), b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};

const toHex = ([L, A, B]: Lab): string => {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return `#${rgb.map(v => Math.round(Math.max(0, Math.min(1, fromLinear(v))) * 255).toString(16).padStart(2, '0')).join('')}`;
};

/**
 * The three dot colours of one unit on one side, or null for a unit without a picture.
 * `lift` is the extra lightness that marks shooters, casters and flyers.
 */
export const dotTones = (defId: string, sideHex: string, lift = 0): string[] | null => {
  const look = LOOKS[defId];
  if (!look) return null;
  const [hue, chroma, lit] = look;
  const side = toOklab(sideHex);
  const h = (hue * Math.PI) / 180;
  const L = side[0] + (lit - MEDIAN_LIT) * SPREAD + lift;
  const a = side[1] * MUTE * SIDE + Math.cos(h) * chroma * 1.2 * (1 - SIDE);
  const b = side[2] * MUTE * SIDE + Math.sin(h) * chroma * 1.2 * (1 - SIDE);
  return TONES.map(t => toHex([Math.max(0.3, Math.min(0.92, L + t)), a, b]));
};

/** Which of the three tones the man in this slot wears: 3 in 12 dark, 7 plain, 2 light, scattered through the block. */
export const toneOf = (slot: number): number => {
  const k = (Math.imul(slot + 1, 0x9e3779b1) >>> 20) % 12;
  return k < 3 ? 0 : k < 10 ? 1 : 2;
};

/**
 * Where the unit colours are on: the test battle page and `fx=v2`. `dots=units` turns them on anywhere,
 * `dots=old` gives the plain side colours back for comparing.
 */
export const DOT_LOOK: boolean = !!url && url.get('dots') !== 'old'
  && (url.get('dots') === 'units' || url.get('fx') === 'v2' || url.has('mapbattle'));
