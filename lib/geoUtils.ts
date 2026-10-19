
// Haversine distance in meters
export const getDistMeters = (lat1: number, lng1: number, lat2: number, lng2: number) => {
    const R = 6371e3; // metres
    const φ1 = lat1 * Math.PI/180;
    const φ2 = lat2 * Math.PI/180;
    const Δφ = (lat2-lat1) * Math.PI/180;
    const Δλ = (lng2-lng1) * Math.PI/180;

    const a = Math.sin(Δφ/2) * Math.sin(Δφ/2) +
            Math.cos(φ1) * Math.cos(φ2) *
            Math.sin(Δλ/2) * Math.sin(Δλ/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
}

/** A circle of `radiusM` metres around a point, as a closed GeoJSON ring of [lng, lat] (map layers draw metre radii as polygons). */
export const circleRing = (lat: number, lng: number, radiusM: number, steps = 72): [number, number][] => {
    const dLat = radiusM / 111320;
    const dLng = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
    const ring: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        ring.push([lng + Math.cos(a) * dLng, lat + Math.sin(a) * dLat]);
    }
    return ring;
};
