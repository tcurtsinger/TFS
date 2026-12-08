/** Personal bests, kept in localStorage: fastest time per tour, best landing score per marina. */
interface Records {
  tourBest: Record<string, number>;
  landingBest: Record<string, number>;
}

/** Keep only finite numbers from a stored map. */
function numbers(o: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof o === 'object' && o) for (const [k, v] of Object.entries(o)) if (Number.isFinite(v)) out[k] = v as number;
  return out;
}

const KEY = 'tfs.records.v1';

function load(): Records {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const r = JSON.parse(raw) as { tourBest?: unknown; landingBest?: unknown };
      // Before the up-lake tour, tourBest was one number: the lower-lake tour's.
      const tourBest = Number.isFinite(r.tourBest) ? { tour: r.tourBest as number } : numbers(r.tourBest);
      return { tourBest, landingBest: numbers(r.landingBest) };
    }
  } catch {
    // storage blocked or corrupt
  }
  return { tourBest: {}, landingBest: {} };
}

const records = load();

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {
    // storage blocked: bests last for this visit only
  }
}

/** Record a time on a tour; returns the previous best (undefined if none). */
export function recordTour(tourId: string, seconds: number): number | undefined {
  const prev = records.tourBest[tourId];
  if (prev === undefined || seconds < prev) {
    records.tourBest[tourId] = seconds;
    save();
  }
  return prev;
}

export function tourBest(tourId: string): number | undefined {
  return records.tourBest[tourId];
}

/** Record a landing score at a marina; returns the previous best (undefined if none). */
export function recordLanding(marinaId: string, score: number): number | undefined {
  const prev = records.landingBest[marinaId];
  if (prev === undefined || score > prev) {
    records.landingBest[marinaId] = score;
    save();
  }
  return prev;
}

export function landingBest(marinaId: string): number | undefined {
  return records.landingBest[marinaId];
}

/** The best landing score at any marina, and where, or undefined before the first. */
export function bestLandingAnywhere(): { marinaId: string; score: number } | undefined {
  let best: { marinaId: string; score: number } | undefined;
  for (const [marinaId, score] of Object.entries(records.landingBest)) {
    if (!best || score > best.score) best = { marinaId, score };
  }
  return best;
}
