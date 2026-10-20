
import React, { useState, useMemo } from 'react';
import { useGameStore, getConstructionCost, getMaxSlaves } from '../store/gameStore';
import { BUILDING_DEFINITIONS, UNIT_DEFINITIONS, ActiveBuilding, BuildingPlacement, ResourceType, BuildingDef } from '../types';
import { GiPerson, GiUpgrade, GiPauseButton, GiPlayButton, GiTrashCan, GiThorHammer, GiPadlock, GiCheckMark, GiCastle, GiRadarSweep } from '../lib/icons';
import { RES_ICONS, RES_COLORS } from '../lib/icons';
import { getNightMultiplier, formatResource } from '../lib/resourceUtils';
import { BuildingInspector } from './BuildingInspector';

interface LairTabProps {
    notify: (msg: string) => void;
    setActiveTab: (tab: string) => void;
}

const BG_DAY = `${import.meta.env.BASE_URL}assets/dominion/citadel-day.webp`;
const BG_NIGHT = `${import.meta.env.BASE_URL}assets/dominion/citadel-night.webp`;

export const LairTab = ({ notify, setActiveTab }: LairTabProps) => {
    const gameState = useGameStore();
    const { resources, buildings, researchedTechs, location } = gameState;
    
    // Changed default to Citadel and moved it to front of list
    const [activeCategory, setActiveCategory] = useState<string>('Citadel');
    const [selectedDef, setSelectedDef] = useState<BuildingDef | null>(null);

    const CATEGORIES = ['Citadel', 'Storage', 'Survival', 'Construction', 'Metal', 'Magic', 'Elite', 'Military'];

    const getActiveInstance = (defId: string) => buildings.find(b => b.defId === defId);
    
    // Get count of buildings
    const getBuildingCount = (defId: string) => buildings.filter(b => b.defId === defId).length;

    const handleConstruct = (defId: string) => {
        // Updated: Set pending build and redirect to Map
        gameState.setPendingBuild(defId);
        setActiveTab('MAP');
        setSelectedDef(null);
    };

    const handleHeaderClick = () => {
        const citadelDef = BUILDING_DEFINITIONS['dark_citadel'];
        if (citadelDef) {
            setSelectedDef(citadelDef);
        }
    };

    // Determine Day/Night for Visuals
    const isNight = getNightMultiplier() > 1.0;
    const currentHeaderBg = isNight ? BG_NIGHT : BG_DAY;

    return (
        <div className="h-full flex flex-col bg-black relative">
            
            {/* --- TOP: CITADEL VIEW (Reduced Height for Space Economy) --- */}
            <div className="relative h-[20vh] sm:h-[25vh] w-full bg-[#0a0a0a] overflow-hidden flex-none border-b border-void-800">
                {/* Background Image */}
                <div 
                    className="absolute inset-0 bg-cover transition-all duration-1000"
                    style={{ backgroundImage: `url('${currentHeaderBg}')`, backgroundPosition: '65% top' }}
                />
                
                {/* Gradient removed/lightened significantly */}
                <div className="absolute inset-0 bg-gradient-to-t from-void-950 via-transparent to-transparent pointer-events-none" />
                
                {/* Header Info - Clickable Shortcut */}
                <div 
                    className="absolute top-3 left-3 z-10 cursor-pointer group"
                    onClick={handleHeaderClick}
                    title="Manage Citadel"
                >
                    <h2 className="font-gothic text-2xl text-red-600 drop-shadow-[0_2px_4px_rgba(0,0,0,1)] tracking-widest leading-none group-hover:text-red-500 transition-colors">
                        DARK CITADEL
                    </h2>
                    <div className="text-gray-400 font-mono text-[10px] flex items-center gap-2 mt-1 bg-black/50 px-2 py-0.5 rounded inline-block border border-void-800 group-hover:border-red-900 transition-colors">
                        <GiCastle /> Dominions: {buildings.length}
                    </div>
                </div>

                {/* Night Indicator */}
                <div className="absolute top-3 right-3 z-10">
                    {isNight ? (
                        <div className="bg-blue-950/50 border border-blue-900 px-2 py-1 rounded-full text-blue-300 text-[10px] font-bold animate-pulse flex items-center gap-1">
                            <span>🌙</span> Night
                        </div>
                    ) : (
                         <div className="bg-yellow-950/50 border border-yellow-900 px-2 py-1 rounded-full text-yellow-600 text-[10px] font-bold flex items-center gap-1 opacity-70">
                            <span>☀️</span> Day
                        </div>
                    )}
                </div>

                {/* Building Status Strip */}
                <div className="absolute bottom-2 left-0 right-0 px-3 flex gap-1.5 overflow-x-auto no-scrollbar mask-fade-sides">
                     {buildings.slice(0, 8).map(b => (
                         <div key={b.uid} className="flex-none w-8 h-8 rounded border border-void-700 bg-void-900/80 flex items-center justify-center text-[10px] text-gray-500 relative group cursor-default backdrop-blur-sm">
                             <img src={BUILDING_DEFINITIONS[b.defId].image} className="w-6 h-6 object-contain opacity-80" alt="" />
                             {b.paused && <div className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full animate-pulse shadow-sm" />}
                         </div>
                     ))}
                     {buildings.length > 8 && <div className="flex-none text-gray-600 text-[10px] self-center">+{buildings.length - 8}</div>}
                </div>
            </div>

            {/* --- BOTTOM: CONSTRUCTION DISTRICT --- */}
            <div className="flex-1 flex flex-col bg-void-950 relative z-20">
                
                {/* Category Tabs (Compact) */}
                <div className="flex overflow-x-auto gap-0.5 p-1 bg-black/60 border-b border-void-800 no-scrollbar flex-none">
                    {CATEGORIES.map(cat => (
                        <button
                            key={cat}
                            onClick={() => setActiveCategory(cat)}
                            className={`px-3 py-2.5 rounded-sm text-[11px] font-bold uppercase tracking-wider whitespace-nowrap transition-colors border-b-2 ${
                                activeCategory === cat 
                                ? 'bg-void-800 border-red-600 text-red-500' 
                                : 'bg-transparent border-transparent text-gray-500 hover:text-gray-300 hover:bg-void-900'
                            }`}
                        >
                            {cat}
                        </button>
                    ))}
                </div>

                {/* Compact Grid */}
                <div className="flex-1 overflow-y-auto p-2 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 bg-[#080808]">
                    {Object.values(BUILDING_DEFINITIONS)
                        .filter(def => def.chain === activeCategory && def.placement !== BuildingPlacement.ENEMY)
                        .map(def => {
                            const active = getActiveInstance(def.id);
                            const count = getBuildingCount(def.id);
                            
                            const reqsMet = (!def.requires || def.requires.every(reqId => buildings.some(b => b.defId === reqId)));
                            const techMet = (!def.requiredTech || researchedTechs.includes(def.requiredTech));
                            
                            const isLocked = count === 0 && (!reqsMet || !techMet);
                            
                            // Cost check for the NEXT building
                            const nextCost = getConstructionCost(def.id, count);
                            const isFreeFirst = buildings.length === 0; // the very first lair costs nothing
                            const canAfford = isFreeFirst || Object.entries(nextCost).every(([r, amt]) => (resources[r as ResourceType] || 0) >= amt);

                            return (
                                <button 
                                    key={def.id}
                                    onClick={() => setSelectedDef(def)}
                                    className={`
                                        relative h-20 w-full rounded-lg border flex items-center p-2 transition-all group overflow-hidden text-left
                                        ${count > 0 
                                            ? 'bg-void-900 border-void-700 hover:border-yellow-600' 
                                            : isLocked 
                                                ? 'bg-black/40 border-void-800 opacity-50 grayscale cursor-not-allowed' 
                                                : 'bg-void-900 border-void-800 hover:bg-void-800 hover:border-red-600'
                                        }
                                    `}
                                >
                                    {/* Icon Column */}
                                    <div className={`
                                        w-12 h-12 flex-none rounded flex items-center justify-center text-2xl mr-3 shadow-inner bg-black/30 overflow-hidden
                                    `}>
                                        {isLocked 
                                            ? <GiPadlock className="text-gray-600" /> 
                                            : <img src={def.image} alt={def.name} className="w-10 h-10 object-contain drop-shadow-md" />
                                        }
                                    </div>

                                    {/* Info Column */}
                                    <div className="flex-1 min-w-0 flex flex-col justify-center h-full">
                                        <div className={`text-xs font-bold leading-tight truncate mb-1 ${count > 0 ? 'text-gray-200' : 'text-gray-400 group-hover:text-gray-200'}`}>
                                            {def.name}
                                        </div>
                                        
                                        {count > 0 ? (
                                            <div className="flex items-center gap-1 text-[10px] text-yellow-600 font-mono">
                                                <span className="bg-yellow-950/30 px-1 rounded border border-yellow-900/50">Count: {count}</span>
                                                {/* If one is paused, show dot? Complex. Just show count. */}
                                            </div>
                                        ) : isLocked ? (
                                            <div className="text-[11px] text-red-900 font-bold uppercase tracking-wider">Locked</div>
                                        ) : (
                                            isFreeFirst ? (
                                                <div className="text-[10px] font-bold uppercase tracking-wider text-green-500">Free · your first lair</div>
                                            ) : (
                                            <div className="flex gap-1 overflow-hidden opacity-70 group-hover:opacity-100">
                                                {Object.entries(nextCost).slice(0, 2).map(([k,v]) => {
                                                    const Icon = RES_ICONS[k as ResourceType];
                                                    const color = RES_COLORS[k as ResourceType];
                                                    return (
                                                        <span key={k} className={`text-[11px] px-1 rounded flex items-center gap-0.5 ${canAfford ? 'bg-void-950 text-gray-500' : 'bg-red-950/20 text-red-500'}`}>
                                                            {formatResource(v)}{Icon && <Icon className={color} />}
                                                        </span>
                                                    )
                                                })}
                                            </div>
                                            )
                                        )}
                                    </div>

                                    {/* Status Dot */}
                                    {count > 0 && (
                                        <div className="absolute top-2 right-2 w-1.5 h-1.5 bg-green-500 rounded-full shadow-[0_0_5px_lime]" />
                                    )}
                                    {count === 0 && !isLocked && canAfford && (
                                        <div className="absolute top-2 right-2 w-1.5 h-1.5 bg-yellow-500 rounded-full animate-pulse" />
                                    )}
                                </button>
                            );
                        })
                    }
                    <div className="h-12 col-span-full" /> {/* Spacer */}
                </div>
            </div>

            {/* --- INSPECTOR MODAL --- */}
            {selectedDef && (
                <BuildingInspector 
                    def={selectedDef} 
                    activeInstance={getActiveInstance(selectedDef.id)} // Pass one instance just for showing current status if needed
                    onClose={() => setSelectedDef(null)}
                    onConstruct={() => handleConstruct(selectedDef.id)}
                    notify={notify}
                />
            )}
        </div>
    );
};
