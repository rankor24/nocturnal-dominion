import type * as maplibregl from 'maplibre-gl';
import type { MultiPolygon, Polygon, Position } from 'geojson';
import { BUILDING_DEFINITIONS } from '../types';
import type { ActiveBuilding, RealSite, SizeBand } from '../types';

/**
 * Lairs live in real Riga buildings (the 3D map's buildings, tools/riga-3d). This file knows how to find the building
 * under a tap or near a point, how big it is, and which colour a lair paints it.
 */

export const BUILDING_SOURCE = 'buildings';
export const BUILDING_SOURCE_LAYER = 'buildings';
/** What a tap can hit: the two visible extrusion layers, and invisible copies of the buildings the detailed centre mesh draws. */
export const PICK_LAYERS = ['buildings-3d', 'buildings-3d-detail', 'buildings-pick'];

/** Extent of the Riga building data (header of public/riga-buildings.pmtiles). Inside it, a lair has to take over a real building. */
const RIGA_BOUNDS = { west: 23.94, south: 56.8575, east: 24.322, north: 57.0817 };
export const inRigaData = (lat: number, lng: number) =>
  lng >= RIGA_BOUNDS.west && lng <= RIGA_BOUNDS.east && lat >= RIGA_BOUNDS.south && lat <= RIGA_BOUNDS.north;

/** Size bands by floor area (footprint x storeys), measured once per building in tools/riga-3d/build_tiles.py. */
export const SIZE_BANDS: Record<SizeBand, { label: string; floors: string; factor: number }> = {
  0: { label: 'Small building', floors: 'under 500 m² of floors', factor: 1 },
  1: { label: 'Large building', floors: '500–3,000 m² of floors', factor: 1.25 },
  2: { label: 'Huge building', floors: 'over 3,000 m² of floors', factor: 1.5 },
};

/** Slave capacity multiplier from the size of the building the lair occupies (1 when it has no real building). */
export const sizeFactor = (b?: Pick<ActiveBuilding, 'site'>) => (b?.site ? SIZE_BANDS[b.site.band].factor : 1);

/** One colour per production chain, vivid so claimed buildings stand out from the dark, unclaimed city. */
export const CHAIN_COLORS: Record<string, string> = {
  Citadel: '#ff2a2a',
  Storage: '#e0b100',
  Survival: '#e64980',
  Construction: '#8d99ae',
  Metal: '#ff7b00',
  Military: '#3b82f6',
  Magic: '#a855f7',
  Elite: '#f1e3c8',
  Parasitic: '#4ade80',
  Symbiotic: '#22d3ee',
};
export const chainColor = (defId: string) => CHAIN_COLORS[BUILDING_DEFINITIONS[defId]?.chain] ?? CHAIN_COLORS.Citadel;

// ---------------------------------------------------------------- geometry helpers (lng/lat, small areas)

type Shape = Polygon | MultiPolygon;
const outerRings = (g: Shape): Position[][] => (g.type === 'Polygon' ? [g.coordinates[0]] : g.coordinates.map(p => p[0]));

/** Signed area and area-weighted centre of a ring (shoelace), in degrees: fine for comparing and averaging nearby rings. */
const ringMoments = (ring: Position[]) => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    a += cross;
    cx += (ring[j][0] + ring[i][0]) * cross;
    cy += (ring[j][1] + ring[i][1]) * cross;
  }
  return { a: a / 2, cx, cy };
};

const insideRing = (ring: Position[], lng: number, lat: number) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const metresBetween = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * k, lat2 - lat1) * 111_320;
};

interface Pieces { id: number; rings: Position[][]; h: number; band: SizeBand }

/** A building arrives as several pieces (one per map tile it crosses): gather them by id. */
const groupById = (features: maplibregl.MapGeoJSONFeature[]): Map<number, Pieces> => {
  const out = new Map<number, Pieces>();
  for (const f of features) {
    if (typeof f.id !== 'number' || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) continue;
    const p = out.get(f.id) ?? { id: f.id, rings: [], h: Number(f.properties?.h) || 0, band: (Math.min(2, Number(f.properties?.s) || 0) as SizeBand) };
    p.rings.push(...outerRings(f.geometry));
    out.set(f.id, p);
  }
  return out;
};

const toSite = (p: Pieces): RealSite | null => {
  let a = 0, cx = 0, cy = 0;
  for (const ring of p.rings) {
    const m = ringMoments(ring);
    const s = Math.sign(m.a); // pieces may wind either way: count every ring as positive
    a += s * m.a; cx += s * m.cx; cy += s * m.cy;
  }
  if (Math.abs(a) < 1e-14) return null;
  return { id: p.id, lng: cx / (6 * a), lat: cy / (6 * a), h: p.h, band: p.band };
};

/** Every loaded piece of one building, so its centre is the whole building's, not just the piece under the finger. */
const siteById = (map: maplibregl.Map, id: number): RealSite | null => {
  const features = map.querySourceFeatures(BUILDING_SOURCE, { sourceLayer: BUILDING_SOURCE_LAYER, filter: ['==', ['id'], id] });
  const p = groupById(features as maplibregl.MapGeoJSONFeature[]).get(id);
  return p ? toSite(p) : null;
};

/** The front-most building under a screen point (the map sorts 3D hits by depth), or null on bare ground. */
export const pickBuilding = (map: maplibregl.Map, point: maplibregl.PointLike): RealSite | null => {
  const layers = PICK_LAYERS.filter(id => map.getLayer(id));
  const hit = map.queryRenderedFeatures(point, { layers }).find(f => typeof f.id === 'number');
  return hit ? siteById(map, hit.id as number) : null;
};

/**
 * The building at a point, or the nearest one within `maxMetres` (by its centre), among the tiles loaded now.
 * Used to move older lairs and scouted sites (a bare map point) into the building they stand in.
 */
export const snapToBuilding = (map: maplibregl.Map, lat: number, lng: number, taken: Set<number>, maxMetres = 40): RealSite | null => {
  const features = map.querySourceFeatures(BUILDING_SOURCE, { sourceLayer: BUILDING_SOURCE_LAYER });
  let best: RealSite | null = null;
  let bestDist = maxMetres;
  for (const p of groupById(features as maplibregl.MapGeoJSONFeature[]).values()) {
    if (taken.has(p.id)) continue;
    const site = toSite(p);
    if (!site) continue;
    const dist = p.rings.some(r => insideRing(r, lng, lat)) ? 0 : metresBetween(lat, lng, site.lat, site.lng);
    if (dist <= bestDist) {
      best = site;
      bestDist = dist;
      if (dist === 0) break;
    }
  }
  return best;
};
