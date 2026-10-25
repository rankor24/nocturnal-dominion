
import React, { useState } from 'react';
import { useGameStore, getConstructionCost } from '../store/gameStore';
import { BUILDING_DEFINITIONS, BuildingPlacement, ResourceType, BuildingDef } from '../types';
import { GiPadlock, GiThorHammer } from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { formatResource } from '../lib/resourceUtils';
import { BuildingInspector } from './BuildingInspector';
import { BuildMenu } from './BuildMenu';

interface LairTabProps {
    notify: (msg: string) => void;
    setActiveTab: (tab: string) => void;
    wide?: boolean;
}

const CATEGORIES = ['Citadel', 'Storage', 'Survival', 'Construction', 'Metal', 'Magic', 'Elite', 'Military'];

export const LairTab = ({ notify, setActiveTab, wide = true }: LairTabProps) => {
    const gameState = useGameStore();
    const { resources, buildings, researchedTechs } = gameState;

    const [activeCategory, setActiveCategory] = useState<string>('Citadel');
    const [constructing, setConstructing] = useState(false);
    const [selectedDef, setSelectedDef] = useState<BuildingDef | null>(null);

    const getActiveInstance = (defId: string) => buildings.find(b => b.defId === defId);
    const getBuildingCount = (defId: string) => buildings.filter(b => b.defId === defId).length;

    // The map takes over: pick the site of the new building there.
    const handleConstruct = (defId: string) => {
        gameState.setPendingBuild(defId);
        setActiveTab('MAP');
        setSelectedDef(null);
    };

    const tabBtn = 'flex-none px-3 py-2.5 sm:py-1.5 rounded-sm text-xs font-bold uppercase tracking-[.05em] border-0 border-b-2 cursor-pointer transition-colors';

    return (
        <div className="flex-1 min-h-0 flex flex-col bg-[#050505] relative">
            <div className="flex-none flex items-stretch bg-black/60 border-b border-void-800">
                <div className="flex-1 min-w-0 flex overflow-x-auto no-scrollbar gap-0.5 p-1 mask-fade-right" role="tablist" aria-label="Building categories">
                    {CATEGORIES.map(cat => {
                        const on = activeCategory === cat && !constructing;
                        return (
                            <button
                                key={cat}
                                role="tab"
                                aria-selected={on}
                                onClick={() => { setActiveCategory(cat); setConstructing(false); }}
                                className={`${tabBtn} ${on ? 'bg-void-800 border-red-600 text-red-500' : 'bg-transparent border-transparent text-gray-500 hover:text-gray-300 hover:bg-void-900'}`}
                            >{cat}</button>
                        );
                    })}
                </div>
                <button
                    onClick={() => setConstructing(c => !c)}
                    aria-pressed={constructing}
                    className={`${tabBtn} m-1 flex items-center gap-1.5 border-l border-l-void-700 shadow-[-8px_0_8px_rgba(0,0,0,.6)] ${constructing ? 'bg-void-800 border-b-red-600 text-red-500' : 'bg-transparent border-b-transparent text-gray-400 hover:text-gray-200'}`}
                ><GiThorHammer size={12} /> Construct</button>
            </div>

            {constructing ? (
                <BuildMenu variant="panel" onConstruct={handleConstruct} />
            ) : (
                <div
                    className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-2 grid gap-2 bg-[#080808] content-start"
                    style={{ gridTemplateColumns: wide ? 'repeat(auto-fill,minmax(230px,1fr))' : 'repeat(2,minmax(0,1fr))', gridAutoRows: 80 }}
                >
                    {Object.values(BUILDING_DEFINITIONS)
                        .filter(def => def.chain === activeCategory && def.placement !== BuildingPlacement.ENEMY)
                        .map(def => {
                            const count = getBuildingCount(def.id);
                            const reqsMet = !def.requires || def.requires.every(reqId => buildings.some(b => b.defId === reqId));
                            const techMet = !def.requiredTech || researchedTechs.includes(def.requiredTech);
                            const isLocked = count === 0 && (!reqsMet || !techMet);
                            const nextCost = getConstructionCost(def.id, count) as Record<string, number>;
                            const canAfford = Object.entries(nextCost).every(([r, amt]) => (resources[r as ResourceType] || 0) >= amt);
                            const anyPaused = buildings.some(b => b.defId === def.id && b.paused);

                            return (
                                <button
                                    key={def.id}
                                    onClick={() => setSelectedDef(def)}
                                    className={`relative h-20 w-full rounded-lg border flex items-center p-2 text-left overflow-hidden text-gray-200 cursor-pointer transition-colors group ${isLocked ? 'bg-black/40 border-void-800 opacity-60' : 'bg-void-900 border-void-800 hover:bg-void-800 hover:border-red-600'} ${count > 0 ? '!border-void-700 hover:!border-yellow-600' : ''}`}
                                >
                                    <div className="w-12 h-12 flex-none rounded flex items-center justify-center mr-3 bg-black/30 overflow-hidden shadow-[inset_0_2px_4px_rgba(0,0,0,.5)]">
                                        {isLocked
                                            ? <GiPadlock className="text-gray-600 text-xl" />
                                            : <img src={def.image} alt="" loading="lazy" className="w-10 h-10 object-contain" />}
                                    </div>
                                    <div className="flex-1 min-w-0 flex flex-col justify-center h-full">
                                        <div className={`text-xs font-bold leading-4 truncate mb-1 ${count > 0 ? 'text-gray-200' : 'text-gray-400 group-hover:text-gray-200'}`}>{def.name}</div>
                                        {count > 0 ? (
                                            <div className="flex"><span className="whitespace-nowrap font-mono text-xs text-yellow-600 bg-yellow-950/30 px-1 rounded border border-yellow-900/50">Count: {count}</span></div>
                                        ) : isLocked ? (
                                            <div className="text-xs text-red-400 font-bold uppercase tracking-[.05em]">Locked</div>
                                        ) : (
                                            <div className="flex gap-1 opacity-70 group-hover:opacity-100">
                                                {Object.entries(nextCost).slice(0, 2).map(([k, v]) => {
                                                    const Icon = RES_ICONS[k as ResourceType];
                                                    return (
                                                        <span key={k} className={`text-xs px-1 rounded flex items-center gap-0.5 ${canAfford ? 'bg-void-950 text-gray-500' : 'bg-red-950/20 text-red-500'}`}>
                                                            {formatResource(v)}{Icon && <Icon size={10} style={{ color: RES_HEX[k as ResourceType] }} />}
                                                        </span>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                    {count > 0 && <div className="absolute top-2 right-2 w-1.5 h-1.5 bg-green-500 rounded-full shadow-[0_0_5px_lime]" title="Active" />}
                                    {anyPaused && <div className="absolute bottom-2 right-2 w-1.5 h-1.5 bg-red-500 rounded-full animate-pulse" title="A building of this kind is paused" />}
                                    {count === 0 && !isLocked && canAfford && <div className="absolute top-2 right-2 w-1.5 h-1.5 bg-yellow-500 rounded-full animate-pulse" title="You can afford this" />}
                                </button>
                            );
                        })}
                </div>
            )}

            {selectedDef && (
                <BuildingInspector
                    def={selectedDef}
                    activeInstance={getActiveInstance(selectedDef.id)}
                    onClose={() => setSelectedDef(null)}
                    onConstruct={() => handleConstruct(selectedDef.id)}
                    notify={notify}
                />
            )}
        </div>
    );
};
