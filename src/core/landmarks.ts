/**
 * Named places around Lake Travis for the map, the tour, landing challenges and scenery models.
 * Positions are from OpenStreetMap (© OpenStreetMap contributors, ODbL) via Nominatim, 2026-12-08.
 * Marina landing spots were picked on the baked water map: open Lake Travis water at 644 ft, at
 * least 60 m from shore, with the clear run ahead and behind noted (with the lake now full, 681 ft,
 * there is more water round each), and with every lane the landing picker can choose clear of the
 * docks (world/marinaDocks.ts).
 * Refer to landmarks by `id`; names are for display.
 */
import { geoToWorld } from './geo';

export type LandmarkKind = 'dam' | 'marina' | 'park' | 'town' | 'island';

export interface LandingSpot {
  lat: number;
  lon: number;
  /** Landing direction, compass degrees (into the clear water ahead). */
  heading: number;
}

export interface Landmark {
  id: string;
  name: string;
  kind: LandmarkKind;
  lat: number;
  lon: number;
  /** Marinas: where to land, on open water near the docks. */
  landing?: LandingSpot;
}

export interface PlacedLandmark extends Landmark {
  /** World position of lat/lon. */
  x: number;
  z: number;
  landingAt?: { x: number; z: number; heading: number };
}

const LIST: Landmark[] = [
  { id: 'mansfield-dam', name: 'Mansfield Dam', kind: 'dam', lat: 30.39105, lon: -97.90686 },
  { id: 'hippie-hollow', name: 'Hippie Hollow', kind: 'park', lat: 30.41323, lon: -97.88424 },
  { id: 'arkansas-bend', name: 'Arkansas Bend Park', kind: 'park', lat: 30.40407, lon: -97.95299 },
  { id: 'pace-bend', name: 'Pace Bend Park', kind: 'park', lat: 30.45509, lon: -98.02205 },
  { id: 'sandy-creek', name: 'Sandy Creek Park', kind: 'park', lat: 30.47232, lon: -97.9044 },
  { id: 'cypress-creek', name: 'Cypress Creek Park', kind: 'park', lat: 30.43628, lon: -97.87375 },
  // Under water with the lake full (681 ft): it shows below ~670 ft. Still the spot the boats know.
  { id: 'starnes-island', name: 'Starnes Island', kind: 'island', lat: 30.4382, lon: -97.9216 },
  { id: 'lakeway', name: 'Lakeway', kind: 'town', lat: 30.36449, lon: -97.98753 },
  { id: 'point-venture', name: 'Point Venture', kind: 'town', lat: 30.37937, lon: -97.99612 },
  { id: 'volente', name: 'Volente', kind: 'town', lat: 30.43381, lon: -97.90362 },
  { id: 'lago-vista', name: 'Lago Vista', kind: 'town', lat: 30.4602, lon: -97.98835 },
  {
    // Clear run: 610 m ahead, 960 m behind.
    id: 'lakeway-marina', name: 'Lakeway Marina', kind: 'marina', lat: 30.37476, lon: -97.98462,
    landing: { lat: 30.37674, lon: -97.98608, heading: 60 },
  },
  {
    // 1,880 m ahead, 430 m behind: the bay north of the docks, which fill the channel, clear of the
    // sailboat piers at Hurst Creek's mouth.
    id: 'hurst-harbor', name: 'Hurst Harbor Marina', kind: 'marina', lat: 30.37688, lon: -97.96297,
    landing: { lat: 30.38334, lon: -97.96267, heading: 30 },
  },
  {
    // 600 m ahead, 1,500 m behind.
    id: 'rough-hollow', name: 'Rough Hollow Yacht Club', kind: 'marina', lat: 30.36588, lon: -98.00986,
    landing: { lat: 30.36985, lon: -98.00965, heading: 250 },
  },
  {
    // 1,200 m ahead, 1,500 m behind.
    id: 'austin-yacht-club', name: 'Austin Yacht Club', kind: 'marina', lat: 30.42345, lon: -97.92063,
    landing: { lat: 30.42616, lon: -97.91605, heading: 145 },
  },
  {
    // 1,590 m ahead, 850 m behind, along the docks' north side.
    id: 'crosswater', name: 'Crosswater Yacht Club', kind: 'marina', lat: 30.38995, lon: -97.96639,
    landing: { lat: 30.39462, lon: -97.96693, heading: 80 },
  },
];

export const LANDMARKS: readonly PlacedLandmark[] = LIST.map((l) => {
  const p = geoToWorld(l.lat, l.lon);
  const placed: PlacedLandmark = { ...l, x: p.x, z: p.z };
  if (l.landing) {
    const q = geoToWorld(l.landing.lat, l.landing.lon);
    placed.landingAt = { x: q.x, z: q.z, heading: (l.landing.heading * Math.PI) / 180 };
  }
  return placed;
});

export function landmark(id: string): PlacedLandmark {
  const l = LANDMARKS.find((m) => m.id === id);
  if (!l) throw new Error(`No landmark "${id}"`);
  return l;
}
