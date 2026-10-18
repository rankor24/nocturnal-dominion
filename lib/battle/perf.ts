export interface BattlePerfFrame {
  frameMs: number;
  simMs: number;
  renderMs: number;
  effectsMs: number;
  activeParticles: number;
  deadParticles: number;
  effects: number;
  /** Real time since the previous frame (what the player feels as fps). */
  intervalMs?: number;
}

const EMPTY_FRAME: BattlePerfFrame = {
  frameMs: 0,
  simMs: 0,
  renderMs: 0,
  effectsMs: 0,
  activeParticles: 0,
  deadParticles: 0,
  effects: 0,
};

export class BattlePerfTracker {
  private frames: BattlePerfFrame[] = [];
  private readonly maxFrames = 90;

  push(frame: BattlePerfFrame) {
    this.frames.push(frame);
    if (this.frames.length > this.maxFrames) this.frames.shift();
  }

  average(): BattlePerfFrame {
    if (this.frames.length === 0) return { ...EMPTY_FRAME };

    const total = this.frames.reduce((acc, frame) => ({
      frameMs: acc.frameMs + frame.frameMs,
      simMs: acc.simMs + frame.simMs,
      renderMs: acc.renderMs + frame.renderMs,
      effectsMs: acc.effectsMs + frame.effectsMs,
      activeParticles: acc.activeParticles + frame.activeParticles,
      deadParticles: acc.deadParticles + frame.deadParticles,
      effects: acc.effects + frame.effects,
    }), { ...EMPTY_FRAME });

    const count = this.frames.length;
    return {
      frameMs: total.frameMs / count,
      simMs: total.simMs / count,
      renderMs: total.renderMs / count,
      effectsMs: total.effectsMs / count,
      activeParticles: Math.round(total.activeParticles / count),
      deadParticles: Math.round(total.deadParticles / count),
      effects: Math.round(total.effects / count),
    };
  }
}

export const drawPerfOverlay = (ctx: CanvasRenderingContext2D, perf: BattlePerfFrame) => {
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(8, 8, 205, 108);
  ctx.fillStyle = '#d1d5db';
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`Frame: ${perf.frameMs.toFixed(1)}ms`, 16, 28);
  ctx.fillText(`Sim: ${perf.simMs.toFixed(1)}ms`, 16, 44);
  ctx.fillText(`Render: ${perf.renderMs.toFixed(1)}ms`, 16, 60);
  ctx.fillText(`Effects: ${perf.effectsMs.toFixed(1)}ms`, 16, 76);
  ctx.fillText(`Active: ${perf.activeParticles}`, 16, 92);
  ctx.fillText(`FX: ${perf.effects}`, 16, 108);
};
