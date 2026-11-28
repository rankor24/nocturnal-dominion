import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArmyStack, FACTION_COLORS, FactionId, GraphicsQuality, TerritoryTier } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { MapBattleView } from '../battle/MapBattleView';
import { makeField, geometryOf, Battlefield } from '../../lib/battle/battlefield';
import { autoHostDeploy, suggestHostField, toEngine } from '../../lib/battle/host';
import { LiveBattle } from '../../lib/battle/live';
import { RULES } from '../../lib/battle/rules';
import { buildArmies, CompositionId, EnemySpec, makeScenario } from '../../lib/battle/stress';
import type { GroundData } from '../../lib/battle/ground';
import type { Engagement } from '../../lib/battle/types';

/**
 * Dev only: http://localhost:3021/?mapbattle=1
 * The game's own battle view and live engine (lib/battle/live.ts) at real size, on real Riga ground (buildings, water,
 * roads read from the map), with armies up to 500,000 a side. No saved game is read or written.
 * DevTools: __hostBattle.state(), __hostBattle.fight(), __hostBattle.advance(seconds).
 */

interface Spot { name: string; lng: number; lat: number; bearing: number }
const SPOTS: Spot[] = [
  { name: 'Esplanāde park', lng: 24.11388, lat: 56.95492, bearing: 120 },
  { name: 'Old Town streets', lng: 24.107, lat: 56.949, bearing: 120 },
  { name: 'Daugava bank', lng: 24.099, lat: 56.947, bearing: 90 },
];

interface Preset { label: string; composition: CompositionId; size: number; enemy: EnemySpec }
const MIRROR: EnemySpec = { kind: 'mirror' };
const PRESETS: Preset[] = [
  { label: 'Mixed undead 25,000 vs human army', composition: 'mixed', size: 25000, enemy: MIRROR },
  { label: 'Mixed undead 100,000 vs Peasant Dominion', composition: 'mixed', size: 100000, enemy: { kind: 'garrison', faction: FactionId.PEASANT_VILLAGES, tier: TerritoryTier.DOMINION } },
  { label: 'Mixed undead 285,000 vs Vampire Hunters Dominion', composition: 'mixed', size: 285000, enemy: { kind: 'garrison', faction: FactionId.VAMPIRE_HUNTERS, tier: TerritoryTier.DOMINION } },
  { label: 'Mixed undead 285,000 vs human 285,000', composition: 'mixed', size: 285000, enemy: MIRROR },
  { label: 'Skeleton archers 300,000 (with a screen) vs Church Dominion', composition: 'archers+screen', size: 300000, enemy: { kind: 'garrison', faction: FactionId.CHURCH_INQUISITION, tier: TerritoryTier.DOMINION } },
  { label: 'Zombie horde 500,000 vs human 500,000', composition: 'zombies', size: 500000, enemy: MIRROR },
];
const QUALITIES: GraphicsQuality[] = ['LOW', 'MEDIUM', 'HIGH', 'ULTRA', 'BENCHMARK'];
const SPEEDS = [1, 2, 4, 8, 16, 32];
const PLAYER_COLOR = FACTION_COLORS[FactionId.PLAYER];
const ENEMY_COLOR = '#d4a017';
const NO_RUINS: number[] = [];

const men = (army: ArmyStack[]) => army.reduce((a, s) => a + Math.max(0, s.count), 0);
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export const MapBattlePage = () => {
  const [spot, setSpot] = useState(0);
  const [preset, setPreset] = useState(2);
  const quality = useGameStore(s => s.settings.graphics);
  const [speed, setSpeed] = useState(4);
  const [paused, setPaused] = useState(false);
  const [phase, setPhase] = useState<'DEPLOYMENT' | 'COMBAT' | 'RESULTS'>('DEPLOYMENT');
  const [editing, setEditing] = useState(true);
  const [live, setLive] = useState<LiveBattle | null>(null);
  const [ground, setGround] = useState<GroundData | null>(null);
  const [now, setNow] = useState<{ player: ArmyStack[]; enemy: ArmyStack[]; engagements: Engagement[]; ruins: number[] } | null>(null);
  const [stats, setStats] = useState({ tickMs: 0, maxTickMs: 0, frameMs: 0, maxFrameMs: 0, dots: 0 });
  const liveRef = useRef<LiveBattle | null>(null);

  const armies = useMemo(() => {
    const p = PRESETS[preset];
    return buildArmies(makeScenario(p.composition, p.size, p.enemy, 'hd', 'ULTRA'));
  }, [preset]);

  const field: Battlefield = useMemo(() => {
    const s = SPOTS[spot];
    const size = suggestHostField(armies.player, armies.enemy);
    return makeField(s.name, s.lng, s.lat, s.bearing, size.widthM, size.depthM);
  }, [spot, armies]);

  const places = useMemo(() => {
    const size = { widthM: field.place.widthM, depthM: field.place.depthM };
    return { ...autoHostDeploy(armies.player, 'PLAYER', size), ...autoHostDeploy(armies.enemy, 'ENEMY', size) };
  }, [field, armies]);
  const engine = useMemo(() => toEngine(places, { widthM: field.place.widthM, depthM: field.place.depthM }), [places, field]);

  // A new army or place: back to the start.
  useEffect(() => {
    liveRef.current = null;
    setLive(null); setNow(null); setGround(null); setPhase('DEPLOYMENT'); setEditing(true); setPaused(false);
  }, [field]);

  const setQuality = (q: GraphicsQuality) => useGameStore.setState(st => ({ settings: { ...st.settings, graphics: q } }));

  /** The ground has been read from the map (after FIGHT): the battle starts on it. */
  const onGround = useCallback((g: GroundData) => {
    setGround(g);
    const battle = new LiveBattle({
      player: armies.player, enemy: armies.enemy, positions: engine.positions, shapes: engine.shapes, seed: 1,
      quality: useGameStore.getState().settings.graphics, playerColor: PLAYER_COLOR, enemyColor: ENEMY_COLOR,
      field: geometryOf(field), ground: g,
    });
    liveRef.current = battle;
    setLive(battle);
    setNow({ player: battle.armies.PLAYER, enemy: battle.armies.ENEMY, engagements: [], ruins: [] });
    setPhase('COMBAT');
  }, [armies, engine, field]);

  const fight = useCallback(() => setEditing(false), []);

  // Battle clock: one tick per 100 ms at 1x, more at higher speeds (as the game's battle store does).
  const timing = useRef({ sum: 0, n: 0, max: 0 });
  const stepTicks = useCallback((ticks: number) => {
    const battle = liveRef.current;
    if (!battle || battle.ended) return;
    let frame = null;
    const fell: number[] = [];
    for (let k = 0; k < ticks && !battle.ended; k++) {
      const t0 = performance.now();
      frame = battle.step(true);
      const ms = performance.now() - t0;
      timing.current.sum += ms; timing.current.n++; timing.current.max = Math.max(timing.current.max, ms);
      if (frame) fell.push(...frame.collapsed);
    }
    if (frame) setNow(prev => ({ player: frame!.player, enemy: frame!.enemy, engagements: frame!.engagements, ruins: fell.length ? [...(prev?.ruins ?? []), ...fell] : (prev?.ruins ?? []) }));
    if (battle.ended) setPhase('RESULTS');
  }, []);
  useEffect(() => {
    if (phase !== 'COMBAT' || paused) return;
    const id = setInterval(() => stepTicks(speed), RULES.tickMs);
    return () => clearInterval(id);
  }, [phase, paused, speed, stepTicks]);

  // Frame time and dots drawn, a few times a second.
  useEffect(() => {
    let raf = 0, last = 0, sum = 0, n = 0, max = 0, ui = 0;
    const loop = (t: number) => {
      if (last) { const dt = t - last; sum += dt; n++; max = Math.max(max, dt); ui += dt; }
      last = t;
      if (ui > 500) {
        const view = (window as unknown as { __mapBattleView?: { layer: { lastDrawn: () => number } } }).__mapBattleView;
        const tm = timing.current;
        setStats({ frameMs: n ? sum / n : 0, maxFrameMs: max, tickMs: tm.n ? tm.sum / tm.n : 0, maxTickMs: tm.max, dots: view?.layer.lastDrawn() ?? 0 });
        sum = 0; n = 0; max = 0; ui = 0; timing.current = { sum: 0, n: 0, max: 0 };
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__hostBattle = {
      presets: PRESETS.map(p => p.label), spots: SPOTS.map(s => s.name),
      setPreset, setSpot, setQuality, fight, setSpeed, setPaused,
      advance: (seconds: number) => stepTicks(Math.round((seconds * 1000) / RULES.tickMs)),
      state: () => {
        const b = liveRef.current;
        return {
          phase, field: `${field.place.widthM} x ${field.place.depthM} m`, quality: useGameStore.getState().settings.graphics,
          ground: ground ? { cells: ground.cols * ground.rows, cellM: +(ground.cell * geometryOf(field).mPerPx).toFixed(2), buildings: ground.buildings.length, waterPct: Math.round((100 * ground.kind.filter(k => k === 4).length) / ground.kind.length), roadPct: Math.round((100 * ground.kind.filter(k => k === 1).length) / ground.kind.length) } : null,
          seconds: b ? b.elapsedMs / 1000 : 0, ended: b?.ended ?? false, winner: b?.winner, reason: b?.reason,
          men: b ? { player: men(b.armies.PLAYER), enemy: men(b.armies.ENEMY) } : { player: men(armies.player), enemy: men(armies.enemy) },
          fallen: b?.ruins?.fallen.length ?? 0, ...stats,
        };
      },
    };
  }, [phase, field, ground, armies, stats, fight, stepTicks]);

  const player = now?.player ?? armies.player;
  const enemy = now?.enemy ?? armies.enemy;
  const b = live;
  const status = b ? `${Math.floor(b.elapsedMs / 60000)}:${String(Math.floor((b.elapsedMs / 1000) % 60)).padStart(2, '0')} of battle` : editing ? 'Press Fight: the ground is read from the map, then the battle starts.' : 'Reading the ground…';

  return (
    <div className="fixed inset-0 bg-black text-gray-200">
      <MapBattleView
        playerArmy={player} enemyArmy={enemy} isPaused={paused} playerColor={PLAYER_COLOR} enemyColor={ENEMY_COLOR}
        phase={phase} deploymentPositions={engine.positions} onUpdatePosition={() => {}} engagements={now?.engagements ?? []}
        playbackSpeed={speed} routingTeam={null} selectedUid={null} onSelectStack={() => {}} field={field}
        editingField={editing} onGround={onGround} ruins={NO_RUINS} battleRuins={now?.ruins ?? NO_RUINS} ground={ground}
        liveSim={live?.sim ?? null} shapes={engine.shapes}
      />
      <div className="absolute left-3 top-3 z-20 w-[min(420px,calc(100vw-24px))] bg-black/80 border border-gray-700 rounded-lg p-3 text-xs space-y-2">
        <div className="font-bold text-red-400">Battle test bench · real size, live engine, real ground</div>
        <select className="w-full bg-black border border-gray-700 rounded p-1" value={preset} onChange={e => setPreset(+e.target.value)}>
          {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
        <div className="flex gap-2">
          <select className="flex-1 bg-black border border-gray-700 rounded p-1" value={spot} onChange={e => setSpot(+e.target.value)}>
            {SPOTS.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}
          </select>
          <select className="bg-black border border-gray-700 rounded p-1" value={quality} onChange={e => setQuality(e.target.value as GraphicsQuality)} title="Soldiers drawn (graphics setting)">
            {QUALITIES.map(q => <option key={q} value={q}>{q}</option>)}
          </select>
        </div>
        <div className="flex gap-1 flex-wrap items-center">
          <button className="px-3 py-1 rounded bg-red-900 border border-red-700 disabled:opacity-40" disabled={!editing} onClick={fight}>Fight</button>
          <button className="px-3 py-1 rounded border border-gray-600" onClick={() => setPaused(p => !p)}>{paused ? 'Resume' : 'Pause'}</button>
          {SPEEDS.map(s => <button key={s} className={`px-2 py-1 rounded border ${s === speed ? 'border-yellow-500 text-yellow-400' : 'border-gray-700'}`} onClick={() => setSpeed(s)}>{s}×</button>)}
        </div>
        <div className="text-gray-400">
          Field {fmt(field.place.widthM)} × {fmt(field.place.depthM)} m · undead {fmt(men(player))} vs {fmt(men(enemy))}
        </div>
        <div className="text-gray-400">
          {fmt(stats.dots)} dots drawn · frame {stats.frameMs.toFixed(1)} ms (worst {stats.maxFrameMs.toFixed(0)}) · battle tick {stats.tickMs.toFixed(1)} ms (worst {stats.maxTickMs.toFixed(0)})
        </div>
        {ground && <div className="text-gray-400">Ground: {fmt(ground.buildings.length)} buildings, {fmt(ground.cols * ground.rows)} cells of {(ground.cell * geometryOf(field).mPerPx).toFixed(1)} m · fallen {b?.ruins?.fallen.length ?? 0}</div>}
        <div className="text-yellow-500">{status}{b?.ended ? ` · ${b.winner === 'PLAYER' ? 'undead win' : b.winner === 'ENEMY' ? 'the living win' : 'no winner'} (${(b.reason ?? '').toLowerCase()})` : ''}</div>
      </div>
    </div>
  );
};
