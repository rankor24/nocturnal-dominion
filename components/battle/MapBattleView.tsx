import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature } from 'geojson';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { PLAYBACK_STEP_MS } from '../../store/battleStore';
import { BATTLE_QUALITY } from '../../lib/battleQuality';
import { buildMapStyle, EMPTY_FEATURES, ensurePmtilesProtocol, LOD2_MIN_ZOOM } from '../../lib/mapStyle';
import { createLod2Layer } from '../../lib/lod2Layer';
import { BattleSim } from '../../lib/battle/battleSim';
import { depthOf } from '../../lib/battle/formations';
import { Battlefield, cameraFor, FIELD_PX } from '../../lib/battle/battlefield';
import { createMapBattleLayer, FieldMapping, MapBattleLayer } from '../../lib/battle/mapBattleLayer';
import { computeLayouts, makeLayoutContext, StackLayout } from '../../lib/battle/spawn';
import type { BattleParticle, Engagement, Team } from '../../lib/battle/types';

/**
 * The battle, played on the 3D map of Riga: a drop-in for BattleCanvas (same inputs).
 * Deployment: regiments are outlined blocks on the ground that you drag. Combat: the soldiers of lib/battle/battleSim
 * stand on real ground (lib/battle/mapBattleLayer.ts), and the camera is yours.
 */

interface Props {
  playerArmy: ArmyStack[];
  enemyArmy: ArmyStack[];
  isPaused: boolean;
  playerColor: string;
  enemyColor: string;
  phase: 'DEPLOYMENT' | 'COMBAT' | 'RESULTS';
  deploymentPositions: Record<string, { x: number; y: number }>;
  onUpdatePosition: (uid: string, x: number, y: number) => void;
  engagements: Engagement[];
  playbackSpeed: number;
  routingTeam: Team | null;
  selectedUid: string | null;
  onSelectStack: (uid: string | null) => void;
  field: Battlefield;
  /** The live battle's soldiers (lib/battle/live.ts): it moves them and feeds their losses; this view only draws. */
  liveSim?: BattleSim | null;
}

const TIME_BASE_SPEED = 0.3;
const MIN_HIT = 30; // px of the simulation field
const W = FIELD_PX.width;
const H = FIELD_PX.height;

export const MapBattleView = ({
  playerArmy, enemyArmy, isPaused, playerColor, enemyColor, phase, deploymentPositions, onUpdatePosition,
  engagements, playbackSpeed, routingTeam, selectedUid, onSelectStack, field, liveSim = null,
}: Props) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layerRef = useRef<MapBattleLayer | null>(null);
  const simRef = useRef<BattleSim | null>(null);
  const mappingRef = useRef(new FieldMapping(field.place));
  const markersRef = useRef(new Map<string, maplibregl.Marker>());
  const [ready, setReady] = useState(false);

  const quality = useGameStore(s => s.settings.graphics);
  const qc = BATTLE_QUALITY[quality];

  // Live values for the frame loop and the pointer handlers, so they never restart on a playback step.
  const live = useRef({ playerArmy, enemyArmy, phase, positions: deploymentPositions, paused: isPaused, speed: playbackSpeed, routing: routingTeam, onUpdatePosition, onSelectStack });
  live.current = { playerArmy, enemyArmy, phase, positions: deploymentPositions, paused: isPaused, speed: playbackSpeed, routing: routingTeam, onUpdatePosition, onSelectStack };

  const layouts = useMemo(() => {
    const ctx = makeLayoutContext(playerArmy, enemyArmy, { width: W, height: H, dpr: 1, maxPerSide: qc.maxVisiblePerSide, quality });
    return { PLAYER: computeLayouts(playerArmy, 'PLAYER', ctx), ENEMY: computeLayouts(enemyArmy, 'ENEMY', ctx) } as Record<Team, Record<string, StackLayout>>;
  }, [playerArmy, enemyArmy, qc.maxVisiblePerSide, quality]);
  const liveLayouts = useRef(layouts);
  liveLayouts.current = layouts;

  // ---- the map ----
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensurePmtilesProtocol();
    const mapping = new FieldMapping(field.place);
    mappingRef.current = mapping;
    const map = new maplibregl.Map({
      container: el,
      style: buildMapStyle(),
      ...cameraFor(mapping, el.clientWidth || 800, 35),
      maxPitch: 80,
      minZoom: 14,
      maxZoom: 20,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('load', () => {
      map.addLayer(createLod2Layer('lod2-centre', `${import.meta.env.BASE_URL}riga-centre-lod2.bin.gz`, LOD2_MIN_ZOOM));
      map.addSource('field', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [mapping.corners()] } } });
      map.addLayer({ id: 'field-fill', type: 'fill', source: 'field', paint: { 'fill-color': '#3f2a1d', 'fill-opacity': 0.3 } }, 'buildings-3d');
      map.addLayer({ id: 'field-line', type: 'line', source: 'field', paint: { 'line-color': '#a16207', 'line-width': 1.5, 'line-dasharray': [3, 2] } });
      map.addSource('deploy', { type: 'geojson', data: EMPTY_FEATURES });
      map.addLayer({ id: 'deploy-fill', type: 'fill', source: 'deploy', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'selected'], 0.6, 0.38] } });
      map.addLayer({ id: 'deploy-line', type: 'line', source: 'deploy', paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5] } });
      const layer = createMapBattleLayer('battle');
      layerRef.current = layer;
      map.addLayer(layer);
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__mapBattleView = { map, sim: () => simRef.current, layer };
      setReady(true);
    });
    mapRef.current = map;
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      markersRef.current.forEach(m => m.remove());
      markersRef.current.clear();
      layerRef.current = null;
      simRef.current = null;
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
    // The battlefield is fixed for the life of a battle.
  }, [field]);

  /** Name and head-count above each regiment. */
  const setBanners = (items: { uid: string; text: string; color: string; x: number; y: number }[]) => {
    const map = mapRef.current;
    if (!map) return;
    const seen = new Set<string>();
    for (const it of items) {
      seen.add(it.uid);
      const ll = mappingRef.current.toLngLat(it.x, it.y);
      let marker = markersRef.current.get(it.uid);
      if (!marker) {
        const el = document.createElement('div');
        el.style.cssText = `font: 600 10px system-ui; color: #e5e7eb; background: rgba(0,0,0,0.72); padding: 1px 5px; border-radius: 3px; border-left: 3px solid ${it.color}; white-space: nowrap; pointer-events: none;`;
        marker = new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -12] }).setLngLat(ll).addTo(map);
        markersRef.current.set(it.uid, marker);
      }
      marker.setLngLat(ll);
      const el = marker.getElement();
      if (el.textContent !== it.text) el.textContent = it.text;
    }
    for (const [uid, marker] of markersRef.current) {
      if (!seen.has(uid)) { marker.remove(); markersRef.current.delete(uid); }
    }
  };

  const nameOf = (s: ArmyStack) => `${UNIT_DEFINITIONS[s.defId]?.name ?? s.defId} · ${s.count.toLocaleString()}`;

  // ---- deployment: regiments as outlined blocks on the ground ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const source = map.getSource('deploy') as maplibregl.GeoJSONSource | undefined;
    if (phase !== 'DEPLOYMENT') {
      source?.setData(EMPTY_FEATURES);
      return;
    }
    const mapping = mappingRef.current;
    const features: Feature[] = [];
    const banners: { uid: string; text: string; color: string; x: number; y: number }[] = [];
    const add = (army: ArmyStack[], team: Team, color: string) => {
      for (const s of army) {
        const pos = deploymentPositions[s.uid];
        const lay = layouts[team][s.uid];
        if (!pos || !lay || s.count <= 0) continue;
        const cx = pos.x * W;
        const cy = pos.y * H;
        const hw = lay.width / 2;
        const hd = lay.depth / 2;
        const ring = [[cx - hw, cy - hd], [cx + hw, cy - hd], [cx + hw, cy + hd], [cx - hw, cy + hd], [cx - hw, cy - hd]].map(([x, y]) => mapping.toLngLat(x, y));
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { color, selected: s.uid === selectedUid } });
        banners.push({ uid: s.uid, text: nameOf(s), color, x: cx, y: cy });
      }
    };
    add(playerArmy, 'PLAYER', playerColor);
    add(enemyArmy, 'ENEMY', enemyColor);
    source?.setData({ type: 'FeatureCollection', features });
    setBanners(banners);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, phase, playerArmy, enemyArmy, deploymentPositions, layouts, selectedUid, playerColor, enemyColor]);

  // ---- deployment: drag your regiments, tap any to inspect it ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let drag: { uid: string; dx: number; dy: number } | null = null;
    const fieldPoint = (e: { lngLat: maplibregl.LngLat }) => mappingRef.current.fromLngLat(e.lngLat.lng, e.lngLat.lat);
    const hitStack = (army: ArmyStack[], team: Team, pt: { x: number; y: number }) =>
      army.find(s => {
        const pos = live.current.positions[s.uid];
        const lay = liveLayouts.current[team][s.uid];
        if (!pos || !lay) return false;
        return Math.abs(pt.x - pos.x * W) < Math.max(MIN_HIT, lay.width) / 2 && Math.abs(pt.y - pos.y * H) < Math.max(MIN_HIT, lay.depth) / 2;
      });
    const onDown = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (live.current.phase !== 'DEPLOYMENT') return;
      const pt = fieldPoint(e);
      const own = hitStack(live.current.playerArmy, 'PLAYER', pt);
      if (own) {
        const pos = live.current.positions[own.uid];
        e.preventDefault(); // the map must not pan while a regiment is dragged
        drag = { uid: own.uid, dx: pt.x - pos.x * W, dy: pt.y - pos.y * H };
        live.current.onSelectStack(own.uid);
        return;
      }
      const foe = hitStack(live.current.enemyArmy, 'ENEMY', pt);
      live.current.onSelectStack(foe ? foe.uid : null);
    };
    const onMove = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (!drag || live.current.phase !== 'DEPLOYMENT') return;
      const pt = fieldPoint(e);
      const lay = liveLayouts.current.PLAYER[drag.uid];
      // A wide block stops at the edge of the field instead of hanging over it.
      const halfWidth = Math.min(0.5, (lay?.width ?? 0) / 2 / W);
      const minX = Math.max(0.05, halfWidth);
      const x = Math.max(minX, Math.min(1 - minX, (pt.x - drag.dx) / W));
      const y = Math.max(0.55, Math.min(0.95, (pt.y - drag.dy) / H));
      live.current.onUpdatePosition(drag.uid, x, y);
    };
    const onUp = () => { drag = null; };
    map.on('mousedown', onDown);
    map.on('touchstart', onDown);
    map.on('mousemove', onMove);
    map.on('touchmove', onMove);
    map.on('mouseup', onUp);
    map.on('touchend', onUp);
    map.on('touchcancel', onUp);
    window.addEventListener('mouseup', onUp);
    return () => {
      map.off('mousedown', onDown);
      map.off('touchstart', onDown);
      map.off('mousemove', onMove);
      map.off('touchmove', onMove);
      map.off('mouseup', onUp);
      map.off('touchend', onUp);
      map.off('touchcancel', onUp);
      window.removeEventListener('mouseup', onUp);
    };
  }, [ready]);

  // ---- combat: spawn the soldiers when the fight starts ----
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer || !ready || phase !== 'COMBAT') return;
    let sim = liveSim;
    if (!sim) {
      sim = new BattleSim();
      sim.spawn({
        playerArmy: live.current.playerArmy, enemyArmy: live.current.enemyArmy, positions: live.current.positions,
        width: W, height: H, maxPerSide: qc.maxVisiblePerSide, quality, dpr: 1, playerColor, enemyColor,
      }, qc.maxEffects);
    }
    simRef.current = sim;
    layer.setBattle(sim, mappingRef.current);
    map.easeTo({ ...cameraFor(mappingRef.current, containerRef.current?.clientWidth || 800, 55), duration: 1400 });
  }, [ready, phase, quality, playerColor, enemyColor, qc.maxVisiblePerSide, qc.maxEffects, liveSim]);

  // ---- each playback step's counts top up the kill queue; engagements say who marches on whom ----
  // (A live battle feeds its own soldiers; these only drive a pre-computed playback.)
  useEffect(() => {
    if (phase === 'DEPLOYMENT' || liveSim) return;
    simRef.current?.queueLosses(playerArmy, enemyArmy);
  }, [playerArmy, enemyArmy, phase, liveSim]);

  useEffect(() => {
    if (liveSim) return;
    simRef.current?.setEngagements(engagements);
  }, [engagements, phase, liveSim]);

  // ---- no dot outlives the result ----
  useEffect(() => {
    if (phase !== 'RESULTS') return;
    const sim = simRef.current;
    if (!sim) return;
    sim.flushKills(victim => {
      sim.fx.gore.add(victim.x, victim.y, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, victim.color32); // one speck by the body
    });
  }, [phase]);

  // ---- the frame loop ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let raf = 0;
    let stopped = false;
    let last = 0;
    let bannerClock = 0;
    const onDeath = (victim: BattleParticle) => {
      const sim = simRef.current;
      if (!sim) return;
      sim.fx.gore.add(victim.x, victim.y, (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 2, victim.color32); // one speck by the body
    };
    const loop = (now: number) => {
      if (stopped) return;
      const rawDt = last ? now - last : 16;
      last = now;
      const sim = simRef.current;
      const st = live.current;
      if (sim && st.phase !== 'DEPLOYMENT') {
        if (!st.paused) {
          const dt = Math.min(rawDt, 64);
          sim.step(dt * st.speed, Math.min(1, rawDt / (PLAYBACK_STEP_MS * 0.8)), st.routing, onDeath);
          layerRef.current?.advanceEffects(TIME_BASE_SPEED * (dt / 16.66) * st.speed, qc.maxEffects);
        }
        map.triggerRepaint();
        bannerClock += rawDt;
        if (bannerClock > 200) {
          bannerClock = 0;
          const counts = new Map<string, ArmyStack>();
          for (const s of st.playerArmy) counts.set(s.uid, s);
          for (const s of st.enemyArmy) counts.set(s.uid, s);
          const items: { uid: string; text: string; color: string; x: number; y: number }[] = [];
          for (const f of sim.formations) {
            const stack = counts.get(f.uid);
            if (!stack || stack.count <= 0 || f.live <= 0) continue;
            const back = depthOf(f) / 2;
            items.push({ uid: f.uid, text: nameOf(stack), color: f.team === 'PLAYER' ? playerColor : enemyColor, x: f.x - f.fx * back, y: f.y - f.fy * back });
          }
          setBanners(items);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { stopped = true; cancelAnimationFrame(raf); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, qc.maxEffects, playerColor, enemyColor]);

  const recenter = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ ...cameraFor(mappingRef.current, containerRef.current?.clientWidth || 800, phase === 'DEPLOYMENT' ? 35 : 55), duration: 800 });
  };

  return (
    <div className="absolute inset-0 bg-black">
      {/* MapLibre makes its container position: relative, so the full-size box is a wrapper around it */}
      <div className="absolute inset-0"><div ref={containerRef} className="w-full h-full" /></div>
      <button
        onClick={recenter}
        title="Reset the camera"
        className="absolute right-3 top-1/2 z-10 w-9 h-9 rounded-full bg-black/70 border border-void-600 text-gray-300 text-lg flex items-center justify-center hover:border-red-600"
      >⌖</button>
    </div>
  );
};
