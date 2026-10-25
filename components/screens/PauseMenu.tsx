import React from 'react';
import { useTitleArt } from '../ui/kit';
import { useUiStore } from '../../store/uiStore';
import { formatAgo } from '../../lib/saves';

/** "The Night Pauses": the one menu behind the header's menu button (and Esc when nothing else is open). */
export const PauseMenu = ({ onResume, onQuicksave, onSave, onLoad, onSettings, onGrimoire, onQuit }: {
    onResume: () => void; onQuicksave: () => void; onSave: () => void; onLoad: () => void; onSettings: () => void; onGrimoire: () => void; onQuit: () => void;
}) => {
    const art = useTitleArt();
    const savedAt = useUiStore(s => s.savedAt);
    const items: [string, string, () => void][] = [
        ['Quicksave', 'F5', onQuicksave],
        ['Save game', '', onSave],
        ['Load game', 'F9', onLoad],
        ['Settings', '', onSettings],
        ['Grimoire', '', onGrimoire],
    ];
    return (
        <div
            className="fixed inset-0 z-[2000] flex items-center justify-center p-6 animate-in fade-in duration-200"
            style={{ background: `radial-gradient(ellipse at center,rgba(20,4,4,.55),rgba(0,0,0,.94) 70%), url('${art}') 64% center/cover` }}
            onClick={onResume}
        >
            <div role="dialog" aria-modal="true" aria-label="Menu" className="w-full max-w-[300px] flex flex-col items-center" onClick={e => e.stopPropagation()}>
                <h2 className="m-0 font-pirata font-normal text-[38px] leading-none text-red-600 tracking-[.03em] [text-shadow:0_0_16px_rgba(220,38,38,.5),0_2px_4px_#000]">The Night Pauses</h2>
                <div className="mt-2 text-[11px] text-parch-400 tracking-[.08em]">{savedAt ? `Saved ${formatAgo(savedAt).toLowerCase()}` : 'Autosave is on'}</div>
                <div className="w-full h-px my-5 mb-3" style={{ background: 'linear-gradient(90deg,transparent,rgba(160,40,40,.6),transparent)' }} />
                <button onClick={onResume} className="nd-link text-[28px] text-white h-[46px]">Resume</button>
                {items.map(([label, key, go]) => (
                    <button key={label} onClick={go} title={key || undefined} className="nd-link text-xl h-11 sm:h-9 text-parch-100">{label}</button>
                ))}
                <div className="w-full h-px mt-3 mb-2" style={{ background: 'linear-gradient(90deg,transparent,rgba(160,40,40,.6),transparent)' }} />
                <button onClick={onQuit} className="nd-link text-lg h-11 sm:h-9 text-parch-400">Quit to title</button>
            </div>
        </div>
    );
};
