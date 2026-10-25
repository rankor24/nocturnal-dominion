
import React, { useState, useEffect, useCallback } from 'react';
import { createRoot } from 'react-dom/client';
import { useGameStore } from './store/gameStore';
import { useBattleStore } from './store/battleStore';
import { useUiStore, applyUiSettings, LordId } from './store/uiStore';
import { GameDifficulty } from './types';
import { consumeBootFlag, consumeNewGame, bootIntoGame, queueNewGame, quicksave, loadSlot, hasAutosave } from './lib/saves';
import { useEscape } from './hooks/useEscape';
import { useIsDesktop } from './hooks/useIsDesktop';

// Shell
import { Header } from './components/shell/Header';
import { Dock, BottomNav, TabId, tabsFor } from './components/shell/Dock';
import { PanelFrame } from './components/shell/PanelFrame';
import { ConfirmDialog } from './components/ui/kit';
// Screens
import { TitleScreen } from './components/screens/TitleScreen';
import { NewDominionPage } from './components/screens/NewDominionPage';
import { SavesPage } from './components/screens/SavesPage';
import { SettingsPage, SettingsTab } from './components/screens/SettingsPage';
import { PauseMenu } from './components/screens/PauseMenu';
// Game
import { GameInitializer } from './components/GameInitializer';
import { LogModal } from './components/modals/LogModal';
import { OfflineModal } from './components/modals/OfflineModal';
import { ResetDialog } from './components/modals/ResetDialog';
import { BattleModal } from './components/modals/BattleModal';
import { LairTab } from './components/LairTab';
import { ArmyTab } from './components/ArmyTab';
import { CourtTab } from './components/CourtTab';
import { MapTab } from './components/MapTab';
import { ResearchTab } from './components/ResearchTab';
import { MercenaryTab } from './components/MercenaryTab';

type Toast = { id: number; msg: string };
type Page = { k: 'new' } | { k: 'saves'; mode: 'load' | 'save' } | { k: 'settings'; tab: SettingsTab };
type Overlay = 'pause' | 'logs' | 'reset' | null;
type Confirm = { title: string; text: string; ok: string; run: () => void };
let toastSeq = 0;

const App = () => {
  const wide = useIsDesktop();
  const gameState = useGameStore();
  const battleActive = useBattleStore(s => s.isActive);
  const uiSettings = useUiStore(s => s.settings);

  // The game opens on the title screen; "Rise", "Load" and "Import" restart the page straight into the game.
  const [mode, setMode] = useState<'title' | 'game'>(() => consumeBootFlag() ? 'game' : 'title');
  const [page, setPage] = useState<Page | null>(null);
  const [ov, setOv] = useState<Overlay>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('MAP');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [offlineReport, setOfflineReport] = useState<string | null>(null);
  const inGame = mode === 'game';

  useEffect(() => { applyUiSettings(uiSettings); }, [uiSettings]);

  // What the New Dominion page asked for, applied once the fresh game exists.
  useEffect(() => {
    if (!inGame) return;
    const ng = consumeNewGame();
    if (ng) gameState.setDifficulty(ng.difficulty as GameDifficulty);
  }, [inGame]);

  // Auto-init location if missing (fallback)
  useEffect(() => {
    if (inGame && !gameState.location) gameState.setLocation(56.946, 24.105);
  }, [inGame]);

  // Up to two messages stay readable at once; each leaves after 3 s.
  const notify = useCallback((msg: string) => {
    const id = ++toastSeq;
    setToasts(list => [...list.filter(t => t.msg !== msg), { id, msg }].slice(-2));
    setTimeout(() => setToasts(list => list.filter(t => t.id !== id)), 3000);
  }, []);

  const askConfirm = useCallback((c: Confirm) => setConfirm(c), []);

  // Esc closes the topmost thing: a question, then a page, then a menu, then the open panel; with nothing open it opens the menu.
  useEscape(() => {
    if (confirm) setConfirm(null);
    else if (page) setPage(null);
    else if (ov) setOv(null);
    else if (inGame && !battleActive) { if (activeTab !== 'MAP') setActiveTab('MAP'); else setOv('pause'); }
  });

  // F5 quicksaves, F9 quickloads.
  useEffect(() => {
    if (!inGame) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F5') { e.preventDefault(); notify(quicksave() ? 'Quicksaved' : 'Could not quicksave.'); }
      else if (e.key === 'F9') {
        e.preventDefault();
        askConfirm({ title: 'Load Quicksave?', text: 'Progress since your last save will be lost.', ok: 'Load', run: () => { if (!loadSlot('q')) notify('There is no quicksave yet.'); } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inGame, notify, askConfirm]);

  const beginNewDominion = ({ lordId, name, difficulty }: { lordId: LordId; name: string; difficulty: GameDifficulty }) => {
    const ui = useUiStore.getState();
    ui.setLord(lordId);
    ui.setLordName(name);
    queueNewGame({ difficulty });
    bootIntoGame();
    useGameStore.getState().resetGame(); // wipes the world and restarts the page into the game
  };

  const quitToTitle = () => {
    useGameStore.getState().saveState();
    setOv(null); setPage(null); setConfirm(null); setActiveTab('MAP'); setToasts([]);
    setMode('title');
  };

  const hasMercenaryTech = gameState.researchedTechs.includes('mercenary_contracts');
  const tabs = tabsFor(wide, hasMercenaryTech);

  const pageEl = page && (
    page.k === 'new' ? <NewDominionPage onBack={() => setPage(null)} onBegin={beginNewDominion} />
    : page.k === 'saves' ? <SavesPage key={page.mode} mode={page.mode} inGame={inGame} onBack={() => setPage(null)} notify={notify} askConfirm={askConfirm} />
    : <SettingsPage initialTab={page.tab} onBack={() => setPage(null)} notify={notify} onReset={() => { setPage(null); setOv('reset'); }} />
  );

  const toastEl = toasts.length > 0 && (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[2700] flex flex-col items-center gap-1.5 w-[min(92vw,380px)] pointer-events-none" style={{ marginTop: inGame ? (wide ? 124 : 116) : 0 }} aria-live="polite">
      {toasts.map(t => (
        <div key={t.id} className="w-full bg-[rgba(26,7,7,.94)] border border-red-600 px-4 py-2 rounded shadow-[0_10px_30px_rgba(0,0,0,.6)] text-center text-[13px] text-parch-50 backdrop-blur-sm" style={{ animation: 'nd-toast-in 0.2s ease-out both' }}>
          {t.msg}
        </div>
      ))}
    </div>
  );

  const confirmEl = confirm && (
    <ConfirmDialog title={confirm.title} text={confirm.text} ok={confirm.ok} onNo={() => setConfirm(null)} onYes={() => { const run = confirm.run; setConfirm(null); run(); }} />
  );

  if (!inGame) {
    return (
      <div className="h-[100dvh] bg-black text-gray-200 font-sans selection:bg-red-900 overflow-hidden">
        <TitleScreen
          onContinue={() => { if (hasAutosave()) setMode('game'); }}
          onNew={() => setPage({ k: 'new' })}
          onLoad={() => setPage({ k: 'saves', mode: 'load' })}
          onSettings={() => setPage({ k: 'settings', tab: 'Game' })}
          onCredits={() => setPage({ k: 'settings', tab: 'About' })}
        />
        {pageEl}
        {ov === 'reset' && <ResetDialog onCancel={() => setOv(null)} onReset={() => gameState.resetGame()} />}
        {confirmEl}
        {toastEl}
      </div>
    );
  }

  const goTab = (t: string) => setActiveTab(t as TabId);
  const panel = (() => {
    switch (activeTab) {
      case 'LAIR': return <LairTab notify={notify} setActiveTab={goTab} wide={wide} />;
      case 'TECH': return <ResearchTab notify={notify} wide={wide} />;
      case 'ARMY': return <ArmyTab notify={notify} wide={wide} />;
      case 'COURT': return <CourtTab notify={notify} wide={wide} />;
      case 'MERC': return <MercenaryTab notify={notify} />;
      default: return null;
    }
  })();

  return (
    <div className="h-[100dvh] bg-black text-gray-200 font-sans selection:bg-red-900 overflow-hidden flex flex-col">
      <GameInitializer onReport={setOfflineReport} />

      <Header wide={wide} onMenu={() => setOv('pause')} onHero={() => setActiveTab('ARMY')} />

      {/* The map is always there; sections open over it. */}
      <main className="flex-1 relative bg-[#050505] min-h-0 overflow-hidden">
        <MapTab notify={notify} setActiveTab={goTab} />
        {activeTab !== 'MAP' && (
          <PanelFrame key={activeTab} tab={activeTab} wide={wide} onClose={() => setActiveTab('MAP')}>{panel}</PanelFrame>
        )}
        {wide && <Dock tabs={tabs} active={activeTab} onPick={setActiveTab} />}
      </main>

      {!wide && <BottomNav tabs={tabs} active={activeTab} onPick={setActiveTab} />}

      {/* OVERLAYS */}
      {offlineReport && <OfflineModal report={offlineReport} onClose={() => setOfflineReport(null)} />}
      {ov === 'logs' && <LogModal onClose={() => setOv(null)} />}
      {ov === 'reset' && <ResetDialog onCancel={() => setOv(null)} onReset={() => gameState.resetGame()} />}
      <BattleModal />
      {ov === 'pause' && (
        <PauseMenu
          onResume={() => setOv(null)}
          onQuicksave={() => { setOv(null); notify(quicksave() ? 'Quicksaved' : 'Could not quicksave.'); }}
          onSave={() => setPage({ k: 'saves', mode: 'save' })}
          onLoad={() => setPage({ k: 'saves', mode: 'load' })}
          onSettings={() => setPage({ k: 'settings', tab: 'Game' })}
          onGrimoire={() => setOv('logs')}
          onQuit={() => askConfirm({ title: 'Quit to title?', text: 'Your dominion was autosaved just now.', ok: 'Quit', run: quitToTitle })}
        />
      )}
      {pageEl}
      {confirmEl}
      {toastEl}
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
