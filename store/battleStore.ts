import { create } from 'zustand';
import { ArmyStack, UNIT_DEFINITIONS, FactionId, TerritoryTier, TerritoryAction, ITEM_DEFINITIONS, FACTION_COLORS } from '../types';
import { useGameStore } from './gameStore';
import { useTerritoryStore } from './territoryStore';
import { createRng, garrisonSeed, hashString } from '../lib/battle/rng';
import { autoDeploy } from '../lib/battle/deploy';
import { resolveBattle, unitHp } from '../lib/battle/resolve';
import { RULES } from '../lib/battle/rules';
import { battleDuration, sampleTimeline } from '../lib/battle/playback';
import { LiveBattle } from '../lib/battle/live';
import type { BattleEndReason, BattleTimeline, CombatLogEntry, Engagement, Team } from '../lib/battle/types';
export type { CombatLogEntry } from '../lib/battle/types';

export type PlaybackSpeed = 1 | 2 | 4 | 8;

interface BattleState {
    isActive: boolean;
    territoryId: string | null;
    battleType: 'RAID' | 'CONQUER';
    battlePhase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';

    playerArmy: ArmyStack[];
    enemyArmy: ArmyStack[];
    initialPlayerArmy: ArmyStack[];
    initialEnemyArmy: ArmyStack[];

    // Normalized coordinates (0-1) for deployment
    deploymentPositions: Record<string, {x: number, y: number}>;

    battleSeed: number;
    /** Flat-canvas fallback: the whole fight pre-computed by the calculator, then played back. */
    timeline: BattleTimeline | null;
    /** On the 3D map: the fight is simulated live from where the regiments really are (lib/battle/live.ts). */
    live: LiveBattle | null;
    /** Set by the battle screen: true when the fight is shown on the 3D map (live), false on the flat canvas. */
    liveMode: boolean;
    /** Last timeline frame reached by playback. */
    frameIndex: number;
    /** Playback clock in battle-ms. Advances PLAYBACK_STEP_MS × speed per step. */
    elapsedMs: number;
    engagements: Engagement[];
    morale: Record<Team, number>;
    playbackSpeed: PlaybackSpeed;
    isPaused: boolean;
    playbackTimer: ReturnType<typeof setTimeout> | null;

    battleOutcome: 'NONE' | 'VICTORY' | 'DEFEAT' | 'RETREAT';
    endReason: BattleEndReason | null;
    loot: string[] | null;

    logs: CombatLogEntry[];
    isFighting: boolean;

    // Actions
    initBattle: (territoryId: string, type: 'RAID' | 'CONQUER') => void;
    updateDeploymentPosition: (uid: string, x: number, y: number) => void;
    autoDeployPlayer: () => void;
    startBattle: () => void;
    /** Fight it out at once, without watching: the same rules run to the end. */
    autoResolve: () => void;
    setLiveMode: (on: boolean) => void;
    pauseBattle: () => void;
    resumeBattle: () => void;
    setPlaybackSpeed: (speed: PlaybackSpeed) => void;
    skipBattle: () => void;
    retreat: () => void;
    closeBattle: () => void;
}

type SetFn = (partial: Partial<BattleState>) => void;
type GetFn = () => BattleState;

// Rebalanced Scaling Logic: 1000 min -> 3M max (x10 Scaling applied)
export const generateEnemyGarrison = (faction: FactionId, tier: TerritoryTier, seed: number): ArmyStack[] => {
    const rng = createRng(seed);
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
    const scale = baseMultiplier * (0.8 + rng() * 0.4);

    const addStack = (defId: string, baseRatio: number) => {
        const count = Math.floor(baseRatio * scale);
        const def = UNIT_DEFINITIONS[defId];
        if (count > 0 && def) {
            stacks.push({
                uid: `g${seed.toString(36)}-${stacks.length}`,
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

/** How often playback updates the store, in real ms. */
export const PLAYBACK_STEP_MS = RULES.tickMs;

const LOG_CAP = 200;

const finishBattle = (set: SetFn, get: GetFn) => {
    const s = get();
    if (!s.timeline && !s.live) return;
    if (s.playbackTimer) clearTimeout(s.playbackTimer);
    const liveResult = s.live ? s.live.outcome() : null;
    const { winner, reason, finalPlayer, finalEnemy } = liveResult ?? s.timeline!;
    const frames = s.timeline?.frames ?? [];
    const game = useGameStore.getState();
    const tStore = useTerritoryStore.getState();
    const loot: string[] = [];

    const outcome: BattleState['battleOutcome'] =
        winner === 'PLAYER' ? 'VICTORY'
        : winner === 'ENEMY' ? 'DEFEAT'
        : finalPlayer.length > 0 ? 'RETREAT' : 'DEFEAT';

    // Survivors always come home (SURVIVOR stacks, routed remnants, stalemate withdrawals).
    useGameStore.setState({ army: finalPlayer });

    if (outcome === 'VICTORY' && s.territoryId) {
        const res = s.battleType === 'CONQUER'
            ? tStore.claimTerritory(s.territoryId, true)
            : tStore.performTerritoryAction(s.territoryId, TerritoryAction.RAID, true);
        loot.push(res.message);

        const lootRng = createRng(s.battleSeed ^ 0x5bd1e995);
        if (lootRng() < 0.4) {
            const possibleItems = Object.keys(ITEM_DEFINITIONS);
            const itemId = possibleItems[Math.floor(lootRng() * possibleItems.length)];
            const itemDef = ITEM_DEFINITIONS[itemId];
            if (itemDef) {
                loot.push(`Looted Item: ${itemDef.name}`);
                useGameStore.setState(gs => ({
                    inventory: [...gs.inventory, { id: Math.random().toString(36).substr(2, 9), ...itemDef }],
                }));
            }
        }
    }
    if (outcome === 'DEFEAT') {
        game.addLog({ type: 'Error', action: 'Defeat', data: finalPlayer.length > 0 ? 'Army broken. Survivors crawl home.' : 'Army annihilated.' });
    }
    useGameStore.getState().saveState();

    // FINISH can skip ahead — keep the events the player didn't watch (pre-computed fights only).
    const unseenLogs = frames.slice(s.frameIndex + 1).flatMap(f => f.log);
    set({
        playerArmy: finalPlayer,
        enemyArmy: finalEnemy,
        frameIndex: Math.max(0, frames.length - 1),
        elapsedMs: s.live ? s.live.elapsedMs : battleDuration(s.timeline!),
        morale: s.live ? { ...s.live.morale } : frames[frames.length - 1].morale,
        engagements: [],
        logs: [...s.logs, ...unseenLogs].slice(-LOG_CAP),
        battleOutcome: outcome,
        endReason: reason,
        loot,
        battlePhase: 'RESULTS',
        isFighting: false,
        isPaused: false,
        playbackTimer: null,
    });
};

const scheduleNextStep = (set: SetFn, get: GetFn) => {
    const s = get();
    if ((!s.timeline && !s.live) || !s.isFighting || s.isPaused) return;
    const timer = setTimeout(() => {
        const st = get();
        if ((!st.timeline && !st.live) || !st.isFighting || st.isPaused) return;
        if (st.live) {
            // Live: one tick of battle per PLAYBACK_STEP_MS at 1×, several at 2-8×.
            const live = st.live;
            const newLogs: CombatLogEntry[] = [];
            let frame = null;
            for (let k = 0; k < st.playbackSpeed && !live.ended; k++) {
                frame = live.step(true);
                if (frame) newLogs.push(...frame.log);
            }
            if (frame) {
                set({
                    elapsedMs: live.elapsedMs,
                    playerArmy: frame.player,
                    enemyArmy: frame.enemy,
                    engagements: frame.engagements,
                    morale: frame.morale,
                    logs: newLogs.length > 0 ? [...st.logs, ...newLogs].slice(-LOG_CAP) : st.logs,
                    playbackTimer: null,
                });
            }
            if (live.ended) { finishBattle(set, get); return; }
            scheduleNextStep(set, get);
            return;
        }
        const timeline = st.timeline!;
        const { frames } = timeline;
        const elapsedMs = st.elapsedMs + PLAYBACK_STEP_MS * st.playbackSpeed;
        const sample = sampleTimeline(timeline, elapsedMs, st.initialPlayerArmy, st.initialEnemyArmy);
        if (sample.done) {
            finishBattle(set, get);
            return;
        }
        // Events from every tick passed since the last step (several at 4×).
        const newLogs = frames.slice(st.frameIndex + 1, sample.frameIndex + 1).flatMap(f => f.log);
        set({
            elapsedMs,
            frameIndex: sample.frameIndex,
            playerArmy: sample.player,
            enemyArmy: sample.enemy,
            engagements: sample.engagements,
            morale: sample.morale,
            logs: newLogs.length > 0 ? [...st.logs, ...newLogs].slice(-LOG_CAP) : st.logs,
            playbackTimer: null,
        });
        scheduleNextStep(set, get);
    }, PLAYBACK_STEP_MS);
    set({ playbackTimer: timer });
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
    battleSeed: 0,
    timeline: null,
    live: null,
    liveMode: false,
    frameIndex: 0,
    elapsedMs: 0,
    engagements: [],
    morale: { PLAYER: 100, ENEMY: 100 },
    playbackSpeed: 1,
    isPaused: false,
    playbackTimer: null,
    battleOutcome: 'NONE',
    endReason: null,
    loot: null,
    logs: [],
    isFighting: false,

    initBattle: (territoryId, type) => {
        const game = useGameStore.getState();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
        if (!territory) return;
        if (game.army.length === 0) { game.addLog({ type: 'Error', action: 'Battle', data: "No army to command." }); return; }
        const enemies = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
        const playerClones: ArmyStack[] = JSON.parse(JSON.stringify(game.army));
        const positions = { ...autoDeploy(playerClones, 'PLAYER'), ...autoDeploy(enemies, 'ENEMY') };

        set({
            isActive: true,
            territoryId,
            battleType: type,
            battlePhase: 'DEPLOYMENT',
            playerArmy: playerClones,
            enemyArmy: enemies,
            initialPlayerArmy: JSON.parse(JSON.stringify(playerClones)),
            initialEnemyArmy: JSON.parse(JSON.stringify(enemies)),
            deploymentPositions: positions,
            battleSeed: hashString(`${territoryId}:${Date.now()}`),
            timeline: null,
            live: null,
            frameIndex: 0,
            elapsedMs: 0,
            engagements: [],
            morale: { PLAYER: 100, ENEMY: 100 },
            isPaused: false,
            playbackTimer: null,
            battleOutcome: 'NONE',
            endReason: null,
            loot: null,
            logs: [{ tick: 0, message: `Battle started at ${territory.name}! Deploy your forces.`, type: 'info' }],
            isFighting: false,
        });
    },

    updateDeploymentPosition: (uid, x, y) => {
        set({ deploymentPositions: { ...get().deploymentPositions, [uid]: { x, y } } });
    },

    autoDeployPlayer: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        set({ deploymentPositions: { ...s.deploymentPositions, ...autoDeploy(s.playerArmy, 'PLAYER') } });
    },

    startBattle: () => {
        const s = get();
        if (s.isFighting || s.battleOutcome !== 'NONE') return;
        if (s.liveMode) {
            const territory = useTerritoryStore.getState().territories.find(t => t.id === s.territoryId);
            const live = new LiveBattle({
                player: s.playerArmy,
                enemy: s.enemyArmy,
                positions: s.deploymentPositions,
                seed: s.battleSeed,
                quality: useGameStore.getState().settings.graphics,
                playerColor: FACTION_COLORS[FactionId.PLAYER],
                enemyColor: (territory && FACTION_COLORS[territory.defendingFaction]) || '#808080',
            });
            set({
                live,
                timeline: null,
                frameIndex: 0,
                elapsedMs: 0,
                isFighting: true,
                isPaused: false,
                battlePhase: 'COMBAT',
                logs: [...s.logs, { tick: 0, message: 'The hosts close…', type: 'info' as const }],
            });
            scheduleNextStep(set, get);
            return;
        }
        const timeline = resolveBattle({
            player: s.playerArmy,
            enemy: s.enemyArmy,
            positions: s.deploymentPositions,
            seed: s.battleSeed,
        });
        set({
            timeline,
            frameIndex: 0,
            elapsedMs: 0,
            isFighting: true,
            isPaused: false,
            battlePhase: 'COMBAT',
            logs: [...s.logs, { tick: 0, message: 'The hosts close…', type: 'info' as const }],
        });
        scheduleNextStep(set, get);
    },

    autoResolve: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        get().startBattle();
        get().skipBattle();
    },

    setLiveMode: (on) => {
        if (get().liveMode !== on) set({ liveMode: on });
    },

    pauseBattle: () => {
        const s = get();
        if (!s.isFighting || s.isPaused) return;
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        set({ isPaused: true, playbackTimer: null });
    },

    resumeBattle: () => {
        if (!get().isPaused) return;
        set({ isPaused: false });
        scheduleNextStep(set, get);
    },

    // The next playback step reads the new speed; no rescheduling needed.
    setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),

    // FINISH: a live fight is fought to the end at once by the same rules; a pre-computed one jumps to its end.
    skipBattle: () => {
        const s = get();
        if (s.live && !s.live.ended) s.live.finish();
        finishBattle(set, get);
    },

    retreat: () => {
        const s = get();
        if (s.battleOutcome !== 'NONE') return;
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        // Retreating mid-fight costs a rear guard. Retreating from deployment is free.
        const survivors = s.isFighting
            ? s.playerArmy
                .filter(st => st.count > 0)
                .map(st => {
                    const count = st.count - Math.floor(st.count * RULES.retreatRearGuardLoss);
                    return { ...st, count, totalHp: Math.round(Math.min(st.totalHp, count * unitHp(st))) };
                })
                .filter(st => st.count > 0)
            : s.playerArmy;
        useGameStore.setState({ army: survivors });
        useGameStore.getState().addLog({ type: 'Response', action: 'Retreat', data: "You fled the battlefield." });
        useGameStore.getState().saveState();
        set({
            playerArmy: survivors,
            battleOutcome: 'RETREAT',
            endReason: null,
            isFighting: false,
            isPaused: false,
            battlePhase: 'RESULTS',
            playbackTimer: null,
        });
    },

    closeBattle: () => {
        const s = get();
        if (s.playbackTimer) clearTimeout(s.playbackTimer);
        set({
            isActive: false,
            isFighting: false,
            isPaused: false,
            battleOutcome: 'NONE',
            endReason: null,
            loot: null,
            logs: [],
            timeline: null,
            live: null,
            engagements: [],
            initialPlayerArmy: [],
            initialEnemyArmy: [],
            playbackTimer: null,
        });
    },
}));

// DevTools balance helper: __ndBattle.sample('<territoryId>', 100)
if (typeof window !== 'undefined') {
    import('../lib/battle/balance').then(m => {
        (window as unknown as { __ndBattle: unknown }).__ndBattle = { sample: m.sampleBattle };
    });
}
