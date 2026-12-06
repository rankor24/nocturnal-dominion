import * as maplibregl from 'maplibre-gl';
import type { Geometry, Position } from 'geojson';
import { Battlefield, makeField, metresBetween } from './battlefield';
import { blockedShare, emptyGround, fillPolygon, GROUND, GroundData, GroundKind, strokeLine } from './ground';
import { FieldMapping } from './mapBattleLayer';

/**
 * The ground under a battlefield, read from the map's own data (what the tiles already loaded for the view hold):
 *  - buildings: Riga's LOD1 footprints (public/riga-buildings.pmtiles, source 'buildings'), each remembered by its id;
 *  - water and rivers, roads and bridges: OpenFreeMap's OpenStreetMap tiles (source 'ofm'; absent on the CARTO ground,
 *    then only buildings count).
 * Order matters: water first, roads over it only where they are bridges, buildings last.
 */

/** Half the width of a road / river by its OpenStreetMap class, metres. */
const ROAD_HALF_M: Record<string, number> = {
  motorway: 9, trunk: 8, primary: 7, secondary: 6, tertiary: 5, minor: 3.5,
};
const FOOTBRIDGE_HALF_M: Record<string, number> = { service: 2.5, track: 1.5, path: 1.5 };
const WATERWAY_HALF_M: Record<string, number> = { river: 12, canal: 6, stream: 1.5, ditch: 1, drain: 1 };

const polygonsOf = (g: Geometry): Position[][][] =>
  g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
const linesOf = (g: Geometry): Position[][] =>
  g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];

/**
 * Rasterise what stands on the field into a ground grid of `cellM` metre cells (coarser on a huge field, so a route
 * search stays cheap). `mapping` lays the field (px) on the map.
 */
export const buildGround = (map: maplibregl.Map, mapping: FieldMapping, cellM?: number, ruins: ReadonlySet<number> = new Set()): GroundData => {
  const { fieldWidth: W, fieldHeight: H, widthM, depthM } = mapping.p;
  const mPerPx = mapping.metresPerPx;
  // At most about 120,000 cells (was 40,000): 2 m cells up to 0.5 km², 3 m on a 1,300 x 850 m field.
  const cm = cellM ?? Math.max(2, Math.sqrt((widthM * depthM) / 120000));
  const cellPx = cm / mPerPx;
  const cols = Math.ceil(W / cellPx);
  const rows = Math.ceil(H / cellPx);
  const g = emptyGround(cols, rows, cellPx);

  // Quick reject: the field's box on the map, with a margin.
  const corners = mapping.corners();
  const pad = 0.0005;
  const minLng = Math.min(...corners.map(c => c[0])) - pad, maxLng = Math.max(...corners.map(c => c[0])) + pad;
  const minLat = Math.min(...corners.map(c => c[1])) - pad, maxLat = Math.max(...corners.map(c => c[1])) + pad;
  const near = (coords: Position[]) => coords.some(([lng, lat]) => lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat);
  const toCell = ([lng, lat]: Position): [number, number] => {
    const p = mapping.fromLngLat(lng, lat);
    return [p.x / cellPx, p.y / cellPx];
  };
  const fill = (geom: Geometry, kind: GroundKind, owner = 0) => {
    for (const poly of polygonsOf(geom)) {
      if (!poly[0] || !near(poly[0])) continue;
      fillPolygon(g, poly.map(r => r.map(toCell)), kind, owner);
    }
  };
  const stroke = (geom: Geometry, halfM: number, kind: GroundKind, over: (k: number) => boolean) => {
    for (const line of linesOf(geom)) {
      if (!near(line)) continue;
      strokeLine(g, line.map(toCell), halfM / cm, kind, over);
    }
  };

  if (map.getSource('ofm')) {
    for (const f of map.querySourceFeatures('ofm', { sourceLayer: 'water' })) fill(f.geometry, GROUND.WATER);
    for (const f of map.querySourceFeatures('ofm', { sourceLayer: 'waterway' })) {
      if (f.properties?.brunnel === 'tunnel') continue;
      const half = WATERWAY_HALF_M[f.properties?.class as string];
      if (half) stroke(f.geometry, half, GROUND.WATER, k => k === GROUND.OPEN);
    }
    for (const f of map.querySourceFeatures('ofm', { sourceLayer: 'transportation' })) {
      if (f.properties?.brunnel === 'tunnel') continue;
      const cls = f.properties?.class as string;
      const bridge = f.properties?.brunnel === 'bridge';
      const roadHalf = ROAD_HALF_M[cls];
      if (roadHalf) {
        stroke(f.geometry, roadHalf, GROUND.ROAD, k => k === GROUND.OPEN || (bridge && k === GROUND.WATER));
      } else if (bridge) {
        const footHalf = FOOTBRIDGE_HALF_M[cls];
        if (footHalf) stroke(f.geometry, footHalf, GROUND.OPEN, k => k === GROUND.WATER);
      }
    }
  }

  const index = new Map<number, number>();
  for (const f of map.querySourceFeatures('buildings', { sourceLayer: 'buildings' })) {
    const id = typeof f.id === 'number' ? f.id : Number(f.id);
    if (!Number.isFinite(id)) continue;
    if (ruins.has(id)) { fill(f.geometry, GROUND.RUBBLE); continue; } // brought down in an earlier battle
    let b = index.get(id);
    if (b === undefined) {
      b = g.buildings.length;
      g.buildings.push({ id, h: Number(f.properties?.h) || 8, area: 0, x: 0, y: 0 });
      index.set(id, b);
    }
    fill(f.geometry, GROUND.BUILDING, b + 1);
  }

  // Each building's floor on the field and its middle, from the cells it covers; drop the ones that missed the field.
  const cellArea = cm * cm;
  const sums = g.buildings.map(() => ({ n: 0, x: 0, y: 0 }));
  for (let i = 0; i < g.owner.length; i++) {
    const o = g.owner[i];
    if (!o) continue;
    const s = sums[o - 1];
    s.n++; s.x += (i % cols) + 0.5; s.y += Math.floor(i / cols) + 0.5;
  }
  const keep = new Int32Array(g.buildings.length + 1);
  const kept = [] as GroundData['buildings'];
  g.buildings.forEach((b, i) => {
    const s = sums[i];
    if (s.n === 0) return;
    kept.push({ ...b, area: s.n * cellArea, x: (s.x / s.n) * cellPx, y: (s.y / s.n) * cellPx });
    keep[i + 1] = kept.length;
  });
  for (let i = 0; i < g.owner.length; i++) if (g.owner[i]) g.owner[i] = keep[g.owner[i]];
  g.buildings = kept;
  return g;
};

const SCOUT_M = 2400;
const SCOUT_CELL_M = 10;

/** The zoom that fits SCOUT_M metres into the smaller side of the map: tiles for the whole search area load. */
export const scoutZoom = (map: maplibregl.Map, lat: number) => {
  const c = map.getContainer();
  const px = Math.max(200, Math.min(c.clientWidth, c.clientHeight));
  return Math.max(13.2, Math.log2((78271.51696 * Math.cos((lat * Math.PI) / 180) * px) / SCOUT_M));
};

/**
 * Open ground for the suggested field: with the map showing the whole area round the target (scoutZoom), look at
 * places within reach (every 60 m, a few turns of the field) and take the one with least building and water under it,
 * not too far from the target. The suggestion stands when it is already open.
 */
export const scoutField = (map: maplibregl.Map, target: { lat: number; lng: number }, field: Battlefield, maxDistanceM: number): Battlefield => {
  const px = SCOUT_M / SCOUT_CELL_M;
  const area = new FieldMapping({ lng: target.lng, lat: target.lat, bearing: 0, widthM: SCOUT_M, depthM: SCOUT_M, fieldWidth: px, fieldHeight: px });
  const g = buildGround(map, area, SCOUT_CELL_M);
  const { widthM, depthM, bearing } = field.place;
  const shareAt = (east: number, north: number, b: number) => {
    const br = (b * Math.PI) / 180;
    const right = [Math.cos(br), -Math.sin(br)], fwd = [Math.sin(br), Math.cos(br)];
    return blockedShare(g, (u, v) => {
      const a = (u - 0.5) * widthM, d = (0.5 - v) * depthM; // v = 0 at the enemy's edge
      const e = east + right[0] * a + fwd[0] * d;
      const n = north + right[1] * a + fwd[1] * d;
      return [px / 2 + e / SCOUT_CELL_M, px / 2 - n / SCOUT_CELL_M];
    });
  };
  const k = Math.cos((target.lat * Math.PI) / 180) * 111_320;
  const startE = (field.place.lng - target.lng) * k, startN = (field.place.lat - target.lat) * 111_320;
  const startShare = shareAt(startE, startN, bearing);
  if (startShare <= 0.03) return field;

  let best = { score: startShare + 0.25 * (metresBetween(target.lat, target.lng, field.place.lat, field.place.lng) / maxDistanceM), e: startE, n: startN, b: bearing };
  const turns = [0, 30, -30, 60, -60, 90];
  for (let e = -maxDistanceM; e <= maxDistanceM; e += 60) {
    for (let n = -maxDistanceM; n <= maxDistanceM; n += 60) {
      const d = Math.hypot(e, n);
      if (d > maxDistanceM) continue;
      for (const t of turns) {
        const score = shareAt(e, n, bearing + t) + 0.25 * (d / maxDistanceM) + 0.03 * (Math.abs(t) / 90);
        if (score < best.score) best = { score, e, n, b: bearing + t };
      }
    }
  }
  return makeField(field.name, target.lng + best.e / k, target.lat + best.n / 111_320, best.b, widthM, depthM);
};
