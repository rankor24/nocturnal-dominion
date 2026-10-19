import * as maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { Protocol } from 'pmtiles';

/** Default camera: a tilted view over the city, so the buildings stand up. */
export const DEFAULT_ZOOM = 14;
export const DEFAULT_PITCH = 58;
export const DEFAULT_BEARING = -12;

/** From this zoom the historic centre is drawn with real roofs (lib/lod2Layer.ts) and the plain copies of those buildings are hidden. */
export const LOD2_MIN_ZOOM = 15;

export const EMPTY_FEATURES: FeatureCollection = { type: 'FeatureCollection', features: [] };

let pmtilesRegistered = false;

/** Lets map sources read a single .pmtiles file (public/riga-buildings.pmtiles) with HTTP range requests. */
export const ensurePmtilesProtocol = () => {
  if (pmtilesRegistered) return;
  const protocol = new Protocol();
  maplibregl.addProtocol('pmtiles', protocol.tile);
  pmtilesRegistered = true;
};

const BUILDING_PAINT: maplibregl.FillExtrusionLayerSpecification['paint'] = {
  // A building a lair has taken over shows its chain colour (feature state set by components/WorldMap.tsx, ids from the tiles).
  // Others: low houses stay dark, towers warm toward blood red, so the skyline reads at a glance. lib/lod2Layer.ts uses the same ramp.
  'fill-extrusion-color': [
    'case',
    ['boolean', ['feature-state', 'claimed'], false], ['to-color', ['feature-state', 'color']],
    ['interpolate', ['linear'], ['get', 'h'], 0, '#1d1a22', 10, '#2a2230', 25, '#432a3a', 50, '#6b2a36', 100, '#8a2a30'],
  ],
  'fill-extrusion-height': ['get', 'h'],
  'fill-extrusion-base': 0,
  'fill-extrusion-opacity': 0.93,
  'fill-extrusion-vertical-gradient': true,
};

/**
 * Dark ground (CARTO raster tiles) with Riga's buildings standing on it.
 * Buildings: Riga City Council open data "Rigas LOD1 modelis" (CC BY 4.0), packed by tools/riga-3d.
 * CARTO needs a basemaps key (carto.com/basemaps/apikey): CARTO_API_KEY in .env.local, mapped in vite.config.ts.
 * Without a valid one its tiles carry an "API KEY REQUIRED" watermark.
 */
export const buildMapStyle = (): maplibregl.StyleSpecification => {
  const cartoKey = process.env.CARTO_API_KEY;
  const cartoQuery = cartoKey ? `?key=${encodeURIComponent(cartoKey)}` : '';
  const cartoTiles = ['a', 'b', 'c', 'd'].map(s => `https://${s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png${cartoQuery}`);
  const buildingsUrl = `pmtiles://${window.location.origin}${import.meta.env.BASE_URL}riga-buildings.pmtiles`;

  return {
    version: 8,
    sources: {
      carto: { type: 'raster', tiles: cartoTiles, tileSize: 256, maxzoom: 18, attribution: '© OpenStreetMap contributors, © CARTO' },
      buildings: { type: 'vector', url: buildingsUrl, attribution: 'Buildings © Rīgas dome (CC BY 4.0)' },
    },
    // Fixed to the map (not the screen), the same sun lib/lod2Layer.ts uses, so the two levels of detail light alike when the view turns.
    light: { anchor: 'map', color: '#e2c2c2', intensity: 0.42, position: [1.4, 205, 38] },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#0f0f10' } },
      { id: 'carto', type: 'raster', source: 'carto' },
      { id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: 13, maxzoom: LOD2_MIN_ZOOM, paint: BUILDING_PAINT },
      // Close up: every building except the ones the detailed mesh already draws (the tiles flag those with l2 = 1).
      { id: 'buildings-3d-detail', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['!=', ['get', 'l2'], 1], paint: BUILDING_PAINT },
      // Never drawn (opacity 0), only hit by taps: the plain copies of the buildings the detailed mesh draws, so they can be picked too.
      { id: 'buildings-pick', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['==', ['get', 'l2'], 1], paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0 } },
    ],
  };
};
