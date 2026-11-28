
import React, { useEffect, useRef, useState, useMemo } from 'react';
import { CloseButton } from './ui/CloseButton';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature } from 'geojson';
import { ActiveBuilding, ScoutResult, BUILDING_DEFINITIONS, Territory, TerritoryTier, FactionId, FACTION_COLORS, ResourceType, TerritoryAction, TerrainType, UNIT_DEFINITIONS, RealSite } from '../types';
import { useTerritoryStore, TIER_COST, TIER_COST_GOLD, getClaimCost } from '../store/territoryStore';
import { useGameStore } from '../store/gameStore';
import { useFactionStore } from '../store/factionStore';
import { useBattleStore, generateEnemyGarrison } from '../store/battleStore';
import { garrisonSeed } from '../lib/battle/rng';
import { forecastBattle, Forecast } from '../lib/battle/forecast';
import { calculateArmyPower } from '../lib/armyUtils';
import { circleRing } from '../lib/geoUtils';
import { buildMapStyle, DEFAULT_BEARING, DEFAULT_PITCH, DEFAULT_ZOOM, EMPTY_FEATURES, ensurePmtilesProtocol, LOD2_MIN_ZOOM } from '../lib/mapStyle';
import { createLod2Layer, Lod2Layer } from '../lib/lod2Layer';
import { BUILDING_SOURCE, BUILDING_SOURCE_LAYER, CHAIN_COLORS, PICK_LAYERS, chainColor, inRigaData, pickBuilding, snapToBuilding } from '../lib/realBuildings';
import { createRoofAnchorLayer, RoofAnchor } from '../lib/roofAnchors';
import { formatResource } from '../lib/resourceUtils';
import { useUiStore } from '../store/uiStore';
import { GiCastle, GiUpgrade, GiSkullCrossedBones, GiRadarSweep, GiSwordsEmblem, GiManacles, GiSpy, GiPresent, GiPartyPopper, GiStoneWall, GiForest, GiVillage, GiSpikedWall, GiMagnifyingGlass } from '../lib/icons';
import { RES_ICONS, RES_COLORS } from '../lib/icons';

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Territory colour washes fade as you zoom in, so close-up buildings are not drowned in colour (borders stay). */
const washOpacity = (): maplibregl.ExpressionSpecification =>
  ['interpolate', ['linear'], ['zoom'], 14, ['get', 'fillOpacity'], 16, ['*', ['get', 'fillOpacity'], 0.25]];

interface WorldMapProps {
  lat: number;
  lng: number;
  scoutResults: ScoutResult[];
  buildings: ActiveBuilding[];
  onSelectScout: (s: ScoutResult) => void;
  onSelectBuilding: (b: ActiveBuilding) => void;
  isScouting: boolean;
  onScout: () => void;
  isPlacementMode?: boolean;
  /** site: the real building tapped (Riga 3D data); absent outside the data, where a bare point is placed as before */
  onMapClick?: (lat: number, lng: number, site?: RealSite) => void;
  notify: (msg: string) => void;
}

/**
 * Lair names must not pile up. Walk the labels in the order the lairs were raised (the Citadel first) and tuck away any
 * name that would overlap one already shown; a tucked name comes back while its marker is hovered (CSS in index.html).
 */
const declutterLabels = (container: HTMLElement) => {
  const kept: DOMRect[] = [];
  container.querySelectorAll<HTMLElement>('.nd-map-label').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0) return; // labels switched off in Settings
    const GAP = 6; // px of clear space kept between two names
    const hit = kept.some(k => r.left < k.right + GAP && k.left < r.right + GAP && r.top < k.bottom + GAP && k.top < r.bottom + GAP);
    el.classList.toggle('nd-label-tucked', hit);
    if (!hit) kept.push(r);
  });
};

export const WorldMap = ({ 
  lat, 
  lng, 
  scoutResults, 
  buildings, 
  onSelectScout, 
  onSelectBuilding,
  isScouting,
  onScout,
  isPlacementMode = false,
  onMapClick,
  notify
}: WorldMapProps) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const roofAnchorsRef = useRef<RoofAnchor[]>([]);
  const lod2Ref = useRef<Lod2Layer | null>(null);
  const tintedRef = useRef<Set<number>>(new Set()); // building ids currently painted through map feature state
  const snapGaveUpRef = useRef<Set<string>>(new Set()); // lairs with no real building near their point (checked at full detail)
  const [mapReady, setMapReady] = useState(false);

  const territories = useTerritoryStore(s => s.territories);
  const { claimTerritory, upgradeTerritory, performTerritoryAction } = useTerritoryStore();
  const resources = useGameStore(s => s.resources);
  const ruins = useGameStore(s => s.ruins);
  const factions = useFactionStore(s => s.factions);
  const initBattle = useBattleStore(s => s.initBattle);
  const battleActive = useBattleStore(s => s.isActive);

  const [selectedTerritory, setSelectedTerritory] = useState<Territory | null>(null);
  const [hasInitializedView, setHasInitializedView] = useState(false);

  // Garrison Preview
  const garrisonPreview = useMemo(() => {
      if (!selectedTerritory || selectedTerritory.defendingFaction === FactionId.PLAYER) return null;
      const army = generateEnemyGarrison(selectedTerritory.defendingFaction, selectedTerritory.controlTier, garrisonSeed(selectedTerritory.id, selectedTerritory.controlTier));
      const power = calculateArmyPower(army);
      const totalUnits = army.reduce((a,b) => a+b.count, 0);
      return { army, power, totalUnits };
  }, [selectedTerritory]);

  // Scouting report: the fight played out in advance (lib/battle/forecast.ts). Deferred so the panel opens at once, and
  // redone only when the garrison or the size of the host changes, not on every game tick.
  const army = useGameStore(s => s.army);
  const armySignature = army.map(a => `${a.uid}:${a.count}`).join('|');
  const [forecast, setForecast] = useState<Forecast | 'RUNNING' | null>(null);
  useEffect(() => {
      if (!garrisonPreview || army.length === 0) { setForecast(null); return; }
      setForecast('RUNNING');
      const timer = setTimeout(() => {
          try { setForecast(forecastBattle(JSON.parse(JSON.stringify(army)), garrisonPreview.army, undefined, useGameStore.getState().lastDeployment)); } catch { setForecast(null); }
      }, 60);
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [garrisonPreview, armySignature]);

  useEffect(() => {
    if (selectedTerritory) {
        const updated = territories.find(t => t.id === selectedTerritory.id);
        if (updated && updated !== selectedTerritory) setSelectedTerritory(updated);
    }
  }, [territories, selectedTerritory]);

  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const centerLat = lat || 56.946;
    const centerLng = lng || 24.105;
    ensurePmtilesProtocol();

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: buildMapStyle(undefined, { terrain: useGameStore.getState().settings.graphics !== 'LOW' }),
      center: [centerLng, centerLat],
      zoom: DEFAULT_ZOOM,
      pitch: useUiStore.getState().settings.tilt ?? DEFAULT_PITCH,
      bearing: DEFAULT_BEARING,
      minZoom: 7, // Restricts zoom out to Country/Region level (Latvia view)
      maxZoom: 18, // Strategy view: buildings stay readable, no street-level camera
      maxPitch: 72,
      attributionControl: false,
    });
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
    // Fold the map credit into its (i) button: opened, its line ran under the dock and the round map buttons.
    // MapLibre opens it once its text arrives (any time after load); the first time that happens, fold it the way
    // MapLibre itself does on the first drag (it only drops this class) and stop watching. (i) reopens it.
    const credit = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
    if (credit) {
      const tryFold = () => {
        if (!credit.classList.contains('maplibregl-compact-show')) return;
        fold.disconnect();
        credit.classList.remove('maplibregl-compact-show');
      };
      const fold = new MutationObserver(tryFold);
      fold.observe(credit, { attributes: true, attributeFilter: ['class'] });
      tryFold();
      map.once('remove', () => fold.disconnect());
    }

    map.on('load', () => {
      if (import.meta.env.DEV) (window as unknown as { __map?: maplibregl.Map }).__map = map; // dev only: poke the camera from DevTools
      // Real roofs for the historic centre, drawn right after the extruded buildings and before the territory washes.
      const lod2 = createLod2Layer('lod2-centre', `${import.meta.env.BASE_URL}riga-centre-lod2.bin.gz`, LOD2_MIN_ZOOM);
      lod2Ref.current = lod2;
      map.addLayer(lod2);
      map.addSource('territories', { type: 'geojson', data: EMPTY_FEATURES });
      map.addSource('corruption', { type: 'geojson', data: EMPTY_FEATURES });
      // Colour washes lie on the ground under the buildings (so painted lairs stay readable); the borders draw over everything.
      map.addLayer({ id: 'corruption-fill', type: 'fill', source: 'corruption', paint: { 'fill-color': '#ef4444', 'fill-opacity': washOpacity() } }, 'buildings-3d');
      map.addLayer({ id: 'territories-fill', type: 'fill', source: 'territories', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': washOpacity() } }, 'buildings-3d');
      map.addLayer({ id: 'territories-line', type: 'line', source: 'territories', paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'weight'] } });
      // The player's border breathes, as the old CSS pulse did.
      map.addLayer({ id: 'player-pulse', type: 'line', source: 'territories', filter: ['==', ['get', 'isPlayer'], true], paint: { 'line-color': '#ef4444', 'line-width': 3, 'line-opacity': 0.8 } });
      // Keeps each lair's badge on its building's roof (draws nothing).
      map.addLayer(createRoofAnchorLayer('roof-anchors', () => roofAnchorsRef.current));
      setMapReady(true);
    });

    mapInstanceRef.current = map;
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      resizeObserver.disconnect();
      markersRef.current.forEach(m => m.remove());
      markersRef.current = [];
      roofAnchorsRef.current = [];
      lod2Ref.current = null;
      tintedRef.current = new Set();
      map.remove();
      mapInstanceRef.current = null;
      setMapReady(false);
    };
  }, []);

  // Pulse the player's border (about 4 s per breath).
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady || battleActive) return; // the battle map covers this one: do not animate behind it
    let raf = 0;
    const tick = (now: number) => {
      const k = (Math.sin((now / 4000) * Math.PI * 2) + 1) / 2;
      if (map.getLayer('player-pulse')) {
        map.setPaintProperty('player-pulse', 'line-width', 2 + k * 2);
        map.setPaintProperty('player-pulse', 'line-opacity', 0.8 + k * 0.2);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mapReady, battleActive]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const handler = (e: maplibregl.MapMouseEvent) => {
      if (onMapClick && isPlacementMode) {
        const { lat, lng } = e.lngLat;
        if (!inRigaData(lat, lng)) {
          onMapClick(lat, lng); // no 3D buildings here: a bare point, as before
          return;
        }
        const site = pickBuilding(map, e.point);
        if (site && useGameStore.getState().ruins.includes(site.id)) notify('Only rubble is left of it. Choose a standing building.');
        else if (site) onMapClick(site.lat, site.lng, site);
        else notify('Tap a building to take it over.');
        return;
      }
      // A lair's own building opens its panel, like its badge does.
      const layers = PICK_LAYERS.filter(id => map.getLayer(id));
      const top = map.queryRenderedFeatures(e.point, { layers })[0];
      const owner = top && typeof top.id === 'number' ? buildings.find(b => b.site?.id === top.id) : undefined;
      if (owner) {
        setSelectedTerritory(null);
        onSelectBuilding(owner);
        return;
      }
      // Territory circles: the topmost one under the finger wins (the player's are drawn last).
      const hit = map.queryRenderedFeatures(e.point, { layers: ['territories-fill'] })[0];
      const territory = hit ? territories.find(t => t.id === hit.properties?.id) : undefined;
      setSelectedTerritory(territory ?? null);
    };
    map.on('click', handler);
    return () => { map.off('click', handler); }
  }, [onMapClick, isPlacementMode, territories, mapReady, buildings, onSelectBuilding, notify]);

  // Paint every building a lair holds in its chain colour: plain buildings through map feature state, the detailed centre through its mesh.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const wanted = new Map<number, string>();
    buildings.forEach(b => { if (b.site) wanted.set(b.site.id, chainColor(b.defId)); });
    const paint = () => {
      for (const id of tintedRef.current) {
        if (!wanted.has(id)) map.removeFeatureState({ source: BUILDING_SOURCE, sourceLayer: BUILDING_SOURCE_LAYER, id });
      }
      for (const [id, color] of wanted) {
        map.setFeatureState({ source: BUILDING_SOURCE, sourceLayer: BUILDING_SOURCE_LAYER, id }, { claimed: true, color });
      }
      tintedRef.current = new Set(wanted.keys());
      lod2Ref.current?.setTints(wanted);
    };
    // A map that is still (re)building its style refuses feature state: paint once it has settled.
    try { paint(); } catch { map.once('idle', paint); }
    return () => { map.off('idle', paint); };
  }, [buildings, mapReady]);

  // Buildings brought down in battle lie in rubble for good (lib/mapStyle.ts BUILDING_PAINT, the detailed mesh's ruins).
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady || !ruins.length) return;
    const paint = () => {
      for (const id of ruins) map.setFeatureState({ source: BUILDING_SOURCE, sourceLayer: BUILDING_SOURCE_LAYER, id }, { ruin: 1 });
      lod2Ref.current?.setRuins(new Map(ruins.map(id => [id, 1])));
    };
    try { paint(); } catch { map.once('idle', paint); }
    return () => { map.off('idle', paint); };
  }, [ruins, mapReady]);

  // Older lairs and scouted sites are a bare map point: once their spot is on screen, move them into the building there.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const trySnap = () => {
      if (map.getZoom() < 14) return;
      const loose = buildings.filter(b => !b.site && !snapGaveUpRef.current.has(b.uid) && inRigaData(b.lat, b.lng) && map.getBounds().contains([b.lng, b.lat]));
      if (!loose.length) return;
      const taken = new Set([...buildings.flatMap(b => (b.site ? [b.site.id] : [])), ...useGameStore.getState().ruins]);
      for (const b of loose) {
        const site = snapToBuilding(map, b.lat, b.lng, taken);
        if (site) {
          taken.add(site.id);
          useGameStore.getState().attachSite(b.uid, site);
        } else if (map.getZoom() >= LOD2_MIN_ZOOM) {
          snapGaveUpRef.current.add(b.uid); // every building is in the tiles at this zoom: there really is none nearby
        }
      }
    };
    trySnap();
    map.on('idle', trySnap);
    return () => { map.off('idle', trySnap); };
  }, [buildings, mapReady]);

  // Settings -> Map: camera tilt and 3D buildings (always on while a site is being chosen, since sites are buildings).
  const tilt = useUiStore(st => st.settings.tilt);
  const b3d = useUiStore(st => st.settings.b3d);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    map.easeTo({ pitch: tilt, duration: 400 });
  }, [tilt, mapReady]);
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const show = b3d || isPlacementMode;
    for (const id of ['buildings-3d', 'buildings-3d-detail']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
    }
    lod2Ref.current?.setVisible(show);
  }, [b3d, isPlacementMode, mapReady]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady || hasInitializedView) return;
    if (lat && lng) {
        map.jumpTo({ center: [lng, lat], zoom: DEFAULT_ZOOM });
        setHasInitializedView(true);
    }
  }, [lat, lng, hasInitializedView, mapReady]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;

    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];
    roofAnchorsRef.current = [];

    const sortedTerritories = [...territories].sort((a, b) => {
        if (a.defendingFaction === FactionId.PLAYER) return 1;
        if (b.defendingFaction === FactionId.PLAYER) return -1;
        return 0;
    });

    // Territory circles and the red corruption wash over them. Later features draw on top, so the player's come last.
    const territoryFeatures: Feature[] = [];
    const corruptionFeatures: Feature[] = [];
    sortedTerritories.forEach(t => {
      const isPlayer = t.defendingFaction === FactionId.PLAYER;
      const baseColor = FACTION_COLORS[t.defendingFaction] || '#6b7280';
      const fillOpacity = isPlayer ? 0.1 + (t.corruptionProgress / 500) : 0.15;
      const ring = circleRing(t.lat, t.lng, t.radius);
      territoryFeatures.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: { id: t.id, color: isPlayer ? '#ef4444' : baseColor, fillOpacity, weight: isPlayer ? 3 : 1, isPlayer },
      });
      if (!isPlayer && t.corruptionProgress > 0) {
        corruptionFeatures.push({
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: { fillOpacity: t.corruptionProgress / 300 },
        });
      }
    });
    (map.getSource('territories') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: territoryFeatures });
    (map.getSource('corruption') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: corruptionFeatures });

    // HTML markers keep the exact markup the Leaflet icons had.
    const addMarker = (lngLat: [number, number], html: string, size: [number, number], anchor: [number, number], zIndex: number, onClick: () => void, extraClass = 'bg-transparent') => {
      const el = document.createElement('div');
      el.className = extraClass;
      el.style.width = `${size[0]}px`;
      el.style.height = `${size[1]}px`;
      el.style.zIndex = String(zIndex);
      el.style.cursor = 'pointer';
      el.innerHTML = html;
      el.addEventListener('click', (ev) => {
        if (isPlacementMode) return;
        ev.stopPropagation();
        onClick();
      });
      const marker = new maplibregl.Marker({ element: el, anchor: 'top-left', offset: [-anchor[0], -anchor[1]] }).setLngLat(lngLat).addTo(map);
      markersRef.current.push(marker);
    };

    buildings.forEach(b => {
      const def = BUILDING_DEFINITIONS[b.defId];
      const displayName = b.customName || def.name;
      if (b.site) {
        // A lair in a real building: the building itself is painted; a small badge on a short stem marks its roof.
        const color = chainColor(b.defId);
        const art = def.image
          ? `<img src="${def.image}" class="w-full h-full object-contain scale-125" alt="${escapeHtml(def.name)}" />`
          : `<div class="w-full h-full flex items-center justify-center text-sm">🏰</div>`;
        addMarker([b.site.lng, b.site.lat], `
                <div class="relative flex flex-col items-center" style="width: 30px;">
                    <div class="nd-map-label absolute bottom-[42px] left-1/2 -translate-x-1/2 px-1.5 py-px bg-black/85 border border-void-700 rounded text-[11px] font-bold text-gray-200 whitespace-nowrap">${escapeHtml(displayName)}</div>
                    <div class="w-[30px] h-[30px] rounded-full overflow-hidden bg-black/90 hover:brightness-125 transition-all" style="border: 2px solid ${color}; box-shadow: 0 0 10px ${color}99;">${art}</div>
                    <div style="width: 2px; height: 8px; background: ${color};"></div>
                </div>`, [30, 40], [15, 40], 2000, () => onSelectBuilding(b), 'bg-transparent overflow-visible');
        const marker = markersRef.current[markersRef.current.length - 1];
        roofAnchorsRef.current.push({ marker, lngLat: [b.site.lng, b.site.lat], height: b.site.h, baseOffset: [-15, -40] });
        return;
      }
      if (def.image) {
        addMarker([b.lng, b.lat], `
                <div class="flex flex-col items-center relative group" style="width: 64px;">
                    <img src="${def.image}" class="w-16 h-16 object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)] filter hover:brightness-110 transition-all z-10" alt="${def.name}" />
                    <div class="nd-map-label absolute top-[58px] left-1/2 -translate-x-1/2 z-20 px-2 py-0.5 bg-black/90 border border-void-700 rounded text-[11px] font-bold text-gray-200 shadow-[0_2px_4px_rgba(0,0,0,0.8)] whitespace-nowrap">
                        ${escapeHtml(displayName)}
                    </div>
                </div>`, [64, 64], [32, 59], 2000, () => onSelectBuilding(b), 'bg-transparent overflow-visible');
      } else {
        addMarker([b.lng, b.lat], `
            <div class="flex flex-col items-center relative" style="width: 36px;">
                <div class="text-3xl drop-shadow-[0_0_10px_rgba(255,0,0,0.8)] filter">🏰</div>
                <div class="nd-map-label absolute top-[32px] left-1/2 -translate-x-1/2 z-20 px-2 py-0.5 bg-black/90 border border-void-700 rounded text-[11px] font-bold text-gray-300 shadow-md whitespace-nowrap">
                    ${escapeHtml(displayName)}
                </div>
            </div>`, [36, 36], [18, 18], 2000, () => onSelectBuilding(b), 'bg-transparent overflow-visible');
      }
    });

    sortedTerritories.forEach(t => {
        const hasBuilding = buildings.some(b => Math.abs(b.lat - t.lat) < 0.0001 && Math.abs(b.lng - t.lng) < 0.0001);
        if (hasBuilding) return;
        let emoji = '🏳️';
        if (t.defendingFaction === FactionId.CHURCH_INQUISITION) emoji = '⛪';
        else if (t.defendingFaction === FactionId.VAMPIRE_HUNTERS) emoji = '⚔️';
        else if (t.defendingFaction === FactionId.PEASANT_VILLAGES) emoji = '🛖';
        else if (t.defendingFaction.includes('HOUSE')) emoji = '🦇';
        addMarker([t.lng, t.lat], `<div class="text-xl opacity-80 drop-shadow-md">${emoji}</div>`, [24, 24], [12, 12], 1000, () => setSelectedTerritory(t));
    });

    scoutResults.forEach(s => {
      if (territories.some(t => t.id === s.id)) return;
      addMarker([s.lng, s.lat], `<div class="text-2xl text-red-500 opacity-70 hover:opacity-100 cursor-pointer animate-bounce">📍</div>`, [24, 24], [12, 24], 1000, () => onSelectScout(s));
    });

    requestAnimationFrame(() => declutterLabels(map.getContainer()));

  }, [lat, lng, scoutResults, buildings, isPlacementMode, territories, mapReady]);

  // Re-check label overlaps whenever the map redraws (pan, zoom, tilt), at most once per frame.
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    let raf = 0;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; declutterLabels(map.getContainer()); }); };
    map.on('render', schedule);
    schedule();
    return () => { map.off('render', schedule); cancelAnimationFrame(raf); };
  }, [mapReady]);

  const handleClaim = () => {
      if (!selectedTerritory) return;
      if (selectedTerritory.defense > 50) {
          initBattle(selectedTerritory.id, 'CONQUER');
          notify("Defenders engaging! Battle Started.");
      } else {
          const res = claimTerritory(selectedTerritory.id);
          useGameStore.getState().addLog({ type: 'Response', action: 'Claim', data: res.message });
          notify(res.message);
      }
  };

  const handleUpgrade = () => {
      if (!selectedTerritory) return;
      const res = upgradeTerritory(selectedTerritory.id);
      useGameStore.getState().addLog({ type: 'Response', action: 'Upgrade', data: res.message });
      notify(res.message);
  };

  const handleAction = (action: TerritoryAction) => {
      if (!selectedTerritory) return;
      if (action === TerritoryAction.RAID && selectedTerritory.defense > 50) {
          initBattle(selectedTerritory.id, 'RAID');
          notify("Garrison alerted! Battle Started.");
      } else {
          const res = performTerritoryAction(selectedTerritory.id, action);
          useGameStore.getState().addLog({ type: 'Response', action, data: res.message });
          notify(res.message);
      }
  };

  const canAffordAction = (action: TerritoryAction): boolean => {
      const r = resources;
      switch(action) {
          case TerritoryAction.FESTIVAL: return (r[ResourceType.GOLD] || 0) >= 200;
          case TerritoryAction.INFRASTRUCTURE: return (r[ResourceType.GOLD] || 0) >= 300;
          case TerritoryAction.RAID: return (r[ResourceType.BLOOD] || 0) >= 20;
          case TerritoryAction.ABDUCT: return (r[ResourceType.BLOOD] || 0) >= 30;
          case TerritoryAction.INFILTRATE: return (r[ResourceType.INFLUENCE] || 0) >= 30;
          case TerritoryAction.GIFT: return (r[ResourceType.OBSIDIAN] || 0) >= 20;
          default: return true;
      }
  };

  const getButtonState = () => {
      if (!selectedTerritory) return null;
      const inf = resources[ResourceType.INFLUENCE] || 0;
      const gold = resources[ResourceType.GOLD] || 0;

      if (selectedTerritory.defendingFaction !== FactionId.PLAYER) {
          const defendingFaction = factions[selectedTerritory.defendingFaction];
          const cost = getClaimCost(TerritoryTier.OUTPOST, selectedTerritory.corruptionProgress, defendingFaction?.relation || 0);
          const canAfford = inf >= cost;
          return { type: 'CLAIM', cost, costGold: 0, canAfford };
      } else {
          const nextTier = selectedTerritory.controlTier + 1;
          const isMax = selectedTerritory.controlTier >= TerritoryTier.DOMINION;
          const cost = TIER_COST[nextTier as TerritoryTier] || 0;
          const costGold = TIER_COST_GOLD[nextTier as TerritoryTier] || 0;
          const canAfford = inf >= cost && gold >= costGold;
          return { type: 'UPGRADE', cost, costGold, canAfford, isMax };
      }
  };

  const btnState = getButtonState();

  // Chains the player's real-building lairs belong to, for the colour key under the faction legend.
  const lairChains = Array.from(new Set(buildings.filter(b => b.site).map(b => BUILDING_DEFINITIONS[b.defId]?.chain).filter((c): c is string => !!c)));

  const getTerrainIcon = (t: TerrainType) => {
      switch(t) {
          case TerrainType.URBAN: return <GiSpikedWall className="text-yellow-600" />;
          case TerrainType.RURAL: return <GiVillage className="text-green-600" />;
          case TerrainType.WILDERNESS: return <GiForest className="text-emerald-800" />;
          case TerrainType.COASTAL: return <span className="text-blue-500">🌊</span>;
          default: return null;
      }
  };

  const getTerrainLabel = (t: TerrainType) => {
      switch(t) {
          case TerrainType.URBAN: return "Urban (Gold+)";
          case TerrainType.RURAL: return "Rural (Blood+)";
          case TerrainType.WILDERNESS: return "Wilds (Hunt+)";
          case TerrainType.COASTAL: return "Coastal (Trade+)";
          default: return "Unknown";
      }
  };

  return (
    <div className="relative w-full h-full bg-[#0a0a0a] overflow-hidden group">
      <div ref={mapContainerRef} className="w-full h-full z-[1] bg-black" />
      
      {selectedTerritory && btnState && (
         <div className="absolute bottom-0 left-0 right-0 z-[500] bg-void-900/95 border-t border-[#2e2e33] p-4 rounded-t-2xl shadow-2xl backdrop-blur-md animate-[slideUp_0.3s_ease-out] max-h-[60%] overflow-y-auto custom-scrollbar lg:bottom-auto lg:right-auto lg:top-3 lg:left-3 lg:w-[400px] lg:max-h-[calc(100%-24px)] lg:rounded-xl lg:border">
            <div className="flex justify-between items-start mb-2">
                <div>
                   <h2 className="m-0 text-xl font-gothic font-normal text-gray-200">{selectedTerritory.name}</h2>
                   <div className="flex flex-wrap gap-2 items-center mt-1">
                       <div className="text-xs text-gray-500 uppercase flex gap-1 items-center bg-black px-2 py-0.5 rounded border border-void-800">
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: FACTION_COLORS[selectedTerritory.defendingFaction] }}></span>
                          <span>{selectedTerritory.defendingFaction.replace('HOUSE_', '').replace('_', ' ')}</span>
                       </div>
                       <div className="text-xs text-gray-400 flex gap-1 items-center bg-black px-2 py-0.5 rounded border border-void-800" title="Terrain Type">
                          {getTerrainIcon(selectedTerritory.terrain)}
                          <span>{getTerrainLabel(selectedTerritory.terrain)}</span>
                       </div>
                   </div>
                </div>
                <CloseButton onClick={() => setSelectedTerritory(null)} />
            </div>

            <div className="mb-4 grid grid-cols-2 gap-4">
                <div>
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                        <span>Corruption</span>
                        <span>{selectedTerritory.corruptionProgress.toFixed(1)}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-black rounded-full overflow-hidden border border-void-700">
                        <div 
                            className="h-full bg-red-600 transition-all duration-500" 
                            style={{ width: `${selectedTerritory.corruptionProgress}%` }}
                        />
                    </div>
                </div>
                <div>
                    <div className="flex justify-between text-xs text-gray-400 mb-1">
                        <span>Defense</span>
                        <span>{selectedTerritory.defense}</span>
                    </div>
                    <div className="w-full h-1.5 bg-black rounded-full overflow-hidden border border-void-700">
                        <div 
                            className="h-full bg-blue-600" 
                            style={{ width: `${Math.min(100, (selectedTerritory.defense / 500) * 100)}%` }}
                        />
                    </div>
                </div>
            </div>
            
            {/* ENEMY GARRISON INTEL */}
            {garrisonPreview && (
                <div className="mb-4 bg-red-950/20 rounded border border-red-900/30 p-2">
                    <div className="flex justify-between items-center mb-2">
                        <div className="flex items-center gap-1 text-red-400 text-xs font-bold uppercase tracking-wider">
                            <GiMagnifyingGlass /> Enemy Garrison
                        </div>
                        <div className="text-[10px] text-gray-400 font-mono">
                            Str: {formatResource(garrisonPreview.power)}
                        </div>
                    </div>
                    
                    <div className="max-h-24 overflow-y-auto custom-scrollbar space-y-1">
                        {garrisonPreview.army.map((stack) => {
                            const def = UNIT_DEFINITIONS[stack.defId];
                            if(!def) return null;
                            return (
                                <div key={stack.uid} className="flex justify-between items-center bg-black/40 px-2 py-1 rounded border border-void-800 text-xs">
                                    <div className="flex items-center gap-2">
                                        <img src={def.image} className="w-4 h-4 rounded object-cover" alt="" />
                                        <span className="text-gray-300">{def.name}</span>
                                    </div>
                                    <span className="text-red-400 font-bold">{formatResource(stack.count)}</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {garrisonPreview && forecast && (() => {
                if (forecast === 'RUNNING') return <div className="mb-4 text-[11px] text-gray-500 italic px-1">Scouts are counting the host…</div>;
                const lost = Math.round(forecast.playerLost * 100);
                const theirs = Math.round(forecast.enemyLost * 100);
                const sure = forecast.wins === forecast.runs;
                const never = forecast.wins === 0;
                const tone = never ? 'border-red-800 bg-red-950/30 text-red-300' : !sure || lost >= 35 ? 'border-yellow-800 bg-yellow-950/20 text-yellow-300' : 'border-green-800 bg-green-950/20 text-green-300';
                const head = never ? (lost >= 95 ? 'Defeat: your host would be destroyed' : 'Defeat expected')
                    : !sure ? `Toss-up: you won ${forecast.wins} of ${forecast.runs} test fights`
                    : lost >= 35 ? 'Costly victory' : 'Victory expected';
                return (
                    <div className={`mb-4 rounded border px-3 py-2 text-xs ${tone}`} title="The fight played out in advance with the real battle rules; where you stand your regiments and how the dice fall can change it.">
                        <div className="text-[11px] uppercase tracking-widest opacity-70">Scouts' forecast</div>
                        <div className="font-bold text-[12px]">{head}</div>
                        <div className="text-[11px] opacity-90 mt-0.5">Averaged over the test fights you lose about {lost}% of your men and they lose {theirs}%, over roughly {Math.max(1, Math.round(forecast.seconds / 60 * 10) / 10)} min.</div>
                    </div>
                );
            })()}

            {selectedTerritory.defendingFaction !== FactionId.PLAYER ? (
                <div className="grid grid-cols-2 gap-2 mb-4">
                    <button 
                        onClick={() => handleAction(TerritoryAction.RAID)}
                        disabled={!canAffordAction(TerritoryAction.RAID)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.RAID) ? 'opacity-50 cursor-not-allowed' : 'hover:border-red-600 active:scale-95'}`}
                    >
                        <div className="bg-red-900/20 p-1.5 rounded text-red-500"><GiSwordsEmblem /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Raid</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.RAID) ? 'text-red-500 font-bold' : 'text-red-400'}`}>
                                {selectedTerritory.defense > 50 ? 'BATTLE RISK' : <>-20 <RES_ICONS.BLOOD className={RES_COLORS.BLOOD}/></>}
                            </div>
                        </div>
                    </button>
                    <button 
                        onClick={() => handleAction(TerritoryAction.ABDUCT)}
                        disabled={!canAffordAction(TerritoryAction.ABDUCT)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.ABDUCT) ? 'opacity-50 cursor-not-allowed' : 'hover:border-red-600 active:scale-95'}`}
                    >
                        <div className="bg-red-900/20 p-1.5 rounded text-red-500"><GiManacles /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Abduct</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.ABDUCT) ? 'text-red-500 font-bold' : 'text-red-400'}`}>
                                -30 <RES_ICONS.BLOOD className={RES_COLORS.BLOOD}/>
                            </div>
                        </div>
                    </button>
                    <button 
                        onClick={() => handleAction(TerritoryAction.INFILTRATE)}
                        disabled={!canAffordAction(TerritoryAction.INFILTRATE)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.INFILTRATE) ? 'opacity-50 cursor-not-allowed' : 'hover:border-purple-600 active:scale-95'}`}
                    >
                        <div className="bg-purple-900/20 p-1.5 rounded text-purple-500"><GiSpy /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Infiltrate</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.INFILTRATE) ? 'text-red-500 font-bold' : 'text-yellow-500'}`}>
                                -30 <RES_ICONS.INFLUENCE className={RES_COLORS.INFLUENCE}/>
                            </div>
                        </div>
                    </button>
                     <button 
                        onClick={() => handleAction(TerritoryAction.GIFT)}
                        disabled={!canAffordAction(TerritoryAction.GIFT)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.GIFT) ? 'opacity-50 cursor-not-allowed' : 'hover:border-blue-600 active:scale-95'}`}
                    >
                        <div className="bg-blue-900/20 p-1.5 rounded text-blue-500"><GiPresent /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Dark Gift</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.GIFT) ? 'text-red-500 font-bold' : 'text-gray-500'}`}>
                                -20 <RES_ICONS.OBSIDIAN className={RES_COLORS.OBSIDIAN}/>
                            </div>
                        </div>
                    </button>
                </div>
            ) : (
                <div className="grid grid-cols-2 gap-2 mb-4">
                    <button 
                        onClick={() => handleAction(TerritoryAction.FESTIVAL)}
                        disabled={!canAffordAction(TerritoryAction.FESTIVAL)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.FESTIVAL) ? 'opacity-50 cursor-not-allowed' : 'hover:border-yellow-600 active:scale-95'}`}
                    >
                        <div className="bg-yellow-900/20 p-1.5 rounded text-yellow-500"><GiPartyPopper /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Dark Carnival</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.FESTIVAL) ? 'text-red-500 font-bold' : 'text-yellow-400'}`}>
                                -200 <RES_ICONS.GOLD className={RES_COLORS.GOLD}/>
                            </div>
                        </div>
                    </button>
                    <button 
                        onClick={() => handleAction(TerritoryAction.INFRASTRUCTURE)}
                        disabled={!canAffordAction(TerritoryAction.INFRASTRUCTURE)}
                        className={`bg-void-950 p-2 rounded border border-void-700 flex items-center gap-2 group transition-transform ${!canAffordAction(TerritoryAction.INFRASTRUCTURE) ? 'opacity-50 cursor-not-allowed' : 'hover:border-gray-500 active:scale-95'}`}
                    >
                        <div className="bg-gray-800 p-1.5 rounded text-gray-400"><GiStoneWall /></div>
                        <div className="text-left">
                            <div className="text-xs font-bold text-gray-300">Fortify</div>
                            <div className={`text-[11px] flex items-center gap-1 ${!canAffordAction(TerritoryAction.INFRASTRUCTURE) ? 'text-red-500 font-bold' : 'text-yellow-400'}`}>
                                -300 <RES_ICONS.GOLD className={RES_COLORS.GOLD}/>
                            </div>
                        </div>
                    </button>
                </div>
            )}

            <div className="flex gap-2">
                {btnState.type === 'CLAIM' ? (
                    <button 
                        onClick={handleClaim}
                        disabled={!btnState.canAfford}
                        className={`flex-1 py-3 rounded font-bold border flex items-center justify-center gap-2 transition-all group ${
                            btnState.canAfford 
                            ? 'bg-red-900 hover:bg-red-800 text-white border-red-700 active:scale-95 shadow-[0_0_15px_rgba(220,38,38,0.4)]' 
                            : 'bg-void-900 text-gray-500 border-void-800 opacity-50 cursor-not-allowed'
                        }`}
                    >
                        <div className="flex flex-col items-center leading-none">
                            <div className="flex items-center gap-2 uppercase tracking-widest text-sm">
                                 <GiSkullCrossedBones /> {selectedTerritory.defense > 50 ? 'CONQUER' : 'CLAIM'}
                            </div>
                            <div className={`text-[10px] mt-1 font-mono flex items-center gap-1 ${btnState.canAfford ? 'text-yellow-500' : 'text-red-500'}`}>
                                 {btnState.canAfford ? 'Cost:' : 'Need:'} {formatResource(btnState.cost)} <RES_ICONS.INFLUENCE className={RES_COLORS.INFLUENCE} />
                                 {TIER_COST[TerritoryTier.OUTPOST] > btnState.cost && (
                                     <span className="text-green-400 ml-1">
                                         (-{Math.floor((TIER_COST[TerritoryTier.OUTPOST] - btnState.cost)/TIER_COST[TerritoryTier.OUTPOST]*100)}%)
                                     </span>
                                 )}
                            </div>
                        </div>
                    </button>
                ) : (
                    <button 
                        onClick={handleUpgrade}
                        disabled={btnState.isMax || !btnState.canAfford}
                        className={`flex-1 py-3 rounded font-bold border flex items-center justify-center gap-2 transition-all group ${
                            !btnState.isMax && btnState.canAfford 
                            ? 'bg-purple-900 hover:bg-purple-800 text-white border-purple-700 active:scale-95 shadow-[0_0_15px_rgba(147,51,234,0.4)]' 
                            : 'bg-void-900 text-gray-500 border-void-800 opacity-50 cursor-not-allowed'
                        }`}
                    >
                       {btnState.isMax ? (
                           <span>Maximum Dominion</span>
                       ) : (
                            <div className="flex flex-col items-center leading-none">
                                <div className="flex items-center gap-2 uppercase tracking-widest text-sm">
                                    <GiUpgrade /> Expand Dominion
                                </div>
                                <div className={`text-[10px] mt-1 font-mono flex items-center gap-2 ${btnState.canAfford ? 'text-purple-300' : 'text-red-500'}`}>
                                     <span>{btnState.canAfford ? 'Cost:' : 'Need:'}</span>
                                     <span className="flex items-center gap-0.5">{formatResource(btnState.cost)} <RES_ICONS.INFLUENCE className={RES_COLORS.INFLUENCE} /></span>
                                     {btnState.costGold > 0 && <span className="flex items-center gap-0.5">+ {formatResource(btnState.costGold)} <RES_ICONS.GOLD className={RES_COLORS.GOLD} /></span>}
                                </div>
                            </div>
                       )}
                    </button>
                )}
            </div>
         </div>
      )}

      {isPlacementMode && (
        <div className="absolute top-4 left-4 z-[401] pointer-events-none">
          <h2 className="m-0 text-2xl font-gothic font-normal text-red-600 drop-shadow-[0_2px_4px_rgba(0,0,0,0.8)] tracking-widest uppercase">Select Lair Site</h2>
          <div className="text-[11px] text-gray-300 font-mono mt-1">TAP TO CLAIM RIGA</div>
        </div>
      )}

      {!isPlacementMode && (
          <div className="absolute top-4 right-4 z-[400] bg-black/60 p-2 rounded border border-void-800 backdrop-blur-sm pointer-events-auto">
              <div className="text-[10px] text-gray-400 uppercase mb-1 border-b border-void-700">Factions</div>
              {Object.entries(FACTION_COLORS).map(([id, color]) => {
                  if (id === FactionId.PLAYER && territories.every(t => t.defendingFaction !== FactionId.PLAYER)) return null;
                  return (
                    <div key={id} className="flex items-center gap-2 mb-0.5">
                        <span className="w-2 h-2 rounded-full" style={{backgroundColor: color}}></span>
                        <span className="text-[11px] text-gray-300">{id.replace('HOUSE_', '').split('_')[0]}</span>
                    </div>
                  )
              })}
              {lairChains.length > 0 && (
                  <>
                      <div className="text-[10px] text-gray-400 uppercase mt-2 mb-1 border-b border-void-700">Lairs</div>
                      {lairChains.map(chain => (
                          <div key={chain} className="flex items-center gap-2 mb-0.5">
                              <span className="w-2 h-2 rounded-sm" style={{ backgroundColor: CHAIN_COLORS[chain] ?? CHAIN_COLORS.Citadel }}></span>
                              <span className="text-[11px] text-gray-300">{chain}</span>
                          </div>
                      ))}
                  </>
              )}
          </div>
      )}

      {!isPlacementMode && (
          <button 
            onClick={onScout} 
            disabled={isScouting} 
            className={`
            absolute bottom-8 right-6 z-[401] 
            w-14 h-14 rounded-full flex items-center justify-center 
            shadow-[0_0_25px_rgba(220,38,38,0.4)] 
            border-2 border-red-600/50 backdrop-blur-sm
            transition-all duration-300 active:scale-95 hover:border-red-500 hover:shadow-[0_0_35px_rgba(220,38,38,0.6)]
            ${isScouting ? 'bg-black/80 opacity-50' : 'bg-red-950/80 text-white'}
            `}
        >
            <div className={`text-3xl ${isScouting ? 'animate-spin opacity-50' : 'animate-pulse'}`}>
            <GiRadarSweep />
            </div>
        </button>
      )}
    </div>
  );
};
