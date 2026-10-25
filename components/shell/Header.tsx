import React from 'react';
import { useGameStore } from '../../store/gameStore';
import { useProgressionStore } from '../../store/progressionStore';
import { ResourceType } from '../../types';
import { lordOf, useUiStore } from '../../store/uiStore';
import { getNightMultiplier } from '../../lib/resourceUtils';
import { GiCastle, GiMoon, GiSun } from '../../lib/icons';
import { ResourceDisplay } from '../ResourceDisplay';

const portraitStyle = (img: string): React.CSSProperties => ({
    background: `url('${img}') center/cover padding-box, var(--metal) border-box`,
});

/** Three bars, the one menu button of the game (Esc does the same). */
const MenuButton = ({ onClick, size }: { onClick: () => void; size: number }) => (
    <button onClick={onClick} aria-label="Menu" title="Menu (Esc)" className="nd-btn flex-none flex flex-col items-center justify-center gap-1 p-0" style={{ width: size, height: size }}>
        <span className="w-4 h-0.5 bg-gray-300 rounded-sm" /><span className="w-4 h-0.5 bg-gray-300 rounded-sm" /><span className="w-4 h-0.5 bg-gray-300 rounded-sm" />
    </button>
);

/** Progress toward the next influence milestone: the closest thing the game has to an experience bar. */
const useNextMilestone = () => {
    const influence = useGameStore(s => s.resources[ResourceType.INFLUENCE] || 0);
    const milestones = useProgressionStore(s => s.milestones);
    const next = milestones.find(m => !m.unlocked);
    return next
        ? { pct: Math.min(100, (influence / next.requiredInfluence) * 100), tip: `Next: ${next.title} at ${next.requiredInfluence.toLocaleString()} influence` }
        : { pct: 100, tip: 'Every milestone reached' };
};

export const Header = ({ wide, onMenu, onHero }: { wide: boolean; onMenu: () => void; onHero: () => void }) => {
    const lordId = useUiStore(s => s.lordId);
    const name = useUiStore(s => s.lordName);
    const savedAt = useUiStore(s => s.savedAt);
    const level = useGameStore(s => s.playerLevel);
    const lands = useGameStore(s => s.buildings.length);
    const lord = lordOf(lordId);
    const night = getNightMultiplier() > 1;
    const next = useNextMilestone();

    if (wide) {
        return (
            <header className="flex-none relative z-50">
                <div className="bg-black/95 pl-3 pr-2 py-2 flex items-center gap-3 border-b border-red-900">
                    <button onClick={onHero} title={`${name}: open your army`} aria-label={`${name}, open your army`} className="nd-portrait flex-none w-[104px] h-[104px] p-0 cursor-pointer transition-[filter] hover:brightness-110" style={portraitStyle(lord.img)} />
                    <div className="flex flex-col gap-1 min-w-0 w-[132px] flex-none">
                        <div className="px-1.5 pt-1 pb-1.5 text-center bg-[rgba(8,2,2,.92)] border border-[rgba(160,40,40,.35)] rounded">
                            <div className="font-pirata text-[17px] leading-[1.1] text-parch-50 whitespace-nowrap overflow-hidden text-ellipsis">{name}</div>
                            <div className="text-[10px] font-bold text-parch-400 tracking-[.06em] mt-0.5">LV.{level} · {lord.name.toUpperCase()}</div>
                            <div className="h-[3px] mt-1 bg-[rgba(160,40,40,.2)] rounded-sm overflow-hidden" title={next.tip}><div className="h-full bg-red-600" style={{ width: `${next.pct}%` }} /></div>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="inline-flex items-center gap-2 whitespace-nowrap font-mono text-[10px] leading-[15px] text-gray-400 bg-black/50 px-2 py-0.5 rounded border border-void-800"><GiCastle size={12} /> Dominions: {lands}</span>
                            <span title={night ? 'Night: production x1.25' : 'Day: no night bonus'} className={`inline-flex items-center gap-1 whitespace-nowrap font-mono text-[10px] leading-[15px] px-1.5 py-0.5 rounded border ${night ? 'text-blue-300 border-blue-900 bg-blue-950/40' : 'text-yellow-600 border-yellow-900/60 bg-yellow-950/30'}`}>
                                {night ? <GiMoon size={11} /> : <GiSun size={11} />}{night ? 'Night x1.25' : 'Day'}
                            </span>
                        </div>
                    </div>
                    <div className="flex-1 min-w-0" />
                    <ResourceDisplay wide />
                    <MenuButton onClick={onMenu} size={40} />
                </div>
            </header>
        );
    }

    return (
        <header className="flex-none relative z-[450]">
            <div className="bg-black/95 px-2 py-1.5 flex items-center gap-2.5 border-b border-red-900">
                <button onClick={onHero} title={`${name}: open your army`} aria-label={`${name}, open your army`} className="nd-portrait flex-none w-10 h-10 p-0 border-2 cursor-pointer" style={{ ...portraitStyle(lord.img), boxShadow: '0 0 10px var(--glow), 0 2px 6px #000' }} />
                <div className="flex flex-col leading-[1.15] min-w-0">
                    <span className="font-pirata text-[18px] text-parch-50 tracking-[.02em] whitespace-nowrap overflow-hidden text-ellipsis">{name}</span>
                    <span className="text-xs font-bold text-parch-300 uppercase tracking-[.06em] whitespace-nowrap overflow-hidden text-ellipsis" title={next.tip}>
                        Lv.{level} · {lord.name}
                    </span>
                </div>
                <div className="flex-1" />
                <div className={`text-xs flex items-center gap-[5px] ${savedAt ? 'text-green-500' : 'text-gray-500'}`}><span className={`w-1.5 h-1.5 rounded-full ${savedAt ? 'bg-green-500' : 'bg-gray-500'}`} />{savedAt ? 'Autosaved' : 'Autosave on'}</div>
                <MenuButton onClick={onMenu} size={44} />
            </div>
            <ResourceDisplay wide={false} />
        </header>
    );
};
