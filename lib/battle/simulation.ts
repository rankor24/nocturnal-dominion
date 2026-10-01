import { BattleEffects, emitAttack } from './effects';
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

export const emitVolleys = (
  formations: Formation[],
  particles: BattleParticle[],
  visuals: StackVisual[],
  engaged: Int32Array,
  fx: BattleEffects,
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
    f.volleyCooldown = 1200 + Math.random() * 600;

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
