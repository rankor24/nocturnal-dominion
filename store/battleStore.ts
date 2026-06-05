
import { create } from 'zustand';
import { ArmyStack, UNIT_DEFINITIONS, UnitSpecial, FactionId, TerritoryTier, TerritoryAction, ITEM_DEFINITIONS } from '../types';
import { calculateStackStats } from '../lib/armyUtils';
import { useGameStore } from './gameStore';
import { useTerritoryStore } from './territoryStore';
import { useFactionStore } from './factionStore';

export interface CombatLogEntry {
    round: number;
    message: string;
    type: 'damage' | 'death' | 'heal' | 'info';
}

interface BattleState {
    isActive: boolean;
    territoryId: string | null;
    battleType: 'RAID' | 'CONQUER';
    battlePhase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
    
    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    initialPlayerArmy: ArmyStack[];
    initialEnemyArmy: ArmyStack[];
    
    // For Skip Functionality
    simulationInterval: any;
    pendingFinalPlayerArmy: ArmyStack[];
    pendingFinalEnemyArmy: ArmyStack[];
    
    // Normalized coordinates (0-1) for deployment
    deploymentPositions: Record<string, {x: number, y: number}>;

    battleOutcome: 'NONE' | 'VICTORY' | 'DEFEAT' | 'RETREAT';
    loot: string[] | null;
    
    logs: CombatLogEntry[];
    isFighting: boolean;

    // Actions
    initBattle: (territoryId: string, type: 'RAID' | 'CONQUER') => void;
    updateDeploymentPosition: (uid: string, x: number, y: number) => void;
    startBattle: () => void;
    skipBattle: () => void;
    retreat: () => void;
    closeBattle: () => void;
}

// Rebalanced Scaling Logic: 1000 min -> 3M max (x10 Scaling applied)
export const generateEnemyGarrison = (faction: FactionId, tier: TerritoryTier): ArmyStack[] => {
    const stacks: ArmyStack[] = [];
    
    // Tier Scaling Map (approximate total units)
    let baseMultiplier = 1;
    
    switch (tier) {
        case TerritoryTier.UNCLAIMED:
        case TerritoryTier.OUTPOST:
            baseMultiplier = 2; // ~100 units
            break;
        case TerritoryTier.ESTABLISHED:
            baseMultiplier = 50; // ~2500 units
            break;
        case TerritoryTier.STRONGHOLD:
            baseMultiplier = 500; // ~25k units
            break;
        case TerritoryTier.DOMINION:
            baseMultiplier = 2000; // ~100k units
            break;
        default:
            baseMultiplier = 2;
    }

    // Random variation +/- 20%
    const scale = baseMultiplier * (0.8 + Math.random() * 0.4);

    const addStack = (defId: string, baseRatio: number) => {
        const count = Math.floor(baseRatio * scale);
        const def = UNIT_DEFINITIONS[defId];
        if (count > 0 && def) {
            stacks.push({
                uid: Math.random().toString(36).substr(2, 9),
                defId,
                count,
                totalHp: count * def.baseStats.hp,
                upgrades: [],
                equippedItems: []
            });
        }
    };

    if (faction === FactionId.PEASANT_VILLAGES) {
        addStack('peasant_militia', 100); 
        if (tier >= 2) addStack('town_guard', 40);
        if (tier >= 3) addStack('battle_priest', 10);
    } else if (faction === FactionId.CHURCH_INQUISITION) {
        addStack('crusader', 25);
        addStack('battle_priest', 15);
        addStack('crossbowman', 50);
        if (tier >= 3) addStack('inquisitor', 10);
        if (tier >= 3) addStack('witch_hunter', 5); 
        if (tier >= 4) { addStack('witch_hunter', 15); addStack('seraphim', 0.1); } 
    } else if (faction === FactionId.MERCHANT_GUILD) {
        addStack('town_guard', 80);
        addStack('crossbowman', 60); 
        if (tier >= 3) addStack('crusader', 10);
        if (tier >= 4) addStack('bombard_cannon', 2); 
    } else if (faction === FactionId.VAMPIRE_HUNTERS) {
        addStack('witch_hunter', 10); 
        addStack('crossbowman', 80);
        addStack('inquisitor', 30);
        if (tier >= 3) addStack('witch_hunter', 20);
        if (tier >= 4) { addStack('vampire_hunter', 1); addStack('seraphim', 0.1); }
    } else {
        addStack('zombie', 50);
        addStack('skeleton_warrior', 50);
        if (tier >= 2) { addStack('spectre', 20); addStack('blood_knight', 10); }
        if (tier >= 3) { addStack('lich', 5); addStack('sanguine_lord', 3); }
        if (tier >= 4) { addStack('bone_dragon', 0.2); }
    }
    return stacks;
};

const simulateRound = (pArmy: ArmyStack[], eArmy: ArmyStack[]): { p: ArmyStack[], e: ArmyStack[] } => {
    type Combatant = { stack: ArmyStack; side: 'PLAYER' | 'ENEMY'; index: number; speed: number };
    const combatants: Combatant[] = [
        ...pArmy.map((s, i) => ({ stack: s, side: 'PLAYER' as const, index: i, speed: UNIT_DEFINITIONS[s.defId].baseStats.speed })),
        ...eArmy.map((s, i) => ({ stack: s, side: 'ENEMY' as const, index: i, speed: UNIT_DEFINITIONS[s.defId].baseStats.speed }))
    ].filter(c => c.stack.count > 0);
    combatants.sort((a, b) => b.speed - a.speed);

    combatants.forEach(attacker => {
        if (attacker.stack.count <= 0) return;
        const targets = attacker.side === 'PLAYER' ? eArmy : pArmy;
        const liveTargets = targets.filter(t => t.count > 0);
        if (liveTargets.length === 0) return;
        const targetStack = liveTargets[Math.floor(Math.random() * liveTargets.length)];
        const targetDef = UNIT_DEFINITIONS[targetStack.defId];
        const atkStats = calculateStackStats(attacker.stack, attacker.side === 'PLAYER' ? pArmy : eArmy);
        const defStats = calculateStackStats(targetStack, attacker.side === 'PLAYER' ? eArmy : pArmy);
        const baseDmg = atkStats.effectiveDamage * (0.9 + Math.random() * 0.2);
        const mitigation = 1 + (defStats.defense / 20); 
        const finalDmg = Math.floor(baseDmg / mitigation);
        targetStack.totalHp = Math.max(0, targetStack.totalHp - finalDmg);
        const singleUnitHp = targetDef.baseStats.hp;
        targetStack.count = Math.ceil(targetStack.totalHp / singleUnitHp);
        if (atkStats.activeSynergies.includes('Lifesteal')) {
            const heal = Math.floor(finalDmg * 0.2);
            attacker.stack.totalHp += heal;
            const maxHp = attacker.stack.count * UNIT_DEFINITIONS[attacker.stack.defId].baseStats.hp;
            if (attacker.stack.totalHp > maxHp) attacker.stack.totalHp = maxHp;
        }
    });
    return { p: pArmy.filter(s => s.count > 0), e: eArmy.filter(s => s.count > 0) };
};

// Internal Helper to finalize battle state
const resolveBattleOutcome = (set: any, get: any, finalPlayerArmy: ArmyStack[], finalEnemyArmy: ArmyStack[]) => {
    const state = get();
    const winner = finalPlayerArmy.length > 0 ? 'PLAYER' : 'ENEMY';
    const game = useGameStore.getState();
    const tStore = useTerritoryStore.getState();
    let lootReport: string[] = [];

    if (winner === 'PLAYER') {
        game.army = finalPlayerArmy; 
        if (state.territoryId) {
            if (state.battleType === 'CONQUER') {
                const res = tStore.claimTerritory(state.territoryId, true);
                lootReport.push(res.message);
            } else {
                const res = tStore.performTerritoryAction(state.territoryId, TerritoryAction.RAID, true);
                lootReport.push(res.message);
            }
        }
        
        // ITEM DROP LOGIC
        if (Math.random() < 0.4) {
            const possibleItems = Object.keys(ITEM_DEFINITIONS);
            const itemId = possibleItems[Math.floor(Math.random() * possibleItems.length)];
            const itemDef = ITEM_DEFINITIONS[itemId];
            if (itemDef) {
                lootReport.push(`Looted Item: ${itemDef.name}`);
                useGameStore.setState(gs => ({
                    inventory: [...gs.inventory, {
                        id: Math.random().toString(36).substr(2, 9),
                        defId: itemId,
                        ...itemDef
                    }]
                }));
            }
        }
        set({ loot: lootReport });
    } else {
        game.army = []; 
        game.addLog({ type: 'Error', action: 'Defeat', data: "Army annihilated." });
    }
    game.saveState();

    set({ 
        playerArmy: finalPlayerArmy, 
        enemyArmy: finalEnemyArmy, 
        battleOutcome: winner === 'PLAYER' ? 'VICTORY' : 'DEFEAT', 
        battlePhase: 'RESULTS',
        isFighting: false,
        simulationInterval: null,
        pendingFinalPlayerArmy: [],
        pendingFinalEnemyArmy: []
    });
};

export const useBattleStore = create<BattleState>((set, get) => ({
    isActive: false,
    territoryId: null,
    battleType: 'RAID',
    battlePhase: 'DEPLOYMENT',
    playerArmy: [],
    enemyArmy: [],
    initialPlayerArmy: [],
    initialEnemyArmy: [],
    deploymentPositions: {},
    battleOutcome: 'NONE',
    loot: null,
    logs: [],
    isFighting: false,
    simulationInterval: null,
    pendingFinalPlayerArmy: [],
    pendingFinalEnemyArmy: [],

    initBattle: (territoryId, type) => {
        const game = useGameStore.getState();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
        if (!territory) return;
        if (game.army.length === 0) { game.addLog({ type: 'Error', action: 'Battle', data: "No army to command." }); return; }
        const enemies = generateEnemyGarrison(territory.defendingFaction, territory.controlTier);
        const playerClones = JSON.parse(JSON.stringify(game.army));
        const enemyClones = JSON.parse(JSON.stringify(enemies));
        
        // Generate Default Positions
        const positions: Record<string, {x: number, y: number}> = {};
        playerClones.forEach((s: ArmyStack, i: number) => {
            positions[s.uid] = {
                x: 0.1 + ((i / Math.max(1, playerClones.length)) * 0.8) + (Math.random() * 0.05),
                y: 0.65 + (Math.random() * 0.2)
            };
        });
        enemyClones.forEach((s: ArmyStack, i: number) => {
            positions[s.uid] = {
                x: 0.1 + ((i / Math.max(1, enemyClones.length)) * 0.8) + (Math.random() * 0.05),
                y: 0.1 + (Math.random() * 0.2)
            };
        });

        set({ 
            isActive: true, 
            territoryId, 
            battleType: type, 
            battlePhase: 'DEPLOYMENT', 
            playerArmy: playerClones, 
            enemyArmy: enemies, 
            initialPlayerArmy: JSON.parse(JSON.stringify(playerClones)), 
            initialEnemyArmy: enemyClones, 
            deploymentPositions: positions,
            battleOutcome: 'NONE', 
            loot: null, 
            logs: [{ round: 0, message: `Battle started at ${territory.name}! Deploy your forces.`, type: 'info' }], 
            isFighting: false,
            simulationInterval: null,
            pendingFinalPlayerArmy: [],
            pendingFinalEnemyArmy: []
        });
    },

    updateDeploymentPosition: (uid, x, y) => {
        set(state => ({
            deploymentPositions: {
                ...state.deploymentPositions,
                [uid]: { x, y }
            }
        }));
    },

    startBattle: () => {
        const state = get();
        if (state.isFighting || state.battleOutcome !== 'NONE') return;
        
        set({ isFighting: true, battlePhase: 'COMBAT' });
        
        let simP = JSON.parse(JSON.stringify(state.playerArmy));
        let simE = JSON.parse(JSON.stringify(state.enemyArmy));
        let rounds = 0;
        
        // Pre-calculate full result
        while (simP.length > 0 && simE.length > 0 && rounds < 300) {
            const res = simulateRound(simP, simE);
            simP = res.p; simE = res.e; rounds++;
        }
        const finalPlayerArmy = simP;
        const finalEnemyArmy = simE;
        
        // Store final results for Skip functionality
        set({ pendingFinalPlayerArmy: finalPlayerArmy, pendingFinalEnemyArmy: finalEnemyArmy });
        
        const marchDuration = 2000; 
        const combatDuration = 25000; // RESTORED: Original duration
        const totalDuration = marchDuration + combatDuration;
        const fps = 30; 
        
        const totalFrames = (totalDuration / 1000) * fps;
        const marchFrames = (marchDuration / 1000) * fps;
        let frame = 0;
        
        const interval = setInterval(() => {
            frame++;
            const s = get();
            
            // Check if battle was cancelled/skipped externally
            if (!s.isFighting) {
                clearInterval(interval);
                return;
            }

            if (frame >= marchFrames) {
                const combatProgress = (frame - marchFrames) / (totalFrames - marchFrames);
                const progress = Math.max(0, Math.min(1, combatProgress));
                
                // Interpolate counts for animation
                const currentP = s.initialPlayerArmy.map((init: ArmyStack) => {
                    const final = finalPlayerArmy.find((f: ArmyStack) => f.uid === init.uid);
                    const finalCount = final ? final.count : 0;
                    const diff = init.count - finalCount;
                    const currCount = Math.floor(init.count - (diff * progress));
                    const def = UNIT_DEFINITIONS[init.defId];
                    return { ...init, count: Math.max(0, currCount), totalHp: currCount * (def?.baseStats.hp || 1) };
                });
                const currentE = s.initialEnemyArmy.map((init: ArmyStack) => {
                    const final = finalEnemyArmy.find((f: ArmyStack) => f.uid === init.uid);
                    const finalCount = final ? final.count : 0;
                    const diff = init.count - finalCount;
                    const currCount = Math.floor(init.count - (diff * progress));
                    const def = UNIT_DEFINITIONS[init.defId];
                    return { ...init, count: Math.max(0, currCount), totalHp: currCount * (def?.baseStats.hp || 1) };
                });
                set({ playerArmy: currentP, enemyArmy: currentE });
            }
            if (frame >= totalFrames) {
                clearInterval(interval);
                resolveBattleOutcome(set, get, finalPlayerArmy, finalEnemyArmy);
            }
        }, 1000 / fps);
        
        set({ simulationInterval: interval });
    },

    skipBattle: () => {
        const { simulationInterval, pendingFinalPlayerArmy, pendingFinalEnemyArmy } = get();
        if (simulationInterval) clearInterval(simulationInterval);
        resolveBattleOutcome(set, get, pendingFinalPlayerArmy, pendingFinalEnemyArmy);
    },

    retreat: () => {
        const s = get();
        if (s.simulationInterval) clearInterval(s.simulationInterval);
        useGameStore.setState({ army: s.playerArmy }); 
        set({ battleOutcome: 'RETREAT', isFighting: false, battlePhase: 'RESULTS', simulationInterval: null });
        useGameStore.getState().addLog({ type: 'Response', action: 'Retreat', data: "You fled the battlefield." });
    },

    closeBattle: () => set({ 
        isActive: false, 
        isFighting: false, 
        battleOutcome: 'NONE', 
        loot: null, 
        logs: [], 
        initialPlayerArmy: [], 
        initialEnemyArmy: [],
        simulationInterval: null 
    })
}));
