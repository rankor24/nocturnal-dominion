import * as maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { Protocol } from 'pmtiles';
import mlcontour from 'maplibre-contour';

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

/**
 * Terrain: LĢIA's laser-scanned 20 m terrain model of Latvia (open data, CC BY), cut to the game's area and tiled by
 * tools/riga-3d/build_dem.py into public/dem/{z}/{x}/{y}.png (Terrarium encoding). Riga is flat (the centre ~2-10 m,
 * dunes and the Daugava banks a little more), so heights are drawn TERRAIN_EXAGGERATION times taller to read.
 */
export const TERRAIN_EXAGGERATION = 2;
export const DEM_BOUNDS: [number, number, number, number] = [23.30, 56.55, 25.05, 57.30];
const DEM_MAXZOOM = 12;
const demUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}dem/{z}/{x}/{y}.png`;

let demSource: InstanceType<typeof mlcontour.DemSource> | null = null;
/** Faint height lines are drawn from the same terrain tiles by maplibre-contour (in a worker). */
const ensureContourProtocol = () => {
  if (demSource) return demSource;
  demSource = new mlcontour.DemSource({ url: demUrl(), encoding: 'terrarium', maxzoom: DEM_MAXZOOM, worker: true });
  demSource.setupMaplibre(maplibregl);
  return demSource;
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
export const buildMapStyle = (ground: 'carto' | 'openfreemap' = 'openfreemap', { terrain = true }: { terrain?: boolean } = {}): maplibregl.StyleSpecification => {
  const dem = ensureContourProtocol();
  // Contour spacing by zoom, [minor, major] metres: every 10 m from afar, every metre in the streets.
  const contourTiles = dem.contourProtocolUrl({
    thresholds: { 11: [10, 50], 13: [5, 25], 14: [2, 10], 15: [1, 5] },
    elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours', overzoom: 1,
  });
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
      dem: { type: 'raster-dem', tiles: [dem.sharedDemProtocolUrl], encoding: 'terrarium', tileSize: 256, minzoom: 8, maxzoom: DEM_MAXZOOM, bounds: DEM_BOUNDS, attribution: 'Terrain © LĢIA (CC BY)' },
      contours: { type: 'vector', tiles: [contourTiles], maxzoom: 15, bounds: DEM_BOUNDS },
    },
    ...(terrain ? { terrain: { source: 'dem', exaggeration: TERRAIN_EXAGGERATION } } : {}),
    // Fixed to the map (not the screen), the same sun lib/lod2Layer.ts uses, so the two levels of detail light alike when the view turns.
    light: { anchor: 'map', color: '#e2c2c2', intensity: 0.42, position: [1.4, 205, 38] },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': ground === 'carto' ? '#0f0f10' : '#121014' } },
      ...(ground === 'carto' ? [{ id: 'carto', type: 'raster', source: 'carto' } as maplibregl.LayerSpecification] : OPENFREEMAP_GROUND.layers),
      // The lie of the land: a soft shading and faint height lines, under the buildings.
      { id: 'hillshade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#000000', 'hillshade-highlight-color': '#4a3a42', 'hillshade-accent-color': '#000000', 'hillshade-illumination-anchor': 'map', 'hillshade-illumination-direction': 205 } },
      { id: 'contours', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 11, paint: {
        'line-color': '#b39a86',
        'line-opacity': ['case', ['>', ['get', 'level'], 0], 0.38, 0.2],
        'line-width': ['case', ['>', ['get', 'level'], 0], 1.2, 0.8],
      } },
      { id: 'buildings-3d', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: 13, maxzoom: LOD2_MIN_ZOOM, paint: BUILDING_PAINT },
      // Close up: every building except the ones the detailed mesh already draws (the tiles flag those with l2 = 1).
      { id: 'buildings-3d-detail', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['!=', ['get', 'l2'], 1], paint: BUILDING_PAINT },
      // Never drawn (opacity 0), only hit by taps: the plain copies of the buildings the detailed mesh draws, so they can be picked too.
      { id: 'buildings-pick', type: 'fill-extrusion', source: 'buildings', 'source-layer': 'buildings', minzoom: LOD2_MIN_ZOOM, filter: ['==', ['get', 'l2'], 1], paint: { 'fill-extrusion-color': '#000000', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0 } },
    ],
  };
};
