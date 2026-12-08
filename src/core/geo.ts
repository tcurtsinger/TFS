/**
 * Geographic <-> world conversion. Local tangent plane around Mansfield Dam;
 * accurate to well under a meter across the ~40 km map, which is all we need.
 */

/** World origin: Mansfield Dam. */
export const ORIGIN = { lat: 30.392, lon: -97.907 } as const;

const EARTH_RADIUS = 6_378_137; // WGS84 equatorial radius, meters
const DEG = Math.PI / 180;
const metersPerDegLat = EARTH_RADIUS * DEG;
const metersPerDegLon = EARTH_RADIUS * DEG * Math.cos(ORIGIN.lat * DEG);

/** Lat/lon (degrees) to world x (east) and z (south), meters. */
export function geoToWorld(lat: number, lon: number): { x: number; z: number } {
  return {
    x: (lon - ORIGIN.lon) * metersPerDegLon,
    z: -(lat - ORIGIN.lat) * metersPerDegLat,
  };
}

/** World x/z (meters) to lat/lon (degrees). */
export function worldToGeo(x: number, z: number): { lat: number; lon: number } {
  return {
    lat: ORIGIN.lat - z / metersPerDegLat,
    lon: ORIGIN.lon + x / metersPerDegLon,
  };
}

export const FEET_PER_METER = 3.28084;
export const KNOTS_PER_MPS = 1.943844;
export const MPH_PER_MPS = 2.236936;
