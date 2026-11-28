import type * as maplibregl from 'maplibre-gl';
import { inRigaData } from '../realBuildings';
import { FieldMapping, FieldPlacement } from './mapBattleLayer';
import { FIELD_PX, fieldGeometry, FieldGeometry } from './movement';

export { FIELD_PX };

/**
 * Where a battle is fought on the 3D map.
 *
 * The simulation runs on a flat grid of px (lib/battle/movement.ts FieldGeometry); a placement lays that grid on real
 * ground. Before the battle the game suggests a field (size from the armies, place near the attacked territory) and the
 * player may move, turn and resize it within FIELD_LIMITS. In Riga the suggestion starts from an open stretch of grass
 * inside the detailed (LOD2) centre when one is near; beyond the city data the field sits on the territory itself.
 */

export interface Battlefield {
  name: string;
  place: FieldPlacement;
}

/** What the player may do to the suggested field (Boris, 2026-10-20: anywhere within about a kilometre of the target). */
export const FIELD_LIMITS = {
  minWidthM: 100,
  // Raised from 2,000 x 1,500 m (an agent's pick, 2026-10-20) so a host at its real size fits (2026-11-28).
  maxWidthM: 6000,
  minDepthM: 60,
  maxDepthM: 4000,
  /** Width : depth. Deeper than wide means a long march; much wider than three to one leaves no room to close. */
  minAspect: 0.6,
  maxAspect: 3,
  /** Furthest the field's centre may be from the attacked territory. */
  maxDistanceM: 1000,
} as const;

export const makeField = (name: string, lng: number, lat: number, bearing: number, widthM: number, depthM: number): Battlefield => {
  const g = fieldGeometry(widthM, depthM);
  return { name, place: { lng, lat, bearing: ((bearing % 360) + 360) % 360, widthM, depthM, fieldWidth: g.widthPx, fieldHeight: g.heightPx } };
};

/** The engine's view of a field: its size in metres and the px grid laid on it. */
export const geometryOf = (field: Battlefield): FieldGeometry => fieldGeometry(field.place.widthM, field.place.depthM);

/**
 * A field the armies fit on with room to move, about 1.6 : 1 like the old field (the larger host counts). Regiments are
 * the same size on any field (lib/battle/deploy.ts toField), so this only sets the room round them:
 * up to 3,000 men 150 x 95 m, 25,000 ~ 225 x 140 m, 100,000 ~ 355 x 220 m, 200,000+ 420 x 260 m.
 */
export const suggestFieldSize = (men: number) => {
  const widthM = Math.round(Math.min(420, Math.max(150, 100 + 0.8 * Math.sqrt(Math.max(0, men)))));
  return { widthM, depthM: Math.round(widthM / 1.6) };
};

/**
 * Building-free grass inside the detailed centre, checked against OpenStreetMap for water and main roads
 * (tools: ~/.claude/work/riga-3d/find_field_lod2.py; see docs/plans/2026-10-19-real-building-lairs.md for the data).
 * The player's army stands at the back of the field and faces `bearing` (degrees clockwise from north).
 * Only centres and bearings are used now: the suggested size comes from the armies.
 */
export const RIGA_FIELDS: Battlefield[] = [
  makeField('Esplanāde', 24.11388, 56.95492, 120, 240, 150),
  makeField('Vērmanes dārzs', 24.11882, 56.95111, 165, 200, 125),
];

export const metresBetween = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * k, lat2 - lat1) * 111_320;
};

const bearingTo = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return ((Math.atan2((lng2 - lng1) * k, lat2 - lat1) * 180) / Math.PI + 360) % 360;
};

/** The point `eastM`, `northM` metres from (lat, lng). */
const offset = (lat: number, lng: number, eastM: number, northM: number) => ({
  lat: lat + northM / 111_320,
  lng: lng + eastM / (111_320 * Math.cos((lat * Math.PI) / 180)),
});

/**
 * The suggested battlefield for an attack on the territory at (lat, lng) by `men` (the larger host). `from` is where
 * the player's host comes from (the Dark Citadel): the army stands on that side and faces the territory.
 */
export const chooseBattlefield = (lat: number, lng: number, from?: { lat: number; lng: number }, men = 0, size?: { widthM: number; depthM: number }): Battlefield => {
  const { widthM, depthM } = size ?? suggestFieldSize(men);
  if (inRigaData(lat, lng)) {
    const near = RIGA_FIELDS
      .map(f => ({ f, d: metresBetween(lat, lng, f.place.lat, f.place.lng) }))
      .filter(c => c.d <= FIELD_LIMITS.maxDistanceM)
      .sort((a, b) => a.d - b.d)[0];
    if (near) return makeField(near.f.name, near.f.place.lng, near.f.place.lat, near.f.place.bearing, widthM, depthM);
  }
  const bearing = from && metresBetween(lat, lng, from.lat, from.lng) > 50 ? bearingTo(from.lat, from.lng, lat, lng) : 0;
  return makeField('The field', lng, lat, bearing, widthM, depthM);
};

/** `field` with size, proportions and distance from the target (lat, lng) brought inside FIELD_LIMITS. */
export const clampField = (field: Battlefield, target: { lat: number; lng: number }): Battlefield => {
  const L = FIELD_LIMITS;
  let w = Math.min(L.maxWidthM, Math.max(L.minWidthM, field.place.widthM));
  let d = Math.min(L.maxDepthM, Math.max(L.minDepthM, field.place.depthM));
  if (w / d > L.maxAspect) d = w / L.maxAspect;
  if (w / d < L.minAspect) w = d * L.minAspect;
  let { lat, lng } = field.place;
  const dist = metresBetween(target.lat, target.lng, lat, lng);
  if (dist > L.maxDistanceM) {
    const k = Math.cos((target.lat * Math.PI) / 180);
    const east = (lng - target.lng) * k * 111_320;
    const north = (lat - target.lat) * 111_320;
    ({ lat, lng } = offset(target.lat, target.lng, (east * L.maxDistanceM) / dist, (north * L.maxDistanceM) / dist));
  }
  return makeField(field.name, lng, lat, field.place.bearing, Math.round(w), Math.round(d));
};

/** The ring of places the field's centre may go (FIELD_LIMITS.maxDistanceM round the target), as lng/lat. */
export const reachRing = (target: { lat: number; lng: number }, steps = 72): [number, number][] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    const p = offset(target.lat, target.lng, Math.sin(a) * FIELD_LIMITS.maxDistanceM, Math.cos(a) * FIELD_LIMITS.maxDistanceM);
    return [p.lng, p.lat] as [number, number];
  });

/** Zoom that fits the field's width into `viewWidthPx` (a little margin each side). */
export const fitZoom = (place: FieldPlacement, viewWidthPx: number) =>
  Math.log2((78271.51696 * Math.cos((place.lat * Math.PI) / 180) * viewWidthPx * 0.9) / place.widthM); // MapLibre tiles are 512 px: 78271 m per px at zoom 0, at the equator

/** The view from behind the player's lines: `pitch` 0 looks straight down, higher is more dramatic. */
export const cameraFor = (mapping: FieldMapping, viewWidthPx: number, pitch = 55): maplibregl.CameraOptions => ({
  center: mapping.toLngLat(mapping.p.fieldWidth * 0.5, mapping.p.fieldHeight * (pitch > 40 ? 0.62 : 0.5)),
  zoom: Math.min(19, fitZoom(mapping.p, viewWidthPx) + (pitch > 40 ? 0.35 : 0)),
  pitch,
  bearing: mapping.p.bearing,
});

/** While the field is being chosen: higher and further out, so the whole field, its handles and room to grow are in view. */
export const editCameraFor = (mapping: FieldMapping, viewWidthPx: number): maplibregl.CameraOptions => ({
  center: mapping.toLngLat(mapping.p.fieldWidth * 0.5, mapping.p.fieldHeight * 0.45),
  zoom: Math.min(18.5, fitZoom(mapping.p, viewWidthPx) - 0.8),
  pitch: 20,
  bearing: mapping.p.bearing,
});
