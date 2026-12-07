import { ARROW, BattleEffects, BOLT, emitAttack, ProjectileKind, SHELL } from './effects';
import { depthOf, type Formation } from './formations';
import { randomLiveDot, StackVisual } from './deaths';
import type { BattleParticle } from './types';
import type { GroundData } from './ground';
import { clearanceTan, firstStrike, flightOf, groundAt, lowAt, solveShot, WEAPON, type Shot } from './ballistics';

/** Casualties one arrow (or shell) can deliver where it lands; also what the kill queue holds back for it. */
export const KILLS_PER_ARROW = 12;
export const KILLS_PER_SHELL = 40;

const isBolt = (defId: string) =>
  defId.includes('crossbow') || defId.includes('arbalest') || defId.includes('marksman') || defId.includes('hunter');

/** What a regiment shoots: 0 arrows, 1 bolts, 2 cannon balls. Shared with the rules (lib/battle/live.ts). */
export const shotKindOf = (defId: string): ProjectileKind => (defId.includes('bombard') ? SHELL : isBolt(defId) ? BOLT : ARROW);

/**
 * Real shooting (`?fire=real`, lib/battle/motion.ts): what the picture needs to fly a shot on its real path.
 * `ground` is the battle's own ground (buildings that fell are rubble in it), null on an open field. `vel` holds each
 * regiment's speed over the ground (px per battle-ms, x then y), so a shot is aimed where a marching man will be.
 */
export interface FireEnv {
  ground: GroundData | null;
  mpp: number;
  vel: Float32Array;
}

/** One archer shoots about once in this many battle-ms: the rules' own picture of it ("a volley every ten seconds or
 *  so", lib/battle/rules.ts rangedPerSecond). */
const RELOAD_MS = 10_000;
/** A steady hand's aim error, one standard deviation: elevation and side in radians, speed as a share. GUESSES (mine);
 *  the archer video gives no figures. Loose mobs err more than drilled troops, and a shot raised over a roof twice as much. */
const AIM = { elev: 0.008, side: 0.014, speed: 0.02 };
/** Nearer than this (metres) nobody shoots: it is a brawl. */
const MIN_RANGE_M = 3;

/** Counts of what the real shooting did, for the test bench and the headless checks (picture only; reset them yourself). */
export const FIRE_STATS = { loosed: 0, lobbed: 0, held: 0, wall: 0, ground: 0, met: 0, killed: 0 };

/** Roughly a standard normal number, from the picture's own dice. */
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;

/** Scratch for emitVolleys. */
const pa = { x: 0, y: 0 }, pb = { x: 0, y: 0 };
const shot: Shot = { ok: true, lob: false, tan: 0, mps: 0 };
const fl = { rangeM: 0, apexM: 0, seconds: 0 };

/**
 * One drawn man of `f` shoots at one drawn man of the block he is engaged with, on a real path: flat when the way is
 * clear, raised over the roofs when it is not, not at all when no shot gets there. His hand is not perfect, so the
 * shot leaves a little off in elevation, strength and direction; where that takes it is worked out here, once.
 */
const looseShot = (
  f: Formation, target: Formation, kind: ProjectileKind,
  particles: BattleParticle[], visuals: StackVisual[], fx: BattleEffects, inbound: Int32Array, env: FireEnv,
  posOf?: (i: number, out: { x: number; y: number }) => void,
) => {
  const ti = target.index;
  const from = randomLiveDot(visuals[f.index], f.files);
  if (from < 0) return;
  if (posOf) posOf(from, pa); else { pa.x = particles[from].x; pa.y = particles[from].y; }
  // He picks a man he can reach. The regiment's range is measured between the two blocks' edges, so a man may stand
  // up to both blocks' depth farther off; anyone beyond that is not shot at. (Seen on screen 2026-12-07: a block the
  // streets had spread into one rank hundreds of metres long was being shot at 300 m, off the field.)
  const maxPx = f.range + depthOf(f) + depthOf(target);
  let to = -1;
  for (let tries = 0; tries < 4 && to < 0; tries++) {
    const c = randomLiveDot(visuals[ti], target.files);
    if (c < 0) return;
    if (posOf) posOf(c, pb); else { pb.x = particles[c].x; pb.y = particles[c].y; }
    if (Math.hypot(pb.x - pa.x, pb.y - pa.y) <= maxPx) to = c;
  }
  if (to < 0) { FIRE_STATS.held++; return; } // nobody in reach from where he stands
  const mpp = env.mpp;
  // Aim where a marching man will be when the shot arrives.
  const leadMs = (Math.hypot(pb.x - pa.x, pb.y - pa.y) * mpp * 1000) / WEAPON[kind].mps;
  pb.x += env.vel[ti * 2] * leadMs;
  pb.y += env.vel[ti * 2 + 1] * leadMs;
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const dist = Math.hypot(dx, dy);
  const rangeM = dist * mpp;
  if (rangeM < MIN_RANGE_M) return;
  const g = env.ground;
  solveShot(kind, rangeM, g ? clearanceTan(g, mpp, pa.x, pa.y, pb.x, pb.y) : 0, shot);
  if (!shot.ok) { FIRE_STATS.held++; return; } // no way to shoot from where he stands: he holds
  FIRE_STATS.loosed++;
  if (shot.lob) FIRE_STATS.lobbed++;

  const err = (1.6 - f.discipline) * (shot.lob ? 2 : 1);
  const elev = Math.max(0.01, Math.atan(shot.tan) + gauss() * AIM.elev * err);
  const mps = shot.mps * (1 + gauss() * AIM.speed * err);
  flightOf(elev, mps, fl);
  const side = gauss() * AIM.side * err;
  const c = Math.cos(side), s = Math.sin(side);
  const reach = fl.rangeM / mpp / dist;
  const ex = pa.x + (dx * c - dy * s) * reach;
  const ey = pa.y + (dx * s + dy * c) * reach;
  const tan = Math.tan(elev);
  const ground = groundAt(fl.rangeM, tan);
  const stop = g ? firstStrike(g, pa.x, pa.y, ex, ey, tan, fl.rangeM, ground) : ground;
  const k = fx.arrows.addLoose(kind, f.team === 'PLAYER' ? 0 : 1, pa.x, pa.y, ex, ey, ti, particles[to].slot,
    fl.seconds * 1000, fl.apexM / mpp, stop, lowAt(fl.rangeM, tan), stop < ground);
  inbound[ti]++;
  if (f.defId === 'vampire_marksman') fx.arrows.skin[k] = 1;
};

export const emitVolleys = (
  formations: Formation[],
  particles: BattleParticle[],
  visuals: StackVisual[],
  engaged: Int32Array,
  fx: BattleEffects,
  inbound: Int32Array,
  ms: number,
  /** Mass free walk (lib/battle/swarm.ts): where a man really stands; his soldier record is not kept up to date. */
  posOf?: (i: number, out: { x: number; y: number }) => void,
  /** Real shooting (`?fire=real`); null = the old volleys. */
  fire: FireEnv | null = null,
) => {
  if (ms <= 0) return;
  for (const f of formations) {
    const ti = f.live > 0 && f.state !== 'ROUTING' ? engaged[f.index] : -1;
    const live = ti >= 0 && formations[ti].live > 0;
    const shooter = live && f.role !== 'MELEE' && f.state === 'HOLDING';
    const monster = live && f.state === 'ENGAGED' && (f.defId.includes('dragon') || f.defId.includes('seraphim'));
    const mass = shooter && f.role === 'RANGED' && !monster;
    const kind = shotKindOf(f.defId);

    // Real shooting: archers and crossbowmen loose by themselves, not on a beat. A block that comes into range has
    // its arrows nocked, so half of it looses in a ragged first quarter second; after that each man shoots about
    // once in RELOAD_MS. (Cannon keep their slow beat below.)
    if (fire && f.role === 'RANGED') {
      if (!mass) { f.fireIdle = Math.min(RELOAD_MS, (f.fireIdle ?? RELOAD_MS) + ms); f.fireDebt = 0; }
      else if (kind !== SHELL) {
        let debt = (f.fireDebt ?? 0) + (f.live * ms) / RELOAD_MS;
        const idle = f.fireIdle ?? RELOAD_MS;
        if (idle > 0) { debt += f.live * 0.5 * (idle / RELOAD_MS); f.fireIdle = 0; }
        const now = Math.min(Math.floor(debt), Math.ceil((f.live * ms) / 500) + 1);
        f.fireDebt = debt - now;
        for (let s = 0; s < now; s++) looseShot(f, formations[ti], kind, particles, visuals, fx, inbound, fire, posOf);
        continue;
      }
    }

    if (!shooter && !monster) continue;
    f.volleyCooldown -= ms;
    if (f.volleyCooldown > 0) continue;
    f.volleyCooldown = mass ? 900 + Math.random() * 500 : 1200 + Math.random() * 600;

    if (mass) {
      // Archers, crossbows and cannon loose a volley whose size follows the army: 100 archers throw a
      // handful of arrows, 100,000 throw a sheet. Each arrow is aimed at one man of the target block.
      // No ceiling on a volley and none on what is in the air (Boris, 2026-12-07: "remove the arrow limit").
      const shots = Math.max(1, Math.round((kind === SHELL ? 0.25 : 0.6) * Math.sqrt(f.live)));
      const team = f.team === 'PLAYER' ? 0 : 1;
      for (let s = 0; s < shots; s++) {
        if (fire) { looseShot(f, formations[ti], kind, particles, visuals, fx, inbound, fire, posOf); continue; }
        const from = randomLiveDot(visuals[f.index], f.files);
        const to = randomLiveDot(visuals[ti], formations[ti].files);
        if (from < 0 || to < 0) break;
        const a = particles[from];
        const b = particles[to];
        if (posOf) { posOf(from, pa); posOf(to, pb); } else { pa.x = a.x; pa.y = a.y; pb.x = b.x; pb.y = b.y; }
        const k = fx.arrows.add(kind, team, pa.x, pa.y, pb.x, pb.y, ti, b.slot);
        inbound[ti]++;
        if (f.defId === 'vampire_marksman') fx.arrows.skin[k] = 1;
      }
      continue;
    }

    const shots = Math.min(24, Math.max(1, Math.ceil(f.live / 8)));
    for (let s = 0; s < shots; s++) {
      const from = randomLiveDot(visuals[f.index], f.files);
      const to = randomLiveDot(visuals[ti], formations[ti].files);
      if (from < 0 || to < 0) break;
      const a = particles[from];
      const b = particles[to];
      if (posOf) { posOf(from, pa); posOf(to, pb); } else { pa.x = a.x; pa.y = a.y; pb.x = b.x; pb.y = b.y; }
      const dist = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      // The cast starts where the caster is now: emitAttack reads the place from the soldier it is handed.
      if (dist > 0) emitAttack(fx, posOf ? { ...a, x: pa.x, y: pa.y } : a, pb.x, pb.y, dist);
    }
  }
};
