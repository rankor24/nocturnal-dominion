import { create } from 'zustand';
import { ArmyStack, UNIT_DEFINITIONS, FactionId, TerritoryTier, TerritoryAction, ITEM_DEFINITIONS, FACTION_COLORS } from '../types';
import { useGameStore } from './gameStore';
import { useTerritoryStore } from './territoryStore';
import { createRng, garrisonSeed, hashString } from '../lib/battle/rng';
import { autoDeploy, rescalePositions } from '../lib/battle/deploy';
import { resolveBattle, unitHp } from '../lib/battle/resolve';
import { RULES } from '../lib/battle/rules';
import { battleDuration, sampleTimeline } from '../lib/battle/playback';
import { LiveBattle } from '../lib/battle/live';
import { Battlefield, chooseBattlefield, clampField, geometryOf } from '../lib/battle/battlefield';
import type { GroundData } from '../lib/battle/ground';
import type { BattleEndReason, BattleTimeline, CombatLogEntry, Engagement, Team } from '../lib/battle/types';
import { autoHostDeploy, HostPlace, realHostOn, suggestHostField, toEngine } from '../lib/battle/host';
import { DeployPiece, mergeBack, mergePieces, pieceFits, piecesFromArmy, piecesFromMemory, piecesToArmy, placeAlong, rememberPieces, splitPiece } from '../lib/battle/pieces';
export type { CombatLogEntry } from '../lib/battle/types';

export type PlaybackSpeed = 1 | 2 | 4 | 8 | 16 | 32;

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

    /** Where on the map the battle is fought, and how big the field is (suggested at the start, the player may change it). */
    field: Battlefield | null;
    /** On the map the player first settles the field, then deploys. */
    fieldConfirmed: boolean;
    /** What stands on the confirmed field (buildings, water, roads), read from the map; null = open ground. */
    ground: GroundData | null;
    /** Bumped when a fresh suggestion should look round for open ground (lib/battle/groundFromMap.ts scoutField). */
    scoutNonce: number;
    /** Buildings this battle has brought down so far (map ids, in order); the map brings each one down as it falls. */
    battleRuins: number[];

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

    /**
     * Real size with deployment by hand (lib/battle/host.ts, lib/battle/pieces.ts), on the map only. While true the
     * player's army is `pieces` he places himself; the enemy stands in `enemyPlaces` (the game's own rows).
     */
    realHost: boolean;
    pieces: DeployPiece[];
    enemyPlaces: Record<string, HostPlace>;
    selectedPieces: string[];

    // Actions
    /** Pick pieces (tray or field). `add` keeps the ones already picked. */
    selectPieces: (ids: string[], add?: boolean) => void;
    /** Put the picked pieces side by side along a front drawn from a to b (metres from the field's centre). */
    placeSelected: (a: { x: number; y: number }, b: { x: number; y: number }) => void;
    /** Drag a placed piece to a new centre (metres from the field's centre), keeping its front and turn. */
    movePiece: (id: string, xM: number, yM: number) => void;
    splitSelected: () => void;
    mergeSelected: () => void;
    /** Back to the tray. */
    unplaceSelected: () => void;
    initBattle: (territoryId: string, type: 'RAID' | 'CONQUER') => void;
    updateDeploymentPosition: (uid: string, x: number, y: number) => void;
    /** Move, turn or resize the field (kept within FIELD_LIMITS of the attacked territory). */
    setField: (field: Battlefield) => void;
    /** Back to the suggested field. */
    resetField: () => void;
    confirmField: () => void;
    editField: () => void;
    setGround: (ground: GroundData | null) => void;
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

const menIn = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);

/** The field the game proposes: near the territory, facing it from the Dark Citadel's side, big enough for the larger host. */
const suggestedField = (territory: { lat: number; lng: number }, player: ArmyStack[], enemy: ArmyStack[], real = false) => {
    const citadel = useGameStore.getState().buildings.find(b => b.defId === 'dark_citadel');
    return chooseBattlefield(territory.lat, territory.lng, citadel, Math.max(menIn(player), menIn(enemy)), real ? suggestHostField(player, enemy) : undefined);
};

/** Real size is used on the map only (the flat canvas keeps the old blocks). */
const isReal = (s: { realHost: boolean; liveMode: boolean }) => s.realHost && s.liveMode;

/** Pieces that no longer fit the field (or stand on buildings or water) go back to the tray. */
const fitPieces = (pieces: DeployPiece[], field: Battlefield, ground: GroundData | null): DeployPiece[] => {
    const size = { widthM: field.place.widthM, depthM: field.place.depthM };
    const mPerPx = geometryOf(field).mPerPx;
    return pieces.map(p => (p.place && !pieceFits(p, size, ground, mPerPx) ? { ...p, place: null } : p));
};

type GetFn = () => BattleState;

/**
 * Men defending a territory of each tier (±20%). This is the ladder the player's army climbs: a new lair raids
 * outposts, an early army takes Established towns, a mid-game host a Stronghold, and only a 100k+ late host a Dominion.
 */
export const GARRISON_SIZE: Record<TerritoryTier, number> = {
    [TerritoryTier.UNCLAIMED]: 150,
    [TerritoryTier.OUTPOST]: 150,
    [TerritoryTier.ESTABLISHED]: 3000,
    [TerritoryTier.STRONGHOLD]: 25000,
    [TerritoryTier.DOMINION]: 100000,
};

export const generateEnemyGarrison = (faction: FactionId, tier: TerritoryTier, seed: number): ArmyStack[] => {
    const rng = createRng(seed);
    const size = (GARRISON_SIZE[tier] ?? GARRISON_SIZE[TerritoryTier.OUTPOST]) * (0.8 + rng() * 0.4);

    // The faction's mix as shares of the garrison; heroes and angels come in fixed handfuls, not as a share.
    const mix: { defId: string; share: number }[] = [];
    const fixed: { defId: string; count: number }[] = [];
    const add = (defId: string, share: number) => mix.push({ defId, share });
    const few = (defId: string, count: number) => fixed.push({ defId, count });

    if (faction === FactionId.PEASANT_VILLAGES) {
        add('peasant_militia', 100);
        if (tier >= 2) add('town_guard', 40);
        if (tier >= 3) add('battle_priest', 10);
    } else if (faction === FactionId.CHURCH_INQUISITION) {
        add('crusader', 25);
        add('battle_priest', 15);
        add('crossbowman', 50);
        if (tier >= 3) { add('inquisitor', 10); add('witch_hunter', 5); }
        if (tier >= 4) { add('witch_hunter', 15); few('seraphim', 3 + Math.floor(rng() * 3)); }
    } else if (faction === FactionId.MERCHANT_GUILD) {
        add('town_guard', 80);
        add('crossbowman', 60);
        if (tier >= 3) add('crusader', 10);
        if (tier >= 4) add('bombard_cannon', 2);
    } else if (faction === FactionId.VAMPIRE_HUNTERS) {
        add('witch_hunter', 10);
        add('crossbowman', 80);
        add('inquisitor', 30);
        if (tier >= 3) add('witch_hunter', 20);
        if (tier >= 4) { few('vampire_hunter', 2 + Math.floor(rng() * 3)); few('seraphim', 2 + Math.floor(rng() * 2)); }
    } else {
        add('zombie', 50);
        add('skeleton_warrior', 50);
        if (tier >= 2) { add('spectre', 20); add('blood_knight', 10); }
        if (tier >= 3) { add('lich', 5); add('sanguine_lord', 3); }
        if (tier >= 4) few('bone_dragon', 2 + Math.floor(rng() * 3));
    }

    const shareSum = mix.reduce((a, m) => a + m.share, 0);
    const stacks: ArmyStack[] = [];
    const push = (defId: string, count: number) => {
        const def = UNIT_DEFINITIONS[defId];
        if (count > 0 && def) {
            stacks.push({ uid: `g${seed.toString(36)}-${stacks.length}`, defId, count, totalHp: count * def.baseStats.hp, upgrades: [], equippedItems: [] });
        }
    };
    for (const m of mix) push(m.defId, Math.max(1, Math.floor((m.share / shareSum) * size)));
    for (const f of fixed) push(f.defId, f.count);
    return stacks;
};

/** How often playback updates the store, in real ms. */
export const PLAYBACK_STEP_MS = RULES.tickMs;

const LOG_CAP = 200;

/**
 * Take a battle's losses off the army the player has NOW. A battle fights a copy of the army made when it opened; while it
 * ran (minutes at 1x) the game kept going: recruits finished, lairs raised units. Replacing the army with the battle's
 * copy threw all of that away, so the losses are applied to the live army instead.
 */
const applyBattleLosses = (initial: ArmyStack[], final: ArmyStack[]): ArmyStack[] => {
    const finalByUid = new Map(final.map(st => [st.uid, st] as const));
    const initialByUid = new Map(initial.map(st => [st.uid, st] as const));
    return useGameStore.getState().army.flatMap(g => {
        const ini = initialByUid.get(g.uid);
        if (!ini) return [g];                                   // raised while the battle ran
        const fin = finalByUid.get(g.uid);
        // Never a gain: a battle only takes men away (a rounding quirk once showed a regiment 32 men stronger afterwards).
        const lostCount = Math.max(0, ini.count - (fin?.count ?? 0));
        const lostHp = Math.max(0, ini.totalHp - (fin?.totalHp ?? 0));
        const count = Math.max(0, g.count - lostCount);
        if (count <= 0) return [];
        const totalHp = Math.max(1, Math.round(Math.min(g.totalHp - lostHp, count * (UNIT_DEFINITIONS[g.defId]?.baseStats.hp ?? 1))));
        return [{ ...g, count, totalHp }];
    });
};

const finishBattle = (set: SetFn, get: GetFn) => {
    const s = get();
    if (!s.timeline && !s.live) return;
    if (s.playbackTimer) clearTimeout(s.playbackTimer);
    const liveResult = s.live ? s.live.outcome() : null;
    const { winner, reason, finalEnemy } = liveResult ?? s.timeline!;
    // Pieces the player cut his army into are added back into their stacks.
    const finalPlayer = s.live?.real ? mergeBack(liveResult!.finalPlayer, s.initialPlayerArmy) : (liveResult ?? s.timeline!).finalPlayer;
    const frames = s.timeline?.frames ?? [];
    const game = useGameStore.getState();
    const tStore = useTerritoryStore.getState();
    const loot: string[] = [];

    const outcome: BattleState['battleOutcome'] =
        winner === 'PLAYER' ? 'VICTORY'
        : winner === 'ENEMY' ? 'DEFEAT'
        : finalPlayer.length > 0 ? 'RETREAT' : 'DEFEAT';

    // Survivors always come home (SURVIVOR stacks, routed remnants, stalemate withdrawals).
    useGameStore.setState({ army: applyBattleLosses(s.initialPlayerArmy, finalPlayer) });
    // Whatever came down stays down, whoever won (FINISH and auto-resolve count too).
    const fallen = s.live?.ruins?.fallen ?? [];
    if (fallen.length) useGameStore.setState(gs => ({ ruins: [...new Set([...gs.ruins, ...fallen])] }));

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
        battleRuins: fallen.length ? [...fallen] : s.battleRuins,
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
            const fell: number[] = [];
            let frame = null;
            for (let k = 0; k < st.playbackSpeed && !live.ended; k++) {
                frame = live.step(true);
                if (frame) { newLogs.push(...frame.log); fell.push(...frame.collapsed); }
            }
            if (frame) {
                set({
                    ...(fell.length ? { battleRuins: [...st.battleRuins, ...fell] } : {}),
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
    field: null,
    fieldConfirmed: false,
    ground: null,
    scoutNonce: 0,
    battleRuins: [],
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
    realHost: false,
    pieces: [],
    enemyPlaces: {},
    selectedPieces: [],

    selectPieces: (ids, add = false) => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        set({ selectedPieces: add ? [...new Set([...s.selectedPieces, ...ids])] : ids });
    },

    placeSelected: (a, b) => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT' || !s.field || s.selectedPieces.length === 0) return;
        const chosen = s.pieces.filter(p => s.selectedPieces.includes(p.id));
        const placed = new Map(placeAlong(chosen, a, b).map(p => [p.id, p] as const));
        const next = s.pieces.map(p => placed.get(p.id) ?? p);
        // A piece drawn off the field or onto buildings stays where it was.
        const size = { widthM: s.field.place.widthM, depthM: s.field.place.depthM };
        const mPerPx = geometryOf(s.field).mPerPx;
        set({ pieces: next.map((p, i) => (placed.has(p.id) && !pieceFits(p, size, s.ground, mPerPx) ? s.pieces[i] : p)) });
    },

    movePiece: (id, xM, yM) => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT' || !s.field) return;
        const size = { widthM: s.field.place.widthM, depthM: s.field.place.depthM };
        const mPerPx = geometryOf(s.field).mPerPx;
        set({ pieces: s.pieces.map(p => {
            if (p.id !== id || !p.place) return p;
            const moved = { ...p, place: { ...p.place, xM, yM } };
            return pieceFits(moved, size, s.ground, mPerPx) ? moved : p;
        }) });
    },

    splitSelected: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT' || s.selectedPieces.length !== 1) return;
        const before = new Set(s.pieces.map(p => p.id));
        const pieces = splitPiece(s.pieces, s.selectedPieces[0]);
        set({ pieces, selectedPieces: pieces.filter(p => !before.has(p.id)).map(p => p.id) });
    },

    mergeSelected: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT' || s.selectedPieces.length !== 2) return;
        const [a, b] = s.selectedPieces;
        set({ pieces: mergePieces(s.pieces, a, b), selectedPieces: [a] });
    },

    unplaceSelected: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        set({ pieces: s.pieces.map(p => (s.selectedPieces.includes(p.id) ? { ...p, place: null } : p)) });
    },

    initBattle: (territoryId, type) => {
        const game = useGameStore.getState();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === territoryId);
        if (!territory) return;
        if (game.army.length === 0) { game.addLog({ type: 'Error', action: 'Battle', data: "No army to command." }); return; }
        const enemies = generateEnemyGarrison(territory.defendingFaction, territory.controlTier, garrisonSeed(territory.id, territory.controlTier));
        const playerClones: ArmyStack[] = JSON.parse(JSON.stringify(game.army));
        const realHost = realHostOn();
        const field = suggestedField(territory, playerClones, enemies, realHost);
        const positions = { ...autoDeploy(playerClones, 'PLAYER', field.place), ...autoDeploy(enemies, 'ENEMY', field.place) };

        set({
            realHost,
            pieces: [],
            enemyPlaces: {},
            selectedPieces: [],
            isActive: true,
            territoryId,
            battleType: type,
            battlePhase: 'DEPLOYMENT',
            playerArmy: playerClones,
            enemyArmy: enemies,
            initialPlayerArmy: JSON.parse(JSON.stringify(playerClones)),
            initialEnemyArmy: JSON.parse(JSON.stringify(enemies)),
            deploymentPositions: positions,
            field,
            fieldConfirmed: false,
            ground: null,
            scoutNonce: get().scoutNonce + 1,
            battleRuins: [],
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

    setField: (field) => {
        const s = get();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === s.territoryId);
        if (s.battlePhase !== 'DEPLOYMENT' || s.fieldConfirmed || !territory || !s.field) return;
        const next = clampField(field, territory);
        // Every regiment keeps its metres from the centre: a bigger field is more room, not bigger regiments.
        set({ field: next, ground: null, deploymentPositions: rescalePositions(s.deploymentPositions, s.field.place, next.place) });
    },

    resetField: () => {
        const s = get();
        const territory = useTerritoryStore.getState().territories.find(t => t.id === s.territoryId);
        if (s.battlePhase !== 'DEPLOYMENT' || !territory) return;
        const field = suggestedField(territory, s.playerArmy, s.enemyArmy, s.realHost);
        set({ field, ground: null, scoutNonce: s.scoutNonce + 1, deploymentPositions: { ...autoDeploy(s.playerArmy, 'PLAYER', field.place), ...autoDeploy(s.enemyArmy, 'ENEMY', field.place) } });
    },

    confirmField: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        if (isReal(s) && s.field) {
            // Deployment by hand: the last placement if there is one, otherwise an empty field and every piece in the tray.
            const pieces = s.pieces.length ? s.pieces : piecesFromMemory(s.playerArmy, useGameStore.getState().lastDeployment);
            set({
                fieldConfirmed: true,
                pieces: fitPieces(pieces, s.field, null),
                enemyPlaces: autoHostDeploy(s.enemyArmy, 'ENEMY', s.field.place),
                selectedPieces: [],
            });
            return;
        }
        set({ fieldConfirmed: true });
    },

    editField: () => {
        if (get().battlePhase === 'DEPLOYMENT') set({ fieldConfirmed: false, ground: null });
    },

    setGround: (ground) => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        if (isReal(s) && s.field && ground) set({ ground, pieces: fitPieces(s.pieces, s.field, ground) });
        else set({ ground });
    },

    autoDeployPlayer: () => {
        const s = get();
        if (s.battlePhase !== 'DEPLOYMENT') return;
        if (isReal(s) && s.field) {
            // The game's own two rows, one piece per unit type (the old button, kept).
            const places = autoHostDeploy(s.playerArmy, 'PLAYER', s.field.place);
            const pieces = piecesFromArmy(s.playerArmy).map(p => ({ ...p, place: places[p.stackUid] ?? null }));
            set({ pieces: fitPieces(pieces, s.field, s.ground), selectedPieces: [] });
            return;
        }
        set({ deploymentPositions: { ...s.deploymentPositions, ...autoDeploy(s.playerArmy, 'PLAYER', s.liveMode ? s.field?.place : undefined) } });
    },

    startBattle: () => {
        const s = get();
        if (s.isFighting || s.battleOutcome !== 'NONE') return;
        if (s.liveMode) {
            const territory = useTerritoryStore.getState().territories.find(t => t.id === s.territoryId);
            let player = s.playerArmy;
            let positions = s.deploymentPositions;
            let shapes: ReturnType<typeof toEngine>['shapes'] | undefined;
            if (isReal(s) && s.field) {
                // Every piece must be on the field; each fights as its own regiment.
                if (s.pieces.length === 0 || s.pieces.some(p => !p.place)) return;
                player = piecesToArmy(s.pieces, s.playerArmy);
                const own = Object.fromEntries(s.pieces.map(p => [p.id, p.place!] as const));
                const engine = toEngine({ ...own, ...s.enemyPlaces }, s.field.place);
                positions = engine.positions;
                shapes = engine.shapes;
                useGameStore.setState({ lastDeployment: rememberPieces(s.pieces, s.playerArmy) });
            }
            const live = new LiveBattle({
                player,
                enemy: s.enemyArmy,
                positions,
                shapes,
                seed: s.battleSeed,
                quality: useGameStore.getState().settings.graphics,
                playerColor: FACTION_COLORS[FactionId.PLAYER],
                enemyColor: (territory && FACTION_COLORS[territory.defendingFaction]) || '#808080',
                field: s.field ? geometryOf(s.field) : undefined,
                ground: s.ground,
                // A lair's building never falls.
                protectedBuildings: useGameStore.getState().buildings.flatMap(b => (b.site ? [b.site.id] : [])),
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
        const fighting = s.live?.real ? mergeBack(s.playerArmy, s.initialPlayerArmy) : s.playerArmy;
        const survivors = s.isFighting
            ? fighting
                .filter(st => st.count > 0)
                .map(st => {
                    const count = st.count - Math.floor(st.count * RULES.retreatRearGuardLoss);
                    return { ...st, count, totalHp: Math.round(Math.min(st.totalHp, count * unitHp(st))) };
                })
                .filter(st => st.count > 0)
            : s.playerArmy;
        useGameStore.setState({ army: applyBattleLosses(s.initialPlayerArmy, survivors) });
        const fallen = s.live?.ruins?.fallen ?? [];
        if (fallen.length) useGameStore.setState(gs => ({ ruins: [...new Set([...gs.ruins, ...fallen])] }));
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
            pieces: [],
            enemyPlaces: {},
            selectedPieces: [],
        });
    },
}));

// DevTools balance helper: __ndBattle.sample('<territoryId>', 100)
if (typeof window !== 'undefined') {
    import('../lib/battle/balance').then(m => {
        (window as unknown as { __ndBattle: unknown }).__ndBattle = { sample: m.sampleBattle };
    });
}
