import React from 'react';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';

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

    return (
        <div className={`w-56 max-w-[46vw] pointer-events-auto ${align === 'right' ? 'text-right' : ''}`}>
            <div className="text-xs font-bold uppercase" style={{ color }}>{title}</div>
            <div className="text-lg sm:text-xl font-gothic text-white leading-tight">{total.toLocaleString()} Units</div>
            <div className="mt-1 text-[10px] uppercase tracking-widest text-gray-500">
                {`Morale ${Math.round(morale)}%`}
            </div>
            <div className="h-1 bg-void-800 rounded mt-0.5">
                <div className="h-1 rounded transition-all duration-300" style={{ width: `${Math.max(0, Math.min(100, morale))}%`, background: color }} />
            </div>
            {/* Phones: about three rows, scroll for the rest, so the panel does not cover the field */}
            <div className="mt-2 space-y-1 max-h-[4.5rem] sm:max-h-40 overflow-y-auto no-scrollbar">
                {initial.map(start => {
                    // A stack cut into pieces for the battle (uid "<stack>#<n>") is shown as one row.
                    const now = current.reduce((a, s) => a + (s.uid.split('#')[0] === start.uid ? s.count : 0), 0);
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
