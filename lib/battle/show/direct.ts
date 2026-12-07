/**
 * Ages what the show layer is playing and decides which blocks swing. Picture only: nothing here changes counts, health,
 * morale or the battle's seeded dice. Hero spells are started by the battle rules (live.ts cast).
 */
import type { BattleSim } from '../battleSim';
import type { Formation } from '../formations';
import { spellDef } from '../spells';
import { SWINGS } from './defs';
import type { ShowState } from './state';

const MAX_ACTS = 90;
const SWING_EVERY_S = 0.26;

const alive = (f: Formation) => f.live > 0 && f.state !== 'ROUTING';
const dotAt = { x: 0, y: 0 };
/** Where a random living dot within the first `ranks` ranks of a block stands now. */
const frontDot = (sim: BattleSim, f: Formation, ranks: number): { x: number; y: number } | null => {
  const v = sim.visuals[f.index];
  const span = Math.min(v.slotOwner.length, f.files * ranks);
  for (let t = 0; t < 6; t++) {
    const owner = v.slotOwner[Math.floor(Math.random() * span)];
    if (owner >= 0) { sim.posOf(owner, dotAt); return dotAt; }
  }
  return null;
};

/** How far to either side of the middle of a contact the strokes spread, metres. */
const CONTACT_SPREAD_M = 10;
const contactAt = { x: 0, y: 0 };
/**
 * Huge battles on the graphics card walk freely and only block totals come back, so a block's ranks say nothing about
 * who is at the front: picking from them puts strokes all through the block. The crowd does report where two blocks
 * touch. Returns how many men are in contact and leaves the middle of that contact in `contactAt`; null when it cannot
 * say (flyers on either side are never counted as touching) and in every other kind of battle, which swing from their
 * front ranks.
 */
const contactMen = (sim: BattleSim, f: Formation, ti: number): number | null => {
  const flow = sim.crowd.flow;
  if (sim.crowd.mode !== 'flow' || !('gpuDrawBuffers' in flow) || !flow.gpuDrawBuffers || f.isFlying || sim.formations[ti].isFlying) return null;
  const men = flow.contactMen(f.index, ti);
  if (men > 0) flow.menGap(sim.particles, f.index, ti, contactAt);
  return men;
};

const swings = (sim: BattleSim, show: ShowState, s: number) => {
  const engaged = sim.engagedTargets;
  for (const f of sim.formations) {
    const style = SWINGS[f.defId];
    if (!style || !alive(f)) continue;
    const ti = engaged[f.index];
    if (f.state !== 'ENGAGED' || ti < 0 || sim.formations[ti].live <= 0) continue;
    const left = (show.swingIn[f.index] ?? 0) - s;
    if (left > 0) { show.swingIn[f.index] = left; continue; }
    show.swingIn[f.index] = SWING_EVERY_S * (0.7 + Math.random() * 0.6) * (style.seconds > 0.5 ? 2 : 1);
    const heavy = style.kind === 'smash' || style.kind === 'wail' || style.kind === 'swoop';
    const men = contactMen(sim, f, ti);
    if (men === 0) continue;
    const usual = Math.max(1, Math.min(heavy ? 2 : 6, Math.round(Math.min(f.files, sim.visuals[f.index].alive) / (heavy ? 30 : 9))));
    const n = men === null ? usual : Math.min(usual, Math.ceil(men / 8));
    for (let i = 0; i < n && show.acts.length < MAX_ACTS; i++) {
      const side = men === null ? 0 : ((Math.random() - 0.5) * 2 * CONTACT_SPREAD_M) / show.mpp;
      const d = men === null ? frontDot(sim, f, 2) : { x: contactAt.x - f.fy * side, y: contactAt.y + f.fx * side };
      if (!d) break;
      const reach = style.m / show.mpp;
      show.acts.push({
        kind: style.kind, x: d.x, y: d.y, tx: d.x + f.fx * reach, ty: d.y + f.fy * reach, col: style.col, m: style.m,
        t: 0, life: style.seconds, fly: f.isFlying, seed: Math.floor(Math.random() * 997),
      });
    }
  }
};

export const stepShow = (sim: BattleSim, ms: number) => {
  const show = sim.fx.show;
  if (!show || ms <= 0) return;
  const s = ms / 1000;

  let w = 0;
  for (const a of show.acts) { a.t += s; if (a.t < a.life) show.acts[w++] = a; }
  show.acts.length = w;
  swings(sim, show, s);

  w = 0;
  for (const c of show.casts) { c.t += s; if (c.t < spellDef(c.spell).seconds) show.casts[w++] = c; }
  show.casts.length = w;
};
