import { BattleParticle } from './types';

export interface BattleParticleIndex {
  byStackId: Map<string, number[]>;
}

export const applyStackLoss = (
  particles: BattleParticle[],
  particleIndices: number[],
  lossRatio: number,
  onDeath: (particle: BattleParticle) => void,
) => {
  const killTarget = Math.ceil(particleIndices.length * lossRatio);
  let killed = 0;
  const startOffset = particleIndices.length > 0 ? Math.floor(Math.random() * particleIndices.length) : 0;

  for (let step = 0; step < particleIndices.length && killed < killTarget; step++) {
    const index = particleIndices[(startOffset + step) % particleIndices.length];
    const particle = particles[index];
    if (!particle || particle.dead) continue;
    particle.dead = true;
    onDeath(particle);
    killed++;
  }
};
