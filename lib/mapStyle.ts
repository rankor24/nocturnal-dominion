import * as maplibregl from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import { Protocol } from 'pmtiles';

/** Default camera: a tilted view over the city, so the buildings stand up. */
export const DEFAULT_ZOOM = 14;
export const DEFAULT_PITCH = 58;
export const DEFAULT_BEARING = -12;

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
    light: { anchor: 'viewport', color: '#e2c2c2', intensity: 0.42, position: [1.4, 205, 38] },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#0f0f10' } },
      { id: 'carto', type: 'raster', source: 'carto' },
      {
        id: 'buildings-3d',
        type: 'fill-extrusion',
        source: 'buildings',
        'source-layer': 'buildings',
        minzoom: 13,
        paint: {
          // Low houses stay dark; towers warm toward blood red, so the skyline reads at a glance.
          'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'h'], 0, '#1d1a22', 10, '#2a2230', 25, '#432a3a', 50, '#6b2a36', 100, '#8a2a30'],
          'fill-extrusion-height': ['get', 'h'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.93,
          'fill-extrusion-vertical-gradient': true,
        },
      },
    ],
  };
};
