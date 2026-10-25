import { create } from 'zustand';

/**
 * Everything the player chooses about the interface and about themselves (not about the world):
 * lord, name, accessibility, map options, autosave interval.
 * Kept apart from the game save so changing a setting never touches the dominion, and so a loaded save keeps your options.
 */

export type LordId = 'blood_lord' | 'raven_lord' | 'cold_lord' | 'cannibal_cook';

export const LORDS: { id: LordId; name: string; img: string }[] = [
    { id: 'blood_lord', name: 'Blood Manipulator', img: `${import.meta.env.BASE_URL}assets/ui/lords/blood_lord.webp` },
    { id: 'raven_lord', name: 'Raven Lord', img: `${import.meta.env.BASE_URL}assets/ui/lords/raven_lord.webp` },
    { id: 'cold_lord', name: 'Cold Manipulator', img: `${import.meta.env.BASE_URL}assets/ui/lords/cold_lord.webp` },
    { id: 'cannibal_cook', name: 'Cannibal Cook', img: `${import.meta.env.BASE_URL}assets/ui/lords/cannibal_cook.webp` },
];

export const lordOf = (id: LordId) => LORDS.find(l => l.id === id) ?? LORDS[0];

export type TextSize = 'S' | 'M' | 'L' | 'XL';
export const AUTOSAVE_CHOICES = ['15 s', '30 s', '1 min', '5 min'] as const;
export type AutosaveEvery = typeof AUTOSAVE_CHOICES[number];
export const AUTOSAVE_MS: Record<AutosaveEvery, number> = { '15 s': 15000, '30 s': 30000, '1 min': 60000, '5 min': 300000 };

export interface UiSettings {
    // Sound: the game has no audio engine yet. The levels are stored so audio can read them later.
    master: number; music: number; sfx: number;
    // Alerts: stored for the notification system that is not built yet.
    nTimers: boolean; nRaid: boolean; nDusk: boolean;
    // Access
    text: TextSize; reduce: boolean; contrast: boolean;
    // Map
    tilt: number; b3d: boolean; labels: boolean;
    // Data
    auto: AutosaveEvery;
}

export const DEFAULT_SETTINGS: UiSettings = {
    master: 80, music: 55, sfx: 70,
    nTimers: true, nRaid: true, nDusk: false,
    text: 'M', reduce: false, contrast: false,
    tilt: 58, b3d: true, labels: true,
    auto: '30 s',
};

interface UiState {
    lordId: LordId;
    lordName: string;
    settings: UiSettings;
    /** When the game was last written to storage (autosave, quicksave or a slot), for the "Autosaved" light. */
    savedAt: number;
    setLord: (id: LordId) => void;
    setLordName: (name: string) => void;
    setSetting: <K extends keyof UiSettings>(key: K, value: UiSettings[K]) => void;
    markSaved: () => void;
}

const KEY = 'nd_ui_v1';

const read = (): Partial<Pick<UiState, 'lordId' | 'lordName' | 'settings'>> => {
    try {
        const raw = localStorage.getItem(KEY);
        return raw ? JSON.parse(raw) : {};
    } catch { return {}; }
};

const stored = read();

export const useUiStore = create<UiState>((set, get) => {
    const persist = () => {
        const s = get();
        try { localStorage.setItem(KEY, JSON.stringify({ lordId: s.lordId, lordName: s.lordName, settings: s.settings })); } catch { /* storage full or blocked: options simply do not persist */ }
    };
    return {
        lordId: LORDS.some(l => l.id === stored.lordId) ? stored.lordId as LordId : 'blood_lord',
        lordName: typeof stored.lordName === 'string' && stored.lordName.trim() ? stored.lordName : 'Vesper Vael',
        settings: { ...DEFAULT_SETTINGS, ...(stored.settings ?? {}) },
        savedAt: 0,
        setLord: (id) => { set({ lordId: id }); persist(); },
        setLordName: (name) => { set({ lordName: name }); persist(); },
        setSetting: (key, value) => { set(s => ({ settings: { ...s.settings, [key]: value } })); persist(); },
        markSaved: () => set({ savedAt: Date.now() }),
    };
});

/** Pushes the Access and Map options onto the page itself (text size, reduced motion, contrast, labels). */
export const applyUiSettings = (s: UiSettings) => {
    const root = document.documentElement;
    if (s.text === 'M') root.removeAttribute('data-text'); else root.setAttribute('data-text', s.text);
    root.classList.toggle('nd-reduce', s.reduce);
    root.classList.toggle('nd-contrast', s.contrast);
    root.classList.toggle('nd-nolabels', !s.labels);
};
