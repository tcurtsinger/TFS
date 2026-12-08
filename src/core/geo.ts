/**
 * Geographic <-> world conversion. Local tangent plane around Mansfield Dam;
 * accurate to well under a meter across the ~40 km map, which is all we need.
 */

/** World origin: Mansfield Dam. */
export const ORIGIN = { lat: 30.392, lon: -97.907 } as const;

// WGS84 ellipsoid, evaluated at the origin's latitude.
const A = 6_378_137; // equatorial radius, m
const E2 = 0.00669437999014; // first eccentricity squared
const DEG = Math.PI / 180;
const sinLat = Math.sin(ORIGIN.lat * DEG);
const w = 1 - E2 * sinLat * sinLat;
/** Meridional radius of curvature (north-south). */
const M = (A * (1 - E2)) / Math.pow(w, 1.5);
/** Prime-vertical radius of curvature (east-west). */
const N = A / Math.sqrt(w);
const metersPerDegLat = M * DEG;
const metersPerDegLon = N * DEG * Math.cos(ORIGIN.lat * DEG);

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
