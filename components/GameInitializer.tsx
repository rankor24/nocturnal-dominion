
import { useEffect } from 'react';
import { useGameStore } from '../store/gameStore';
import { useFactionStore } from '../store/factionStore';
import { useTerritoryStore } from '../store/territoryStore';
import { useProgressionStore } from '../store/progressionStore';
import { useUiStore, AUTOSAVE_MS } from '../store/uiStore';

export const GameInitializer = ({ onReport }: { onReport: (r: string) => void }) => {
    const { tick, saveState, loadState } = useGameStore();
    const factionTick = useFactionStore(s => s.tick);
    const territoryTick = useTerritoryStore(s => s.tick);
    const { initGame, checkMilestones } = useProgressionStore();
    
    // Ticker - Battery Optimization
    // Running at 3000ms (3s) instead of 1000ms reduces CPU wakeups by 66%.
    // We pass a delta of 3.0 so the math remains correct (3 seconds of progress per tick).
    useEffect(() => {
        const TICK_RATE_MS = 3000;
        const DELTA_SECONDS = 3.0;

        const interval = setInterval(() => {
           tick(DELTA_SECONDS);
           factionTick(DELTA_SECONDS);
           territoryTick(DELTA_SECONDS);
           checkMilestones();
           // Play time, shown on the save cards (kept in the save through the progression store).
           useProgressionStore.setState(p => ({ totalPlayTime: p.totalPlayTime + DELTA_SECONDS }));
        }, TICK_RATE_MS);
        return () => clearInterval(interval);
    }, []);

    // Init Logic (Once)
    useEffect(() => {
       loadState(); 
       
       const saved = localStorage.getItem('nocturnal_save_default');
       if (saved) {
           const parsed = JSON.parse(saved);
           if (parsed.territories) useTerritoryStore.getState().loadTerritories(parsed.territories);
       }

       // Force init world check
       const state = useGameStore.getState();
       const firstBuilding = state.buildings[0];
       
       if (firstBuilding) {
           useTerritoryStore.getState().initializeWorld(firstBuilding.lat, firstBuilding.lng);
           
           // SYNC CITADEL RADIUS
           const citadel = state.buildings.find(b => b.defId === 'dark_citadel');
           if (citadel) {
               useTerritoryStore.getState().updateHomeBaseRadius(citadel.level);
           }
       } 
       
       const { offlineReport } = initGame();
       if (offlineReport) onReport(offlineReport);
    }, []);

    // Auto-Save: how often is a choice in Settings -> Data (the game also saves after most actions).
    const autoEvery = useUiStore(s => s.settings.auto);
    useEffect(() => {
        const saver = setInterval(() => {
            saveState();
            useUiStore.getState().markSaved();
        }, AUTOSAVE_MS[autoEvery]);
        return () => clearInterval(saver);
    }, [autoEvery]);

    return null;
}
