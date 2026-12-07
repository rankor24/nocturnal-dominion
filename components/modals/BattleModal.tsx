
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useBattleStore } from '../../store/battleStore';
import { useTerritoryStore } from '../../store/territoryStore';
import { UNIT_DEFINITIONS, FACTION_COLORS, FactionId } from '../../types';
import { BattleCanvas } from '../BattleCanvas';
import { MapBattleView } from '../battle/MapBattleView';
import { useGameStore } from '../../store/gameStore';
import { GiSwordsEmblem, GiSkullCrossedBones, GiCrownedSkull, GiExitDoor } from '../../lib/icons';
import { BattleControls } from '../battle/BattleControls';
import { ArmyStrengthPanel } from '../battle/ArmyStrengthPanel';
import { BattleLogDrawer } from '../battle/BattleLogDrawer';
import { StackInfoCard } from '../battle/StackInfoCard';
import { DeployTray } from '../battle/DeployTray';
import { SpellBar, useSpellCasting } from '../battle/SpellBar';
import { FX_V2 } from '../../lib/battle/fxLook';

export const BattleModal = () => {
    const {
        isActive, playerArmy, enemyArmy, logs,
        startBattle, retreat, battleType, skipBattle,
        battleOutcome, loot, closeBattle, initialPlayerArmy, initialEnemyArmy,
        territoryId, isFighting, battlePhase, deploymentPositions, updateDeploymentPosition,
        engagements, isPaused, playbackSpeed, endReason, morale, live, setLiveMode,
        field, fieldConfirmed, setField, setGround, scoutNonce, ground, battleRuins,
        realHost, pieces, enemyPlaces, selectedPieces, selectPieces, placeSelected, movePiece,
    } = useBattleStore();
    const ruins = useGameStore(s => s.ruins);
    const [selectedUid, setSelectedUid] = useState<string | null>(null);

    // A broken army runs off the field before the results card covers it.
    const routingTeam = endReason === 'ROUTED' ? (battleOutcome === 'VICTORY' ? 'ENEMY' : 'PLAYER') : null;
    const [resultsVisible, setResultsVisible] = useState(false);
    useEffect(() => {
        if (battleOutcome === 'NONE') { setResultsVisible(false); return; }
        const timer = setTimeout(() => setResultsVisible(true), endReason === 'ROUTED' ? 2500 : 600);
        return () => clearTimeout(timer);
    }, [battleOutcome, endReason]);
    
    // Retrieve territory to identify enemy faction color
    const territory = useTerritoryStore(s => s.territories.find(t => t.id === territoryId));
    const enemyFaction = territory ? territory.defendingFaction : FactionId.PEASANT_VILLAGES; 
    const enemyColor = FACTION_COLORS[enemyFaction] || '#808080'; // Default grey if unknown
    const playerColor = FACTION_COLORS[FactionId.PLAYER];

    // Battles are fought on the 3D map of Riga. The flat canvas stays as the fallback for a browser without WebGL2
    // (or open the game with ?canvas=1 to compare).
    const mapSupported = useMemo(() => {
        try {
            if (new URLSearchParams(window.location.search).has('canvas')) return false;
            return !!document.createElement('canvas').getContext('webgl2');
        } catch { return false; }
    }, []);
    const useMap = mapSupported && !!field;
    // Real size: the player places his own pieces by hand once the field is settled.
    const handDeploy = realHost && useMap && battlePhase === 'DEPLOYMENT' && fieldConfirmed;
    const deploy = useMemo(() => (handDeploy
        ? { pieces, enemyPlaces, selected: selectedPieces, onSelect: selectPieces, onPlace: placeSelected, onMove: movePiece }
        : undefined), [handDeploy, pieces, enemyPlaces, selectedPieces, selectPieces, placeSelected, movePiece]);
    // On the map the fight is simulated live; on the flat canvas it is pre-computed by the calculator.
    useEffect(() => { if (isActive) setLiveMode(useMap); }, [isActive, useMap, setLiveMode]);

    // Hero spells (switched on with ?fx=v2): only in a live fight, which is the map view.
    const casting = FX_V2 && useMap && isFighting && battleOutcome === 'NONE' ? live : null;
    const spells = useSpellCasting(casting);

    const [viewingLog, setViewingLog] = useState(false);
    const [dimensions, setDimensions] = useState({ width: 800, height: 600 });
    const containerRef = useRef<HTMLDivElement>(null);

    // Handle Resize
    useEffect(() => {
        const updateDim = () => {
            if (containerRef.current) {
                setDimensions({
                    width: containerRef.current.clientWidth,
                    height: containerRef.current.clientHeight
                });
            }
        };
        window.addEventListener('resize', updateDim);
        updateDim();
        // small delay to let layout settle
        setTimeout(updateDim, 100);
        return () => window.removeEventListener('resize', updateDim);
    }, [isActive]);

    if (!isActive) return null;

    const renderResultScreen = () => {
        if (battleOutcome === 'NONE' || !resultsVisible) return null;

        // Calculate Losses
        const calcLosses = (initial: any[], current: any[]) => {
            let lostCount = 0;
            let totalInitial = 0;
            initial.forEach(s => {
                totalInitial += s.count;
                const survivorStack = current.find(c => c.uid === s.uid);
                const survivorCount = survivorStack ? survivorStack.count : 0;
                lostCount += Math.max(0, s.count - survivorCount);
            });
            return { lostCount, totalInitial };
        };

        const playerStats = calcLosses(initialPlayerArmy, playerArmy);
        const enemyStats = calcLosses(initialEnemyArmy, enemyArmy);

        let title = "";
        let color = "";
        let flavor = "";
        let Icon = GiSwordsEmblem;

        if (battleOutcome === 'VICTORY') {
            title = "VICTORY";
            color = "text-yellow-500";
            flavor = "The enemy is broken. Their essence is yours.";
            Icon = GiCrownedSkull;
        } else if (battleOutcome === 'DEFEAT') {
            title = "DEFEAT";
            color = "text-red-600";
            flavor = "Your forces return to the dust from whence they came.";
            Icon = GiSkullCrossedBones;
        } else {
            title = "ESCAPED";
            color = "text-blue-400";
            flavor = "You live to fight another night.";
            Icon = GiExitDoor;
        }

        const reasonText =
            battleOutcome === 'RETREAT' && !endReason ? 'You sounded the retreat. The rear guard bought your escape.'
            : endReason === 'ROUTED' ? (battleOutcome === 'VICTORY' ? 'Their line broke and they fled into the dark.' : 'Your living soldiers broke and ran.')
            : endReason === 'STALEMATE' ? 'Dawn came before either host yielded.'
            : endReason === 'ANNIHILATED' ? (battleOutcome === 'VICTORY' ? 'Not one defender remains standing.' : 'Your host was destroyed to the last.')
            : '';

        return (
            <div className="absolute inset-0 z-50 bg-black/90 overflow-y-auto animate-in fade-in duration-500">
              {/* Scrolls when the screen is shorter than the card (a phone held sideways), so the button below can always be reached. */}
              <div className="min-h-full flex flex-col items-center justify-center p-6">
                <Icon className={`text-6xl mb-4 ${color} drop-shadow-[0_0_15px_rgba(255,255,255,0.2)]`} />
                <h1 className={`font-gothic text-4xl sm:text-5xl mb-2 ${color} tracking-widest uppercase`}>{title}</h1>
                <p className="text-gray-400 text-sm italic mb-8 font-serif text-center max-w-md">"{flavor}"</p>
                {reasonText && <p className="text-gray-500 text-xs uppercase tracking-widest mb-6 text-center">{reasonText}</p>}

                <div className="grid grid-cols-2 gap-3 sm:gap-8 w-full max-w-lg mb-8">
                    {/* Player Stats */}
                    <div className="bg-void-900/50 p-3 sm:p-4 rounded border border-void-700 text-center">
                        <div className="text-xs text-blue-400 uppercase tracking-widest mb-2 font-bold">Your Casualties</div>
                        <div className="text-2xl sm:text-3xl font-gothic text-gray-200 leading-tight">{playerStats.lostCount.toLocaleString()}<div className="text-sm text-gray-500">of {playerStats.totalInitial.toLocaleString()}</div></div>
                        <div className="text-[10px] text-red-500 mt-1 uppercase">Lost Forever</div>
                    </div>
                    {/* Enemy Stats */}
                    <div className="bg-void-900/50 p-3 sm:p-4 rounded border border-void-700 text-center">
                        <div className="text-xs text-red-400 uppercase tracking-widest mb-2 font-bold">Enemy Casualties</div>
                        <div className="text-2xl sm:text-3xl font-gothic text-gray-200 leading-tight">{enemyStats.lostCount.toLocaleString()}<div className="text-sm text-gray-500">of {enemyStats.totalInitial.toLocaleString()}</div></div>
                        <div className="text-[10px] text-green-500 mt-1 uppercase">Slaughtered</div>
                    </div>
                </div>

                <div className="w-full max-w-lg mb-8 max-h-48 overflow-y-auto text-xs">
                    {initialPlayerArmy.map(start => {
                        const end = playerArmy.find(s => s.uid === start.uid)?.count ?? 0;
                        return (
                            <div key={start.uid} className="flex justify-between border-b border-void-800 py-1 text-gray-300">
                                <span>{UNIT_DEFINITIONS[start.defId]?.name ?? start.defId}</span>
                                <span className="font-mono">
                                    {end.toLocaleString()} / {start.count.toLocaleString()}
                                    <span className="text-red-500 ml-2">−{Math.max(0, start.count - end).toLocaleString()}</span>
                                </span>
                            </div>
                        );
                    })}
                </div>

                {battleOutcome === 'VICTORY' && loot && loot.length > 0 && (
                     <div className="mb-8 w-full max-w-lg">
                         <div className="text-center text-xs text-yellow-500 uppercase tracking-widest mb-2 font-bold border-b border-yellow-900/30 pb-1">Spoils of War</div>
                         <div className="space-y-1">
                             {loot.map((l, i) => (
                                 <div key={i} className="text-sm text-gray-300 text-center bg-yellow-950/20 py-1 rounded border border-yellow-900/20">{l}</div>
                             ))}
                         </div>
                     </div>
                )}

                <div className="flex gap-4">
                    <button 
                        onClick={closeBattle}
                        className={`px-8 py-2 rounded font-bold border transition-all ${
                            battleOutcome === 'VICTORY' 
                            ? 'bg-yellow-900/50 border-yellow-700 text-yellow-500 hover:bg-yellow-900' 
                            : 'bg-red-900 border-red-700 text-white hover:bg-red-800'
                        }`}
                    >
                        {battleOutcome === 'VICTORY' ? (battleType === 'CONQUER' ? 'Claim Dominion' : 'Collect Spoils') : 'Leave Battlefield'}
                    </button>
                </div>
              </div>
            </div>
        );
    };

    return (
        <div className="nd-battle fixed inset-0 z-[2000] bg-black/95 backdrop-blur-md flex flex-col animate-in fade-in duration-300">
            {/* Header Overlay */}
            <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/90 to-transparent p-3 sm:p-4 flex flex-wrap gap-2 justify-between items-start pointer-events-none">
                <div className="pointer-events-auto">
                    <h2 className="font-gothic text-2xl text-red-500 flex items-center gap-2 drop-shadow-md">
                        <GiSwordsEmblem /> {battleType}
                    </h2>
                    {battlePhase === 'DEPLOYMENT' && (useMap && !fieldConfirmed
                        ? <div className="text-yellow-500 font-mono text-xs">CHOOSE THE BATTLEFIELD · drag to move, corners to resize, ⟳ to turn</div>
                        : <div className="text-yellow-500 font-mono text-xs animate-pulse">DEPLOYMENT PHASE</div>)}
                    {isFighting && <div className="text-red-400 font-mono text-xs animate-pulse">Total War Engaged...</div>}
                </div>
                
                {/* Army Strength HUD */}
                <div className="flex gap-3 sm:gap-4 w-full sm:w-auto justify-between">
                    <ArmyStrengthPanel title="Your Army" color={playerColor} initial={initialPlayerArmy} current={playerArmy} morale={morale.PLAYER} align="left" />
                    <ArmyStrengthPanel title="Enemy Army" color={enemyColor} initial={initialEnemyArmy} current={enemyArmy} morale={morale.ENEMY} align="right" />
                </div>
            </div>

            {/* BATTLE SIMULATION CANVAS */}
            <div ref={containerRef} className="flex-1 w-full h-full bg-[#050505] relative">
                {useMap && field && (
                    <MapBattleView
                        playerArmy={playerArmy}
                        enemyArmy={enemyArmy}
                        isPaused={isPaused}
                        playerColor={playerColor}
                        enemyColor={enemyColor}
                        phase={battlePhase}
                        deploymentPositions={deploymentPositions}
                        onUpdatePosition={updateDeploymentPosition}
                        engagements={engagements}
                        playbackSpeed={playbackSpeed}
                        routingTeam={routingTeam}
                        selectedUid={selectedUid}
                        onSelectStack={setSelectedUid}
                        field={field}
                        editingField={battlePhase === 'DEPLOYMENT' && !fieldConfirmed}
                        onFieldChange={setField}
                        onGround={setGround}
                        scoutNonce={scoutNonce}
                        ruins={ruins}
                        battleRuins={battleRuins}
                        ground={ground}
                        target={territory ? { lat: territory.lat, lng: territory.lng } : null}
                        liveSim={live?.sim ?? null}
                        deploy={deploy}
                        aim={spells.aim}
                    />
                )}
                {handDeploy && <DeployTray />}
                {!useMap && containerRef.current && (
                    <BattleCanvas
                        playerArmy={playerArmy}
                        enemyArmy={enemyArmy}
                        width={dimensions.width}
                        height={dimensions.height}
                        isPaused={isPaused}
                        playerColor={playerColor}
                        enemyColor={enemyColor}
                        phase={battlePhase}
                        deploymentPositions={deploymentPositions}
                        onUpdatePosition={updateDeploymentPosition}
                        engagements={engagements}
                        playbackSpeed={playbackSpeed}
                        routingTeam={routingTeam}
                        selectedUid={selectedUid}
                        onSelectStack={setSelectedUid}
                    />
                )}
                
                {/* Visual Overlay Gradient for cinematic look (flat canvas only: the map has its own light) */}
                {!useMap && (
                    <div 
                        className="absolute inset-0 pointer-events-none mix-blend-overlay" 
                        style={{ background: `linear-gradient(90deg, ${playerColor}20 0%, transparent 50%, ${enemyColor}20 100%)` }}
                    />
                )}
            </div>

            {viewingLog && battleOutcome === 'NONE' && <BattleLogDrawer logs={logs} onClose={() => setViewingLog(false)} />}
            {selectedUid && battleOutcome === 'NONE' && (
                <StackInfoCard uid={selectedUid} playerArmy={playerArmy} enemyArmy={enemyArmy} positions={deploymentPositions} field={useMap ? field?.place : undefined} onClose={() => setSelectedUid(null)} />
            )}

            {/* Result Overlay */}
            {renderResultScreen()}

            {/* Controls Bar */}
            <div className={`absolute bottom-0 left-0 right-0 z-20 px-2 pt-6 pb-3 sm:p-4 bg-gradient-to-t from-black/80 to-transparent flex flex-col items-center gap-2 pointer-events-none ${battleOutcome !== 'NONE' ? 'hidden' : ''}`}>
                {casting && <div className="pointer-events-auto max-w-full"><SpellBar battle={casting} armed={spells.armed} onArm={spells.setArmed} /></div>}
                <div className="pointer-events-auto max-w-full"><BattleControls onToggleLog={() => setViewingLog(v => !v)} logOpen={viewingLog} choosingField={useMap && !fieldConfirmed} /></div>
            </div>
        </div>
    );
};
