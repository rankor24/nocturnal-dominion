
import React, { useState } from 'react';
import { useFactionStore } from '../store/factionStore';
import { useTerritoryStore } from '../store/territoryStore';
import { useGameStore } from '../store/gameStore';
import { Faction, FactionId, IntrigueType, TerritoryAction, FACTION_PORTRAITS, FactionType, FactionStatus, ResourceType } from '../types';
import { generateDiplomacyFlavor } from '../services/geminiService';
import { FACTION_ICONS, GiBatWing, GiSwordsEmblem, GiManacles, GiSpy, GiPresent, GiCastle } from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { formatResource } from '../lib/resourceUtils';

interface CourtTabProps {
    notify: (msg: string) => void;
    wide?: boolean;
}

const relColor = (r: number) => r > 0 ? '#c9a46a' : r < 0 ? '#dc2626' : '#8a7a6a';
/** Relation runs -100 to +100; the bar grows from its middle mark to the left (bad) or right (good). */
const relBar = (r: number) => ({ left: r < 0 ? 50 + r / 2 : 50, width: Math.abs(r) / 2 });
const relText = (r: number) => `${r > 0 ? '+' : ''}${r.toFixed(0)}`;

const RelBar = ({ rel, h, className = '' }: { rel: number; h: number; className?: string }) => {
    const b = relBar(rel);
    return (
        <div className={`relative bg-black/60 rounded-[3px] overflow-hidden ${className}`} style={{ height: h }} role="img" aria-label={`Relation ${relText(rel)} of 100`}>
            <span className="absolute left-1/2 top-0 bottom-0 w-px bg-parch-500" />
            <span className="absolute top-0 bottom-0 transition-all duration-1000" style={{ left: `${b.left}%`, width: `${b.width}%`, background: relColor(rel) }} />
        </div>
    );
};

/** A faction's picture in a round frame; the faction's emblem shows if the picture is missing. */
const Portrait = ({ id, Icon, size, ring, square }: { id: FactionId; Icon: any; size: number; ring: string; square?: boolean }) => {
    const src = FACTION_PORTRAITS[id];
    if (square) {
        return (
            <div className="nd-portrait flex-none relative" style={{ width: size, height: size, background: `${src ? `url('${src}') center/cover` : '#0a0505'} padding-box, var(--metal) border-box` }}>
                {!src && <span className="absolute inset-0 flex items-center justify-center text-3xl text-gray-500"><Icon /></span>}
            </div>
        );
    }
    return (
        <div className="relative flex-none rounded-full bg-black/50 overflow-hidden" style={{ width: size, height: size, border: `2px solid ${ring}`, color: ring }}>
            <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center text-xl"><Icon /></span>
            {src && <img src={src} alt="" loading="lazy" width={size} height={size} className="absolute inset-0 w-full h-full object-cover" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} />}
        </div>
    );
};

export const CourtTab = ({ notify, wide = true }: CourtTabProps) => {
    const factionStore = useFactionStore();
    const territoryStore = useTerritoryStore();
    const { playerLevel, researchedTechs, resources } = useGameStore();

    const factions = (Object.values(factionStore.factions) as Faction[]).filter(f => f.id !== FactionId.PLAYER);
    const [selectedId, setSelectedId] = useState<FactionId | null>(null);
    const [expandedTerritoryId, setExpandedTerritoryId] = useState<string | null>(null);
    const faction = factions.find(f => f.id === selectedId) ?? factions[0];

    const handleIntrigue = async (factionId: FactionId, action: IntrigueType) => {
        const f = factionStore.factions[factionId];
        const res = factionStore.performIntrigue(factionId, action);
        notify(res.message);
        if (res.success) {
            generateDiplomacyFlavor(f.name, action, "Success").then(txt => { if (txt) notify(txt); });
        }
    };

    const handleTerritoryAction = (id: string, action: TerritoryAction) => {
        const res = territoryStore.performTerritoryAction(id, action);
        notify(res.message);
    };

    // Which actions the research has opened
    const isUnlocked = (type: IntrigueType) => {
        if (type === IntrigueType.BRIBE) return researchedTechs.includes('coin_of_judas');
        if (type === IntrigueType.SEDUCE) return researchedTechs.includes('pheromone_alchemy');
        if (type === IntrigueType.DEMAND) return researchedTechs.includes('imperial_mandate');
        if (type === IntrigueType.SELL_SLAVES || type === IntrigueType.GIFT_SLAVES) return researchedTechs.includes('thrall_trade');
        if (type === IntrigueType.ALLIANCE) return researchedTechs.includes('blood_pact');
        if (type === IntrigueType.MARRIAGE) return researchedTechs.includes('dynastic_marriage');
        if (type === IntrigueType.CONFEDERATE) return researchedTechs.includes('dark_confederation');
        return true;
    };

    const canAffordIntrigue = (f: Faction, type: IntrigueType) => {
        const res = resources;
        if (type === IntrigueType.BRIBE) {
            return f.type === FactionType.HUMAN_ORG
                ? (res[ResourceType.GOLD] || 0) >= 100 + (playerLevel * 20)
                : (res[ResourceType.BLOOD] || 0) >= 200 + (playerLevel * 50);
        }
        if (type === IntrigueType.SEDUCE) return (res[ResourceType.INFLUENCE] || 0) >= 100;
        if (type === IntrigueType.DEMAND) return (res[ResourceType.INFLUENCE] || 0) >= 100;
        if (type === IntrigueType.GIFT_SLAVES) return (res[ResourceType.SLAVES] || 0) >= 50;
        if (type === IntrigueType.SELL_SLAVES) return (res[ResourceType.SLAVES] || 0) >= 50;
        if (type === IntrigueType.ALLIANCE) return (res[ResourceType.INFLUENCE] || 0) >= 1000;
        if (type === IntrigueType.MARRIAGE) return (res[ResourceType.INFLUENCE] || 0) >= 5000 && (res[ResourceType.ESSENCE] || 0) >= 500;
        if (type === IntrigueType.CONFEDERATE) return (res[ResourceType.INFLUENCE] || 0) >= 20000 && (res[ResourceType.VOID_CRYSTALS] || 0) >= 100;
        return true;
    };

    const Cost = ({ items }: { items: [number | string, ResourceType][] }) => (
        <span className="flex items-center gap-2 flex-wrap">
            {items.map(([v, r]) => {
                const Icon = RES_ICONS[r];
                return <span key={r} className="flex items-center gap-1">{typeof v === 'number' ? formatResource(v) : v} <Icon size={11} style={{ color: RES_HEX[r] }} /></span>;
            })}
        </span>
    );

    if (!faction) {
        return <div className="flex-1 flex items-center justify-center text-gray-500 italic p-6">No factions have been met yet.</div>;
    }

    const isHuman = faction.type === FactionType.HUMAN_ORG;
    const isVampire = faction.type === FactionType.VAMPIRE_HOUSE;
    const territories = territoryStore.territories.filter(t => t.defendingFaction === faction.id);
    const bribeCost: [number, ResourceType][] = isHuman ? [[100 + playerLevel * 20, ResourceType.GOLD]] : [[200 + playerLevel * 50, ResourceType.BLOOD]];

    type Act = { type: IntrigueType; name: string; sub: string; cost: React.ReactNode; disabled?: boolean };
    const act = (a: Act) => {
        const unlocked = isUnlocked(a.type);
        const ok = canAffordIntrigue(faction, a.type);
        const off = !unlocked || !ok || !!a.disabled;
        return (
            <button
                key={a.type}
                onClick={() => handleIntrigue(faction.id, a.type)}
                disabled={off}
                className={`p-2.5 rounded-md border border-[rgba(160,40,40,.25)] bg-black/40 text-left flex flex-col gap-[3px] min-h-[44px] transition-colors ${off ? 'opacity-50' : 'hover:border-red-700 hover:bg-[rgba(127,29,29,.22)]'} ${!unlocked ? '!opacity-45' : ''}`}
            >
                <span className="font-pirata text-[17px] sm:text-lg leading-[1.1] text-parch-50">{a.name}</span>
                <span className="text-xs text-parch-400">{a.sub}</span>
                <span className={`font-mono text-xs ${!unlocked ? 'text-parch-500' : ok ? 'text-parch-200' : 'text-red-600'}`}>{unlocked ? a.cost : 'Locked · research'}</span>
            </button>
        );
    };

    const dip: Act[] = [
        { type: IntrigueType.BRIBE, name: 'Offer Bribe', sub: 'Lowers claim cost', cost: <Cost items={bribeCost} /> },
        { type: IntrigueType.SEDUCE, name: 'Seduce', sub: 'Improves relations', cost: <Cost items={[[100, ResourceType.INFLUENCE]]} /> },
        { type: IntrigueType.DEMAND, name: 'Demand Tribute', sub: 'Extort resources', cost: <Cost items={[[100, ResourceType.INFLUENCE]]} /> },
        { type: IntrigueType.WAR, name: 'Total War', sub: 'Claims cost 50% more', cost: 'Massive relation drop' },
    ];
    const blood: Act[] = [
        { type: IntrigueType.SELL_SLAVES, name: 'Sell Thralls', sub: 'Livestock for wealth', cost: <Cost items={[[50, ResourceType.SLAVES]]} /> },
        { type: IntrigueType.GIFT_SLAVES, name: 'Gift Thralls', sub: 'Improves relations', cost: <Cost items={[[50, ResourceType.SLAVES]]} /> },
        { type: IntrigueType.ALLIANCE, name: 'Blood Pact', sub: 'Stops relation decay', cost: <Cost items={[[1000, ResourceType.INFLUENCE]]} />, disabled: faction.status === FactionStatus.ALLY },
        { type: IntrigueType.MARRIAGE, name: 'Dynastic Marriage', sub: 'Gain a Vampire Lord hero', cost: <Cost items={[[5000, ResourceType.INFLUENCE], [500, ResourceType.ESSENCE]]} /> },
        { type: IntrigueType.CONFEDERATE, name: 'Dark Confederation', sub: 'Absorb their territories', cost: <Cost items={[[20000, ResourceType.INFLUENCE], [100, ResourceType.VOID_CRYSTALS]]} /> },
    ];

    const statusBadge = faction.status !== FactionStatus.NEUTRAL && (
        <span className={`text-[11px] font-bold tracking-[.08em] uppercase px-1.5 py-0.5 rounded-[3px] border ${faction.status === FactionStatus.WAR ? 'border-red-700 text-red-300' : faction.status === FactionStatus.ALLY ? 'border-blue-700 text-blue-300' : 'border-purple-700 text-purple-300'}`}>{faction.status}</span>
    );

    const list = (
        <div className={wide ? 'border-r border-[rgba(160,40,40,.2)] overflow-y-auto custom-scrollbar p-2 flex flex-col gap-1' : 'flex-none flex flex-col gap-1 p-2 border-b border-[rgba(160,40,40,.2)]'}>
            {factions.map(f => {
                const Icon = FACTION_ICONS[f.avatarIcon] || GiBatWing;
                const on = f.id === faction.id;
                return (
                    <button
                        key={f.id}
                        onClick={() => { setSelectedId(f.id); setExpandedTerritoryId(null); }}
                        aria-pressed={on}
                        className={`flex items-center gap-3 px-2 py-1.5 rounded-md border text-left cursor-pointer nd-hover-edge min-h-[44px] ${on ? 'border-red-700 bg-[rgba(127,29,29,.22)]' : 'border-transparent bg-transparent'}`}
                    >
                        <Portrait id={f.id} Icon={Icon} size={wide ? 44 : 40} ring={relColor(f.relation)} />
                        <span className="flex-1 min-w-0">
                            <span className="flex justify-between items-baseline gap-2">
                                <span className="font-pirata text-[17px] sm:text-lg text-parch-50 whitespace-nowrap overflow-hidden text-ellipsis">{f.name}</span>
                                <span className="font-mono text-xs font-bold" style={{ color: relColor(f.relation) }}>{relText(f.relation)}</span>
                            </span>
                            <RelBar rel={f.relation} h={3} className="mt-[5px]" />
                        </span>
                    </button>
                );
            })}
        </div>
    );

    const detail = (
        <div className={`${wide ? 'overflow-y-auto custom-scrollbar px-5 py-4' : 'px-3 py-3.5'} flex flex-col gap-4 min-w-0`}>
            <div className="flex gap-3 sm:gap-4 items-center">
                <Portrait id={faction.id} Icon={FACTION_ICONS[faction.avatarIcon] || GiBatWing} size={wide ? 104 : 72} ring="" square />
                <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2 sm:gap-3 flex-wrap">
                        <h3 className="m-0 font-pirata font-normal text-2xl sm:text-[30px] leading-none text-parch-50">{faction.name}</h3>
                        <span className="font-mono text-xs sm:text-[13px] font-bold" style={{ color: relColor(faction.relation) }}>{relText(faction.relation)} Rel</span>
                        {statusBadge}
                    </div>
                    <RelBar rel={faction.relation} h={5} className="my-2 sm:my-2.5 max-w-[420px]" />
                    <div className="flex gap-1.5 items-center flex-wrap">
                        {faction.traits.map(t => <span key={t} className="text-xs text-parch-200 px-2 py-0.5 rounded-[3px] border border-[rgba(160,40,40,.25)] bg-black/40">{t}</span>)}
                        <span className="text-xs text-parch-400 ml-1.5">{territories.length} domain{territories.length === 1 ? '' : 's'} known</span>
                    </div>
                </div>
            </div>

            <section>
                <div className="text-xs font-bold text-parch-200 uppercase tracking-[.1em] mb-2">Diplomatic channels</div>
                <div className={`grid gap-2 ${wide ? 'grid-cols-4' : 'grid-cols-2'}`}>{dip.map(act)}</div>
            </section>

            {isVampire && (
                <section>
                    <div className="text-xs font-bold text-parch-200 uppercase tracking-[.1em] mb-2">Blood politics</div>
                    <div className={`grid gap-2 ${wide ? 'grid-cols-5' : 'grid-cols-2'}`}>{blood.map(act)}</div>
                </section>
            )}

            <section>
                <div className="text-xs font-bold text-parch-200 uppercase tracking-[.1em] mb-2">Local domains <span className="font-normal normal-case tracking-normal text-parch-400">(specific targets)</span></div>
                {territories.length === 0 ? (
                    <div className="text-xs text-gray-500 italic px-1 pb-2">No domains discovered yet. Scout the map.</div>
                ) : (
                    <div className={`grid gap-2 ${wide ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {territories.map(t => {
                            const open = expandedTerritoryId === t.id;
                            const acts: [TerritoryAction, string, React.ReactNode, ResourceType, string][] = [
                                [TerritoryAction.RAID, 'Raid', <GiSwordsEmblem key="i" className="text-red-500" />, ResourceType.BLOOD, '20'],
                                [TerritoryAction.ABDUCT, 'Abduct', <GiManacles key="i" className="text-red-500" />, ResourceType.BLOOD, '30'],
                                [TerritoryAction.INFILTRATE, 'Spy', <GiSpy key="i" className="text-purple-500" />, ResourceType.INFLUENCE, '30'],
                                [TerritoryAction.GIFT, 'Gift', <GiPresent key="i" className="text-blue-500" />, ResourceType.OBSIDIAN, '20'],
                            ];
                            return (
                                <div key={t.id} className="bg-void-900 border border-void-800 rounded transition-colors hover:border-void-600">
                                    <button onClick={() => setExpandedTerritoryId(open ? null : t.id)} aria-expanded={open} className="w-full p-2 flex items-center gap-3 bg-transparent border-0 text-left cursor-pointer min-h-[44px]">
                                        <span className="bg-void-950 p-1.5 rounded border border-void-700"><GiCastle className="text-gray-500 text-sm" /></span>
                                        <span className="flex-1 min-w-0">
                                            <span className="flex justify-between items-center gap-2">
                                                <span className="text-sm font-bold text-gray-300 truncate">{t.name}</span>
                                                <span className="text-xs text-gray-400 border border-void-700 px-1 rounded bg-black flex-none">Tier {t.controlTier}</span>
                                            </span>
                                            <span className="flex items-center gap-2 mt-1">
                                                <span className="flex-1 h-1 bg-black rounded-full overflow-hidden border border-void-800"><span className="block h-full bg-red-600" style={{ width: `${t.corruptionProgress}%` }} /></span>
                                                <span className="text-[11px] text-red-500 font-mono">{t.corruptionProgress.toFixed(0)}% Corr</span>
                                            </span>
                                        </span>
                                    </button>
                                    {open && (
                                        <div className="p-2 bg-black/40 grid grid-cols-4 gap-1 border-t border-void-800 animate-in fade-in slide-in-from-top-1 duration-150">
                                            {acts.map(([action, label, icon, res, amt]) => {
                                                const ResIcon = RES_ICONS[res];
                                                return (
                                                    <button key={action} onClick={() => handleTerritoryAction(t.id, action)} className="flex flex-col items-center p-1.5 rounded hover:bg-void-800 border border-transparent hover:border-red-900 text-gray-400 hover:text-red-300 transition-colors min-h-[44px]">
                                                        <span className="text-base mb-1">{icon}</span>
                                                        <span className="text-xs font-bold">{label}</span>
                                                        <span className="text-[11px] text-gray-500 flex items-center gap-0.5 mt-0.5">{amt} <ResIcon size={10} style={{ color: RES_HEX[res] }} /></span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </section>
        </div>
    );

    if (wide) {
        return <div className="flex-1 min-h-0 grid" style={{ gridTemplateColumns: '340px minmax(0,1fr)' }}>{list}{detail}</div>;
    }
    return <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar flex flex-col">{list}{detail}</div>;
};
