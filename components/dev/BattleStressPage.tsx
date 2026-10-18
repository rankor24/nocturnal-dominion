import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArmyStack, FACTION_COLORS, FactionId, GraphicsQuality, TerritoryTier } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { BattleCanvas } from '../BattleCanvas';
import { autoDeploy } from '../../lib/battle/deploy';
import { BattlePerfFrame } from '../../lib/battle/perf';
import { battleDuration, sampleTimeline } from '../../lib/battle/playback';
import { resolveBattle } from '../../lib/battle/resolve';
import {
  buildArmies, CompositionId, EnemySpec, makeScenario, SCREENS, ScreenId, STRESS_SCENARIOS, StressScenario,
} from '../../lib/battle/stress';
import type { Engagement, Team } from '../../lib/battle/types';

/**
 * Dev-only (?stress=1). Plays a scripted battle on the real BattleCanvas and records frame times.
 * Drive it from DevTools: await __stress.run(0, { seconds: 12 })  or  __stress.make(...)
 */

export interface BrowserStressResult {
  id: string;
  label: string;
  screen: string;
  dpr: number;
  quality: string;
  visibleDotsStart: number;
  resolverMs: number;
  frames: number;
  fps: number;
  intervalMs: { p50: number; p95: number; p99: number; max: number };
  longFrames: number;
  frameMs: number;
  simMs: number;
  renderMs: number;
  effectsMs: number;
  aliveEnd: number;
  fxPeak: number;
  heapStartMB: number | null;
  heapEndMB: number | null;
  fightSeconds: number;
  winner: string;
}

interface RunOptions {
  seconds?: number;
  speed?: 1 | 2 | 4 | 8;
  /** Keep the last frame on screen (for screenshots). */
  hold?: boolean;
  /** Stop on the deployment view, before the battle starts. */
  deploymentOnly?: boolean;
}

const pct = (sorted: number[], p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);
const heapMB = (): number | null => {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
  return m ? Math.round((m.usedJSHeapSize / 1048576) * 10) / 10 : null;
};
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

interface View {
  key: number;
  scenario: StressScenario;
  phase: 'DEPLOYMENT' | 'COMBAT';
  player: ArmyStack[];
  enemy: ArmyStack[];
  positions: Record<string, { x: number; y: number }>;
  engagements: Engagement[];
  speed: 1 | 2 | 4 | 8;
  routingTeam: Team | null;
}

export const BattleStressPage = () => {
  const [view, setView] = useState<View | null>(null);
  const [results, setResults] = useState<BrowserStressResult[]>([]);
  const [status, setStatus] = useState('idle');
  const framesRef = useRef<BattlePerfFrame[]>([]);
  const busy = useRef(false);
  const setQuality = (q: GraphicsQuality) => useGameStore.setState(s => ({ settings: { ...s.settings, graphics: q } }));

  const run = useCallback(async (arg: StressScenario | number | string, opts: RunOptions = {}): Promise<BrowserStressResult> => {
    if (busy.current) throw new Error('a stress run is already going');
    busy.current = true;
    try {
      const scenario = typeof arg === 'number' ? STRESS_SCENARIOS[arg] : typeof arg === 'string' ? STRESS_SCENARIOS.find(s => s.id === arg)! : arg;
      if (!scenario) throw new Error('unknown scenario');
      const seconds = opts.seconds ?? 12;
      const speed = opts.speed ?? 1;
      setStatus(`running ${scenario.id}`);
      setQuality(scenario.quality);
      const { player, enemy } = buildArmies(scenario);
      const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
      const base: View = { key: Date.now(), scenario, phase: 'DEPLOYMENT', player, enemy, positions, engagements: [], speed, routingTeam: null };
      setView(base);
      await wait(500);
      if (opts.deploymentOnly) {
        setStatus(`deployment ${scenario.id}`);
        return {} as BrowserStressResult;
      }

      const t0 = performance.now();
      const timeline = resolveBattle({ player, enemy, positions, seed: 1 });
      const resolverMs = performance.now() - t0;

      framesRef.current = [];
      const heapStart = heapMB();
      setView({ ...base, phase: 'COMBAT' });
      await wait(250);

      const startedAt = performance.now();
      let elapsed = 0;
      let last = performance.now();
      let finished = false;
      while (!finished && (performance.now() - startedAt) / 1000 < seconds) {
        await wait(100);
        const nowT = performance.now();
        elapsed += (nowT - last) * speed;
        last = nowT;
        const sample = sampleTimeline(timeline, elapsed, player, enemy);
        if (sample.done) { finished = true; break; }
        setView(v => (v ? { ...v, player: sample.player, enemy: sample.enemy, engagements: sample.engagements } : v));
      }
      if (finished && timeline.reason === 'ROUTED') {
        const loser: Team = timeline.winner === 'PLAYER' ? 'ENEMY' : 'PLAYER';
        setView(v => (v ? { ...v, player: timeline.finalPlayer.length ? [...timeline.finalPlayer] : v.player, routingTeam: loser, engagements: [] } : v));
        await wait(2500);
      } else if (finished) {
        await wait(600);
      }

      const frames = framesRef.current.slice(Math.min(15, Math.floor(framesRef.current.length / 4)));
      const intervals = frames.map(f => f.intervalMs ?? 0).filter(v => v > 0).sort((a, b) => a - b);
      const mean = (k: keyof BattlePerfFrame) => (frames.length ? frames.reduce((a, f) => a + ((f[k] as number) ?? 0), 0) / frames.length : 0);
      const result: BrowserStressResult = {
        id: scenario.id,
        label: scenario.label,
        screen: `${SCREENS[scenario.screen].width}x${SCREENS[scenario.screen].height}`,
        dpr: window.devicePixelRatio,
        quality: scenario.quality,
        visibleDotsStart: frames.length ? Math.round(frames[0].activeParticles) : 0,
        resolverMs: Math.round(resolverMs * 10) / 10,
        frames: frames.length,
        fps: Math.round((1000 / Math.max(0.5, mean('frameMs'))) * 10) / 10,
        intervalMs: { p50: Math.round(pct(intervals, 50) * 10) / 10, p95: Math.round(pct(intervals, 95) * 10) / 10, p99: Math.round(pct(intervals, 99) * 10) / 10, max: Math.round((intervals[intervals.length - 1] ?? 0) * 10) / 10 },
        longFrames: intervals.filter(v => v > 50).length,
        frameMs: Math.round(mean('frameMs') * 10) / 10,
        simMs: Math.round(mean('simMs') * 10) / 10,
        renderMs: Math.round(mean('renderMs') * 10) / 10,
        effectsMs: Math.round(mean('effectsMs') * 10) / 10,
        aliveEnd: frames.length ? frames[frames.length - 1].activeParticles : 0,
        fxPeak: frames.reduce((a, f) => Math.max(a, f.effects), 0),
        heapStartMB: heapStart,
        heapEndMB: heapMB(),
        fightSeconds: battleDuration(timeline) / 1000,
        winner: timeline.winner,
      };
      setResults(r => [...r, result]);
      setStatus(opts.hold ? `holding ${scenario.id}` : 'idle');
      return result;
    } finally {
      busy.current = false;
    }
  }, []);

  const make = useCallback((composition: CompositionId, size: number, enemy: string, screen: ScreenId, quality: GraphicsQuality) => {
    const spec: EnemySpec = enemy === 'mirror'
      ? { kind: 'mirror' }
      : { kind: 'garrison', faction: enemy.split(':')[0] as FactionId, tier: Number(enemy.split(':')[1] ?? TerritoryTier.DOMINION) as TerritoryTier };
    return makeScenario(composition, size, spec, screen, quality);
  }, []);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__stress = {
      scenarios: STRESS_SCENARIOS, run, make, get results() { return results; },
    };
  }, [run, make, results]);

  const runAll = async () => {
    for (let i = 0; i < STRESS_SCENARIOS.length; i++) await run(i, { seconds: 10 });
  };

  const screen = view ? SCREENS[view.scenario.screen] : SCREENS.hd;
  // Show the whole field in a narrower window. Drawing still happens at full size.
  const fit = Math.min(1, (window.innerWidth - 20) / screen.width, (window.innerHeight - 70) / screen.height);
  return (
    <div style={{ background: '#0a0a0a', color: '#ddd', font: '12px monospace', minHeight: '100vh', padding: 8 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 6 }}>
        <b>Battle stress</b>
        <span>{status}</span>
        <button onClick={runAll}>Run all ({STRESS_SCENARIOS.length} × 10 s)</button>
        <select onChange={e => e.target.value && run(Number(e.target.value), { seconds: 10 })} defaultValue="">
          <option value="">run one…</option>
          {STRESS_SCENARIOS.map((s, i) => <option key={s.id} value={i}>{s.label}</option>)}
        </select>
        <span>dpr {typeof window !== 'undefined' ? window.devicePixelRatio : 1}</span>
      </div>
      {view && (
        <div style={{ width: screen.width * fit, height: screen.height * fit, position: 'relative', border: '1px solid #333', overflow: 'hidden' }}>
         <div style={{ width: screen.width, height: screen.height, transform: `scale(${fit})`, transformOrigin: '0 0' }}>
          <React.Fragment key={view.key}>
          <BattleCanvas
            playerArmy={view.player}
            enemyArmy={view.enemy}
            width={screen.width}
            height={screen.height}
            isPaused={false}
            playerColor={FACTION_COLORS[FactionId.PLAYER]}
            enemyColor={FACTION_COLORS[FactionId.CHURCH_INQUISITION]}
            phase={view.phase}
            deploymentPositions={view.positions}
            onUpdatePosition={() => {}}
            engagements={view.engagements}
            playbackSpeed={view.speed}
            routingTeam={view.routingTeam}
            selectedUid={null}
            onSelectStack={() => {}}
            onFrame={f => { framesRef.current.push(f); }}
            uncapped
          />
          </React.Fragment>
         </div>
        </div>
      )}
      <table style={{ marginTop: 8, borderCollapse: 'collapse' }}>
        <thead><tr>{['scenario', 'capacity fps', 'p95 ms', 'p99 ms', 'frame', 'sim', 'render', 'fx', 'dots', 'heap'].map(h => <th key={h} style={{ textAlign: 'left', padding: '0 8px' }}>{h}</th>)}</tr></thead>
        <tbody>
          {results.map((r, i) => (
            <tr key={i}>
              <td style={{ padding: '0 8px' }}>{r.id}</td><td>{r.fps}</td><td>{r.intervalMs.p95}</td><td>{r.intervalMs.p99}</td>
              <td>{r.frameMs}</td><td>{r.simMs}</td><td>{r.renderMs}</td><td>{r.fxPeak}</td><td>{r.visibleDotsStart}</td>
              <td>{r.heapStartMB}→{r.heapEndMB}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
