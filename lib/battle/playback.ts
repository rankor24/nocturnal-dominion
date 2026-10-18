import type { ArmyStack } from '../../types';
import { RULES } from './rules';
import type { BattleTimeline, Engagement, StackFrame, Team } from './types';

/**
 * Whole fight at 1×: a fixed RULES.tickMs per tick, no clamp. An overwhelming army
 * finishes in a blink; an even grind takes as long as it really takes.
 */
export const battleDuration = (timeline: BattleTimeline): number =>
    Math.max(RULES.tickMs, (timeline.frames.length - 1) * RULES.tickMs);

/** Blend two tick snapshots so counts fall smoothly — one continuous fight, no steps. */
export const blendArmy = (initial: ArmyStack[], a: StackFrame[], b: StackFrame[], t: number): ArmyStack[] =>
    initial.map(s => {
        const fa = a.find(fr => fr.uid === s.uid);
        const fb = b.find(fr => fr.uid === s.uid) ?? fa;
        if (!fa || !fb) return s;
        return {
            ...s,
            count: Math.round(fa.count + (fb.count - fa.count) * t),
            totalHp: fa.totalHp + (fb.totalHp - fa.totalHp) * t,
        };
    });

export interface PlaybackSample {
    /** Last timeline frame reached. */
    frameIndex: number;
    player: ArmyStack[];
    enemy: ArmyStack[];
    engagements: Engagement[];
    morale: Record<Team, number>;
    /** The playback clock has run past the last frame. */
    done: boolean;
}

/** Where the fight stands `elapsedMs` into it. Shared by the store and the stress page. */
export const sampleTimeline = (
    timeline: BattleTimeline,
    elapsedMs: number,
    initialPlayer: ArmyStack[],
    initialEnemy: ArmyStack[],
): PlaybackSample => {
    const { frames } = timeline;
    const position = (elapsedMs / battleDuration(timeline)) * (frames.length - 1);
    if (position >= frames.length - 1) {
        const last = frames[frames.length - 1];
        return { frameIndex: frames.length - 1, player: initialPlayer, enemy: initialEnemy, engagements: [], morale: last.morale, done: true };
    }
    const i = Math.floor(position);
    const t = position - i;
    const a = frames[i];
    const b = frames[i + 1];
    return {
        frameIndex: i,
        player: blendArmy(initialPlayer, a.player, b.player, t),
        enemy: blendArmy(initialEnemy, a.enemy, b.enemy, t),
        engagements: a.engagements,
        morale: {
            PLAYER: a.morale.PLAYER + (b.morale.PLAYER - a.morale.PLAYER) * t,
            ENEMY: a.morale.ENEMY + (b.morale.ENEMY - a.morale.ENEMY) * t,
        },
        done: false,
    };
};
