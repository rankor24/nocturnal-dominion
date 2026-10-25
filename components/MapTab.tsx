import React, { useState, useEffect } from 'react';
import { CloseButton } from './ui/CloseButton';
import { useGameStore } from '../store/gameStore';
import { useTerritoryStore } from '../store/territoryStore';
import { ScoutResult, ActiveBuilding, BUILDING_DEFINITIONS, FactionId, ResourceType, BuildingPlacement, RealSite } from '../types';
import { scoutArea, corruptLocationNarrative } from '../services/geminiService';
import { WorldMap } from './WorldMap';
import { getDistMeters } from '../lib/geoUtils';
import { GiRadarSweep, GiThorHammer, GiSkullCrossedBones } from '../lib/icons';
import { RES_ICONS } from '../lib/icons';
import { RES_HEX } from './ResourceDisplay';
import { formatResource, resourceName } from '../lib/resourceUtils';
import { BuildingInspector } from './BuildingInspector';
import { BuildMenu } from './BuildMenu';
import { useIsDesktop } from '../hooks/useIsDesktop';
import { useEscape } from '../hooks/useEscape';

interface MapTabProps {
    notify: (msg: string) => void;
    setActiveTab: (tab: string) => void;
}

export const MapTab = ({ notify, setActiveTab }: MapTabProps) => {
    const gameState = useGameStore();
    const territoryStore = useTerritoryStore();
    const wide = useIsDesktop();
    
    // Local State specific to Map interactions
    const [isScouting, setIsScouting] = useState(false);
    const [selectedScout, setSelectedScout] = useState<ScoutResult | null>(null);
    const [selectedBuilding, setSelectedBuilding] = useState<ActiveBuilding | null>(null);
    const [corruptingId, setCorruptingId] = useState<string | null>(null);
    
    const [isBuildMenuOpen, setIsBuildMenuOpen] = useState(false);
    const [manualBuildDefId, setManualBuildDefId] = useState<string | null>(null);
    const [movingBuilding, setMovingBuilding] = useState<ActiveBuilding | null>(null);
    useEscape(() => setIsBuildMenuOpen(false), isBuildMenuOpen);
    useEscape(() => setSelectedScout(null), !!selectedScout);
    useEscape(() => { setManualBuildDefId(null); setMovingBuilding(null); }, !!manualBuildDefId || !!movingBuilding);

    // Consume Pending Build Intent
    const { pendingBuildDefId, setPendingBuild } = useGameStore();

    useEffect(() => {
        if (pendingBuildDefId) {
            setManualBuildDefId(pendingBuildDefId);
            notify(`Placement Mode: ${BUILDING_DEFINITIONS[pendingBuildDefId].name}`);
            setPendingBuild(null);
        }
    }, [pendingBuildDefId]);

    // Auto-enter placement mode if no buildings (and not already triggered by pending build)
    useEffect(() => {
        // Read the store itself: on first mount the saved game is loaded in this same commit, after this render's snapshot was taken.
        if (useGameStore.getState().buildings.length === 0 && !manualBuildDefId && !pendingBuildDefId) {
            setManualBuildDefId('dark_citadel');
            notify("Select a location to establish your Dark Citadel.");
        }
    }, [gameState.buildings.length]);

    // Keep selected building fresh from store
    useEffect(() => {
        if (selectedBuilding) {
            const updated = gameState.buildings.find(b => b.uid === selectedBuilding.uid);
            if (updated) setSelectedBuilding(updated);
            else setSelectedBuilding(null); // It was destroyed
        }
    }, [gameState.buildings, selectedBuilding]);

    const handleScout = () => {
        if (manualBuildDefId || movingBuilding) return; // Block if in placement mode

        if (!navigator.geolocation) return notify("GPS Required");
        setIsScouting(true);
        navigator.geolocation.getCurrentPosition(async (pos) => {
            gameState.setLocation(pos.coords.latitude, pos.coords.longitude);
            const res = await scoutArea(pos.coords.latitude, pos.coords.longitude);
            
            gameState.addScoutResults(res);
            // Auto-add to territory map
            res.forEach(s => territoryStore.addTerritoryFromScout(s));

            setIsScouting(false);
            if (res.length === 0) notify("Nothing found in the mist.");
            else notify(`Discovered ${res.length} potential targets.`);
        }, () => {
            setIsScouting(false);
            notify("GPS Access Denied");
        });
    };

    const handleCorrupt = async () => {
        if (!selectedScout) return;
        
        setCorruptingId(selectedScout.id);
        const narrative = await corruptLocationNarrative(selectedScout.name, BUILDING_DEFINITIONS[selectedScout.suggestedBuildingId].name);
        
        // Simulate Ritual Delay
        setTimeout(() => {
            const result = gameState.constructBuilding(selectedScout);
            if (result.success) {
                notify(narrative);
                territoryStore.claimTerritory(selectedScout.id);
                setSelectedScout(null);
            } else {
                notify(result.message);
            }
            setCorruptingId(null);
        }, 2000);
    };

    const handleManualBuildSelect = (defId: string) => {
        setManualBuildDefId(defId);
        setIsBuildMenuOpen(false);
        notify(`Select a location to build ${BUILDING_DEFINITIONS[defId].name}`);
    }

    // site: the real Riga building that was tapped (absent outside the 3D data, where a bare point is used as before)
    const handleMapClick = (lat: number, lng: number, site?: RealSite) => {
        // --- MOVING BUILDING LOGIC ---
        if (movingBuilding) {
             const result = gameState.moveBuilding(movingBuilding.uid, lat, lng, site);
             if (result.success) {
                 notify(result.message);
                 setMovingBuilding(null);
                 // Reselect it
                 const updated = gameState.buildings.find(b => b.uid === movingBuilding.uid);
                 if (updated) setSelectedBuilding(updated);
             } else {
                 notify(result.message);
             }
             return;
        }

        // --- NEW CONSTRUCTION LOGIC ---
        if (manualBuildDefId) {
             // Range check: Must be within dominion (unless it's the first building)
            const currentBuildings = useGameStore.getState().buildings;
            const isFirst = currentBuildings.length === 0;
            const def = BUILDING_DEFINITIONS[manualBuildDefId];

            if (!isFirst) {
                // If Placement is ENEMY, must NOT be on player land
                if (def.placement === BuildingPlacement.ENEMY) {
                    const onPlayerLand = territoryStore.territories.some(t => 
                        t.defendingFaction === FactionId.PLAYER && 
                        getDistMeters(lat, lng, t.lat, t.lng) <= t.radius
                    );
                    if (onPlayerLand) {
                        notify("Must be built on FOREIGN soil (outside your borders).");
                        return;
                    }
                } else {
                    // Normal building: Must be on player land
                    const onPlayerLand = territoryStore.territories.some(t => 
                        t.defendingFaction === FactionId.PLAYER && 
                        getDistMeters(lat, lng, t.lat, t.lng) <= t.radius
                     );
        
                     if (!onPlayerLand) {
                         notify("You must build within your Dominion (Red Circles).");
                         return;
                     }
                }
             }

            const name = isFirst ? "Dark Citadel" : `${def.name} Outpost`;

            const result = gameState.constructManualBuilding(
                manualBuildDefId, 
                lat, 
                lng, 
                name,
                site
            );
            
            if (result.success) {
                notify(result.message);
                setManualBuildDefId(null);
                
                // Init world if first building
                if (isFirst) { 
                    useTerritoryStore.getState().initializeWorld(lat, lng);
                    notify("The world reacts to your presence. Rivals have been spotted.");
                    setActiveTab('LAIR');
                }
            } else {
                notify(result.message);
            }
        }
    }

    // Handlers passed to WorldMap to trigger local state changes
    const onSelectScoutCallback = (s: ScoutResult) => {
        if (movingBuilding) return;
        setSelectedScout(s);
    }
    const onSelectBuildingCallback = (b: ActiveBuilding) => {
        if (movingBuilding) return;
        setSelectedBuilding(b);
    }

    // Center map logic: Prioritize Dark Citadel if built
    const citadel = gameState.buildings.find(b => b.defId === 'dark_citadel');
    const mapCenterLat = citadel ? citadel.lat : gameState.location?.lat;
    const mapCenterLng = citadel ? citadel.lng : gameState.location?.lng;

    return (
        <div className="h-full w-full relative">
            {gameState.location && mapCenterLat !== undefined && mapCenterLng !== undefined ? (
               <WorldMap
                 lat={mapCenterLat}
                 lng={mapCenterLng}
                 scoutResults={gameState.scoutResults}
                 buildings={gameState.buildings}
                 onSelectScout={onSelectScoutCallback}
                 onSelectBuilding={onSelectBuildingCallback}
                 isScouting={isScouting}
                 onScout={handleScout}
                 isPlacementMode={!!manualBuildDefId || !!movingBuilding}
                 onMapClick={handleMapClick}
                 notify={notify}
               />
            ) : (
               <div className="flex flex-col items-center justify-center h-full text-center px-4">
                 <GiRadarSweep className="text-6xl text-void-700 mb-4 animate-pulse" />
                 <p className="text-gray-500 mb-6 font-gothic text-xl">The world is shrouded in mist.</p>
                 <button onClick={handleScout} className="nd-btn-primary px-8 py-3 font-gothic tracking-widest text-base">
                   INITIALIZE DARKNESS
                 </button>
               </div>
            )}

            {/* Build button (hidden while a site is being chosen) */}
            {gameState.location && !manualBuildDefId && !movingBuilding && (
                <button
                  onClick={() => setIsBuildMenuOpen(true)}
                  aria-label="Construct a lair"
                  title="Construct a lair"
                  className="absolute bottom-8 right-24 z-[401] w-14 h-14 rounded-full bg-[rgba(10,3,3,.9)] border border-[rgba(160,40,40,.4)] flex items-center justify-center shadow-[0_10px_15px_rgba(0,0,0,.5)] text-gray-300 cursor-pointer active:scale-95 hover:text-white hover:border-red-700 transition-all"
                >
                    <GiThorHammer className="text-2xl" />
                </button>
            )}

            {/* Choosing a site: what to do and how to back out */}
            {(manualBuildDefId || movingBuilding) && (
                <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[401] w-full max-w-sm px-4">
                    <div className="bg-black/80 backdrop-blur-md p-3 rounded-lg border border-red-900 text-center mb-3 shadow-xl">
                        <div className="text-red-500 font-gothic text-lg mb-1 animate-pulse">
                            {movingBuilding ? "RELOCATING LAIR" : "SELECT CONSTRUCTION SITE"}
                        </div>
                        <div className="text-gray-300 text-xs leading-snug">
                            {movingBuilding
                                ? "Tap a building (or, outside Riga, any spot) to move there. Cost: 100 Blood."
                                : BUILDING_DEFINITIONS[manualBuildDefId!]?.placement === BuildingPlacement.ENEMY
                                    ? "Tap a building on FOREIGN LAND to corrupt it."
                                    : "Tap a building within your DOMINION to take it over."
                            }
                        </div>
                    </div>
                    <button
                      onClick={() => { setManualBuildDefId(null); setMovingBuilding(null); }}
                      className="nd-btn w-full px-6 py-2.5 rounded-full font-bold text-sm"
                    >
                        CANCEL
                    </button>
                </div>
            )}

            {/* Build menu: a drawer from the right on a wide screen, a sheet from the bottom on a phone */}
            {isBuildMenuOpen && (
                 <div className={`absolute inset-0 z-[500] flex ${wide ? 'bg-black/55 justify-end' : 'bg-black/80 backdrop-blur-sm items-end'}`} onClick={() => setIsBuildMenuOpen(false)}>
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label="Construct Lair"
                        onClick={e => e.stopPropagation()}
                        className={`bg-void-900 flex flex-col shadow-2xl ${wide ? 'w-[460px] max-w-full h-full border-l border-[#2e2e33]' : 'w-full max-h-[90%] rounded-t-2xl border-t border-[#2e2e33]'}`}
                        style={{ animation: `${wide ? 'slideLeft' : 'slideUp'} .3s ease-out` }}
                    >
                         <div className="p-4 border-b border-void-800 flex justify-between items-center bg-black/40 flex-none">
                            <div>
                                <h2 className="m-0 font-gothic font-normal text-2xl leading-8 text-red-500 tracking-[.05em]">Construct Lair</h2>
                                <p className="m-0 text-xs text-gray-400">Expand your dominion</p>
                            </div>
                            <CloseButton onClick={() => setIsBuildMenuOpen(false)} />
                         </div>
                         <BuildMenu variant="drawer" onConstruct={handleManualBuildSelect} />
                    </div>
                 </div>
            )}

            {/* Scouted site */}
            {selectedScout && (
                <div className="absolute bottom-0 left-0 right-0 sm:left-1/2 sm:-translate-x-1/2 sm:max-w-xl bg-void-900 border-t-2 border-red-800 p-5 rounded-t-2xl shadow-[0_-5px_50px_rgba(0,0,0,1)] z-[500] animate-[slideUp_0.3s_ease-out]">
                    <div className="flex justify-between items-start mb-4">
                        <div>
                            <div className="text-xs text-red-400 tracking-[.1em] mb-1 uppercase">{selectedScout.type.replace('_', ' ')}</div>
                            <h2 className="m-0 text-2xl font-gothic font-normal text-white leading-none">{selectedScout.name}</h2>
                            <div className="text-gray-400 text-sm mt-1">Suggested Lair: {BUILDING_DEFINITIONS[selectedScout.suggestedBuildingId].name}</div>
                        </div>
                        <CloseButton onClick={() => setSelectedScout(null)} />
                    </div>

                    <div className="grid grid-cols-2 gap-3 mb-6">
                        <div className="bg-black/40 p-2 rounded border border-void-700">
                             <span className="block text-xs text-gray-400 uppercase">Cost</span>
                             <div className="text-red-400 text-sm font-bold flex flex-wrap gap-2 mt-1">
                                {Object.entries(BUILDING_DEFINITIONS[selectedScout.suggestedBuildingId].baseCost).map(([k,v]) => {
                                    const Icon = RES_ICONS[k as ResourceType];
                                    return (
                                        <span key={k} className="flex items-center gap-1 bg-void-950 px-1.5 py-0.5 rounded border border-void-800">
                                            {formatResource(v as number)} {Icon && <Icon style={{ color: RES_HEX[k as ResourceType] }} />}
                                        </span>
                                    )
                                })}
                             </div>
                        </div>
                        <div className="bg-black/40 p-2 rounded border border-void-700">
                             <span className="block text-xs text-gray-400 uppercase">Production</span>
                             <div className="text-green-400 text-sm font-bold mt-1">
                                {resourceName(Object.keys(BUILDING_DEFINITIONS[selectedScout.suggestedBuildingId].outputs)[0] || '') || "Various"}
                             </div>
                        </div>
                    </div>

                    <button
                        onClick={handleCorrupt}
                        disabled={corruptingId === selectedScout.id}
                        className="nd-btn-primary w-full py-3 font-gothic text-lg"
                    >
                        {corruptingId === selectedScout.id ? (
                            <span className="flex items-center justify-center gap-2">
                                <GiSkullCrossedBones className="animate-spin" /> RITUAL IN PROGRESS...
                            </span>
                        ) : "CORRUPT LOCATION"}
                    </button>
                </div>
            )}

            {/* BUILDING INSPECTOR */}
            {selectedBuilding && (
                <BuildingInspector
                    def={BUILDING_DEFINITIONS[selectedBuilding.defId]}
                    activeInstance={selectedBuilding}
                    onClose={() => setSelectedBuilding(null)}
                    onConstruct={() => {}} // No-op for existing building
                    onMove={() => {
                        if ((gameState.resources[ResourceType.BLOOD] || 0) < 100) {
                            notify("Need 100 Blood to relocate.");
                            return;
                        }
                        setMovingBuilding(selectedBuilding);
                        setSelectedBuilding(null);
                        notify("Tap a new location to relocate.");
                    }}
                    notify={notify}
                />
            )}
        </div>
    );
};
