
import React from 'react';
import { useGameStore, getConstructionCost, getMaxSlaves, getUpgradeCost } from '../store/gameStore';
import { whyNotAffordable } from '../lib/storageHint';
import { BUILDING_DEFINITIONS, UNIT_DEFINITIONS, ActiveBuilding, BuildingDef, ResourceType, TECH_DEFINITIONS, TechEffectType, GameDifficulty } from '../types';
import { GiPerson, GiUpgrade, GiPauseButton, GiPlayButton, GiTrashCan, GiThorHammer, GiPadlock, GiCheckMark, GiRapidshareArrow, GiDatabase } from '../lib/icons';
import { RES_ICONS, RES_COLORS } from '../lib/icons';
import { getNightMultiplier, formatResource } from '../lib/resourceUtils';
import { SIZE_BANDS, chainColor } from '../lib/realBuildings';
import { CloseButton } from './ui/CloseButton';
import { ModalPortal } from './ui/ModalPortal';
import { useEscape } from '../hooks/useEscape';

interface InspectorProps {
    def: BuildingDef;
    activeInstance?: ActiveBuilding;
    onClose: () => void;
    onConstruct: () => void;
    onMove?: () => void;
    notify: (msg: string) => void;
}

const getBuildingImage = (def: BuildingDef) => {
    if (def.image) return def.image;
    return `https://placehold.co/600x350/1a1a1a/ffffff?text=${def.name}`;
};

export const BuildingInspector = ({ def, activeInstance, onClose, onConstruct, onMove, notify }: InspectorProps) => {
    const gameState = useGameStore();
    const { resources, researchedTechs, settings } = gameState;
    
    // Derived State
    const isLocked = (def.requires?.some(r => !gameState.buildings.find(b => b.defId === r)) || (def.requiredTech && !researchedTechs.includes(def.requiredTech))) && !activeInstance;
    
    // The very first lair is free (store: constructManualBuilding); later ones cost what the store will charge (it scales with how many stand).
    const isFirstLair = gameState.buildings.length === 0;
    const nextBuildCost = getConstructionCost(def.id, gameState.buildings.filter(b => b.defId === def.id).length);
    const canAfford = isFirstLair || Object.entries(nextBuildCost).every(([r, amt]) => (resources[r as ResourceType] || 0) >= amt);
    
    const maxSlaves = getMaxSlaves(def.id, activeInstance);
    const idleSlaves = resources[ResourceType.SLAVES] || 0;

    // --- Production Logic Replication ---
    const getMultipliers = (active: ActiveBuilding | undefined, def: BuildingDef, resources: Record<ResourceType, number>) => {
        if (!active) return { totalMult: 1, inputMult: 1, slaveBonus: 0, slaveMult: 1, commonMult: 1, techMultipliers: {} };

        const nightMult = getNightMultiplier();
        const corruptionMult = 1 + Math.log10(1 + (resources[ResourceType.INFLUENCE] || 0) / 500);
        const GLOBAL_PACE_MODIFIER = 0.5; 
        const efficiency = active.efficiency !== undefined ? active.efficiency : 1;
        const slaveBonus = 1 + (active.slaves * 0.02); // 2% output buff per slave

        // Calculate Input Malus based on Difficulty
        let slaveInputCostFactor = 0;
        if (settings.difficulty === GameDifficulty.MEDIUM) slaveInputCostFactor = 0.015;
        if (settings.difficulty === GameDifficulty.HARD) slaveInputCostFactor = 0.02;
        const slaveMalus = 1 + (active.slaves * slaveInputCostFactor);

        const commonMult = def.productionScaling * efficiency * nightMult * corruptionMult;
        
        // Inputs are scaled by Pace AND Difficulty Malus
        const inputMult = commonMult * GLOBAL_PACE_MODIFIER * slaveMalus;
        
        // Outputs are scaled by Pace AND Slaves (AND LEVEL if relevant)
        const levelMult = active.level || 1;
        const totalMult = levelMult * commonMult * slaveBonus * GLOBAL_PACE_MODIFIER;

        // Calculate Tech Modifiers locally for display
        const techMultipliers: Partial<Record<ResourceType, number>> = {};
        researchedTechs.forEach(techId => {
            const tech = TECH_DEFINITIONS[techId];
            if (tech) {
                tech.effects.forEach(effect => {
                    if (effect.type === TechEffectType.PRODUCTION_MODIFIER && effect.target) {
                        const res = effect.target as ResourceType;
                        techMultipliers[res] = (techMultipliers[res] || 1) + (effect.value / 100);
                    }
                });
            }
        });

        return { totalMult, inputMult, slaveBonus, commonMult, techMultipliers };
    };

    const { totalMult, inputMult, slaveBonus, commonMult, techMultipliers } = getMultipliers(activeInstance, def, resources);

    const handleSlaveChange = (delta: number) => {
        if (!activeInstance) return;
        const max = getMaxSlaves(def.id, activeInstance);
        const idle = Math.floor(resources[ResourceType.SLAVES] || 0);
        
        let change = delta;
        
        if (change > 0) {
            const space = max - activeInstance.slaves;
            if (change > space) change = space;
            if (change > idle) change = idle;
            change = Math.floor(change);
        } else {
             if (activeInstance.slaves + change < 0) change = -activeInstance.slaves;
        }

        if (change === 0) return;
        gameState.assignSlaves(activeInstance.uid, activeInstance.slaves + change);
    };

    const handleMaxSlaves = () => {
        if (!activeInstance) return;
        const max = getMaxSlaves(def.id, activeInstance);
        const idle = Math.floor(resources[ResourceType.SLAVES] || 0);
        const space = max - activeInstance.slaves;
        const toAdd = Math.min(space, idle);
        if(toAdd > 0) gameState.assignSlaves(activeInstance.uid, activeInstance.slaves + toAdd);
    }

    const handleTogglePause = () => {
        if (!activeInstance) return;
        gameState.togglePauseBuilding(activeInstance.uid);
        notify("Production toggled.");
    };

    const handleDestroy = () => {
        if (!activeInstance) return;
        if (confirm("Demolish this structure? Resources will be partially recovered.")) {
            gameState.destroyBuilding(activeInstance.uid);
            notify("Structure demolished.");
            onClose();
        }
    };

    // --- UPGRADE LOGIC (DARK CITADEL ONLY) ---
    const nextLevelCost = activeInstance && def.id === 'dark_citadel' 
        ? getUpgradeCost(def.id, activeInstance.level) 
        : null;
    
    const canAffordUpgrade = nextLevelCost 
        ? Object.entries(nextLevelCost).every(([r, amt]) => (resources[r as ResourceType] || 0) >= amt)
        : false;

    const handleUpgrade = () => {
        if (!activeInstance) return;
        const res = gameState.upgradeBuilding(activeInstance.uid);
        notify(res.message);
        if (res.success) onClose();
    }

    useEscape(onClose);

    return (
        // Portaled to <body> and fixed to the window, so the panel that opened it can't clip or shrink it.
        <ModalPortal>
        <div className="fixed inset-0 z-[1600] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200" onClick={(e) => { e.stopPropagation(); onClose(); }}>
            <div className="bg-void-900 w-full max-w-lg rounded-xl border border-void-700 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100dvh-1.5rem)]" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={def.name}>
                
                {/* Header Image */}
                <div className="relative h-32 sm:h-40 bg-black shrink-0 flex items-center justify-center overflow-hidden">
                    {/* Background Blur Effect */}
                    <img 
                        src={getBuildingImage(def)} 
                        alt="" 
                        className="absolute inset-0 w-full h-full object-cover opacity-30 blur-sm scale-110"
                    />
                    {/* Main Icon */}
                    <img 
                        src={getBuildingImage(def)} 
                        alt={def.name} 
                        className="relative z-10 w-24 h-24 object-contain drop-shadow-[0_0_15px_rgba(0,0,0,0.8)]"
                    />
                    
                    <CloseButton onClick={onClose} className="absolute top-2 right-2 z-20 bg-black/50 text-gray-200 hover:bg-red-900" />
                    <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-void-900 to-transparent p-4 pt-8">
                        <div className="flex justify-between items-end">
                            <h2 className="text-2xl font-gothic text-white drop-shadow-md">{def.name}</h2>
                            {activeInstance && <span className="text-xs bg-void-800 border border-void-600 px-2 py-0.5 rounded text-gray-400">Lv.{activeInstance.level}</span>}
                        </div>
                    </div>
                </div>

                {/* Content Scroll */}
                <div className="p-4 overflow-y-auto flex-1 custom-scrollbar">
                    <p className="text-xs text-gray-300 leading-relaxed mb-4 italic border-l-2 border-void-700 pl-3">"{def.flavor}"</p>
                    <p className="text-xs text-gray-400 mb-4">{def.description}</p>

                    {/* The real building this lair occupies (Riga 3D map): bigger buildings hold more slaves */}
                    {activeInstance?.site && (() => {
                        const band = SIZE_BANDS[activeInstance.site.band];
                        return (
                            <div className="mb-4 flex items-center gap-2 bg-black/30 px-2 py-1.5 rounded border border-void-800 text-[10px]">
                                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: chainColor(def.id) }} />
                                <span className="text-gray-200 font-bold">{band.label}</span>
                                <span className="text-gray-500">{band.floors}, {Math.round(activeInstance.site.h)} m tall</span>
                                {band.factor > 1 && <span className="ml-auto text-blue-400 font-mono">+{Math.round((band.factor - 1) * 100)}% slave capacity</span>}
                            </div>
                        );
                    })()}

                    {/* Stats Panel */}
                    <div className="grid grid-cols-2 gap-2 mb-4">
                         {/* PRODUCTION COLUMN */}
                         <div className="bg-black/30 p-2 rounded border border-void-800">
                             <h4 className="text-[10px] uppercase text-gray-500 font-bold mb-1">Current Production</h4>
                             {Object.keys(def.outputs).length === 0 && !def.outputsUnits ? <span className="text-[10px] text-gray-600">None</span> : (
                                 <div className="space-y-1">
                                     {/* Resource Outputs */}
                                     {Object.entries(def.outputs).map(([r,v]) => {
                                         const resType = r as ResourceType;
                                         const isInfluence = r === ResourceType.INFLUENCE;
                                         const corruptionMod = 1 + Math.log10(1 + (resources[ResourceType.INFLUENCE] || 0) / 500);
                                         
                                         let effectiveTotalMult = isInfluence && activeInstance ? totalMult / corruptionMod : totalMult;
                                         
                                         // Apply Tech Multiplier if exists
                                         const techMult = techMultipliers[resType] || 1;
                                         effectiveTotalMult *= techMult;

                                         // Base calculation without slave bonus for comparison (Pace modifier included in base now)
                                         const baseMult = activeInstance ? (effectiveTotalMult / slaveBonus) : 1;

                                         const rate = activeInstance ? (v * effectiveTotalMult) : v;
                                         const rateNoSlaves = activeInstance ? (v * baseMult) : v;
                                         const slavePart = activeInstance ? (rate - rateNoSlaves) : 0;
                                         
                                         const Icon = RES_ICONS[r as ResourceType];
                                         const color = RES_COLORS[r as ResourceType] || 'text-gray-400';

                                         return (
                                             <div key={r}>
                                                 <div className="flex justify-between text-[10px] font-mono text-green-400 items-center">
                                                     <div className="flex items-center gap-1">
                                                         {Icon && <Icon className={`${color}`} />}
                                                         <span>{r.replace(/_/g, ' ')}</span>
                                                     </div>
                                                     <span className="font-bold">+{rate.toFixed(2)}/s</span>
                                                 </div>
                                                 {activeInstance && activeInstance.slaves > 0 && slavePart > 0.01 && (
                                                     <div className="text-[11px] text-gray-500 text-right">
                                                         (Slaves: +{slavePart.toFixed(2)})
                                                     </div>
                                                 )}
                                                 {techMult > 1 && (
                                                     <div className="text-[11px] text-green-600 text-right">
                                                         (Tech: +{((techMult - 1) * 100).toFixed(0)}%)
                                                     </div>
                                                 )}
                                             </div>
                                         )
                                     })}
                                     {/* Unit Outputs */}
                                     {def.outputsUnits && Object.entries(def.outputsUnits).map(([u,v]) => {
                                         const rate = activeInstance ? (v * totalMult) : v;
                                         const rateNoSlaves = activeInstance ? (v * commonMult * 0.5) : v; // Approximate base
                                         const slavePart = activeInstance ? (rate - rateNoSlaves) : 0;
                                         
                                         return (
                                             <div key={u}>
                                                 <div className="flex justify-between text-[10px] font-mono text-blue-400 items-center">
                                                     <span>{UNIT_DEFINITIONS[u]?.name || u}</span> <span className="font-bold">+{rate.toFixed(2)}/s</span>
                                                 </div>
                                                 {activeInstance && activeInstance.slaves > 0 && slavePart > 0.001 && (
                                                     <div className="text-[11px] text-gray-500 text-right">
                                                         (Slaves: +{slavePart.toFixed(2)})
                                                     </div>
                                                 )}
                                             </div>
                                         )
                                     })}
                                 </div>
                             )}
                         </div>

                         {/* CONSUMPTION COLUMN */}
                         <div className="bg-black/30 p-2 rounded border border-void-800">
                             <h4 className="text-[10px] uppercase text-gray-500 font-bold mb-1">Current Consumption</h4>
                             {Object.keys(def.inputs).length === 0 ? <span className="text-[10px] text-gray-600">None</span> : (
                                 <div className="space-y-0.5">
                                     {Object.entries(def.inputs).map(([r,v]) => {
                                         const rate = activeInstance ? (v * inputMult) : v;
                                         const Icon = RES_ICONS[r as ResourceType];
                                         const color = RES_COLORS[r as ResourceType] || 'text-gray-400';
                                         return (
                                             <div key={r} className="flex justify-between text-[10px] font-mono text-red-400">
                                                 <div className="flex items-center gap-1">
                                                     {Icon && <Icon className={`${color}`} />}
                                                     <span>{r.replace(/_/g, ' ')}</span>
                                                 </div>
                                                 <span>-{rate.toFixed(2)}/s</span>
                                             </div>
                                         )
                                     })}
                                 </div>
                             )}
                         </div>
                    </div>

                    {/* What the next one costs: shown for a new building and for "build another" (unique buildings stop at one) */}
                    {!isFirstLair && (!activeInstance || !def.unique) && (
                        <div className="mb-4 bg-black/30 p-2 rounded border border-void-800">
                            <h4 className="text-[10px] uppercase text-gray-500 font-bold mb-1">{activeInstance ? 'Cost of another' : 'Cost'}</h4>
                            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                                {Object.entries(nextBuildCost).map(([r, v]) => {
                                    const Icon = RES_ICONS[r as ResourceType];
                                    const color = RES_COLORS[r as ResourceType] || 'text-gray-400';
                                    const ok = (resources[r as ResourceType] || 0) >= v;
                                    return (
                                        <span key={r} className={`flex items-center gap-1 text-[10px] font-mono ${ok ? 'text-gray-300' : 'text-red-400'}`}>
                                            {Icon && <Icon className={color} />}{r.replace(/_/g, ' ')} {formatResource(v)}
                                        </span>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {/* STORAGE CAPABILITY */}
                    {def.storage && (
                        <div className="mb-4 bg-void-950/50 p-2 rounded border border-void-800">
                            <h4 className="text-[10px] uppercase text-purple-400 font-bold mb-1 flex items-center gap-1"><GiDatabase /> Storage Capacity</h4>
                            <div className="space-y-0.5">
                                {Object.entries(def.storage).map(([r,v]) => {
                                    const Icon = RES_ICONS[r as ResourceType];
                                    const color = RES_COLORS[r as ResourceType];
                                    // Scale storage by level if active
                                    const amount = activeInstance ? v * activeInstance.level : v;
                                    return (
                                        <div key={r} className="flex justify-between text-[10px] font-mono text-gray-300">
                                            <div className="flex items-center gap-1">
                                                {Icon && <Icon className={`${color}`} />}
                                                <span>{r.replace(/_/g, ' ')} Cap</span>
                                            </div>
                                            <span className="text-purple-300">+{amount}</span>
                                        </div>
                                    )
                                })}
                            </div>
                        </div>
                    )}

                    {/* Requirements Check (Only when previewing) */}
                    {!activeInstance && isLocked && (
                        <div className="mb-4 bg-red-950/20 border border-red-900/50 p-2 rounded">
                            <h4 className="text-[10px] uppercase text-red-500 font-bold mb-1">Missing Requirements</h4>
                            <div className="space-y-0.5">
                                {def.requires?.map(req => {
                                    const met = gameState.buildings.some(b => b.defId === req);
                                    return (
                                        <div key={req} className={`text-[10px] flex items-center gap-2 ${met ? 'text-green-500' : 'text-red-400'}`}>
                                            {met ? <GiCheckMark /> : <GiPadlock />} {BUILDING_DEFINITIONS[req]?.name}
                                        </div>
                                    )
                                })}
                                {def.requiredTech && (
                                    <div className={`text-[10px] flex items-center gap-2 ${researchedTechs.includes(def.requiredTech) ? 'text-green-500' : 'text-red-400'}`}>
                                        {researchedTechs.includes(def.requiredTech) ? <GiCheckMark /> : <GiPadlock />} Tech: {def.requiredTech.replace(/_/g, ' ')}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Slave Controls */}
                    {activeInstance && maxSlaves > 0 && (
                         <div className="mb-4 bg-void-950 p-3 rounded border border-void-800">
                             <div className="flex justify-between items-center mb-2">
                                 <div className="flex items-center gap-2 text-gray-300 text-xs font-bold">
                                     <GiPerson className="text-blue-400"/> Work Force
                                 </div>
                                 <div className="text-[10px] text-green-400 font-mono">
                                     Efficiency: +{((slaveBonus - 1) * 100).toFixed(0)}%
                                 </div>
                             </div>
                             
                             <div className="flex items-center gap-2 mb-3">
                                 <button onClick={() => handleSlaveChange(-1)} disabled={activeInstance.slaves <= 0} className="w-10 h-10 rounded bg-void-800 border border-void-600 flex items-center justify-center hover:bg-red-900 text-base transition-colors disabled:opacity-30">-</button>
                                 <div className="flex-1">
                                     <div className="h-2 bg-black rounded-full overflow-hidden border border-void-700">
                                         <div className="h-full bg-blue-600 transition-all duration-300" style={{ width: `${(activeInstance.slaves / maxSlaves) * 100}%` }} />
                                     </div>
                                     <div className="flex justify-between text-[11px] text-gray-500 mt-1">
                                         <span>Assigned: {activeInstance.slaves}</span>
                                         <span>Max: {maxSlaves}</span>
                                     </div>
                                 </div>
                                 <button onClick={() => handleSlaveChange(1)} disabled={activeInstance.slaves >= maxSlaves || idleSlaves <= 0} className="w-10 h-10 rounded bg-void-800 border border-void-600 flex items-center justify-center hover:bg-green-900 text-base transition-colors disabled:opacity-30">+</button>
                             </div>

                             {/* Quick Buttons */}
                             <div className="grid grid-cols-5 gap-1 mb-2">
                                {[-100, -10, 10, 100].map(val => (
                                    <button
                                        key={val}
                                        onClick={() => handleSlaveChange(val)}
                                        disabled={val > 0 ? (activeInstance.slaves >= maxSlaves || idleSlaves <= 0) : (activeInstance.slaves <= 0)}
                                        className={`
                                            text-[11px] font-bold py-2 rounded border flex justify-center items-center transition-colors
                                            ${val > 0 
                                                ? 'bg-void-900 border-void-700 text-green-500 hover:bg-green-900/30 hover:border-green-600' 
                                                : 'bg-void-900 border-void-700 text-red-500 hover:bg-red-900/30 hover:border-red-600'
                                            }
                                            disabled:opacity-30 disabled:cursor-not-allowed
                                        `}
                                    >
                                        {val > 0 ? '+' : ''}{val}
                                    </button>
                                ))}
                                {/* MAX BUTTON */}
                                <button
                                    onClick={handleMaxSlaves}
                                    disabled={activeInstance.slaves >= maxSlaves || idleSlaves <= 0}
                                    className="text-[11px] font-bold py-2 rounded border bg-blue-900/30 border-blue-700 text-blue-400 hover:bg-blue-800 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed"
                                >
                                    MAX
                                </button>
                             </div>
                             
                             <div className="text-[10px] text-center text-gray-500 bg-black/40 py-1 rounded">
                                 Idle Slaves Available: <span className="text-white font-bold">{Math.floor(idleSlaves)}</span>
                             </div>
                         </div>
                    )}
                </div>

                {/* Footer */}
                <div className="p-3 bg-black border-t border-void-800 flex flex-col gap-2 shrink-0">
                    
                    {activeInstance ? (
                        <div className="flex flex-col gap-2">
                            {/* UPGRADE BUTTON FOR CITADEL */}
                            {def.id === 'dark_citadel' && nextLevelCost && (
                                <button 
                                    onClick={handleUpgrade}
                                    disabled={!canAffordUpgrade}
                                    className={`w-full py-3 rounded font-bold uppercase tracking-widest flex items-center justify-center gap-2 border shadow-lg transition-all active:scale-95 ${
                                        canAffordUpgrade 
                                        ? 'bg-purple-900 hover:bg-purple-800 text-white border-purple-600' 
                                        : 'bg-void-900 text-gray-500 border-void-800 cursor-not-allowed'
                                    }`}
                                >
                                    <div className="flex flex-col items-center leading-none">
                                        <div className="flex items-center gap-2"><GiUpgrade /> Upgrade Citadel (Lv.{activeInstance.level + 1})</div>
                                        <div className="flex items-center gap-2 mt-1 text-[10px] font-normal opacity-80">
                                            {Object.entries(nextLevelCost).map(([r, v]) => {
                                                const Icon = RES_ICONS[r as ResourceType];
                                                const color = RES_COLORS[r as ResourceType];
                                                return (
                                                    <span key={r} className="flex items-center gap-0.5">{formatResource(v)} {Icon && <Icon className={color} />}</span>
                                                )
                                            })}
                                        </div>
                                    </div>
                                </button>
                            )}

                            {/* More of the same kind: hands it to the map to pick a site, like a new building */}
                            {!def.unique && (
                                <>
                                    {!canAfford && (
                                        <div className="text-[10px] text-red-400 text-center leading-tight">
                                            {whyNotAffordable(nextBuildCost, resources, gameState.getResourceCaps())}
                                        </div>
                                    )}
                                    <button
                                        onClick={onConstruct}
                                        disabled={!canAfford}
                                        className={`w-full py-2 rounded font-bold text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all ${canAfford ? 'bg-red-900 hover:bg-red-800 text-white border border-red-700' : 'bg-void-900 text-red-800 border border-red-900 cursor-not-allowed'}`}
                                    >
                                        <GiThorHammer /> Build another
                                    </button>
                                </>
                            )}

                            <div className="flex gap-2">
                                <button onClick={handleTogglePause} className="flex-1 py-2 rounded bg-void-900 text-gray-400 border border-void-700 flex items-center justify-center hover:text-white">
                                    {activeInstance.paused ? <span className="flex items-center gap-2"><GiPlayButton /> RESUME</span> : <span className="flex items-center gap-2"><GiPauseButton /> PAUSE</span>}
                                </button>
                                {onMove && (
                                    <button onClick={onMove} className="w-12 rounded bg-void-900 text-gray-400 border border-void-700 flex items-center justify-center hover:text-blue-400 hover:border-blue-900" title="Relocate">
                                        <GiRapidshareArrow className="text-xl"/>
                                    </button>
                                )}
                                <button onClick={handleDestroy} className="w-12 rounded bg-void-900 text-red-800 border border-void-700 flex items-center justify-center hover:text-red-500 hover:border-red-900" title="Destroy">
                                    <GiTrashCan className="text-xl"/>
                                </button>
                            </div>
                        </div>
                    ) : (
                        <>
                        {!isLocked && !canAfford && (
                            <div className="text-[10px] text-red-400 text-center mb-2 leading-tight">
                                {whyNotAffordable(nextBuildCost, resources, gameState.getResourceCaps())}
                            </div>
                        )}
                        <button 
                            onClick={onConstruct}
                            disabled={!canAfford || isLocked}
                            className={`w-full py-2 rounded font-bold text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-all ${
                                isLocked 
                                ? 'bg-void-900 text-gray-600 border border-void-800 cursor-not-allowed' 
                                : canAfford 
                                    ? 'bg-red-900 hover:bg-red-800 text-white border border-red-700' 
                                    : 'bg-void-900 text-red-800 border border-red-900 cursor-not-allowed'
                            }`}
                        >
                            {isLocked ? <><GiPadlock /> Locked</> : <><GiThorHammer /> Place on Map</>}
                        </button>
                        </>
                    )}
                </div>
            </div>
        </div>
        </ModalPortal>
    );
};
