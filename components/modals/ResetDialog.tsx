import React from 'react';
import { useEscape } from '../../hooks/useEscape';

/** "End This Dominion?": the last question before everything is wiped. */
export const ResetDialog = ({ onCancel, onReset }: { onCancel: () => void; onReset: () => void }) => {
    useEscape(onCancel);
    return (
        <div className="fixed inset-0 z-[2600] bg-black/90 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-300" onClick={onCancel}>
            <div role="alertdialog" aria-modal="true" aria-label="End this dominion" onClick={e => e.stopPropagation()} className="bg-void-900 border border-red-900 p-6 rounded-lg max-w-sm w-full text-center shadow-[0_0_30px_rgba(220,38,38,0.3)]">
                <h2 className="font-gothic font-normal text-2xl text-red-500 mb-4">End This Dominion?</h2>
                <p className="text-gray-400 text-sm leading-5 mb-6">
                    Are you sure you wish to abandon this timeline? All progress, territories, and armies will be lost forever. Your save slots are kept.
                </p>
                <div className="flex gap-4">
                    <button onClick={onCancel} className="nd-btn flex-1 py-2.5 text-sm">Cancel</button>
                    <button onClick={onReset} className="nd-btn-primary flex-1 py-2.5 text-sm">RESET</button>
                </div>
            </div>
        </div>
    );
};
