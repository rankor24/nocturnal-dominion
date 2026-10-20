
import React, { useState, useEffect, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { useGameStore } from './store/gameStore';
import { GiCastle, GiBatWing, GiCrownCoin, GiRadarSweep, GiSecretBook, GiScrollUnfurled, GiSkullCrossedBones, GiSwordsEmblem, GiGears } from './lib/icons';

// Components
import { ResourceDisplay } from './components/ResourceDisplay';
import { GameInitializer } from './components/GameInitializer';
import { LogModal } from './components/modals/LogModal';
import { OfflineModal } from './components/modals/OfflineModal';
import { BattleModal } from './components/modals/BattleModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { LairTab } from './components/LairTab';
import { ArmyTab } from './components/ArmyTab';
import { CourtTab } from './components/CourtTab';
import { MapTab } from './components/MapTab';
import { ResearchTab } from './components/ResearchTab';
import { MercenaryTab } from './components/MercenaryTab';
import { useEscape } from './hooks/useEscape';

type Toast = { id: number; msg: string };
let toastSeq = 0;

const headerBtn = 'w-10 h-10 flex items-center justify-center rounded-full bg-black/80 border transition-colors';

const App = () => {
  const gameState = useGameStore();
  const [activeTab, setActiveTab] = useState('LAIR');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [offlineReport, setOfflineReport] = useState<string | null>(null);

  // Auto-init location if missing (fallback)
  useEffect(() => {
    if (!gameState.location) {
        const defLat = 56.946;
        const defLng = 24.105;
        gameState.setLocation(defLat, defLng);
    }
  }, []);

  // Up to two messages stay readable at once; each leaves after 3 s.
  const notify = useCallback((msg: string) => {
      const id = ++toastSeq;
      setToasts(list => [...list.filter(t => t.msg !== msg), { id, msg }].slice(-2));
      setTimeout(() => setToasts(list => list.filter(t => t.id !== id)), 3000);
  }, []);

  const handleReset = () => {
      gameState.resetGame();
  };

  const closeReset = useCallback(() => setShowResetConfirm(false), []);
  useEscape(closeReset, showResetConfirm);

  const hasMercenaryTech = gameState.researchedTechs.includes('mercenary_contracts');

  const tabs: { id: string; label: string; Icon: any; active: string }[] = [
    { id: 'LAIR', label: 'Dominion', Icon: GiCastle, active: 'text-red-500' },
    { id: 'TECH', label: 'Library', Icon: GiScrollUnfurled, active: 'text-red-500' },
    { id: 'ARMY', label: 'Army', Icon: GiBatWing, active: 'text-red-500' },
    ...(hasMercenaryTech ? [{ id: 'MERC', label: 'Mercs', Icon: GiSwordsEmblem, active: 'text-yellow-500' }] : []),
    { id: 'COURT', label: 'Court', Icon: GiCrownCoin, active: 'text-red-500' },
    { id: 'MAP', label: 'Map', Icon: GiRadarSweep, active: 'text-red-500' },
  ];

  return (
    <div className="h-[100dvh] bg-black text-gray-200 font-sans selection:bg-red-900 overflow-hidden flex flex-col">
      <GameInitializer onReport={setOfflineReport} />

      {/* HEADER */}
      <header className="sticky top-0 z-50 flex-none">
        <div className="bg-black/95 px-2 py-1.5 flex justify-between items-center gap-2 border-b border-red-900">
          <h1 className="font-gothic text-xl text-red-600 tracking-widest drop-shadow-red">NOCTURNAL</h1>
          <div className="flex items-center gap-1.5">
              <div className="flex flex-col items-end mr-1 leading-tight">
                  <div className="text-xs font-bold text-gray-400">Vampire Lord</div>
                  <div className="text-[10px] text-gray-500">Lv.{gameState.playerLevel}</div>
              </div>
              <button
                onClick={() => setShowSettings(true)}
                className={`${headerBtn} text-gray-400 border-void-700 hover:text-white hover:border-gray-500`}
                title="Settings"
                aria-label="Settings"
              >
                <GiGears className="text-xl" />
              </button>
              <button
                onClick={() => setShowLogs(true)}
                className={`${headerBtn} text-gray-400 border-void-700 hover:text-white hover:border-red-500`}
                title="Grimoire (System Logs)"
                aria-label="Grimoire (System Logs)"
              >
                <GiSecretBook className="text-xl" />
              </button>
              <button
                onClick={() => setShowResetConfirm(true)}
                className={`${headerBtn} text-red-500 border-red-900/50 hover:bg-red-950 hover:text-red-400 hover:border-red-500`}
                title="Reincarnate (Reset Game)"
                aria-label="Reincarnate (Reset Game)"
              >
                <GiSkullCrossedBones className="text-xl" />
              </button>
          </div>
        </div>
        <ResourceDisplay />
      </header>

      {/* MODALS */}
      {offlineReport && <OfflineModal report={offlineReport} onClose={() => setOfflineReport(null)} />}
      {showLogs && <LogModal onClose={() => setShowLogs(false)} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      <BattleModal />

      {/* RESET CONFIRMATION */}
      {showResetConfirm && (
        <div className="fixed inset-0 z-[2000] bg-black/90 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-300" onClick={closeReset}>
            <div className="bg-void-900 border border-red-900 p-6 rounded-lg max-w-sm w-full text-center shadow-[0_0_30px_rgba(220,38,38,0.3)]" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
                <h2 className="font-gothic text-2xl text-red-500 mb-4">End This Dominion?</h2>
                <p className="text-gray-400 text-sm mb-6">
                    Are you sure you wish to abandon this timeline? All progress, territories, and armies will be lost forever.
                </p>
                <div className="flex gap-4">
                    <button
                        onClick={closeReset}
                        className="flex-1 bg-void-800 hover:bg-void-700 text-gray-300 py-2.5 rounded border border-void-600 transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={handleReset}
                        className="flex-1 bg-red-900 hover:bg-red-800 text-white py-2.5 rounded font-bold border border-red-700 shadow-[0_0_15px_rgba(220,38,38,0.4)] transition-colors"
                    >
                        RESET
                    </button>
                </div>
            </div>
        </div>
      )}

      {/* MAIN CONTENT */}
      <main className="flex-1 relative bg-[#050505] min-h-0">
        {activeTab === 'LAIR' && <LairTab notify={notify} setActiveTab={setActiveTab} />}
        {activeTab === 'ARMY' && <ArmyTab notify={notify} />}
        {activeTab === 'COURT' && <CourtTab notify={notify} />}
        {activeTab === 'MAP' && <MapTab notify={notify} setActiveTab={setActiveTab} />}
        {activeTab === 'TECH' && <ResearchTab notify={notify} />}
        {activeTab === 'MERC' && <MercenaryTab notify={notify} />}

        {/* TOASTS: top of the play area, never over the resource numbers */}
        {toasts.length > 0 && (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[1500] flex flex-col items-center gap-1.5 w-[min(92vw,360px)] pointer-events-none" aria-live="polite">
            {toasts.map(t => (
              <div key={t.id} className="w-full bg-void-900/95 border border-red-900 border-l-2 border-l-red-500 px-4 py-2 rounded shadow-[0_8px_24px_rgba(0,0,0,0.6)] text-center text-sm text-gray-200 backdrop-blur-sm" style={{ animation: 'nd-toast-in 0.2s ease-out both' }}>
                {t.msg}
              </div>
            ))}
          </div>
        )}
      </main>

      {/* NAVIGATION */}
      <nav className="flex-none bg-black border-t border-void-800 flex justify-between px-2 pt-2 pb-safe z-50 min-h-[4rem] overflow-x-auto no-scrollbar">
        {tabs.map(({ id, label, Icon, active }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center min-w-[50px] px-1 transition-colors ${isActive ? active : 'text-gray-600 hover:text-gray-400'}`}
            >
              <Icon className="text-2xl mb-1" />
              <span className="text-[10px]">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};

const root = createRoot(document.getElementById('root')!);
// Dev-only battle benchmark page: http://localhost:3000/?stress=1
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('stress')) {
  import('./components/dev/BattleStressPage').then(m => root.render(<m.BattleStressPage />));
} else if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('mapbattle')) {
  // Experiment: the battle played on the 3D map of Riga. http://localhost:3020/?mapbattle=1
  import('./components/dev/MapBattlePage').then(m => root.render(<m.MapBattlePage />));
} else {
  root.render(<App />);
}
