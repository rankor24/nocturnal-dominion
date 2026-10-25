import React from 'react';
import { GiCastle, GiBatWing, GiCrownCoin, GiRadarSweep, GiScrollUnfurled, GiSwordsEmblem } from '../../lib/icons';

export type TabId = 'MAP' | 'LAIR' | 'TECH' | 'ARMY' | 'COURT' | 'MERC';

export interface TabDef { id: TabId; label: string; Icon: any; gold?: boolean }

/** Order on a wide screen (Map first, the others float over it) and on a phone (Map last, as before). */
export const tabsFor = (wide: boolean, mercs: boolean): TabDef[] => {
    const map: TabDef = { id: 'MAP', label: 'Map', Icon: GiRadarSweep };
    const rest: TabDef[] = [
        { id: 'LAIR', label: 'Dominion', Icon: GiCastle },
        { id: 'TECH', label: 'Library', Icon: GiScrollUnfurled },
        { id: 'ARMY', label: 'Army', Icon: GiBatWing },
        ...(mercs ? [{ id: 'MERC' as TabId, label: 'Mercs', Icon: GiSwordsEmblem, gold: true }] : []),
        { id: 'COURT', label: 'Court', Icon: GiCrownCoin },
    ];
    return wide ? [map, ...rest] : [...rest, map];
};

/** Floating dock at the bottom centre of a wide screen: Map, Dominion, Library, Army, Court. */
export const Dock = ({ tabs, active, onPick }: { tabs: TabDef[]; active: TabId; onPick: (t: TabId) => void }) => (
    <nav aria-label="Sections" className="absolute bottom-5 left-1/2 -translate-x-1/2 z-[450] flex gap-1 p-1.5 bg-[rgba(8,2,2,.9)] border border-[rgba(160,40,40,.3)] rounded-[10px] shadow-[0_10px_30px_rgba(0,0,0,.6)] backdrop-blur-sm">
        {tabs.map(({ id, label, Icon, gold }) => {
            const on = active === id;
            const accent = gold ? '#eab308' : '#dc2626';
            return (
                <button
                    key={id}
                    onClick={() => onPick(id)}
                    aria-current={on ? 'page' : undefined}
                    className="relative h-11 px-3.5 flex items-center gap-2 bg-transparent border-0 cursor-pointer font-pirata text-xl tracking-[.03em] transition-colors hover:!text-red-200"
                    style={{ color: on ? accent : gold ? '#a8977f' : '#b3a391' }}
                >
                    <span className="absolute left-3.5 right-3.5 bottom-1 h-0.5 transition-all" style={{ background: on ? accent : 'transparent', boxShadow: on ? `0 0 8px ${accent}cc` : 'none' }} />
                    <Icon size={20} />
                    <span>{label}</span>
                </button>
            );
        })}
    </nav>
);

/** Phone bottom bar: one equal column per section. */
export const BottomNav = ({ tabs, active, onPick }: { tabs: TabDef[]; active: TabId; onPick: (t: TabId) => void }) => (
    <nav aria-label="Sections" className="flex-none bg-black border-t border-void-800 grid h-16 relative z-50 pb-safe box-content" style={{ gridTemplateColumns: `repeat(${tabs.length},1fr)` }}>
        {tabs.map(({ id, label, Icon, gold }) => {
            const on = active === id;
            const accent = gold ? '#eab308' : '#dc2626';
            return (
                <button
                    key={id}
                    onClick={() => onPick(id)}
                    aria-current={on ? 'page' : undefined}
                    className="relative bg-transparent border-0 flex flex-col items-center justify-center gap-[3px] cursor-pointer transition-colors"
                    style={{ color: on ? accent : '#b3a391', fontWeight: on ? 700 : 400 }}
                >
                    <span className="absolute -top-px h-0.5 left-[28%] right-[28%] transition-all" style={{ background: on ? accent : 'transparent', boxShadow: on ? `0 0 8px ${accent}cc` : 'none' }} />
                    <Icon size={24} />
                    <span className="text-xs leading-[14px]">{label}</span>
                </button>
            );
        })}
    </nav>
);
