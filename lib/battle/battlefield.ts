import type * as maplibregl from 'maplibre-gl';
import { inRigaData } from '../realBuildings';
import { FieldMapping, FieldPlacement } from './mapBattleLayer';
import { FIELD_DEPTH_M, FIELD_PX, FIELD_WIDTH_M } from './movement';

export { FIELD_PX };

/**
 * Where a battle is fought on the 3D map.
 *
 * The simulation always runs on a flat 960 x 600 px field; a placement lays that field on real ground. In Riga the
 * field is an open stretch of grass inside the detailed (LOD2) centre, so the fight has real roofs around it. Beyond
 * the city data there are no buildings, so the field sits on the territory itself.
 */

const FIELD_M = { width: FIELD_WIDTH_M, depth: FIELD_DEPTH_M } as const;

export interface Battlefield {
  name: string;
  place: FieldPlacement;
}

const at = (name: string, lng: number, lat: number, bearing: number, widthM: number, depthM: number): Battlefield => ({
  name,
  place: { lng, lat, bearing, widthM, depthM, fieldWidth: FIELD_PX.width, fieldHeight: FIELD_PX.height },
});

/**
 * Building-free grass inside the detailed centre, checked against OpenStreetMap for water and main roads
 * (tools: ~/.claude/work/riga-3d/find_field_lod2.py; see docs/plans/2026-10-19-real-building-lairs.md for the data).
 * The player's army stands at the back of the field and faces `bearing` (degrees clockwise from north).
 */
export const RIGA_FIELDS: Battlefield[] = [
  at('Esplanāde', 24.11388, 56.95492, 120, 240, 150),
  at('Vērmanes dārzs', 24.11882, 56.95111, 165, 200, 125),
];

const metresBetween = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot((lng2 - lng1) * k, lat2 - lat1) * 111_320;
};

const bearingTo = (lat1: number, lng1: number, lat2: number, lng2: number) => {
  const k = Math.cos((lat1 * Math.PI) / 180);
  return ((Math.atan2((lng2 - lng1) * k, lat2 - lat1) * 180) / Math.PI + 360) % 360;
};

/**
 * The battlefield for an attack on the territory at (lat, lng). `from` is where the player's host comes from
 * (the Dark Citadel): outside Riga the army stands on that side and faces the territory.
 */
export const chooseBattlefield = (lat: number, lng: number, from?: { lat: number; lng: number }): Battlefield => {
  if (inRigaData(lat, lng)) {
    return RIGA_FIELDS.reduce((best, f) => (metresBetween(lat, lng, f.place.lat, f.place.lng) < metresBetween(lat, lng, best.place.lat, best.place.lng) ? f : best));
  }
  const bearing = from && metresBetween(lat, lng, from.lat, from.lng) > 50 ? bearingTo(from.lat, from.lng, lat, lng) : 0;
  return at('The field', lng, lat, bearing, FIELD_M.width, FIELD_M.depth);
};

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
