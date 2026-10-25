import React from 'react';
import { formatResource, resourceName } from '../../lib/resourceUtils';
import { useEscape } from '../../hooks/useEscape';

interface OfflineModalProps {
    report: string;
    onClose: () => void;
}

/** The report is written by the game as text ("+13277244 BLOOD"); the numbers and names are tidied for reading here. */
const tidy = (line: string) => {
    const m = /^\+(\d+) ([A-Z_]+)$/.exec(line.trim());
    return m ? `+${formatResource(Number(m[1]))} ${resourceName(m[2])}` : line;
};

export const OfflineModal = ({ report, onClose }: OfflineModalProps) => {
    useEscape(onClose);
    return (
        <div className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-300">
            <div role="dialog" aria-modal="true" aria-label="The Long Night Ends" className="bg-void-900 border border-red-900 p-6 rounded-lg max-w-sm w-full max-h-[calc(100dvh-3rem)] flex flex-col text-center shadow-[0_0_30px_rgba(220,38,38,0.3)]">
                <h2 className="font-gothic font-normal text-2xl text-red-500 mb-4">The Long Night Ends</h2>
                <div className="text-gray-300 whitespace-pre-wrap mb-6 font-mono text-sm leading-5 overflow-y-auto custom-scrollbar min-h-0">{report.split('\n').map(tidy).join('\n')}</div>
                <button onClick={onClose} className="nd-btn-primary w-full flex-none py-2 text-sm">AWAKEN</button>
            </div>
        </div>
    );
};
