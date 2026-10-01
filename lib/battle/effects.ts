import type { BattleParticle, Beam, BreathParticle, Explosion, GoreParticle, Projectile } from './types';

export interface BattleEffects {
  gore: GoreParticle[];
  projectiles: Projectile[];
  beams: Beam[];
  explosions: Explosion[];
  breath: BreathParticle[];
  shake: number;
}

export const createEffects = (): BattleEffects => ({
  gore: [], projectiles: [], beams: [], explosions: [], breath: [], shake: 0,
});

const hasLife = (e: { life: number }) => e.life > 0;

/** Remove dead entries without allocating a new array; keep only the newest `max`. */
export const compactInPlace = <T>(items: T[], keep: (item: T) => boolean, max: number) => {
  let w = 0;
  for (let r = 0; r < items.length; r++) {
    const item = items[r];
    if (keep(item)) items[w++] = item;
  }
  items.length = w;
  if (items.length > max) items.splice(0, items.length - max);
};

/** One attack's visual. Moved verbatim from BattleCanvas "E. COMBAT ACTIONS". */
export const emitAttack = (fx: BattleEffects, p: BattleParticle, tx: number, ty: number, dist: number) => {
  if (p.defId.includes('dragon')) {
    const angle = Math.atan2(ty - p.y, tx - p.x);
    const breathColor = p.defId.includes('dracolich') ? '#7e22ce' : '#84cc16';
    fx.shake += 1.5;
    for (let i = 0; i < 12; i++) {
      const spread = (Math.random() - 0.5) * 0.5;
      const speed = 3 + Math.random() * 2;
      fx.breath.push({
        x: p.x, y: p.y,
        vx: Math.cos(angle + spread) * speed,
        vy: Math.sin(angle + spread) * speed,
        life: 1.0, maxLife: 1.0, color: breathColor, size: 3 + Math.random() * 4,
      });
    }
  } else if (p.defId.includes('seraphim') && dist < 30) {
    fx.shake += 2;
    fx.explosions.push({ x: (p.x + tx) / 2, y: (p.y + ty) / 2, radius: 5, maxRadius: 40, color: '#fbbf24', life: 1.0, type: 'FLASH' });
  } else if (p.defId.includes('bombard')) {
    fx.shake += 0.5;
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 6, vy: (ty - p.y) / dist * 6, life: Math.max(6, dist / 6), color: '#1f2937', size: 3, explodeOnImpact: true, history: [] });
  } else if (p.role === 'RANGED') {
    fx.projectiles.push({ x: p.x, y: p.y, vx: (tx - p.x) / dist * 12, vy: (ty - p.y) / dist * 12, life: Math.max(4, dist / 12), color: '#e5e5e5', size: 0.4, explodeOnImpact: false, history: [] });
  } else if (p.role === 'MAGIC') {
    fx.beams.push({ x1: p.x, y1: p.y, x2: tx, y2: ty, color: p.team === 'PLAYER' ? '#a855f7' : '#fbbf24', life: 1.0, width: 1.5 });
    fx.explosions.push({ x: tx, y: ty, radius: 2, maxRadius: 15, color: p.team === 'PLAYER' ? '#d8b4fe' : '#fcd34d', life: 1.0, type: 'RING' });
  }
};

/** Advance and draw all effects. timeScale 0 = paused (draw frozen). */
export const updateAndDrawEffects = (ctx: CanvasRenderingContext2D, fx: BattleEffects, timeScale: number, maxEffects: number) => {
  for (const b of fx.breath) {
    b.x += b.vx * timeScale;
    b.y += b.vy * timeScale;
    b.life -= 0.04 * timeScale;
    b.size += 0.1 * timeScale;
    ctx.globalAlpha = Math.max(0, b.life * 0.6);
    ctx.fillStyle = b.color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.breath, hasLife, maxEffects);

  for (const ex of fx.explosions) {
    ex.life -= 0.05 * timeScale;
    ex.radius = ex.maxRadius * (1 - ex.life);
    ctx.globalAlpha = Math.max(0, ex.life);
    ctx.beginPath();
    ctx.arc(ex.x, ex.y, Math.max(0, ex.radius), 0, Math.PI * 2);
    if (ex.type === 'RING') {
      ctx.strokeStyle = ex.color;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = ex.color;
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.explosions, hasLife, maxEffects);

  for (const proj of fx.projectiles) {
    proj.x += proj.vx * timeScale;
    proj.y += proj.vy * timeScale;
    proj.life -= timeScale;
    if (timeScale > 0) {
      proj.history.push({ x: proj.x, y: proj.y });
      if (proj.history.length > 5) proj.history.shift();
    }
    if (proj.life <= 0 && proj.explodeOnImpact) {
      fx.shake += 3;
      fx.explosions.push({ x: proj.x, y: proj.y, radius: 5, maxRadius: 30, color: '#ea580c', life: 1.0, type: 'CLOUD' });
      fx.explosions.push({ x: proj.x, y: proj.y, radius: 5, maxRadius: 20, color: '#4b5563', life: 0.8, type: 'CLOUD' });
    }
    if (proj.history.length > 1) {
      ctx.beginPath();
      ctx.moveTo(proj.history[0].x, proj.history[0].y);
      for (let i = 1; i < proj.history.length; i++) ctx.lineTo(proj.history[i].x, proj.history[i].y);
      ctx.strokeStyle = proj.color;
      ctx.lineWidth = 1;
      ctx.globalAlpha = 0.5;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = proj.color;
    ctx.beginPath();
    ctx.arc(proj.x, proj.y, proj.size, 0, Math.PI * 2);
    ctx.fill();
  }
  compactInPlace(fx.projectiles, hasLife, maxEffects);

  for (const beam of fx.beams) {
    beam.life -= 0.05 * timeScale;
    ctx.beginPath();
    ctx.moveTo(beam.x1, beam.y1);
    ctx.lineTo(beam.x2, beam.y2);
    ctx.strokeStyle = beam.color;
    ctx.lineWidth = Math.max(0, beam.width * beam.life);
    ctx.globalAlpha = Math.max(0, beam.life);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.beams, hasLife, maxEffects);

  for (const g of fx.gore) {
    g.x += g.vx * timeScale;
    g.y += g.vy * timeScale;
    g.life -= 0.02 * timeScale;
    ctx.fillStyle = g.color;
    ctx.globalAlpha = Math.max(0, g.life);
    ctx.fillRect(g.x, g.y, 2, 2);
  }
  ctx.globalAlpha = 1;
  compactInPlace(fx.gore, hasLife, maxEffects);
};
