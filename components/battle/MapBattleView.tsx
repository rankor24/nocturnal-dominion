import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature } from 'geojson';
import { ArmyStack, UNIT_DEFINITIONS } from '../../types';
import { useGameStore } from '../../store/gameStore';
import { PLAYBACK_STEP_MS } from '../../store/battleStore';
import { BATTLE_QUALITY } from '../../lib/battleQuality';
import { buildMapStyle, EMPTY_FEATURES, ensurePmtilesProtocol, LOD2_MIN_ZOOM } from '../../lib/mapStyle';
import { createLod2Layer, Lod2Layer } from '../../lib/lod2Layer';
import { BUILDING_SOURCE, BUILDING_SOURCE_LAYER } from '../../lib/realBuildings';
import { BattleSim } from '../../lib/battle/battleSim';
import { depthOf } from '../../lib/battle/formations';
import { playerZoneMinY } from '../../lib/battle/deploy';
import { Battlefield, cameraFor, editCameraFor, FIELD_LIMITS, makeField, reachRing } from '../../lib/battle/battlefield';
import type { GroundData } from '../../lib/battle/ground';
import { buildGround, scoutField, scoutZoom } from '../../lib/battle/groundFromMap';
import { createMapBattleLayer, FieldMapping, MapBattleLayer } from '../../lib/battle/mapBattleLayer';
import { FX_V2 } from '../../lib/battle/fxLook';
import { createRuinsV2, type RuinsV2 } from '../../lib/battle/ruinsV2';
import { outline } from '../../lib/battle/spells';
import { ShowOverlay } from './ShowOverlay';
import type { SpellAim } from './SpellBar';
import { computeLayouts, makeLayoutContext, StackLayout } from '../../lib/battle/spawn';
import { facingOf, footprintM, HostPlace, PieceShape } from '../../lib/battle/host';
import { DeployPiece, pieceContains, pieceCorners, placeAlong } from '../../lib/battle/pieces';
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
  /** Before deployment: the field shows handles to move, resize and turn it (within reach of `target`). */
  editingField?: boolean;
  onFieldChange?: (field: Battlefield) => void;
  /** The attacked territory: the field must stay near it. */
  target?: { lat: number; lng: number } | null;
  /** Confirmed field: what stands on it, read from the map (buildings, water, roads). */
  onGround?: (ground: GroundData) => void;
  /** A new value = a fresh suggestion: look round the target for open ground first. */
  scoutNonce?: number;
  /** Buildings already in ruins from earlier battles (map ids): drawn as rubble, and rubble ground. */
  ruins?: number[];
  /** Buildings this battle has brought down so far: each falls as it is added. */
  battleRuins?: number[];
  /** The confirmed field's ground (where each building stands, for the dust). */
  ground?: GroundData | null;
  /** The live battle's soldiers (lib/battle/live.ts): it moves them and feeds their losses; this view only draws. */
  liveSim?: BattleSim | null;
  /** Pieces at their real size (lib/battle/host.ts), by uid: deployment outlines follow their men, width and turn. */
  shapes?: Record<string, PieceShape>;
  /**
   * Deployment by hand (lib/battle/pieces.ts): the player's pieces, where the enemy stands, the picked pieces, and what
   * a drag does. With it, a drag on open ground draws the picked pieces' front; a drag on a placed piece moves it.
   */
  deploy?: {
    pieces: DeployPiece[];
    enemyPlaces: Record<string, HostPlace>;
    selected: string[];
    onSelect: (ids: string[], add: boolean) => void;
    onPlace: (a: { x: number; y: number }, b: { x: number; y: number }) => void;
    onMove: (id: string, xM: number, yM: number) => void;
  };
  /** A hero spell is picked (components/battle/SpellBar.tsx): the pointer shows its reach and a tap casts it. */
  aim?: SpellAim | null;
}

const TIME_BASE_SPEED = 0.3;
const MIN_HIT_M = 7.5; // metres: a small regiment is still easy to grab
const NO_RUINS: number[] = [];
/** How long a building takes to come down, ms. */
const FALL_MS = 2200;

/** Metres east and north from (lat0, lng0) to (lat, lng). */
const metresFrom = (lat0: number, lng0: number, lat: number, lng: number) => ({
  east: (lng - lng0) * Math.cos((lat0 * Math.PI) / 180) * 111_320,
  north: (lat - lat0) * 111_320,
});

const handleEl = (kind: 'corner' | 'move' | 'turn') => {
  const el = document.createElement('div');
  const size = kind === 'corner' ? 16 : 30;
  el.style.cssText = `width:${size}px;height:${size}px;border:2px solid #eab308;background:rgba(0,0,0,0.75);color:#facc15;`
    + `display:flex;align-items:center;justify-content:center;font:16px system-ui;cursor:${kind === 'turn' ? 'grab' : kind === 'move' ? 'move' : 'nwse-resize'};`
    + `border-radius:${kind === 'corner' ? '3px' : '50%'};touch-action:none;`;
  el.textContent = kind === 'move' ? '✥' : kind === 'turn' ? '⟳' : '';
  el.title = kind === 'move' ? 'Drag to move the battlefield' : kind === 'turn' ? 'Drag to turn the battlefield' : 'Drag to resize';
  return el;
};

export const MapBattleView = ({
  playerArmy, enemyArmy, isPaused, playerColor, enemyColor, phase, deploymentPositions, onUpdatePosition,
  engagements, playbackSpeed, routingTeam, selectedUid, onSelectStack, field, liveSim = null,
  editingField = false, onFieldChange, target = null, onGround, scoutNonce = 0,
  ruins = NO_RUINS, battleRuins = NO_RUINS, ground = null, shapes, deploy, aim = null,
}: Props) => {
  // The simulation grid laid on this field (lib/battle/movement.ts FieldGeometry): px across, px deep, metres per px.
  const W = field.place.fieldWidth;
  const H = field.place.fieldHeight;
  const mPerPx = field.place.widthM / W;
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const layerRef = useRef<MapBattleLayer | null>(null);
  const simRef = useRef<BattleSim | null>(null);
  const mappingRef = useRef(new FieldMapping(field.place));
  const markersRef = useRef(new Map<string, maplibregl.Marker>());
  const [ready, setReady] = useState(false);
  const [scouting, setScouting] = useState(false);

  const quality = useGameStore(s => s.settings.graphics);
  const qc = BATTLE_QUALITY[quality];

  // Live values for the frame loop and the pointer handlers, so they never restart on a playback step.
  const live = useRef({ playerArmy, enemyArmy, phase, positions: deploymentPositions, paused: isPaused, speed: playbackSpeed, routing: routingTeam, onUpdatePosition, onSelectStack, W, H, mPerPx, editing: editingField, field, onFieldChange, onGround, ruins, ground, deploy });
  live.current = { playerArmy, enemyArmy, phase, positions: deploymentPositions, paused: isPaused, speed: playbackSpeed, routing: routingTeam, onUpdatePosition, onSelectStack, W, H, mPerPx, editing: editingField, field, onFieldChange, onGround, ruins, ground, deploy };
  /** While a front is being drawn: the line, and the readout shown over the map. */
  const [draft, setDraft] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const lod2Ref = useRef<Lod2Layer | null>(null);
  /** How far each ruined building has come down (0..1), and the ones falling now (start time). */
  const ruinState = useRef(new Map<number, number>());
  const falling = useRef(new Map<number, number>());
  /** The reworked collapse and rubble (`?fx=v2`); null with the old look. */
  const ruinsFx = useRef<RuinsV2 | null>(null);

  const layouts = useMemo(() => {
    const ctx = makeLayoutContext(playerArmy, enemyArmy, { width: W, height: H, dpr: 1, maxPerSide: qc.maxVisiblePerSide, quality, mPerPx });
    return { PLAYER: computeLayouts(playerArmy, 'PLAYER', ctx), ENEMY: computeLayouts(enemyArmy, 'ENEMY', ctx) } as Record<Team, Record<string, StackLayout>>;
  }, [playerArmy, enemyArmy, qc.maxVisiblePerSide, quality, W, H, mPerPx]);
  const liveLayouts = useRef(layouts);
  liveLayouts.current = layouts;

  // ---- the map ----
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    ensurePmtilesProtocol();
    const mapping = new FieldMapping(live.current.field.place);
    mappingRef.current = mapping;
    const map = new maplibregl.Map({
      container: el,
      style: buildMapStyle(undefined, { terrain: quality !== 'LOW' }),
      ...(live.current.editing ? editCameraFor(mapping, el.clientWidth || 800) : cameraFor(mapping, el.clientWidth || 800, 35)),
      maxPitch: 80,
      minZoom: 14,
      maxZoom: 20,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    map.on('load', () => {
      const lod2 = createLod2Layer('lod2-centre', `${import.meta.env.BASE_URL}riga-centre-lod2.bin.gz`, LOD2_MIN_ZOOM);
      lod2Ref.current = lod2;
      map.addLayer(lod2);
      map.addSource('field', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [mapping.corners()] } } });
      map.addLayer({ id: 'field-fill', type: 'fill', source: 'field', paint: { 'fill-color': '#3f2a1d', 'fill-opacity': 0.3 } }, 'buildings-3d');
      map.addLayer({ id: 'field-line', type: 'line', source: 'field', paint: { 'line-color': '#a16207', 'line-width': 1.5, 'line-dasharray': [3, 2] } });
      // While the field is being chosen: how far from the attacked territory it may go.
      map.addSource('reach', { type: 'geojson', data: EMPTY_FEATURES });
      map.addLayer({ id: 'reach-line', type: 'line', source: 'reach', paint: { 'line-color': '#eab308', 'line-opacity': 0.45, 'line-width': 1.2, 'line-dasharray': [1, 2] } });
      map.addSource('deploy', { type: 'geojson', data: EMPTY_FEATURES });
      map.addLayer({ id: 'deploy-fill', type: 'fill', source: 'deploy', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': ['case', ['get', 'selected'], 0.6, 0.38] } });
      map.addLayer({ id: 'deploy-line', type: 'line', source: 'deploy', paint: { 'line-color': ['get', 'color'], 'line-width': ['case', ['get', 'selected'], 3, 1.5] } });
      // The front being drawn: the line itself and where the picked pieces would stand.
      map.addSource('deploy-draft', { type: 'geojson', data: EMPTY_FEATURES });
      map.addLayer({ id: 'deploy-draft-fill', type: 'fill', source: 'deploy-draft', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#facc15', 'fill-opacity': 0.25 } });
      map.addLayer({ id: 'deploy-draft-line', type: 'line', source: 'deploy-draft', paint: { 'line-color': '#facc15', 'line-width': 2.5, 'line-dasharray': [2, 1] } });
      if (FX_V2) {
        // The ground a picked spell will reach, under the soldiers.
        map.addSource('spell-aim', { type: 'geojson', data: EMPTY_FEATURES });
        map.addLayer({ id: 'spell-aim-fill', type: 'fill', source: 'spell-aim', paint: { 'fill-color': '#fde68a', 'fill-opacity': 0.22 } });
        map.addLayer({ id: 'spell-aim-line', type: 'line', source: 'spell-aim', paint: { 'line-color': '#fde68a', 'line-width': 2 } });
      }
      const layer = createMapBattleLayer('battle');
      layerRef.current = layer;
      map.addLayer(layer);
      if (FX_V2) {
        // Mounds and loose masonry under the soldiers, dust over them. The soldiers stand on the heights it hands back
        // (terrain plus rubble), and it moves on whenever the layer's own debris does (frame loop and test bench alike).
        const standOn = layer.setHeights;
        const advanceDebris = layer.advanceDebris;
        const fx = createRuinsV2({ standOn, sim: () => simRef.current });
        ruinsFx.current = fx;
        map.addLayer(fx.under, layer.id);
        map.addLayer(fx.over);
        layer.setHeights = fx.setTerrain;
        layer.advanceDebris = ms => { advanceDebris(ms); fx.advance(ms); };
        lod2.setWreck(true);
        // The plain extruded buildings leave no slab either: the rubble takes their place.
        map.setPaintProperty('buildings-3d', 'fill-extrusion-height', ['interpolate', ['linear'], ['coalesce', ['feature-state', 'ruin'], 0], 0, ['get', 'h'], 1, 0]);
      }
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
      ruinsFx.current = null;
      simRef.current = null;
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
    // One map for the whole battle; a moved or resized field only redraws (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- the field: outline and the ground grid's placement follow the store ----
  useEffect(() => {
    mappingRef.current = new FieldMapping(field.place);
    const map = mapRef.current;
    if (!map || !ready) return;
    (map.getSource('field') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [mappingRef.current.corners()] } });
  }, [field, ready]);

  // ---- 3D terrain: the soldiers stand on the raised ground (heights sampled over the field, re-read as terrain loads) ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let changed = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const read = () => {
      const layer = layerRef.current;
      if (!layer) return;
      if (!map.getTerrain()) { layer.setHeights(null); return; }
      const mapping = new FieldMapping(live.current.field.place);
      const { fieldWidth: w, fieldHeight: h } = mapping.p;
      const cols = Math.min(129, Math.max(49, Math.ceil(mapping.p.widthM / 18) + 1));
      const rows = Math.max(2, Math.round((cols - 1) * (h / w)) + 1);
      const data = new Float32Array(cols * rows);
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        data[j * cols + i] = map.queryTerrainElevation(mapping.toLngLat((i / (cols - 1)) * w, (j / (rows - 1)) * h)) ?? 0;
      }
      changed = false;
      layer.setHeights({ cols, rows, width: w, height: h, data });
    };
    const schedule = () => {
      changed = true;
      if (timer) return;
      timer = setTimeout(() => { timer = null; read(); }, 150);
    };
    const onData = (e: maplibregl.MapSourceDataEvent) => { if (e.sourceId === 'dem') schedule(); };
    const onIdle = () => {
      if (!changed) return;
      if (timer) { clearTimeout(timer); timer = null; }
      read();
    };
    map.on('sourcedata', onData);
    map.on('terrain', schedule);
    map.on('moveend', schedule);
    map.on('idle', onIdle);
    read();
    return () => {
      if (timer) clearTimeout(timer);
      map.off('sourcedata', onData);
      map.off('terrain', schedule);
      map.off('moveend', schedule);
      map.off('idle', onIdle);
    };
  }, [field, ready]);

  // ---- choosing the field: drag the middle to move it, a corner to resize it (the opposite corner stays), the ring to turn it ----
  const handlesRef = useRef<{ move: maplibregl.Marker; turn: maplibregl.Marker; corners: maplibregl.Marker[] } | null>(null);
  const hasFieldChange = !!onFieldChange;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const reach = map.getSource('reach') as maplibregl.GeoJSONSource | undefined;
    if (!editingField || !hasFieldChange) {
      reach?.setData(EMPTY_FEATURES);
      return;
    }
    if (target) reach?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: reachRing(target) } });
    const cornerPx = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
    const change = (f: Battlefield) => live.current.onFieldChange?.(f);
    const current = () => live.current.field;
    const start: [number, number] = [current().place.lng, current().place.lat];

    const move = new maplibregl.Marker({ element: handleEl('move'), draggable: true }).setLngLat(start).addTo(map);
    move.on('drag', () => {
      const ll = move.getLngLat();
      const f = current();
      change(makeField(f.name, ll.lng, ll.lat, f.place.bearing, f.place.widthM, f.place.depthM));
    });

    const turn = new maplibregl.Marker({ element: handleEl('turn'), draggable: true }).setLngLat(start).addTo(map);
    turn.on('drag', () => {
      const ll = turn.getLngLat();
      const f = current();
      const d = metresFrom(f.place.lat, f.place.lng, ll.lat, ll.lng);
      if (Math.hypot(d.east, d.north) < 5) return;
      const bearing = (Math.atan2(d.east, d.north) * 180) / Math.PI - 90; // the handle stands off the right flank, a quarter turn from the way the player faces
      change(makeField(f.name, f.place.lng, f.place.lat, bearing, f.place.widthM, f.place.depthM));
    });

    const corners = cornerPx.map((_, i) => {
      const m = new maplibregl.Marker({ element: handleEl('corner'), draggable: true }).setLngLat(start).addTo(map);
      m.on('drag', () => {
        const f = current();
        const mapping = new FieldMapping(f.place);
        const [ox, oy] = cornerPx[(i + 2) % 4];
        const [oLng, oLat] = mapping.toLngLat(ox * f.place.fieldWidth, oy * f.place.fieldHeight);
        const ll = m.getLngLat();
        const d = metresFrom(oLat, oLng, ll.lat, ll.lng);
        const b = (f.place.bearing * Math.PI) / 180;
        const across = Math.abs(d.east * Math.cos(b) - d.north * Math.sin(b)); // along the armies' fronts
        const along = Math.abs(d.east * Math.sin(b) + d.north * Math.cos(b));  // from army to army
        change(makeField(f.name, (oLng + ll.lng) / 2, (oLat + ll.lat) / 2, f.place.bearing, Math.round(across), Math.round(along)));
      });
      return m;
    });
    handlesRef.current = { move, turn, corners };
    placeHandles();
    return () => {
      move.remove();
      turn.remove();
      corners.forEach(m => m.remove());
      handlesRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingField, ready, hasFieldChange, target?.lat, target?.lng]);

  /** Handles sit on the field as the store has it, so they snap back when a limit is reached. */
  const placeHandles = () => {
    const h = handlesRef.current;
    if (!h) return;
    const f = live.current.field;
    const { W, H, mPerPx } = live.current;
    const mapping = new FieldMapping(f.place);
    h.move.setLngLat([f.place.lng, f.place.lat]);
    h.turn.setLngLat(mapping.toLngLat(W + 0.08 * W + 12 / mPerPx, H / 2)); // off the right flank: clear of the army panels at the top
    [[0, 0], [W, 0], [W, H], [0, H]].forEach(([x, y], i) => h.corners[i].setLngLat(mapping.toLngLat(x, y)));
  };
  useEffect(placeHandles, [field]); // eslint-disable-line react-hooks/exhaustive-deps

  // Choosing the field: a view from higher up; settled: read the ground under it, then frame it from behind the lines.
  const wasEditing = useRef(editingField);
  useEffect(() => {
    const map = mapRef.current;
    let cancelled = false;
    let rafId = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleCb: (() => void) | null = null;
    if (map && ready && wasEditing.current !== editingField) {
      const w = containerRef.current?.clientWidth || 800;
      if (!editingField) {
        // The whole field is in view while it is chosen, so the tiles under it are loaded.
        const mapping = new FieldMapping(live.current.field.place);
        const read = () => {
          if (cancelled) return;
          live.current.onGround?.(buildGround(map, mapping, undefined, new Set(live.current.ruins)));
        };
        if (map.areTilesLoaded()) {
          rafId = requestAnimationFrame(() => { timerId = setTimeout(read, 0); });
        } else {
          idleCb = read;
          map.once('idle', read);
        }
      }
      map.easeTo({ ...(editingField ? editCameraFor(mappingRef.current, w) : cameraFor(mappingRef.current, w, 35)), duration: 800 });
    }
    wasEditing.current = editingField;
    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) clearTimeout(timerId);
      if (idleCb && map) map.off('idle', idleCb);
    };
  }, [editingField, ready]);

  // A fresh suggestion: show the whole area round the target, find open ground in it, then come back to the field.
  const scoutedRef = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !editingField || !target || !scoutNonce || scoutedRef.current === scoutNonce) return;
    scoutedRef.current = scoutNonce;
    let cancelled = false;
    setScouting(true);
    map.setMinZoom(12);
    map.jumpTo({ center: [target.lng, target.lat], zoom: scoutZoom(map, target.lat), pitch: 0, bearing: 0 });
    const done = () => {
      if (cancelled) return;
      clearTimeout(timer);
      const next = scoutField(map, target, live.current.field, FIELD_LIMITS.maxDistanceM);
      live.current.onFieldChange?.(next);
      map.setMinZoom(14);
      map.easeTo({ ...editCameraFor(new FieldMapping(next.place), containerRef.current?.clientWidth || 800), duration: 900 });
      setScouting(false);
    };
    const timer = setTimeout(done, 10000);
    map.once('idle', done);
    return () => { cancelled = true; clearTimeout(timer); map.off('idle', done); setScouting(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, editingField, scoutNonce, target?.lat, target?.lng]);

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
    if (deploy) {
      // Deployment by hand: the player's pieces where he drew them, the enemy in its own rows, all at real size.
      const toLL = (xM: number, yM: number) => mapping.toLngLat(W / 2 + xM / mPerPx, H / 2 + yM / mPerPx);
      for (const p of deploy.pieces) {
        if (!p.place) continue;
        const { corners } = pieceCorners(p);
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]].map(([x, y]) => toLL(x, y))] }, properties: { color: playerColor, selected: deploy.selected.includes(p.id) } });
        banners.push({ uid: p.id, text: `${UNIT_DEFINITIONS[p.defId]?.name ?? p.defId} · ${p.count.toLocaleString()}`, color: playerColor, x: W / 2 + p.place.xM / mPerPx, y: H / 2 + p.place.yM / mPerPx });
      }
      for (const s of enemyArmy) {
        const pl = deploy.enemyPlaces[s.uid];
        if (!pl || s.count <= 0) continue;
        const fp = footprintM(s.defId, s.count, pl.widthM);
        const { fx, fy } = facingOf('ENEMY', pl.angle);
        const rx = -fy, ry = fx, hw = fp.widthM / 2, hd = fp.depthM / 2;
        const ring = [[-1, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => toLL(pl.xM + rx * hw * a + fx * hd * b, pl.yM + ry * hw * a + fy * hd * b));
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { color: enemyColor, selected: false } });
        banners.push({ uid: s.uid, text: nameOf(s), color: enemyColor, x: W / 2 + pl.xM / mPerPx, y: H / 2 + pl.yM / mPerPx });
      }
      source?.setData({ type: 'FeatureCollection', features });
      setBanners(banners);
      return;
    }
    const add = (army: ArmyStack[], team: Team, color: string) => {
      for (const s of army) {
        const pos = deploymentPositions[s.uid];
        const shape = shapes?.[s.uid];
        const lay = layouts[team][s.uid];
        if (!pos || (!lay && !shape) || s.count <= 0) continue;
        const cx = pos.x * W;
        const cy = pos.y * H;
        let corners: number[][];
        if (shape) {
          // Real size: the piece's own width, its depth from its men, turned the way it faces.
          const fp = footprintM(s.defId, s.count, shape.widthM);
          const { fx, fy } = facingOf(team, shape.angle);
          const hw = fp.widthM / mPerPx / 2, hd = fp.depthM / mPerPx / 2;
          const rx = -fy, ry = fx;
          corners = [[-1, 1], [1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [cx + rx * hw * a + fx * hd * b, cy + ry * hw * a + fy * hd * b]);
        } else {
          const hw = lay.width / 2;
          const hd = lay.depth / 2;
          corners = [[cx - hw, cy - hd], [cx + hw, cy - hd], [cx + hw, cy + hd], [cx - hw, cy + hd], [cx - hw, cy - hd]];
        }
        const ring = corners.map(([x, y]) => mapping.toLngLat(x, y));
        features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { color, selected: s.uid === selectedUid } });
        banners.push({ uid: s.uid, text: nameOf(s), color, x: cx, y: cy });
      }
    };
    add(playerArmy, 'PLAYER', playerColor);
    add(enemyArmy, 'ENEMY', enemyColor);
    source?.setData({ type: 'FeatureCollection', features });
    setBanners(banners);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, phase, playerArmy, enemyArmy, deploymentPositions, layouts, selectedUid, playerColor, enemyColor, field, shapes, deploy]);

  // ---- deployment by hand: the front being drawn, and where the picked pieces would stand on it ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const source = map.getSource('deploy-draft') as maplibregl.GeoJSONSource | undefined;
    if (!draft || !deploy) { source?.setData(EMPTY_FEATURES); return; }
    const mapping = mappingRef.current;
    const toLL = (xM: number, yM: number) => mapping.toLngLat(W / 2 + xM / mPerPx, H / 2 + yM / mPerPx);
    const features: Feature[] = [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [toLL(draft.a.x, draft.a.y), toLL(draft.b.x, draft.b.y)] } }];
    const chosen = deploy.pieces.filter(p => deploy.selected.includes(p.id));
    for (const p of placeAlong(chosen, draft.a, draft.b)) {
      if (!p.place) continue;
      const { corners } = pieceCorners(p);
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...corners, corners[0]].map(([x, y]) => toLL(x, y))] } });
    }
    source?.setData({ type: 'FeatureCollection', features });
  }, [draft, deploy, ready, W, H, mPerPx]);

  // ---- deployment: drag your regiments, tap any to inspect it ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    let drag: { uid: string; dx: number; dy: number } | null = null;
    // Deployment by hand: a placed piece being dragged, or a front being drawn (metres from the field's centre).
    let dragPiece: { id: string; dx: number; dy: number } | null = null;
    let drawing: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
    const fieldPoint = (e: { lngLat: maplibregl.LngLat }) => mappingRef.current.fromLngLat(e.lngLat.lng, e.lngLat.lat);
    const metres = (pt: { x: number; y: number }) => ({ x: (pt.x - live.current.W / 2) * live.current.mPerPx, y: (pt.y - live.current.H / 2) * live.current.mPerPx });
    const handDown = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      const d = live.current.deploy!;
      const m = metres(fieldPoint(e));
      const oe = e.originalEvent as MouseEvent | TouchEvent;
      const add = !!(oe.shiftKey || oe.ctrlKey || oe.metaKey);
      const hit = [...d.pieces].reverse().find(p => pieceContains(p, m.x, m.y));
      if (hit?.place) {
        e.preventDefault(); // the map must not pan while a piece is dragged
        if (add || !d.selected.includes(hit.id)) d.onSelect([hit.id], add);
        dragPiece = { id: hit.id, dx: m.x - hit.place.xM, dy: m.y - hit.place.yM };
        return;
      }
      if (d.selected.length > 0) {
        e.preventDefault(); // with pieces picked, a drag on open ground draws their front
        drawing = { a: m, b: m };
        setDraft({ a: m, b: m });
      }
      // Nothing picked: the drag pans the map as usual.
    };
    const handMove = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      const d = live.current.deploy!;
      const m = metres(fieldPoint(e));
      if (dragPiece) d.onMove(dragPiece.id, m.x - dragPiece.dx, m.y - dragPiece.dy);
      else if (drawing) { drawing.b = m; setDraft({ a: drawing.a, b: m }); }
    };
    const handUp = () => {
      const d = live.current.deploy;
      if (drawing && d) {
        const { a, b } = drawing;
        if (Math.hypot(b.x - a.x, b.y - a.y) >= 3) d.onPlace(a, b);
        else d.onSelect([], false); // a click on open ground lets go of the picked pieces
      }
      drawing = null;
      dragPiece = null;
      setDraft(null);
    };
    const hitStack = (army: ArmyStack[], team: Team, pt: { x: number; y: number }) =>
      army.find(s => {
        const { W, H, mPerPx } = live.current;
        const pos = live.current.positions[s.uid];
        const lay = liveLayouts.current[team][s.uid];
        if (!pos || !lay) return false;
        const minHit = MIN_HIT_M / mPerPx;
        return Math.abs(pt.x - pos.x * W) < Math.max(minHit, lay.width) / 2 && Math.abs(pt.y - pos.y * H) < Math.max(minHit, lay.depth) / 2;
      });
    const onDown = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {
      if (live.current.phase !== 'DEPLOYMENT' || live.current.editing) return;
      if (live.current.deploy) { handDown(e); return; }
      const { W, H } = live.current;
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
      if (live.current.deploy && live.current.phase === 'DEPLOYMENT' && !live.current.editing) { handMove(e); return; }
      if (!drag || live.current.phase !== 'DEPLOYMENT' || live.current.editing) return;
      const { W, H } = live.current;
      const pt = fieldPoint(e);
      const lay = liveLayouts.current.PLAYER[drag.uid];
      // A wide block stops at the edge of the field instead of hanging over it.
      const halfWidth = Math.min(0.5, (lay?.width ?? 0) / 2 / W);
      const minX = Math.max(0.05, halfWidth);
      const x = Math.max(minX, Math.min(1 - minX, (pt.x - drag.dx) / W));
      const y = Math.max(playerZoneMinY(live.current.field.place), Math.min(0.95, (pt.y - drag.dy) / H));
      live.current.onUpdatePosition(drag.uid, x, y);
    };
    const onUp = () => { drag = null; handUp(); };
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

  // ---- combat: aiming a hero spell ----
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !aim) return;
    const source = () => map.getSource('spell-aim') as maplibregl.GeoJSONSource | undefined;
    /** The field spot under the pointer, kept on the field. */
    const spot = (e: maplibregl.MapMouseEvent) => {
      const p = mappingRef.current.fromLngLat(e.lngLat.lng, e.lngLat.lat);
      return { x: Math.max(0, Math.min(live.current.W, p.x)), y: Math.max(0, Math.min(live.current.H, p.y)) };
    };
    const show = (e: maplibregl.MapMouseEvent) => {
      const p = spot(e);
      const g = aim.geometry(p.x, p.y);
      if (!g) return;
      const ring = outline(aim.spell, g).map(q => mappingRef.current.toLngLat(q.x, q.y));
      source()?.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
    };
    const tap = (e: maplibregl.MapMouseEvent) => {
      const p = spot(e);
      aim.cast(p.x, p.y);
    };
    map.on('mousemove', show);
    map.on('click', tap);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('mousemove', show);
      map.off('click', tap);
      // The map may already be gone when the battle screen closes.
      if (mapRef.current !== map) return;
      source()?.setData(EMPTY_FEATURES);
      map.getCanvas().style.cursor = '';
    };
  }, [ready, aim]);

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
        width: W, height: H, mPerPx, maxPerSide: qc.maxVisiblePerSide, quality, dpr: 1, playerColor, enemyColor,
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

  // ---- ruins: old ones lie in rubble from the start; ones this battle brings down fall in a cloud of dust ----
  const setRuin = (map: maplibregl.Map, id: number, t: number) => {
    ruinState.current.set(id, t);
    try { map.setFeatureState({ source: BUILDING_SOURCE, sourceLayer: BUILDING_SOURCE_LAYER, id }, { ruin: t }); } catch { /* style still loading: the next frame sets it */ }
  };
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const paint = () => {
      for (const id of ruins) if (!falling.current.has(id)) setRuin(map, id, 1);
      lod2Ref.current?.setRuins(ruinState.current);
    };
    try { paint(); } catch { map.once('idle', paint); }
  }, [ruins, ready]);
  useEffect(() => { if (ready) ruinsFx.current?.setScene(ground, mappingRef.current); }, [ground, ready]);
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !ready) return;
    const now = performance.now();
    for (const id of battleRuins) {
      if (ruinState.current.has(id)) continue;
      ruinState.current.set(id, 0);
      falling.current.set(id, now);
      const b = live.current.ground?.buildings.find(x => x.id === id);
      if (ruinsFx.current) ruinsFx.current.collapse(id);
      else if (b && layer) layer.addCollapse(b.x, b.y, Math.sqrt(b.area / Math.PI) / live.current.mPerPx, b.h);
    }
  }, [battleRuins, ready]);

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
      // Falling buildings sink faster and faster (they fall); the bricks and the dust go on even after the battle.
      if (falling.current.size) {
        for (const [id, start] of falling.current) {
          const k = Math.min(1, (now - start) / FALL_MS);
          setRuin(map, id, k * k);
          if (k >= 1) falling.current.delete(id);
        }
        lod2Ref.current?.setRuins(ruinState.current);
      }
      if (!st.paused) layerRef.current?.advanceDebris(Math.min(rawDt, 64) * (st.phase === 'COMBAT' ? st.speed : 1));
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
      {FX_V2 && <ShowOverlay mapRef={mapRef} mappingRef={mappingRef} simRef={simRef} />}
      {draft && deploy && (() => {
        // While a front is drawn: what the picked pieces would become on it.
        const chosen = deploy.pieces.filter(p => deploy.selected.includes(p.id));
        const placed = placeAlong(chosen, draft.a, draft.b);
        const total = chosen.reduce((a, p) => a + p.count, 0);
        const len = Math.hypot(draft.b.x - draft.a.x, draft.b.y - draft.a.y);
        let text = `${chosen.length} pieces · ${total.toLocaleString()} men · front ${Math.round(len)} m`;
        const one = placed.length === 1 ? placed[0] : null;
        if (one?.place) {
          const fp = footprintM(one.defId, one.count, one.place.widthM);
          text = `${UNIT_DEFINITIONS[one.defId]?.name ?? one.defId} · ${one.count.toLocaleString()} men · front ${Math.round(fp.widthM)} m · ${fp.ranks} ranks deep · ${fp.files.toLocaleString()} in the front rank`;
        }
        return (
          <div className="absolute left-1/2 top-20 -translate-x-1/2 z-10 px-3 py-1.5 rounded bg-black/85 border border-yellow-700 text-yellow-300 font-mono text-xs pointer-events-none whitespace-nowrap">
            {text}
          </div>
        );
      })()}
      {scouting && (
        <div className="absolute left-1/2 top-1/3 -translate-x-1/2 z-10 px-4 py-2 rounded bg-black/80 border border-yellow-700 text-yellow-400 font-mono text-xs pointer-events-none">
          Scouting the ground…
        </div>
      )}
      <button
        onClick={recenter}
        title="Reset the camera"
        className="absolute right-3 top-1/2 z-10 w-9 h-9 rounded-full bg-black/70 border border-void-600 text-gray-300 text-lg flex items-center justify-center hover:border-red-600"
      >⌖</button>
    </div>
  );
};
