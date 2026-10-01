import React, { useEffect, useRef } from 'react';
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
        <div className="absolute top-24 bottom-24 right-2 z-30 w-80 max-w-[calc(100vw-1rem)] bg-black/85 border border-void-700 rounded backdrop-blur-md flex flex-col">
            <div className="flex justify-between items-center px-3 py-2 border-b border-void-700">
                <span className="text-xs uppercase tracking-widest text-gray-400">War Chronicle</span>
                <button onClick={onClose} className="text-gray-500 hover:text-white text-sm">✕</button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1 font-mono text-[11px]">
                {logs.map((l, i) => (
                    <div key={i} className={TONE[l.type]}>{l.message}</div>
                ))}
                <div ref={endRef} />
            </div>
        </div>
    );
};
