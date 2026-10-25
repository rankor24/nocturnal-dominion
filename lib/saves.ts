import { useGameStore } from '../store/gameStore';
import { useUiStore, LordId, lordOf } from '../store/uiStore';

/**
 * Save slots. The game itself keeps one save (the "autosave", key below). A slot is a copy of that save taken on request,
 * stored with a few facts for the card (who, how far, when). Loading copies a slot back over the autosave and restarts
 * the page, which is the most reliable way to bring every store (world, factions, research, battle) back in step.
 */

const AUTO_KEY = 'nocturnal_save_default'; // same key as store/gameStore.ts
const SLOT_PREFIX = 'nd_slot_';
const BOOT_FLAG = 'nd_boot';
const NEW_GAME_FLAG = 'nd_newgame';

export type SlotId = 'auto' | 'q' | '1' | '2' | '3';
export const SLOT_IDS: SlotId[] = ['auto', 'q', '1', '2', '3'];
const KIND: Record<SlotId, string> = { auto: 'Autosave', q: 'Quicksave', '1': 'Slot 1', '2': 'Slot 2', '3': 'Slot 3' };

export interface SlotInfo {
    id: SlotId;
    kind: string;
    empty: boolean;
    title: string;
    lordId: LordId;
    lordName: string;
    lvl: number;
    play: string;
    lands: number;
    when: string;
    savedAt: number;
}

interface SlotFile {
    v: 1;
    savedAt: number;
    title: string;
    lordId: LordId;
    lordName: string;
    lvl: number;
    playSeconds: number;
    lands: number;
    data: string;
}

export const formatPlay = (sec: number) => {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
};

export const formatAgo = (ts: number) => {
    if (!ts) return 'never';
    const s = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (s < 45) return 'Just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    const d = Math.round(s / 86400);
    return d === 1 ? 'Yesterday' : `${d} days ago`;
};

/** Name of the seat of power on the card: Riga when the citadel is near Riga, else the coordinates. */
const seatTitle = (loc?: { lat: number; lng: number } | null) => {
    if (!loc) return 'Riga Dominion';
    const near = Math.abs(loc.lat - 56.95) < 0.6 && Math.abs(loc.lng - 24.1) < 1.2;
    return near ? 'Riga Dominion' : `Dominion at ${loc.lat.toFixed(2)}°N ${loc.lng.toFixed(2)}°E`;
};

const parseSave = (raw: string | null): { lvl: number; lands: number; lastTick: number; title: string; playSeconds: number } | null => {
    if (!raw) return null;
    try {
        const d = JSON.parse(raw);
        if (!d || !Array.isArray(d.buildings)) return null;
        return { lvl: d.playerLevel ?? 1, lands: d.buildings.length, lastTick: d.lastTick ?? 0, title: seatTitle(d.location), playSeconds: d.progression?.totalPlayTime ?? 0 };
    } catch { return null; }
};

const readSlotFile = (id: SlotId): SlotFile | null => {
    try {
        const raw = localStorage.getItem(SLOT_PREFIX + id);
        return raw ? JSON.parse(raw) as SlotFile : null;
    } catch { return null; }
};

const emptyInfo = (id: SlotId): SlotInfo => ({ id, kind: KIND[id], empty: true, title: 'Empty slot', lordId: 'blood_lord', lordName: '', lvl: 0, play: '', lands: 0, when: '', savedAt: 0 });

export const hasAutosave = () => !!parseSave(localStorage.getItem(AUTO_KEY));

/** The five cards of the Save and Load pages. The autosave card describes the game's own save. */
export const listSlots = (): SlotInfo[] => SLOT_IDS.map(id => {
    const ui = useUiStore.getState();
    if (id === 'auto') {
        const p = parseSave(localStorage.getItem(AUTO_KEY));
        if (!p) return emptyInfo('auto');
        return { id, kind: KIND.auto, empty: false, title: p.title, lordId: ui.lordId, lordName: ui.lordName, lvl: p.lvl, play: formatPlay(p.playSeconds), lands: p.lands, when: formatAgo(p.lastTick), savedAt: p.lastTick };
    }
    const f = readSlotFile(id);
    if (!f) return emptyInfo(id);
    return { id, kind: KIND[id], empty: false, title: f.title, lordId: f.lordId, lordName: f.lordName, lvl: f.lvl, play: formatPlay(f.playSeconds), lands: f.lands, when: formatAgo(f.savedAt), savedAt: f.savedAt };
});

/** Writes the running game into a slot (never into 'auto', which the game itself maintains). */
export const saveToSlot = (id: SlotId): boolean => {
    if (id === 'auto') return false;
    const game = useGameStore.getState();
    game.saveState();
    const raw = localStorage.getItem(AUTO_KEY);
    const p = parseSave(raw);
    if (!raw || !p) return false;
    const ui = useUiStore.getState();
    const file: SlotFile = { v: 1, savedAt: Date.now(), title: p.title, lordId: ui.lordId, lordName: ui.lordName, lvl: p.lvl, playSeconds: p.playSeconds, lands: p.lands, data: raw };
    try {
        localStorage.setItem(SLOT_PREFIX + id, JSON.stringify(file));
    } catch {
        return false; // browser storage is full
    }
    ui.markSaved();
    return true;
};

export const quicksave = () => saveToSlot('q');

/** Forces the next page load straight into the game (skipping the title screen). */
export const bootIntoGame = () => {
    try { sessionStorage.setItem(BOOT_FLAG, 'game'); } catch { /* private mode: the title screen shows instead */ }
};
export const consumeBootFlag = (): boolean => {
    try {
        const on = sessionStorage.getItem(BOOT_FLAG) === 'game';
        sessionStorage.removeItem(BOOT_FLAG);
        return on;
    } catch { return false; }
};

/** Brings a slot back and restarts the page into the game. */
export const loadSlot = (id: SlotId): boolean => {
    if (id !== 'auto') {
        const f = readSlotFile(id);
        if (!f) return false;
        try { localStorage.setItem(AUTO_KEY, f.data); } catch { return false; }
        const ui = useUiStore.getState();
        ui.setLord(f.lordId);
        ui.setLordName(f.lordName);
    } else if (!hasAutosave()) {
        return false;
    }
    bootIntoGame();
    window.location.reload();
    return true;
};

/** What the new-game page asks for, applied once the fresh game has started (the reset reloads the page). */
export const queueNewGame = (opts: { difficulty: string }) => {
    try { sessionStorage.setItem(NEW_GAME_FLAG, JSON.stringify(opts)); } catch { /* ignore */ }
};
export const consumeNewGame = (): { difficulty: string } | null => {
    try {
        const raw = sessionStorage.getItem(NEW_GAME_FLAG);
        sessionStorage.removeItem(NEW_GAME_FLAG);
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
};

const bytesToText = (n: number) => n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;

/** Size of everything the game keeps in this browser, for the Data tab. */
export const storageUsed = (): string => {
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? '';
        if (k === AUTO_KEY || k.startsWith(SLOT_PREFIX) || k.startsWith('nd_')) n += (k.length + (localStorage.getItem(k)?.length ?? 0)) * 2;
    }
    return bytesToText(n);
};

/** Offers the current game as a .nds file download. Returns the file name. */
export const exportSave = (): string | null => {
    useGameStore.getState().saveState();
    const raw = localStorage.getItem(AUTO_KEY);
    if (!raw) return null;
    const ui = useUiStore.getState();
    const out = JSON.stringify({ nds: 1, exportedAt: Date.now(), lordId: ui.lordId, lordName: ui.lordName, data: raw });
    const name = `nocturnal-${lordOf(ui.lordId).id}-${new Date().toISOString().slice(0, 10)}.nds`;
    const url = URL.createObjectURL(new Blob([out], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return name;
};

/** Reads a .nds file and makes it the current game. Resolves to an error text, or null when it worked (the page then restarts). */
export const importSave = async (file: File): Promise<string | null> => {
    try {
        const parsed = JSON.parse(await file.text());
        if (!parsed || parsed.nds !== 1 || typeof parsed.data !== 'string' || !parseSave(parsed.data)) return 'That file is not a Nocturnal Dominion save.';
        localStorage.setItem(AUTO_KEY, parsed.data);
        const ui = useUiStore.getState();
        if (parsed.lordId) ui.setLord(parsed.lordId);
        if (typeof parsed.lordName === 'string') ui.setLordName(parsed.lordName);
        bootIntoGame();
        window.location.reload();
        return null;
    } catch {
        return 'That file could not be read.';
    }
};
