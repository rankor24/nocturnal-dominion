import * as maplibregl from 'maplibre-gl';

/**
 * HTML markers stand on the ground; a lair's badge should sit on its building's roof. Every frame this invisible
 * layer projects the ground point and the roof point with the map's own camera and shifts each marker by the gap,
 * so the badge rides the roof as the view tilts and turns.
 */
export interface RoofAnchor {
  marker: maplibregl.Marker;
  lngLat: [number, number];
  height: number;              // metres above the ground
  baseOffset: [number, number]; // the marker's own offset (its anchor point), in pixels
  last?: [number, number];
}

export const createRoofAnchorLayer = (id: string, anchors: () => RoofAnchor[]): maplibregl.CustomLayerInterface => {
  let map: maplibregl.Map | null = null;

  const toScreen = (m: ArrayLike<number>, x: number, y: number, z: number, w: number, h: number): [number, number] | null => {
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 1e-9) return null; // behind the camera
    return [((cx / cw + 1) / 2) * w, ((1 - cy / cw) / 2) * h];
  };

  return {
    id,
    type: 'custom',
    renderingMode: '3d',
    onAdd(m) {
      map = m;
    },
    render(_gl, args) {
      if (!map) return;
      const m = args.defaultProjectionData.mainMatrix;
      const canvas = map.getCanvas();
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      for (const a of anchors()) {
        // On 3D terrain the marker stands on the raised ground, and so does the roof.
        const base = map.queryTerrainElevation(a.lngLat) ?? 0;
        const ground = maplibregl.MercatorCoordinate.fromLngLat(a.lngLat, base);
        const roof = maplibregl.MercatorCoordinate.fromLngLat(a.lngLat, base + a.height);
        const g = toScreen(m, ground.x, ground.y, ground.z, w, h);
        const r = toScreen(m, roof.x, roof.y, roof.z, w, h);
        const dx = g && r ? r[0] - g[0] : 0;
        const dy = g && r ? r[1] - g[1] : 0;
        const next: [number, number] = [Math.round(a.baseOffset[0] + dx), Math.round(a.baseOffset[1] + dy)];
        if (a.last && a.last[0] === next[0] && a.last[1] === next[1]) continue;
        a.last = next;
        a.marker.setOffset(next);
      }
    },
  };
};
