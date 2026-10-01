import React from 'react';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { isFearless } from '../../lib/battle/rules';

interface Props {
    title: string;
    color: string;
    initial: ArmyStack[];
    current: ArmyStack[];
    morale: number;
    align: 'left' | 'right';
}

export const ArmyStrengthPanel = ({ title, color, initial, current, morale, align }: Props) => {
    const total = current.reduce((a, s) => a + Math.max(0, s.count), 0);
    const fearless = initial.length > 0 && initial.every(isFearless);

    return (
        <div className={`w-56 max-w-[45vw] pointer-events-auto ${align === 'right' ? 'text-right' : ''}`}>
            <div className="text-xs font-bold uppercase" style={{ color }}>{title}</div>
            <div className="text-xl font-gothic text-white">{total.toLocaleString()} Units</div>
            <div className="mt-1 text-[10px] uppercase tracking-widest text-gray-500">
                {fearless ? 'Fearless' : `Morale ${Math.round(morale)}%`}
            </div>
            {!fearless && (
                <div className="h-1 bg-gray-800 rounded mt-0.5">
                    <div className="h-1 rounded transition-all duration-300" style={{ width: `${Math.max(0, Math.min(100, morale))}%`, background: color }} />
                </div>
            )}
            <div className="mt-2 space-y-1 max-h-40 overflow-y-auto">
                {initial.map(start => {
                    const now = current.find(s => s.uid === start.uid)?.count ?? 0;
                    const share = start.count > 0 ? Math.max(0, now) / start.count : 0;
                    return (
                        <div key={start.uid} className={`text-[10px] ${now <= 0 ? 'opacity-40 line-through' : ''}`}>
                            <div className="flex justify-between gap-2 text-gray-300">
                                <span className="truncate">{UNIT_DEFINITIONS[start.defId]?.name ?? start.defId}</span>
                                <span className="font-mono">{Math.max(0, now).toLocaleString()}</span>
                            </div>
                            <div className="h-0.5 bg-gray-800">
                                <div className="h-0.5 transition-all duration-300" style={{ width: `${share * 100}%`, background: color }} />
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
