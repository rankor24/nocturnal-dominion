import React from 'react';
import { TabId } from './Dock';

/** Where each panel floats over the map on a wide screen (edges in px, or full CSS values). */
const WIDE: Partial<Record<TabId, React.CSSProperties>> = {
    TECH: { left: 40, right: 108, top: 8, bottom: 94 },
    // Centred with auto margins, not translateX(-50%): a lasting transform would trap the panel's pop-ups inside it.
    LAIR: { left: 0, right: 0, marginInline: 'auto', bottom: 100, width: 'min(960px, calc(100% - 140px))', maxHeight: 'calc(100% - 180px)' },
    // Bottom stops above the dock (it sits 20 px up, ~58 px tall) and the map's round buttons, like the other panels.
    ARMY: { left: 12, right: 100, top: 12, bottom: 94 },
    COURT: { left: 92, right: 108, top: 16, bottom: 94 },
    MERC: { left: 92, right: 108, top: 16, bottom: 94 },
};

const TITLES: Record<TabId, string> = { MAP: 'Map', LAIR: 'Dominion', TECH: 'Library', ARMY: 'Army', COURT: 'Court', MERC: 'Mercenaries' };

/**
 * The window a section opens in. Wide screens: a dark panel floating over the map with a close mark.
 * Phones: a sheet sliding up from the bottom with the section's name.
 */
export const PanelFrame = ({ tab, wide, onClose, children }: { tab: TabId; wide: boolean; onClose: () => void; children: React.ReactNode }) => {
    if (wide) {
        return (
            <div
                role="region"
                aria-label={TITLES[tab]}
                className="absolute z-[420] flex flex-col overflow-hidden rounded-lg border border-[rgba(160,40,40,.32)] bg-[rgba(6,2,2,.96)] shadow-[0_0_50px_rgba(0,0,0,.7)] animate-in fade-in slide-in-from-bottom-5 duration-200"
                style={WIDE[tab]}
            >
                <div className="flex-none flex items-center gap-3 pl-3 pr-2 py-1.5 border-b border-[rgba(160,40,40,.2)]">
                    <button onClick={onClose} aria-label="Close" title="Back to map (Esc)" className="w-8 h-8 bg-transparent border-0 cursor-pointer text-xl text-parch-400 hover:text-red-200 transition-colors">✕</button>
                </div>
                <div className="flex-1 min-h-0 flex flex-col relative">{children}</div>
            </div>
        );
    }
    return (
        <div
            role="region"
            aria-label={TITLES[tab]}
            className="absolute left-0 right-0 bottom-0 z-[420] flex flex-col overflow-hidden rounded-t-[14px] border-t border-[rgba(160,40,40,.32)] bg-[rgba(6,2,2,.97)] shadow-[0_-20px_50px_rgba(0,0,0,.7)]"
            style={{ height: tab === 'LAIR' ? 'auto' : '72%', maxHeight: '72%', animation: 'slideUp .28s ease-out' }}
        >
            <div className="flex-none flex items-center gap-2.5 pl-3.5 pr-2 py-1.5 border-b border-[rgba(160,40,40,.2)]">
                <div className="flex-1 font-pirata text-xl text-parch-50 tracking-[.03em]">{TITLES[tab]}</div>
                <button onClick={onClose} aria-label="Back to map" title="Back to map" className="w-11 h-9 bg-transparent border-0 cursor-pointer text-xl text-parch-400 hover:text-red-200">✕</button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col relative">{children}</div>
        </div>
    );
};
