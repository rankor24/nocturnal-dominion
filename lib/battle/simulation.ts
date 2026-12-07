import { ARROW, BattleEffects, BOLT, emitAttack, ProjectileKind, SHELL } from './effects';
import type { Formation } from './formations';
import { randomLiveDot, StackVisual } from './deaths';
import type { BattleParticle } from './types';

/** Casualties one arrow (or shell) can deliver where it lands; also what the kill queue holds back for it. */
export const KILLS_PER_ARROW = 12;
export const KILLS_PER_SHELL = 40;

const isBolt = (defId: string) =>
  defId.includes('crossbow') || defId.includes('arbalest') || defId.includes('marksman') || defId.includes('hunter');

/** Scratch for emitVolleys. */
const pa = { x: 0, y: 0 }, pb = { x: 0, y: 0 };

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
) => {
  if (ms <= 0) return;
  for (const f of formations) {
    if (f.live <= 0 || f.state === 'ROUTING') continue;
    const ti = engaged[f.index];
    if (ti < 0 || formations[ti].live <= 0) continue;
    const shooter = f.role !== 'MELEE' && f.state === 'HOLDING';
    const monster = f.state === 'ENGAGED' && (f.defId.includes('dragon') || f.defId.includes('seraphim'));
    if (!shooter && !monster) continue;
    f.volleyCooldown -= ms;
    if (f.volleyCooldown > 0) continue;
    const mass = f.role === 'RANGED' && !monster;
    f.volleyCooldown = mass ? 900 + Math.random() * 500 : 1200 + Math.random() * 600;

    if (mass) {
      // Archers, crossbows and cannon loose a volley whose size follows the army: 100 archers throw a
      // handful of arrows, 100,000 throw a sheet. Each arrow is aimed at one man of the target block.
      const shell = f.defId.includes('bombard');
      const kind: ProjectileKind = shell ? SHELL : isBolt(f.defId) ? BOLT : ARROW;
      // No ceiling on a volley and none on what is in the air (Boris, 2026-12-07: "remove the arrow limit").
      const shots = Math.max(1, Math.round((shell ? 0.25 : 0.6) * Math.sqrt(f.live)));
      const team = f.team === 'PLAYER' ? 0 : 1;
      for (let s = 0; s < shots; s++) {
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
