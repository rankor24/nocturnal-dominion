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

/** Feature state `ruin`: 0 standing, 1 a heap of rubble (set while a building falls in battle, and for good after). */
const RUIN: maplibregl.ExpressionSpecification = ['coalesce', ['feature-state', 'ruin'], 0];
/** Colour of rubble: dust and broken brick. */
export const RUBBLE_COLOR = '#3a322d';

const BUILDING_PAINT: maplibregl.FillExtrusionLayerSpecification['paint'] = {
  // A building a lair has taken over shows its chain colour (feature state set by components/WorldMap.tsx, ids from the tiles).
  // Others: low houses stay dark, towers warm toward blood red, so the skyline reads at a glance. lib/lod2Layer.ts uses the same ramp.
  // A fallen building greys into rubble as it sinks to a low heap on its own footprint.
  'fill-extrusion-color': [
    'case',
    ['boolean', ['feature-state', 'claimed'], false], ['to-color', ['feature-state', 'color']],
    ['interpolate', ['linear'], RUIN,
      0, ['interpolate', ['linear'], ['get', 'h'], 0, '#1d1a22', 10, '#2a2230', 25, '#432a3a', 50, '#6b2a36', 100, '#8a2a30'],
      1, RUBBLE_COLOR],
  ],
  'fill-extrusion-height': ['interpolate', ['linear'], RUIN, 0, ['get', 'h'], 1, ['min', ['get', 'h'], ['max', 1.5, ['*', 0.12, ['get', 'h']]]]],
  'fill-extrusion-base': 0,
  'fill-extrusion-opacity': 0.93,
  'fill-extrusion-vertical-gradient': true,
};

/**
 * Keyless ground: OpenFreeMap's OpenStreetMap vector tiles (no key, no registration, commercial use allowed;
 * attribution "© OpenMapTiles © OpenStreetMap", see openfreemap.org), drawn here in the game's dark colours.
 * No labels: the ground only carries water, green, streets and rail.
 */
const OPENFREEMAP_GROUND: { sources: maplibregl.StyleSpecification['sources']; layers: maplibregl.LayerSpecification[] } = {
  sources: {
    ofm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenMapTiles © OpenStreetMap contributors' },
  },
  layers: [
    { id: 'ground-landuse', type: 'fill', source: 'ofm', 'source-layer': 'landuse', paint: { 'fill-color': '#17141a' } },
    { id: 'ground-green', type: 'fill', source: 'ofm', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'wood', 'farmland']]], paint: { 'fill-color': '#15201a' } },
    { id: 'ground-park', type: 'fill', source: 'ofm', 'source-layer': 'park', paint: { 'fill-color': '#15211a' } },
    { id: 'ground-water', type: 'fill', source: 'ofm', 'source-layer': 'water', paint: { 'fill-color': '#0c1820' } },
    { id: 'ground-waterway', type: 'line', source: 'ofm', 'source-layer': 'waterway', paint: { 'line-color': '#0c1820', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 18, 8] } },
    { id: 'ground-paths', type: 'line', source: 'ofm', 'source-layer': 'transportation', filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]], minzoom: 15, paint: { 'line-color': '#2a2522', 'line-width': ['interpolate', ['linear'], ['zoom'], 15, 0.6, 18, 2.5], 'line-dasharray': [2, 1.5] } },
    { id: 'ground-minor', type: 'line', source: 'ofm', 'source-layer': 'transportation', filter: ['in', ['get', 'class'], ['literal', ['minor', 'service']]], paint: { 'line-color': '#25212a', 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 13, 0.6, 18, 10] } },
    { id: 'ground-major', type: 'line', source: 'ofm', 'source-layer': 'transportation', filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]], paint: { 'line-color': '#2e2933', 'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 11, 1, 18, 22] } },
    { id: 'ground-rail', type: 'line', source: 'ofm', 'source-layer': 'transportation', filter: ['==', ['get', 'class'], 'rail'], paint: { 'line-color': '#3a3240', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 18, 3], 'line-dasharray': [3, 2] } },
  ],
};

/**
 * Dark ground with Riga's buildings standing on it.
 * Buildings: Riga City Council open data "Rigas LOD1 modelis" (CC BY 4.0), packed by tools/riga-3d.
 * Ground 'openfreemap' (default): keyless vector ground (above).
 * Ground 'carto': CARTO raster tiles; needs a basemaps key (carto.com/basemaps/apikey) in CARTO_API_KEY
 * (.env.local, mapped in vite.config.ts), otherwise the tiles carry an "API KEY REQUIRED" watermark. Opt-in only.
 */
export const buildMapStyle = (ground: 'carto' | 'openfreemap' = 'openfreemap'): maplibregl.StyleSpecification => {
  const cartoKey = process.env.CARTO_API_KEY;
  const cartoQuery = cartoKey ? `?key=${encodeURIComponent(cartoKey)}` : '';
  const cartoTiles = ['a', 'b', 'c', 'd'].map(s => `https://${s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png${cartoQuery}`);
  const buildingsUrl = `pmtiles://${window.location.origin}${import.meta.env.BASE_URL}riga-buildings.pmtiles`;

  return {
    version: 8,
    sources: {
      ...(ground === 'carto'
        ? { carto: { type: 'raster', tiles: cartoTiles, tileSize: 256, maxzoom: 18, attribution: '© OpenStreetMap contributors, © CARTO' } } as maplibregl.StyleSpecification['sources']
        : OPENFREEMAP_GROUND.sources),
      buildings: { type: 'vector', url: buildingsUrl, attribution: 'Buildings © Rīgas dome (CC BY 4.0)' },
    },
    // Fixed to the map (not the screen), the same sun lib/lod2Layer.ts uses, so the two levels of detail light alike when the view turns.
    light: { anchor: 'map', color: '#e2c2c2', intensity: 0.42, position: [1.4, 205, 38] },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': ground === 'carto' ? '#0f0f10' : '#121014' } },
      ...(ground === 'carto' ? [{ id: 'carto', type: 'raster', source: 'carto' } as maplibregl.LayerSpecification] : OPENFREEMAP_GROUND.layers),
      { id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: 13, maxzoom: LOD2_MIN_ZOOM, paint: BUILDING_PAINT },
      // Close up: every building except the ones the detailed mesh already draws (the tiles flag those with l2 = 1).
      { id: 'buildings-3d-detail', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['!=', ['get', 'l2'], 1], paint: BUILDING_PAINT },
      // Never drawn (opacity 0), only hit by taps: the plain copies of the buildings the detailed mesh draws, so they can be picked too.
      { id: 'buildings-pick', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['==', ['get', 'l2'], 1], paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0 } },
    ],
  };
};
