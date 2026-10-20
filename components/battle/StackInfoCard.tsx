import React from 'react';
import { CloseButton } from '../ui/CloseButton';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { calculateStackStats } from '../../lib/armyUtils';
import { FieldSize, isFrontRank } from '../../lib/battle/deploy';
import { likelyTarget } from '../../lib/battle/resolve';
import { getUnitRole } from '../../lib/battle/roles';

interface Props {
    uid: string;
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    positions: Record<string, { x: number; y: number }>;
    /** The battle's field on the map (positions are normalised to it). */
    field?: FieldSize;
    onClose: () => void;
}

export const StackInfoCard = ({ uid, playerArmy, enemyArmy, positions, field, onClose }: Props) => {
    const isPlayer = playerArmy.some(s => s.uid === uid);
    const army = isPlayer ? playerArmy : enemyArmy;
    const stack = army.find(s => s.uid === uid);
    const def = stack ? UNIT_DEFINITIONS[stack.defId] : undefined;
    if (!stack || !def) return null;

    const side = isPlayer ? 'PLAYER' : 'ENEMY';
    const stats = calculateStackStats(stack, army);
    const foe = likelyTarget(stack, side, isPlayer ? enemyArmy : playerArmy, positions);
    const foeName = foe ? UNIT_DEFINITIONS[foe.defId]?.name : null;

    return (
        <div className="absolute left-2 bottom-24 z-30 w-72 max-w-[calc(100vw-1rem)] bg-black/90 border border-void-700 rounded p-3 text-xs text-gray-300 pointer-events-auto">
            <div className="flex justify-between items-start">
                <div>
                    <div className="font-gothic text-base text-white">{def.name}</div>
                    <div className="text-gray-500">{stack.count.toLocaleString()} · {getUnitRole(stack.defId)} · {isFrontRank(side, positions[uid], field) ? 'Front rank' : 'Rear rank'}</div>
                </div>
                <CloseButton onClick={onClose} className="-mt-1 -mr-1" />
            </div>
            <div className="grid grid-cols-3 gap-1 mt-2 font-mono text-center">
                <div>DMG<br /><span className="text-white">{def.baseStats.damage}</span></div>
                <div>HP<br /><span className="text-white">{def.baseStats.hp}</span></div>
                <div>DEF<br /><span className="text-white">{Math.round(stats.defense)}</span></div>
            </div>
            {stats.activeSynergies.length > 0 && (
                <div className="mt-2 text-purple-300">{stats.activeSynergies.join(' · ')}</div>
            )}
            {foeName && <div className="mt-2 text-red-400">Likely opponent: {foeName}</div>}
            <div className="mt-2 text-gray-500 italic">{def.description}</div>
        </div>
    );
};
