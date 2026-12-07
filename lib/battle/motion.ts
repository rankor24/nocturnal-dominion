/**
 * Switches for the battle-movement trial of 2026-12-05 (docs/perf/2026-12-05-battle-motion-test.md). Both are off in the
 * game until Boris has seen them on screen.
 *
 *  - `lines`: soldiers keep their place in the line (lib/battle/lines.ts). Picture only: same battle, same result.
 *    URL `?motion=lines`.
 *  - `ownCount`: the rules re-read their own head-count at the start of every tick. Today the drawn soldiers dying
 *    between ticks lower the count the march and blocking use, so a watched battle depends on the frame rate and on
 *    the picture's dice and can end differently from its auto-resolve. On with `lines` (without it the new soldiers
 *    would change results through that leak). URL `?owncount`.
 *  - `streetFix`: an old fixed-size block moving sideways past a building keeps its shape instead of spreading into one
 *    rank up to a kilometre wide (lib/battle/formations.ts fitToGround). This changes the ground the rules fight with,
 *    so street battles can end differently. URL `?streetfix`.
 *
 * The test bench and `npm run battle:motion` set these directly.
 */
const url = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;

export const LINES_DEFAULT = false;
export const STREET_FIX_DEFAULT = false;
export const REAL_FIRE_DEFAULT = true;

const lines = LINES_DEFAULT || url?.get('motion') === 'lines';
/** `flow`: free walk (lib/battle/flowCrowd.ts): every soldier on foot walks the streets by himself and the rules measure
 *  each block from its men. URL `?motion=flow`. Off in the game. */
/** `swarm`: mass free walk (lib/battle/swarm.ts): the free walk rebuilt for 500k a side, every man drawn, on every CPU
 *  core when the page allows it. URL `?motion=swarm` (with `far=4`: men far from any foe step every 4th tick). Off in the game. */
const swarm = url?.get('motion') === 'swarm';
const flow = url?.get('motion') === 'flow' || swarm;
/** With `flow`: regiments keep formation on open ground and break into free walk only where it is tight (parks, squares
 *  and parking lots in step, streets in a stream; lib/battle/flowCrowd.ts, "formed"). On by default with `flow`;
 *  `?motion=flow&form=off` gives the pure free walk to compare. (Not in the swarm crowd yet.) */
const formed = url?.get('form') !== 'off';
export const MOTION = {
  lines,
  flow,
  formed,
  swarm,
  /** Far men step every 4th tick (swarm only). URL `far=4`. */
  far4: url?.get('far') === '4',
  ownCount: lines || flow || (url?.has('owncount') ?? false),
  /** Every man one dot, whatever the graphics setting. Set by the test bench (components/dev/MapBattlePage.tsx) for
   *  real-size battles; never in the game. */
  allDots: false,
  streetFix: STREET_FIX_DEFAULT || (url?.has('streetfix') ?? false),
  /**
   * Real shooting (Boris, 2026-12-07: "improve realism of archer firing and building blocking or firing over them").
   * On in the game since 2026-12-07 (Boris: "Yes, switch it on"). URL `?fire=old` gives the old volleys to compare.
   *  - Picture (lib/battle/simulation.ts): every drawn archer looses by himself, about one arrow in ten seconds; each
   *    shot flies its real path (lib/battle/ballistics.ts), flat when the way is clear, raised over a roof when it is
   *    not; with a little aim error, so some come down short, long or in a wall. A man with no way to shoot holds.
   *  - Rules (lib/battle/live.ts): a regiment shoots with the share of its lines of fire that are clear; shots raised
   *    over a roof count less (RULES.lobAccuracy); a regiment that cannot see its target walks on until it can. This
   *    changes results wherever buildings stand between shooters and their target. On open ground nothing changes.
   */
  realFire: url?.get('fire') === 'old' ? false : REAL_FIRE_DEFAULT || url?.get('fire') === 'real',
};
