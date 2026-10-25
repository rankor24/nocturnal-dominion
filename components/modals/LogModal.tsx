import React from 'react';
import { useGameStore } from '../../store/gameStore';
import { GiBleedingEye } from '../../lib/icons';
import { CloseButton } from '../ui/CloseButton';
import { useEscape } from '../../hooks/useEscape';

interface LogModalProps {
    onClose: () => void;
}

const TYPE_COLOR: Record<string, string> = { Request: 'text-blue-400', Error: 'text-red-500', Response: 'text-green-400' };

/** The Grimoire: the game's system log. */
export const LogModal = ({ onClose }: LogModalProps) => {
    const logs = useGameStore(s => s.logs);
    useEscape(onClose);

    return (
        <div className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200" onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="Forbidden Knowledge" onClick={e => e.stopPropagation()} className="bg-void-900 w-full max-w-4xl h-[80dvh] border border-void-700 rounded-lg flex flex-col shadow-2xl font-mono text-xs overflow-hidden">
                <div className="flex justify-between items-center pl-3 pr-1 py-1 border-b border-void-700 bg-void-900 font-sans">
                    <h3 className="m-0 text-red-500 font-bold uppercase tracking-[.05em] flex items-center gap-2 text-base"><GiBleedingEye /> Forbidden Knowledge</h3>
                    <CloseButton onClick={onClose} />
                </div>
                <div className="flex-1 overflow-auto custom-scrollbar p-4 space-y-4">
                    {logs.length === 0 && <div className="text-gray-500 italic text-center mt-10">The grimoire is empty...</div>}
                    {logs.map(log => (
                        <div key={log.id} className="border-l-2 border-void-700 pl-3 py-1 hover:border-red-900 transition-colors">
                            <div className="flex gap-2 mb-1">
                                <span className="text-gray-500">[{new Date(log.timestamp).toLocaleTimeString()}]</span>
                                <span className={`font-bold uppercase ${TYPE_COLOR[log.type] ?? 'text-green-400'}`}>{log.type}</span>
                                <span className="text-gray-300">:: {log.action}</span>
                            </div>
                            <div className="bg-black/50 p-2 rounded overflow-x-auto text-gray-400 whitespace-pre-wrap max-h-40 custom-scrollbar">
                                {JSON.stringify(log.data, null, 2)}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
};
