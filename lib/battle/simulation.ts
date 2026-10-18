import { ARROW, BattleEffects, BOLT, emitAttack, ProjectileKind, SHELL } from './effects';
import { Formation, slotPosition } from './formations';
import { randomLiveDot, StackVisual } from './deaths';
import type { BattleParticle } from './types';

const slot = { x: 0, y: 0 };

export const stepDots = (particles: BattleParticle[], formations: Formation[], ms: number) => {
  if (ms <= 0) return;
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    if (p.dead) continue;
    const f = formations[p.stackIndex];
    slotPosition(f, p.slot, slot);

    if (f.state === 'ROUTING') {
      // Ranks dissolve: every dot runs on its own after the fleeing block.
      p.vx = (p.vx + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
      p.vy = (p.vy + (Math.random() - 0.5) * 0.02 * ms) * 0.96;
      p.x += (slot.x - p.x) * 0.002 * ms + p.vx;
      p.y += (slot.y - p.y) * 0.002 * ms + p.vy;
      continue;
    }

    let tx = slot.x;
    let ty = slot.y;
    // The front two ranks of an engaged melee block churn at the face: the clash line.
    if (f.state === 'ENGAGED' && p.slot < f.files * 2) {
      tx += (Math.random() - 0.5) * f.gap * 0.9 + f.fx * f.gap * 0.4;
      ty += (Math.random() - 0.5) * f.gap * 0.9 + f.fy * f.gap * 0.4;
    }
    const k = Math.min(1, (0.004 + 0.012 * f.discipline) * ms);
    p.x += (tx - p.x) * k;
    p.y += (ty - p.y) * k;
  }
};

/** Casualties one arrow (or shell) can deliver where it lands; also what the kill queue holds back for it. */
export const KILLS_PER_ARROW = 12;
export const KILLS_PER_SHELL = 40;

const isBolt = (defId: string) =>
  defId.includes('crossbow') || defId.includes('arbalest') || defId.includes('marksman') || defId.includes('hunter');

export const emitVolleys = (
  formations: Formation[],
  particles: BattleParticle[],
  visuals: StackVisual[],
  engaged: Int32Array,
  fx: BattleEffects,
  inbound: Int32Array,
  ms: number,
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
      const want = Math.min(400, Math.max(1, Math.round((shell ? 0.25 : 0.6) * Math.sqrt(f.live))));
      const shots = Math.min(want, fx.arrows.free);
      const team = f.team === 'PLAYER' ? 0 : 1;
      for (let s = 0; s < shots; s++) {
        const from = randomLiveDot(visuals[f.index], f.files);
        const to = randomLiveDot(visuals[ti], formations[ti].files);
        if (from < 0 || to < 0) break;
        const a = particles[from];
        const b = particles[to];
        if (fx.arrows.add(kind, team, a.x, a.y, b.x, b.y, ti, b.slot)) inbound[ti]++;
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
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      if (dist > 0) emitAttack(fx, a, b.x, b.y, dist);
    }
  }
};
