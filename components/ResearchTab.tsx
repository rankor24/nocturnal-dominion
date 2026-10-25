import React, { useState, useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { whyNotAffordable } from '../lib/storageHint';
import { TECH_DEFINITIONS, TechDef, ResourceType, UNIT_DEFINITIONS, BUILDING_DEFINITIONS } from '../types';
import * as Icons from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { formatResource } from '../lib/resourceUtils';

interface ResearchTabProps {
    notify: (msg: string) => void;
    wide?: boolean;
}

const formatDuration = (sec: number) => {
    if (sec < 60) return `${Math.ceil(sec)}s`;
    const m = Math.floor(sec / 60);
    const s = Math.ceil(sec % 60);
    return `${m}m ${s}s`;
};

type Status = 'COMPLETED' | 'RESEARCHING' | 'AVAILABLE' | 'LOCKED';

const NODE: Record<Status, { cls: string; icon: number }> = {
    COMPLETED: { cls: 'bg-red-900 border-2 border-red-500 text-white shadow-[0_0_20px_rgba(220,38,38,.6)] hover:scale-110', icon: 24 },
    RESEARCHING: { cls: 'bg-void-900 text-yellow-500 scale-110 shadow-[0_0_30px_rgba(234,179,8,.4)]', icon: 20 },
    AVAILABLE: { cls: 'bg-void-900 border-2 border-gray-500 text-gray-300 shadow-[0_20px_25px_rgba(0,0,0,.4)] hover:border-white hover:bg-void-800 hover:scale-105 hover:shadow-[0_0_15px_rgba(255,255,255,.2)]', icon: 20 },
    LOCKED: { cls: 'bg-black border-2 border-void-800 text-[#3f3f46] opacity-60 grayscale', icon: 20 },
};

const Grant = ({ tone, icon, title, tag, text }: { tone: string; icon: React.ReactNode; title: string; tag?: string; text: string }) => (
    <div className={`bg-black/40 border border-[#2e2e33] rounded p-2 flex gap-3 items-start transition-colors ${tone}`}>
        <div className="p-2 bg-void-900 rounded border border-void-800 flex flex-none">{icon}</div>
        <div className="flex-1 min-w-0">
            <div className="flex justify-between gap-2">
                <span className="text-sm font-bold text-gray-200">{title}</span>
                {tag && <span className="text-[11px] text-gray-400 uppercase flex-none">{tag}</span>}
            </div>
            <p className="m-0 text-xs text-gray-400 leading-tight">{text}</p>
        </div>
    </div>
);

export const ResearchTab = ({ notify, wide = true }: ResearchTabProps) => {
    const { researchedTechs, activeResearch, startResearch, resources, getResourceCaps } = useGameStore();
    const [selectedTech, setSelectedTech] = useState<TechDef | null>(null);
    const [now, setNow] = useState(Date.now());
    const [detailOpen, setDetailOpen] = useState(false); // phones: the description folds away to give the tree room

    useEffect(() => {
        const interval = setInterval(() => setNow(Date.now()), 100);
        return () => clearInterval(interval);
    }, []);

    const handleResearch = (techId: string) => {
        const res = startResearch(techId);
        notify(res.message);
    };

    const getNodeStatus = (techId: string): Status => {
        if (researchedTechs.includes(techId)) return 'COMPLETED';
        if (activeResearch?.techId === techId) return 'RESEARCHING';
        const tech = TECH_DEFINITIONS[techId];
        return tech.requires.every(req => researchedTechs.includes(req)) ? 'AVAILABLE' : 'LOCKED';
    };

    const techList = Object.values(TECH_DEFINITIONS);
    const sel = selectedTech;
    const selStatus = sel ? getNodeStatus(sel.id) : null;

    const costChips = sel && (
        <div className="flex flex-wrap gap-2 items-center">
            {Object.entries(sel.cost).map(([res, amt]) => {
                const r = res as ResourceType;
                const Icon = RES_ICONS[r];
                const ok = (resources[r] || 0) >= (amt as number);
                return (
                    <div key={res} title={r.replace(/_/g, ' ')} className={`font-mono text-xs px-2 py-1 rounded border flex items-center gap-1.5 ${ok ? 'bg-void-900 border-[#2e2e33] text-gray-300' : 'bg-red-900/20 border-red-800 text-red-500'}`}>
                        <span>{formatResource(amt as number)}</span>
                        {Icon && <Icon size={14} style={{ color: RES_HEX[r] }} />}
                    </div>
                );
            })}
            <div className="text-xs px-2.5 py-1 rounded border bg-void-900 border-[#2e2e33] text-blue-300 font-bold flex items-center gap-1"><Icons.GiSpeedometer size={12} /> {formatDuration(sel.researchTime)}</div>
        </div>
    );

    const actionButton = sel && (() => {
        if (selStatus === 'COMPLETED') return <button disabled className="w-full min-h-[44px] px-6 py-2 bg-void-800 text-green-500 rounded font-bold text-[13px] border border-[#2e2e33] flex items-center justify-center gap-2"><Icons.GiCheckMark /> MASTERED</button>;
        if (selStatus === 'RESEARCHING') return <button disabled className="w-full min-h-[44px] px-6 py-2 bg-yellow-900/50 text-yellow-500 rounded font-bold text-[13px] border border-yellow-700 animate-pulse shadow-[0_0_15px_rgba(234,179,8,.2)]">RESEARCHING...</button>;
        if (selStatus === 'LOCKED') return <button disabled className="w-full min-h-[44px] px-6 py-2 bg-black text-gray-600 rounded font-bold text-[13px] border border-void-800 flex items-center justify-center gap-2"><Icons.GiPadlock /> REQUIREMENTS NOT MET</button>;
        const canAfford = Object.entries(sel.cost).every(([res, amt]) => (resources[res as ResourceType] || 0) >= (amt as number));
        const why = canAfford ? null : whyNotAffordable(sel.cost as Partial<Record<ResourceType, number>>, resources, getResourceCaps());
        const busy = activeResearch !== null;
        return (
            <div className="flex flex-col gap-1">
                {why && <span className="text-xs text-red-400 leading-tight">{why}</span>}
                <button
                    onClick={() => handleResearch(sel.id)}
                    disabled={busy || !canAfford}
                    className={`w-full min-h-[44px] px-6 py-2 rounded font-bold text-[13px] border transition-all flex items-center justify-center gap-2 ${busy ? 'bg-gray-800 text-gray-500 border-void-700' : canAfford ? 'bg-red-900 hover:bg-red-800 text-white border-red-600 hover:shadow-[0_0_20px_rgba(220,38,38,.5)] active:scale-95' : 'bg-void-900 text-red-500 border-red-900/50'}`}
                >{busy && canAfford ? 'ANOTHER RESEARCH IS RUNNING' : canAfford ? 'START RESEARCH' : 'INSUFFICIENT RESOURCES'}</button>
            </div>
        );
    })();

    const header = sel && (
        <div className="flex justify-between items-start gap-2">
            <div className="min-w-0">
                <h2 className="m-0 font-gothic font-normal text-xl leading-7 text-red-500 tracking-[.025em]">{sel.name}</h2>
                {wide && <p className="m-0 mt-0.5 font-serif italic text-sm leading-5 text-gray-400">{sel.description}</p>}
            </div>
            <div className="flex flex-col items-end gap-1 flex-none">
                <div className="font-mono text-xs text-gray-400 border border-void-800 px-2 py-1 rounded bg-black whitespace-nowrap">{sel.requires.length === 0 ? 'Root Knowledge' : 'Forbidden Art'}</div>
                {selStatus === 'RESEARCHING' && <div className="text-xs font-bold text-yellow-500 animate-pulse">Researching...</div>}
            </div>
        </div>
    );

    const body = sel && (
        <>
            {!wide && <p className="m-0 font-serif italic text-sm leading-5 text-gray-400">{sel.description}</p>}
            {sel.requires.length > 0 && (
                <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-xs text-gray-400 uppercase font-bold">Requires:</span>
                    {sel.requires.map(reqId => {
                        const met = researchedTechs.includes(reqId);
                        return (
                            <span key={reqId} className={`text-xs px-2 py-0.5 rounded border flex items-center gap-1 ${met ? 'bg-green-900/20 border-green-800 text-green-500' : 'bg-red-900/20 border-red-800 text-red-500'}`}>
                                {met ? <Icons.GiCheckMark size={11} /> : <Icons.GiPadlock size={11} />} {TECH_DEFINITIONS[reqId]?.name || reqId}
                            </span>
                        );
                    })}
                </div>
            )}
            <div>
                <div className="text-xs uppercase tracking-[.1em] text-gray-400 mb-2 font-bold">Knowledge Grants</div>
                <div className="flex flex-col gap-2">
                    {sel.effects.length === 0 && <span className="text-xs text-gray-500 italic">Unlocks further research paths only.</span>}
                    {sel.effects.map((ef, i) => {
                        if (ef.type === 'UNLOCK_BUILDING') {
                            const def = BUILDING_DEFINITIONS[ef.target!];
                            if (!def) return null;
                            return <Grant key={i} tone="hover:border-purple-800" icon={<Icons.GiCastle size={20} className="text-purple-400" />} title={def.name} tag="Lair Structure" text={def.description} />;
                        }
                        if (ef.type === 'UNLOCK_UNIT') {
                            const def = UNIT_DEFINITIONS[ef.target!];
                            if (!def) return null;
                            return <Grant key={i} tone="hover:border-red-800" icon={<Icons.GiSwordsEmblem size={20} className="text-red-500" />} title={def.name} tag={`${def.tier} Unit`} text={def.description} />;
                        }
                        if (ef.type === 'UNLOCK_ABILITY') {
                            return <Grant key={i} tone="hover:border-blue-800" icon={<Icons.GiScrollUnfurled size={20} className="text-blue-400" />} title={`Unlock: ${ef.target?.replace(/_/g, ' ')}`} text="New Diplomatic Option" />;
                        }
                        if (ef.type === 'PRODUCTION_MODIFIER') {
                            const res = ef.target as ResourceType;
                            return <Grant key={i} tone="hover:border-green-800" icon={<Icons.GiUpgrade size={20} className="text-green-400" />} title={`Passive: +${ef.value}% Production`} text={`Target: ${res.replace(/_/g, ' ')}`} />;
                        }
                        return null;
                    })}
                </div>
            </div>
        </>
    );

    const tree = (
        <div className="flex-1 min-w-0 min-h-0 overflow-auto custom-scrollbar relative bg-[#0a0a0a]">
            <div className="absolute inset-0 bg-black/50 pointer-events-none" />
            <div className="relative w-full h-full min-w-[640px] min-h-[900px]">
                <svg className="absolute inset-0 w-full h-full pointer-events-none z-0" aria-hidden="true">
                    {techList.map(tech => tech.requires.map(reqId => {
                        const parent = TECH_DEFINITIONS[reqId];
                        if (!parent) return null;
                        const lit = getNodeStatus(tech.id) !== 'LOCKED';
                        return (
                            <line
                                key={`${reqId}-${tech.id}`}
                                x1={`${parent.position.x}%`} y1={`${parent.position.y}%`}
                                x2={`${tech.position.x}%`} y2={`${tech.position.y}%`}
                                stroke={lit ? '#b91c1c' : '#3f3f46'}
                                strokeWidth={lit ? 3 : 2}
                                strokeDasharray={lit ? '' : '5,5'}
                                className="transition-all duration-1000 ease-in-out"
                                style={{ opacity: lit ? 0.8 : 0.4 }}
                            />
                        );
                    }))}
                </svg>

                {techList.map(tech => {
                    const status = getNodeStatus(tech.id);
                    const Icon = (Icons as any)[tech.icon] || Icons.GiSecretBook;
                    const here = activeResearch?.techId === tech.id && activeResearch;
                    let progress = 0, remaining = 0;
                    if (here) {
                        const total = activeResearch!.endTime - activeResearch!.startTime;
                        progress = Math.min(100, ((now - activeResearch!.startTime) / total) * 100);
                        remaining = Math.max(0, (activeResearch!.endTime - now) / 1000);
                    }
                    const chosen = sel?.id === tech.id;
                    return (
                        <button
                            key={tech.id}
                            title={tech.name}
                            aria-label={`${tech.name}, ${status.toLowerCase()}`}
                            aria-pressed={chosen}
                            onClick={() => setSelectedTech(tech)}
                            style={{ left: `${tech.position.x}%`, top: `${tech.position.y}%` }}
                            className={`absolute -translate-x-1/2 -translate-y-1/2 w-14 h-14 p-0 rounded-full flex items-center justify-center cursor-pointer transition-all duration-300 z-10 ${NODE[status].cls} ${chosen ? 'outline outline-2 outline-offset-4 outline-white/70' : ''}`}
                        >
                            <Icon size={NODE[status].icon} className="relative z-10" />
                            {here && (
                                <>
                                    <svg className="absolute inset-0 w-full h-full -rotate-90 z-0 overflow-visible" aria-hidden="true">
                                        <circle cx="50%" cy="50%" r="24" fill="transparent" stroke="#4b5563" strokeWidth="4" className="opacity-30" />
                                        <circle cx="50%" cy="50%" r="24" fill="transparent" stroke="#eab308" strokeWidth="4" strokeDasharray="150.8" strokeDashoffset={150.8 - (150.8 * progress / 100)} strokeLinecap="round" className="drop-shadow-[0_0_4px_#eab308]" />
                                    </svg>
                                    <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap bg-black/80 px-2 py-0.5 rounded text-xs leading-4 font-mono text-yellow-400 border border-yellow-900/50 shadow-lg">{formatDuration(remaining)}</div>
                                </>
                            )}
                        </button>
                    );
                })}
            </div>
        </div>
    );

    const emptyDetail = (
        <div className="flex items-center justify-center gap-3 text-gray-500 italic text-sm p-4 text-center">
            <Icons.GiSecretBook size={wide ? 32 : 26} className="flex-none opacity-60" />
            <span>Select a node from the Dark Library to reveal its secrets.</span>
        </div>
    );

    if (wide) {
        return (
            <div className="flex-1 min-h-0 flex bg-black overflow-hidden">
                <aside className="w-[300px] flex-none bg-[#050505] border-r-2 border-void-800 flex flex-col z-20 shadow-[5px_0_20px_rgba(0,0,0,.8)]">
                    {sel ? (
                        <>
                            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 flex flex-col gap-3 animate-in fade-in duration-200" key={sel.id}>{header}{body}</div>
                            <div className="flex-none p-4 pt-3 border-t border-void-800 flex flex-col gap-3">{costChips}{actionButton}</div>
                        </>
                    ) : emptyDetail}
                </aside>
                {tree}
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 flex flex-col bg-black overflow-hidden relative">
            {tree}
            <div className="flex-none bg-[#050505] border-t-2 border-void-800 px-3.5 pt-2.5 pb-3.5 z-20 shadow-[0_-5px_20px_rgba(0,0,0,.8)] flex flex-col gap-2.5 max-h-[62%] overflow-y-auto custom-scrollbar">
                {sel ? (
                    <>
                        <button onClick={() => setDetailOpen(o => !o)} aria-expanded={detailOpen} className="flex items-start justify-between gap-2 p-0 border-0 bg-transparent text-left text-inherit min-h-[44px] cursor-pointer">
                            <div className="min-w-0">
                                <h2 className="m-0 font-gothic font-normal text-xl leading-7 text-red-500 tracking-[.025em]">{sel.name}</h2>
                                <div className="flex items-center gap-2 mt-0.5">
                                    <span className="font-mono text-xs text-gray-400 border border-void-800 px-1.5 py-0.5 rounded bg-black">{sel.requires.length === 0 ? 'Root Knowledge' : 'Forbidden Art'}</span>
                                    {selStatus === 'RESEARCHING' && <span className="text-xs font-bold text-yellow-500">Researching...</span>}
                                </div>
                            </div>
                            <span className="flex-none text-xs text-gray-400 py-1.5 pl-2">{detailOpen ? 'Hide ▴' : 'Details ▾'}</span>
                        </button>
                        {detailOpen && <div className="flex flex-col gap-2.5">{body}</div>}
                        {costChips}
                        {actionButton}
                    </>
                ) : emptyDetail}
            </div>
        </div>
    );
};
