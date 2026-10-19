import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { ArmyStack, FACTION_COLORS, FactionId, GraphicsQuality, TerritoryTier, UNIT_DEFINITIONS } from '../../types';
import { BATTLE_QUALITY } from '../../lib/battleQuality';
import { buildMapStyle, ensurePmtilesProtocol, LOD2_MIN_ZOOM } from '../../lib/mapStyle';
import { createLod2Layer } from '../../lib/lod2Layer';
import { BattleSim } from '../../lib/battle/battleSim';
import { autoDeploy } from '../../lib/battle/deploy';
import { resolveBattle } from '../../lib/battle/resolve';
import { battleDuration, sampleTimeline } from '../../lib/battle/playback';
import { buildArmies, CompositionId, EnemySpec, makeScenario } from '../../lib/battle/stress';
import { RULES } from '../../lib/battle/rules';
import { depthOf } from '../../lib/battle/formations';
import { createMapBattleLayer, FieldMapping, FieldPlacement, MapBattleLayer } from '../../lib/battle/mapBattleLayer';
import type { BattleParticle, BattleTimeline, Team } from '../../lib/battle/types';

/**
 * EXPERIMENT (dev only): http://localhost:3020/?mapbattle=1
 * The real battle simulation, played on the 3D map of Riga instead of its own black canvas.
 * Drive it from DevTools too: __mapBattle.start(0), __mapBattle.advance(5000) (steps without the screen's frame clock).
 */

// Battlefields inside the detailed (LOD2) centre: building-free grass rectangles found in the city data and checked
// against OpenStreetMap (no water, no main road), framed by detailed buildings (~/.claude/work/riga-3d/find_field_lod2.py).
// The simulation field is 960 x 600 px, so one px is 0.2-0.25 m and soldiers stand about half a metre apart.
interface Location { name: string; place: FieldPlacement }
const LOCATIONS: Location[] = [
  { name: 'Esplanāde', place: { lng: 24.11388, lat: 56.95492, bearing: 120, widthM: 240, depthM: 150, fieldWidth: 960, fieldHeight: 600 } },
  { name: 'Vērmanes dārzs', place: { lng: 24.11882, lat: 56.95111, bearing: 165, widthM: 200, depthM: 125, fieldWidth: 960, fieldHeight: 600 } },
];

/** Behind the player's lines at the angle the ranks read best (about 55 degrees), the field filling the view. */
const cameraFor = (mapping: FieldMapping): maplibregl.CameraOptions => ({
  center: mapping.toLngLat(mapping.p.fieldWidth * 0.5, mapping.p.fieldHeight * 0.62),
  zoom: 17.6 - Math.log2(mapping.p.widthM / 200),
  pitch: 55,
  bearing: mapping.p.bearing - 20,
});
const QUALITY: GraphicsQuality = 'ULTRA';

interface Preset { label: string; composition: CompositionId; size: number; enemy: EnemySpec }
const PRESETS: Preset[] = [
  { label: 'Skeleton archers 20,000 (with a shield screen) vs Church stronghold', composition: 'archers+screen', size: 20000, enemy: { kind: 'garrison', faction: FactionId.CHURCH_INQUISITION, tier: TerritoryTier.STRONGHOLD } },
  { label: 'Mixed undead 10,000 (dragon, liches) vs human army', composition: 'mixed', size: 10000, enemy: { kind: 'mirror' } },
  { label: 'Zombie horde 50,000 vs human army', composition: 'zombies', size: 50000, enemy: { kind: 'mirror' } },
  { label: 'Spectres and banshees 6,000 (flying) vs human army', composition: 'flyers', size: 6000, enemy: { kind: 'mirror' } },
];

const PLAYER_COLOR = FACTION_COLORS[FactionId.PLAYER];
const ENEMY_COLOR = FACTION_COLORS[FactionId.CHURCH_INQUISITION];
const TIME_BASE_SPEED = 0.3;

interface Run {
  sim: BattleSim;
  timeline: BattleTimeline;
  player: ArmyStack[];
  enemy: ArmyStack[];
  elapsed: number;
  lastFrame: number;
  routing: Team | null;
  finished: boolean;
  /** battle-ms left to show the rout / last deaths after the result. */
  epilogue: number;
  counts: Record<Team, number>;
  /** Armies as they stand now (head-counts for the banners). */
  now: { player: ArmyStack[]; enemy: ArmyStack[] };
}

const total = (army: ArmyStack[]) => army.reduce((a, s) => a + s.count, 0);

export const MapBattlePage = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layerRef = useRef<MapBattleLayer | null>(null);
  const mappingRef = useRef(new FieldMapping(LOCATIONS[0].place));
  const runRef = useRef<Run | null>(null);
  const bannersRef = useRef(new Map<string, maplibregl.Marker>());
  const speedRef = useRef(1);
  const pausedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [preset, setPreset] = useState(0);
  const [location, setLocation] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const [status, setStatus] = useState('Pick an army and press Fight.');
  speedRef.current = speed;
  pausedRef.current = paused;

  useEffect(() => {
    if (!containerRef.current) return;
    ensurePmtilesProtocol();
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildMapStyle('openfreemap'), // keyless ground: no CARTO watermark
      ...cameraFor(mappingRef.current),
      maxPitch: 80,
      maxZoom: 19,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
    map.on('load', () => {
      map.addLayer(createLod2Layer('lod2-centre', `${import.meta.env.BASE_URL}riga-centre-lod2.bin.gz`, LOD2_MIN_ZOOM));
      map.addSource('field', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [mappingRef.current.corners()] } } });
      map.addLayer({ id: 'field-fill', type: 'fill', source: 'field', paint: { 'fill-color': '#3f2a1d', 'fill-opacity': 0.3 } }, 'buildings-3d');
      map.addLayer({ id: 'field-line', type: 'line', source: 'field', paint: { 'line-color': '#a16207', 'line-width': 1.5, 'line-dasharray': [3, 2] } });
      const layer = createMapBattleLayer('battle');
      layerRef.current = layer;
      map.addLayer(layer);
      (window as unknown as { __map?: maplibregl.Map }).__map = map;
      setReady(true);
    });
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);
    return () => { ro.disconnect(); map.remove(); mapRef.current = null; };
  }, []);

  /** Regiment banners: name and head-count above each block, as on the battle canvas. */
  const updateBanners = useCallback(() => {
    const run = runRef.current;
    const map = mapRef.current;
    if (!run || !map) return;
    const counts = new Map<string, number>();
    for (const s of run.now.player) counts.set(s.uid, s.count);
    for (const s of run.now.enemy) counts.set(s.uid, s.count);
    const seen = new Set<string>();
    for (const f of run.sim.formations) {
      const n = counts.get(f.uid) ?? 0;
      if (f.live <= 0 || n <= 0) continue;
      seen.add(f.uid);
      const back = depthOf(f) / 2;
      const ll = mappingRef.current.toLngLat(f.x - f.fx * back, f.y - f.fy * back);
      let marker = bannersRef.current.get(f.uid);
      const text = `${UNIT_DEFINITIONS[f.defId]?.name ?? f.defId} · ${n.toLocaleString()}`;
      if (!marker) {
        const el = document.createElement('div');
        el.style.cssText = `font: 600 10px system-ui; color: #e5e7eb; background: rgba(0,0,0,0.72); padding: 1px 5px; border-radius: 3px; border-left: 3px solid ${f.team === 'PLAYER' ? PLAYER_COLOR : ENEMY_COLOR}; white-space: nowrap; pointer-events: none;`;
        marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -14] }).setLngLat(ll).addTo(map);
        bannersRef.current.set(f.uid, marker);
      }
      marker.setLngLat(ll);
      if (marker.getElement().textContent !== text) marker.getElement().textContent = text;
    }
    for (const [uid, marker] of bannersRef.current) {
      if (!seen.has(uid)) { marker.remove(); bannersRef.current.delete(uid); }
    }
  }, []);

  /** One frame of `rawDt` real milliseconds: the same order of work as the battle canvas. */
  const tick = useCallback((rawDt: number) => {
    const run = runRef.current;
    const layer = layerRef.current;
    if (!run || !layer || pausedRef.current) return;
    const speedNow = speedRef.current;
    const dt = Math.min(rawDt, 64);
    const battleMs = dt * speedNow;
    const { sim, timeline } = run;
    const onDeath = (v: BattleParticle) => {
      for (let g = 0; g < 3; g++) sim.fx.gore.add(v.x, v.y, (Math.random() - 0.5) * 3, (Math.random() - 0.5) * 3, v.color32);
    };

    if (!run.finished) {
      run.elapsed += battleMs;
      const sample = sampleTimeline(timeline, run.elapsed, run.player, run.enemy);
      if (sample.done) {
        run.finished = true;
        if (timeline.reason === 'ROUTED') {
          run.routing = timeline.winner === 'PLAYER' ? 'ENEMY' : 'PLAYER';
          sim.setEngagements([]);
          run.epilogue = 4000;
        } else {
          sim.queueLosses(timeline.finalPlayer, timeline.finalEnemy);
          run.epilogue = 1500;
        }
        run.counts = { PLAYER: total(timeline.finalPlayer), ENEMY: total(timeline.finalEnemy) };
        run.now = { player: timeline.finalPlayer, enemy: timeline.finalEnemy };
      } else {
        sim.queueLosses(sample.player, sample.enemy);
        if (sample.frameIndex !== run.lastFrame) {
          sim.setEngagements(sample.engagements);
          run.lastFrame = sample.frameIndex;
        }
        run.counts = { PLAYER: total(sample.player), ENEMY: total(sample.enemy) };
        run.now = { player: sample.player, enemy: sample.enemy };
      }
    } else if (run.epilogue > 0) {
      run.epilogue -= battleMs;
      if (run.epilogue <= 0 && timeline.reason !== 'ROUTED') sim.flushKills(onDeath);
    }

    const share = Math.min(1, dt / (RULES.tickMs * 0.8));
    sim.step(battleMs, share, run.routing, onDeath);
    layer.advanceEffects(TIME_BASE_SPEED * (dt / 16.66) * speedNow, BATTLE_QUALITY[QUALITY].maxEffects);
    mapRef.current?.triggerRepaint();
  }, []);

  const describe = useCallback(() => {
    const run = runRef.current;
    if (!run) return;
    const secs = Math.round(Math.min(run.elapsed, battleDuration(run.timeline)) / 1000);
    const head = `Undead ${run.counts.PLAYER.toLocaleString()}  vs  enemy ${run.counts.ENEMY.toLocaleString()}  ·  ${secs} s  ·  ${(layerRef.current?.lastDrawn() ?? 0).toLocaleString()} dots on the map`;
    if (!run.finished) setStatus(head);
    else setStatus(`${head}  ·  ${run.timeline.winner === 'PLAYER' ? 'Victory' : run.timeline.winner === 'ENEMY' ? 'Defeat' : 'Stalemate'} (${run.timeline.reason.toLowerCase()})`);
  }, []);

  const start = useCallback((index: number) => {
    const layer = layerRef.current;
    if (!layer) throw new Error('map not ready');
    const p = PRESETS[index];
    setPreset(index);
    const { player, enemy } = buildArmies(makeScenario(p.composition, p.size, p.enemy, 'hd', QUALITY));
    const positions = { ...autoDeploy(player, 'PLAYER'), ...autoDeploy(enemy, 'ENEMY') };
    const sim = new BattleSim();
    sim.spawn({
      playerArmy: player, enemyArmy: enemy, positions,
      width: mappingRef.current.p.fieldWidth, height: mappingRef.current.p.fieldHeight,
      maxPerSide: BATTLE_QUALITY[QUALITY].maxVisiblePerSide, quality: QUALITY, dpr: 1,
      playerColor: PLAYER_COLOR, enemyColor: ENEMY_COLOR,
    }, BATTLE_QUALITY[QUALITY].maxEffects);
    const timeline = resolveBattle({ player, enemy, positions, seed: 1 });
    bannersRef.current.forEach(m => m.remove());
    bannersRef.current.clear();
    runRef.current = { sim, timeline, player, enemy, elapsed: 0, lastFrame: -1, routing: null, finished: false, epilogue: 0, counts: { PLAYER: total(player), ENEMY: total(enemy) }, now: { player, enemy } };
    layer.setBattle(sim, mappingRef.current);
    updateBanners();
    describe();
    return { fightSeconds: battleDuration(timeline) / 1000, winner: timeline.winner, reason: timeline.reason, dots: sim.particles.length };
  }, [describe, updateBanners]);

  /** Move the battlefield (ends any running battle). */
  const moveTo = useCallback((index: number) => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    setLocation(index);
    mappingRef.current = new FieldMapping(LOCATIONS[index].place);
    runRef.current = null;
    layer.setBattle(null, null);
    bannersRef.current.forEach(m => m.remove());
    bannersRef.current.clear();
    (map.getSource('field') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [mappingRef.current.corners()] } });
    map.jumpTo(cameraFor(mappingRef.current));
    setStatus('Pick an army and press Fight.');
  }, []);

  // Frame clock, plus banners and status a few times a second.
  useEffect(() => {
    let raf = 0;
    let last = 0;
    let ui = 0;
    const loop = (now: number) => {
      const dt = last ? now - last : 16;
      last = now;
      tick(dt);
      ui += dt;
      if (ui > 200) { ui = 0; updateBanners(); describe(); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [tick, updateBanners, describe]);

  useEffect(() => {
    (window as unknown as Record<string, unknown>).__mapBattle = {
      presets: PRESETS.map(p => p.label),
      start,
      locations: LOCATIONS.map(l => l.name),
      moveTo,
      /** Step the battle by `ms` of real time in 16 ms frames, without waiting for the screen. */
      advance: (ms: number) => {
        const was = pausedRef.current;
        pausedRef.current = false;
        for (let t = 0; t < ms; t += 16) tick(16);
        pausedRef.current = was;
        updateBanners();
        describe();
      },
      /** Freeze the frame clock (for screenshots between advance() calls). */
      pause: (on: boolean) => { pausedRef.current = on; setPaused(on); },
      state: () => { const r = runRef.current; return r && { elapsed: r.elapsed, finished: r.finished, counts: r.counts, drawn: layerRef.current?.lastDrawn() }; },
    };
  }, [start, moveTo, tick, updateBanners, describe]);

  const button = 'px-2 py-1 rounded border text-xs';
  return (
    <div className="fixed inset-0 bg-black">
      {/* MapLibre makes its container position: relative, so the full-screen box is a wrapper around it */}
      <div className="absolute inset-0"><div ref={containerRef} className="w-full h-full" /></div>
      <div className="absolute top-3 left-3 z-10 max-w-[min(560px,calc(100vw-24px))] bg-black/80 border border-red-900 rounded-lg p-3 text-gray-200 space-y-2 backdrop-blur-sm">
        <div className="flex items-baseline gap-2">
          <span className="font-gothic text-red-500 text-lg tracking-wider">Battle on the map</span>
          <span className="text-[10px] uppercase text-amber-500 border border-amber-700 rounded px-1">experiment</span>
        </div>
        <div className="flex gap-1 flex-wrap items-center text-[11px] text-gray-400">
          {LOCATIONS.map((l, i) => (
            <button key={l.name} disabled={!ready} onClick={() => moveTo(i)} className={`${button} ${location === i ? 'border-red-500 text-white' : 'border-void-700 text-gray-400'}`}>{l.name}</button>
          ))}
          <span>{LOCATIONS[location].place.widthM} × {LOCATIONS[location].place.depthM} m · right-drag or Ctrl-drag to orbit</span>
        </div>
        <select className="w-full bg-void-950 border border-void-700 rounded text-xs p-1" value={preset} onChange={e => setPreset(Number(e.target.value))}>
          {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
        <div className="flex gap-1 flex-wrap items-center">
          <button disabled={!ready} onClick={() => { setPaused(false); start(preset); }} className={`${button} bg-red-900 border-red-600 text-white disabled:opacity-40`}>Fight</button>
          <button onClick={() => setPaused(p => !p)} className={`${button} border-void-600`}>{paused ? 'Resume' : 'Pause'}</button>
          {[1, 2, 4].map(s => (
            <button key={s} onClick={() => setSpeed(s)} className={`${button} ${speed === s ? 'border-red-500 text-white' : 'border-void-700 text-gray-400'}`}>{s}×</button>
          ))}
        </div>
        <div className="text-[11px] font-mono text-gray-300">{status}</div>
      </div>
    </div>
  );
};
