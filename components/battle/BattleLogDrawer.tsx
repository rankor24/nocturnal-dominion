import React, { useEffect, useRef } from 'react';
import { CloseButton } from '../ui/CloseButton';
import type { CombatLogEntry } from '../../lib/battle/types';

const TONE: Record<CombatLogEntry['type'], string> = {
    damage: 'text-gray-400',
    death: 'text-red-400',
    heal: 'text-green-400',
    info: 'text-yellow-500',
};

export const BattleLogDrawer = ({ logs, onClose }: { logs: CombatLogEntry[]; onClose: () => void }) => {
    const endRef = useRef<HTMLDivElement>(null);
    useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [logs]);

    return (
        // Phones: a short sheet above the controls so the battlefield stays visible. Wider screens: side panel.
        <div className="absolute z-30 left-2 right-2 bottom-32 h-[36%] sm:left-auto sm:right-2 sm:top-24 sm:bottom-24 sm:h-auto sm:w-80 bg-black/85 border border-void-700 rounded backdrop-blur-md flex flex-col animate-in fade-in duration-200">
            <div className="flex justify-between items-center px-3 py-2 border-b border-void-700">
                <span className="text-xs uppercase tracking-widest text-gray-400">War Chronicle</span>
                <CloseButton onClick={onClose} className="-my-1 -mr-2" />
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar px-3 py-2 space-y-1 font-mono text-[11px]">
                {logs.map((l, i) => (
                    <div key={i} className={TONE[l.type]}>{l.message}</div>
                ))}
                <div ref={endRef} />
            </div>
        </div>
    );
};
