/**
 * Decides what the show layer plays: which blocks swing, and when the hero casts. Picture only.
 *
 * Nothing here changes counts, health, morale or the battle's seeded dice. A spell that "kills" only releases deaths
 * the rules already owe that block (BattleSim.releaseNear), the same way a landing arrow does. The hero's casting
 * rhythm is a placeholder: the rules have no spells yet.
 */
import type { BattleSim } from '../battleSim';
import type { Formation } from '../formations';
import type { BattleParticle } from '../types';
import { HERO_TEST, SPELL_PICK, THEME_PICK } from '../fxLook';
import { CHARGE_S, SPELLS, SWINGS, THEMES } from './defs';
import type { Cast, Pt, ShowState } from './state';

const HERO = 'vampire_lord_hero';
const MAX_ACTS = 90;
const SWING_EVERY_S = 0.26;
/** Seconds between the end of one spell and the next. */
const REST_S = 3.5;
/** The hero casts at the nearest enemy block within this many metres (times the field scale). */
const CAST_REACH_M = 120;

const alive = (f: Formation) => f.live > 0 && f.state !== 'ROUTING';
/** Middle of a block's ground, not its front edge. */
const middleOf = (sim: BattleSim, f: Formation): Pt => {
  const ranks = Math.max(1, Math.ceil(sim.visuals[f.index].alive / Math.max(1, f.files)));
  const back = (ranks - 1) * f.gapY * 0.5;
  return { x: f.x - f.fx * back, y: f.y - f.fy * back };
};

/** A random living dot within the first `ranks` ranks of a block. */
const frontDot = (sim: BattleSim, f: Formation, ranks: number): BattleParticle | null => {
  const v = sim.visuals[f.index];
  const span = Math.min(v.slotOwner.length, f.files * ranks);
  for (let t = 0; t < 6; t++) {
    const owner = v.slotOwner[Math.floor(Math.random() * span)];
    if (owner >= 0) return sim.particles[owner];
  }
  return null;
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
    const n = Math.max(1, Math.min(heavy ? 2 : 6, Math.round(Math.min(f.files, sim.visuals[f.index].alive) / (heavy ? 30 : 9))));
    for (let i = 0; i < n && show.acts.length < MAX_ACTS; i++) {
      const d = frontDot(sim, f, 2);
      if (!d) break;
      const reach = style.m / show.mpp;
      show.acts.push({
        kind: style.kind, x: d.x, y: d.y, tx: d.x + f.fx * reach, ty: d.y + f.fy * reach, col: style.col, m: style.m,
        t: 0, life: style.seconds, fly: f.isFlying, seed: Math.floor(Math.random() * 997),
      });
    }
  }
};

const casterOf = (sim: BattleSim): Formation | null => {
  const hero = sim.formations.find(f => f.team === 'PLAYER' && f.defId === HERO && alive(f));
  if (hero || !HERO_TEST) return hero ?? null;
  // Test only (hero=test): no hero in the army, so the spell leaves from the player's block nearest the enemy.
  let best: Formation | null = null, bd = Infinity;
  for (const f of sim.formations) {
    if (f.team !== 'PLAYER' || !alive(f) || f.isFlying) continue;
    for (const e of sim.formations) {
      if (e.team === 'PLAYER' || !alive(e)) continue;
      const d = Math.hypot(e.x - f.x, e.y - f.y);
      if (d < bd) { bd = d; best = f; }
    }
  }
  return best;
};

const startCast = (sim: BattleSim, show: ShowState): boolean => {
  const caster = casterOf(sim);
  if (!caster) return false;
  const scale = Math.max(1, Math.min(5, (show.fieldW * show.mpp) / 170));
  const metre = 1 / show.mpp;
  const from = middleOf(sim, caster);
  // A block already losing men first (the spell then has deaths to show), otherwise the nearest.
  let target: Formation | null = null, bd = Infinity;
  const reach = CAST_REACH_M * scale * metre;
  for (const f of sim.formations) {
    if (f.team === caster.team || !alive(f) || f.isFlying) continue;
    const d = Math.hypot(f.x - from.x, f.y - from.y);
    if (d > reach) continue;
    const score = d - (sim.owedBy(f.uid) > 0 ? reach : 0);
    if (score < bd) { bd = score; target = f; }
  }
  if (!target) return false;
  const n = show.count++;
  const pickedSpell = SPELLS.findIndex(x => x.id === SPELL_PICK);
  const pickedTheme = THEMES.findIndex(x => x.id === THEME_PICK);
  const spell = SPELLS[pickedSpell >= 0 ? pickedSpell : n % SPELLS.length];
  const theme = pickedTheme >= 0 ? pickedTheme : n % THEMES.length;
  // Aim where its front rank stands, a little inside: that is where the owed deaths are.
  const to = { x: target.x - target.fx * 2 * metre, y: target.y - target.fy * 2 * metre };
  const sources: Pt[] = [];
  if (spell.id === 'drain') for (let i = 0; i < 9; i++) { const d = frontDot(sim, target, 5); if (d) sources.push({ x: d.x, y: d.y }); }
  show.casts.push({ spell: spell.id, theme, t: 0, from, to, metre, scale, sources, hits: [], bite: 0, left: spell.dots, seed: n + 1 });
  sim.holdDeaths(target.index, spell.dots);
  return true;
};

/** Is the point inside what the spell has touched at its `bite`-th step? */
const touches = (c: Cast, bite: number, x: number, y: number): boolean => {
  const m = c.metre * c.scale;
  const dx = c.to.x - c.from.x, dy = c.to.y - c.from.y, len = Math.hypot(dx, dy) || 1;
  const along = ((x - c.from.x) * dx + (y - c.from.y) * dy) / len;
  const across = Math.abs((x - c.from.x) * -dy + (y - c.from.y) * dx) / len;
  switch (c.spell) {
    case 'bolt': return Math.hypot(x - c.to.x, y - c.to.y) < 6 * m;
    case 'lance': return along > 4 * m && along < len + 16 * m && across < 3 * m;
    case 'nova': { const r = Math.hypot(x - c.from.x, y - c.from.y), step = novaRadius(c) / 4; return r <= step * (bite + 1) && r > step * bite; }
    case 'storm': return Math.hypot(x - c.to.x, y - c.to.y) < 12 * m;
    case 'erupt': { const step = (len + 12 * m) / 6; return across < 4 * m && along > step * bite && along <= step * (bite + 1); }
    case 'drain': return Math.hypot(x - c.to.x, y - c.to.y) < 10 * m;
    default: return false;
  }
};

export const novaRadius = (c: Cast) => Math.max(18 * c.metre * c.scale, Math.min(48 * c.metre * c.scale, Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y) + 8 * c.metre * c.scale));

/** When each spell's kill steps happen (seconds since the cast began). */
const BITES: Record<Cast['spell'], number[]> = {
  bolt: [CHARGE_S + 0.35],
  lance: [CHARGE_S + 0.25, CHARGE_S + 0.7, CHARGE_S + 1.15],
  nova: [CHARGE_S + 0.2, CHARGE_S + 0.4, CHARGE_S + 0.6, CHARGE_S + 0.8],
  storm: [1.7, 2.0, 2.3, 2.6, 2.9, 3.2],
  erupt: [1.05, 1.17, 1.29, 1.41, 1.53, 1.65],
  drain: [1.6, 2.1, 2.6, 3.0],
  ward: [],
};

export const stepShow = (sim: BattleSim, ms: number, onDeath: (victim: BattleParticle) => void) => {
  const show = sim.fx.show;
  if (!show || ms <= 0) return;
  const s = ms / 1000;

  let w = 0;
  for (const a of show.acts) { a.t += s; if (a.t < a.life) show.acts[w++] = a; }
  show.acts.length = w;
  swings(sim, show, s);

  for (const c of show.casts) {
    c.t += s;
    const times = BITES[c.spell];
    while (c.bite < times.length && c.t >= times[c.bite]) {
      const share = Math.ceil(c.left / (times.length - c.bite));
      const bite = c.bite++;
      const killed = sim.releaseNear('ENEMY', (x, y) => touches(c, bite, x, y), share, onDeath);
      for (const k of killed) c.hits.push({ x: k.x, y: k.y, at: times[bite] });
      c.left = Math.max(0, c.left - killed.length);
    }
    if (c.bite >= times.length) sim.holdDeaths(-1, 0);
  }
  w = 0;
  for (const c of show.casts) if (c.t < SPELLS.find(x => x.id === c.spell)!.seconds) show.casts[w++] = c;
  show.casts.length = w;

  if (show.casts.length === 0) {
    show.wait -= s;
    if (show.wait <= 0) show.wait = startCast(sim, show) ? REST_S : 0.5;
  }
};
